from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.ai.providers.base import AIUnavailable
from app.ai.schemas.assistant import (
    ChangeSummary,
    PlanPart,
    PlanPinEnd,
    PlanWire,
    ProjectChangePlan,
)
from app.api.v1.ai import get_llm_provider
from app.main import app
from tests.ai_support import BUTTON, ESP32, ScriptedProvider, firmware

LED = "kingbright-wp7113srd-d"
EMPTY = ChangeSummary(hardware=[], circuit=[], code=[], model=[], documentation=[])


@pytest.fixture
def provider() -> Iterator[ScriptedProvider]:
    scripted = ScriptedProvider()
    app.dependency_overrides[get_llm_provider] = lambda: scripted
    yield scripted
    app.dependency_overrides.pop(get_llm_provider, None)


def plan(**overrides: Any) -> ProjectChangePlan:
    values: dict[str, Any] = {
        "reply": "Done.",
        "summary": EMPTY,
        "board_slug": None,
        "add_components": [],
        "remove_instance_ids": [],
        "quantity_changes": [],
        "add_connections": [],
        "remove_connections": [],
        "firmware_request": None,
        "enclosure": None,
        "documentation_notes": None,
    }
    return ProjectChangePlan(**{**values, **overrides})


def add_led() -> ProjectChangePlan:
    return plan(
        summary=EMPTY.model_copy(update={"hardware": ["Add a LED."]}),
        add_components=[PlanPart(instance_id="led1", slug=LED, quantity=1, purpose="Status")],
        add_connections=[
            PlanWire(
                source=PlanPinEnd(instance_id="led1", pin="Anode", unit=0),
                target=PlanPinEnd(instance_id="board", pin="IO25", unit=0),
            )
        ],
    )


@pytest.fixture
def project(authed: TestClient) -> dict[str, Any]:
    created = authed.post("/api/v1/projects", json={"name": "Timer"}).json()
    body = authed.patch(
        f"/api/v1/projects/{created['id']}",
        json={
            "expected_revision": 1,
            "spec": {
                "board": {"slug": ESP32},
                "components": [{"instance_id": "part1", "slug": BUTTON, "quantity": 1}],
            },
        },
    )
    assert body.status_code == 200, body.text
    return body.json()


def ask(client: TestClient, project: dict[str, Any], message: str = "Add a status LED"):
    return client.post(
        f"/api/v1/projects/{project['id']}/assistant/proposals",
        json={"message": message, "tab": "circuit"},
    )


def test_a_proposal_leaves_the_project_untouched(authed, provider, project) -> None:
    provider.script(add_led())
    proposal = ask(authed, project).json()
    assert proposal["status"] == "pending"
    assert proposal["changes"]["hardware"] == ["Add a LED."]
    current = authed.get(f"/api/v1/projects/{project['id']}").json()
    assert current["revision"] == project["revision"]
    assert len(current["spec"]["components"]) == 1


def test_the_model_sees_the_current_project(authed, provider, project) -> None:
    provider.script(add_led())
    ask(authed, project)
    prompt = provider.calls[0]["user"]
    assert '"instance_id": "part1"' in prompt
    assert "<user_request>\nAdd a status LED" in prompt
    assert '"current_workspace_tab": "circuit"' in prompt


def test_apply_creates_a_noted_revision_and_restore_undoes_it(authed, provider, project) -> None:
    provider.script(add_led())
    proposal = ask(authed, project).json()
    url = f"/api/v1/projects/{project['id']}"
    applied = authed.post(f"{url}/assistant/proposals/{proposal['id']}/apply", json={}).json()
    assert applied["status"] == "applied"
    assert applied["applied_revision"] == project["revision"] + 1
    after = authed.get(url).json()
    assert {c["instance_id"] for c in after["spec"]["components"]} == {"part1", "led1"}
    versions = authed.get(f"{url}/versions").json()
    assert versions[0]["note"] == "Ask Ardiground: Add a status LED"

    restored = authed.post(
        f"{url}/versions/{project['revision']}/restore",
        json={"expected_revision": after["revision"]},
    ).json()
    assert [c["instance_id"] for c in restored["spec"]["components"]] == ["part1"]
    assert restored["revision"] == after["revision"] + 1


def test_a_stale_proposal_cannot_apply(authed, provider, project) -> None:
    provider.script(add_led())
    proposal = ask(authed, project).json()
    url = f"/api/v1/projects/{project['id']}"
    authed.patch(url, json={"expected_revision": project["revision"], "name": "Renamed"})
    response = authed.post(f"{url}/assistant/proposals/{proposal['id']}/apply", json={})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "proposal_stale"


def test_reject_closes_the_proposal(authed, provider, project) -> None:
    provider.script(add_led())
    proposal = ask(authed, project).json()
    url = f"/api/v1/projects/{project['id']}/assistant/proposals/{proposal['id']}"
    assert authed.post(f"{url}/reject", json={}).json()["status"] == "rejected"
    assert authed.post(f"{url}/apply", json={}).status_code == 409


def test_a_question_changes_nothing(authed, provider, project) -> None:
    provider.script(plan(reply="It counts down."))
    proposal = ask(authed, project, "What does this do?").json()
    assert proposal["status"] == "answered"
    assert proposal["reply"] == "It counts down."


def test_invented_hardware_is_fed_back_then_rejected(authed, provider, project) -> None:
    provider.script(
        plan(add_components=[PlanPart(instance_id="x1", slug="made-up", quantity=1, purpose="?")])
    )
    response = ask(authed, project)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "proposal_invalid"
    assert len(provider.calls) == 3
    assert "made-up" in provider.calls[1]["user"]


def test_a_retry_can_fix_an_invented_pin(authed, provider, project) -> None:
    bad = plan(
        add_connections=[
            PlanWire(
                source=PlanPinEnd(instance_id="part1", pin="Signal", unit=0),
                target=PlanPinEnd(instance_id="board", pin="IO99", unit=0),
            )
        ],
        summary=EMPTY.model_copy(update={"circuit": ["Wire it."]}),
    )
    provider.script(bad, add_led())
    assert ask(authed, project).json()["status"] == "pending"
    assert "IO99" in provider.calls[1]["user"]


def test_code_is_written_for_the_final_wiring_and_shown(authed, provider, project) -> None:
    provider.script(
        plan(
            summary=EMPTY.model_copy(update={"code": ["Add a sketch."]}),
            firmware_request="Write a sketch.",
        ),
        firmware(),
    )
    proposal = ask(authed, project, "Write the code").json()
    assert [f["path"] for f in proposal["files"]] == ["ardiground_pins.h", "main.ino"]
    assert proposal["firmware_report"]["status"] != "error"
    assert proposal["compile_status"] == "unavailable"


def test_new_parts_are_wired_by_the_allocator(authed, provider, project) -> None:
    provider.script(
        plan(
            summary=EMPTY.model_copy(update={"hardware": ["Add a LED."]}),
            add_components=[PlanPart(instance_id="led1", slug=LED, quantity=1, purpose="Status")],
        )
    )
    proposal = ask(authed, project).json()
    url = f"/api/v1/projects/{project['id']}"
    authed.post(f"{url}/assistant/proposals/{proposal['id']}/apply", json={})
    wires = authed.get(url).json()["spec"]["connections"]
    assert {w["source"]["pin"] for w in wires if w["source"]["instance_id"] == "led1"} == {
        "Anode",
        "Cathode",
    }


def test_regenerate_circuit_needs_no_model_and_is_reviewed(authed, project) -> None:
    url = f"/api/v1/projects/{project['id']}"
    proposal = authed.post(f"{url}/generate/circuit", json={}).json()
    assert proposal["status"] == "pending"
    assert authed.get(url).json()["spec"]["connections"] == []
    authed.post(f"{url}/assistant/proposals/{proposal['id']}/apply", json={})
    assert len(authed.get(url).json()["spec"]["connections"]) == 2


def test_sync_reports_when_there_is_nothing_to_do(authed, provider, project) -> None:
    url = f"/api/v1/projects/{project['id']}"
    assert authed.post(f"{url}/generate/sync", json={}).status_code == 409
    wire = authed.post(f"{url}/generate/circuit", json={}).json()
    authed.post(f"{url}/assistant/proposals/{wire['id']}/apply", json={})
    provider.script(firmware())
    code = authed.post(f"{url}/generate/code", json={}).json()
    authed.post(f"{url}/assistant/proposals/{code['id']}/apply", json={})
    assert authed.post(f"{url}/generate/sync", json={}).json()["status"] == "answered"


def test_capabilities_say_why_compile_is_off(authed) -> None:
    body = authed.get("/api/v1/capabilities").json()
    assert body["compile"]["available"] is False
    assert "ARDUINO_CLI_PATH" in body["compile"]["reason"]
    assert "arduino-uno-r3" in body["simulation"]["boards"]


def test_provider_failure_is_reported(authed, provider, project) -> None:
    provider.script(AIUnavailable(), plan())
    response = ask(authed, project)
    assert response.status_code == 502


def test_only_the_owner_can_ask(authed, other_user, provider, project) -> None:
    authed.patch(
        f"/api/v1/projects/{project['id']}",
        json={"expected_revision": project["revision"], "visibility": "public"},
    )
    provider.script(add_led())
    assert ask(other_user, project).status_code == 403
