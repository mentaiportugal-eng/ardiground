from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.providers.base import AIUnavailable
from app.api.v1.ai import get_llm_provider, get_optional_llm_provider
from app.main import app
from app.models import ProjectVersion
from tests.ai_support import (
    BUTTON,
    BUZZER,
    ESP32,
    TFT,
    ScriptedProvider,
    analysis,
    board,
    components,
    item,
    pomodoro_parts,
    question,
)

API = "/api/v1/ai"
PROMPT = "I want a Pomodoro timer for kids with a colourful display and sound."


@pytest.fixture
def provider() -> Iterator[ScriptedProvider]:
    scripted = ScriptedProvider()
    app.dependency_overrides[get_llm_provider] = lambda: scripted
    app.dependency_overrides[get_optional_llm_provider] = lambda: scripted
    yield scripted
    app.dependency_overrides.pop(get_llm_provider, None)
    app.dependency_overrides.pop(get_optional_llm_provider, None)


def create(client: TestClient) -> dict[str, Any]:
    response = client.post(f"{API}/drafts", json={"prompt": PROMPT})
    assert response.status_code == 201, response.text
    return response.json()


def recommended(client: TestClient, provider: ScriptedProvider) -> dict[str, Any]:
    provider.script(analysis(), board(), pomodoro_parts())
    draft = create(client)
    response = client.post(f"{API}/drafts/{draft['id']}/recommend", json={})
    assert response.status_code == 200, response.text
    return response.json()


def confirm(client: TestClient, draft: dict[str, Any], **extra: Any):
    return client.post(
        f"{API}/drafts/{draft['id']}/confirm",
        json={"name": "Kids Pomodoro Timer", "description": "A timer", **extra},
    )


def selection(*items: tuple[str, int], board_slug: str = ESP32) -> dict[str, Any]:
    return {
        "board_slug": board_slug,
        "components": [{"slug": slug, "quantity": quantity} for slug, quantity in items],
    }


def test_requires_sign_in(client: TestClient) -> None:
    assert client.post(f"{API}/drafts", json={"prompt": PROMPT}).status_code == 401
    assert client.get(f"{API}/status").status_code == 401


def test_status_reports_not_configured_without_a_key(authed: TestClient) -> None:
    body = authed.get(f"{API}/status").json()
    assert body["available"] is False
    assert "API key" in body["reason"]


def test_generation_without_key_is_a_clear_503(authed: TestClient) -> None:
    response = authed.post(f"{API}/drafts", json={"prompt": PROMPT})
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "ai_not_configured"


def test_full_flow_creates_a_project_with_the_confirmed_hardware(
    authed: TestClient, provider: ScriptedProvider, db: Session
) -> None:
    draft = recommended(authed, provider)
    assert draft["status"] == "proposed"
    proposal = draft["proposal"]
    assert proposal["board"]["detail"]["slug"] == ESP32
    assert proposal["board"]["reason"] == "Plenty of pins."
    assert proposal["board"]["detail"]["sources"]
    assert {c["detail"]["slug"] for c in proposal["components"]} == {TFT, BUTTON, BUZZER}
    assert proposal["report"]["status"] == "compatible_with_notes"

    saved = confirm(authed, draft).json()
    assert saved["status"] == "confirmed"

    project = authed.get(f"/api/v1/projects/{saved['project_id']}").json()
    assert project["name"] == "Kids Pomodoro Timer"
    assert project["board"]["slug"] == ESP32
    assert project["component_count"] == 4
    spec = project["spec"]
    assert spec["requirements"]["original_prompt"] == PROMPT
    assert spec["requirements"]["functional"]
    assert spec["board"]["rationale"] == "Plenty of pins."
    assert spec["components"][0]["purpose"] == "A job"
    assert "Sessions last 25 minutes." in spec["documentation"]["assumptions"]
    assert db.scalars(select(ProjectVersion)).one().revision == 1


def test_clarification_round_then_proceeds(authed: TestClient, provider: ScriptedProvider) -> None:
    provider.script(analysis(clarifying_questions=[question()]))
    draft = create(authed)
    assert draft["status"] == "needs_clarification"
    blocked = authed.post(f"{API}/drafts/{draft['id']}/recommend", json={})
    assert blocked.status_code == 409

    provider.queues[type(analysis())].clear()
    provider.script(analysis())
    answered = authed.post(
        f"{API}/drafts/{draft['id']}/analyze",
        json={"answers": [{"question": "Wall adapter or battery?", "answer": "Wall"}]},
    ).json()
    assert answered["status"] == "analyzed"
    assert "Wall" in provider.calls[-1]["user"]


def test_draft_survives_reload(authed: TestClient, provider: ScriptedProvider) -> None:
    draft = recommended(authed, provider)
    reloaded = authed.get(f"{API}/drafts/{draft['id']}").json()
    assert reloaded["proposal"]["board"]["detail"]["slug"] == ESP32


def test_upstream_failure_is_recorded_and_retryable(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    provider.script(AIUnavailable())
    provider.script(analysis())
    draft = create(authed)
    assert draft["status"] == "created"
    assert draft["error"]["code"] == "ai_unavailable" and draft["error"]["retryable"]

    retried = authed.post(f"{API}/drafts/{draft['id']}/analyze", json={}).json()
    assert retried["status"] == "analyzed" and retried["error"] is None


def test_quota_exhaustion_is_429(authed: TestClient, provider: ScriptedProvider) -> None:
    from app.core.config import Settings, get_settings

    limited: Settings = get_settings().model_copy(update={"ai_daily_tokens_per_user": 0})
    app.dependency_overrides[get_settings] = lambda: limited
    try:
        provider.script(analysis())
        response = authed.post(f"{API}/drafts", json={"prompt": PROMPT})
    finally:
        app.dependency_overrides.pop(get_settings, None)
    assert response.status_code == 429
    assert response.json()["error"]["code"] == "ai_quota_exceeded"
    assert provider.calls == []


def test_failed_validation_is_never_presented_as_a_proposal(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    provider.script(analysis(), board(), components(item(BUTTON, 50)))
    draft = create(authed)
    result = authed.post(f"{API}/drafts/{draft['id']}/recommend", json={}).json()
    assert result["status"] == "recommendation_failed"
    assert result["error"]["code"] == "proposal_rejected"
    assert result["proposal"]["report"]["status"] == "incompatible"


def test_user_can_replace_board_and_edit_parts_without_calling_the_model(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    draft = recommended(authed, provider)
    calls_before = len(provider.calls)
    updated = authed.put(
        f"{API}/drafts/{draft['id']}/selection",
        json=selection((BUTTON, 3), board_slug="arduino-uno-r3"),
    ).json()
    assert updated["proposal"]["board"]["detail"]["slug"] == "arduino-uno-r3"
    assert updated["proposal"]["board"]["reason"] is None
    assert updated["proposal"]["components"][0]["quantity"] == 3
    assert updated["proposal"]["is_user_edited"] is True
    assert len(provider.calls) == calls_before


def test_selection_rejects_unknown_hardware(authed: TestClient, provider: ScriptedProvider) -> None:
    draft = recommended(authed, provider)
    response = authed.put(f"{API}/drafts/{draft['id']}/selection", json=selection(("nope", 1)))
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "unknown_hardware"


def test_selection_rejects_duplicates(authed: TestClient, provider: ScriptedProvider) -> None:
    draft = recommended(authed, provider)
    response = authed.put(
        f"{API}/drafts/{draft['id']}/selection", json=selection((BUTTON, 1), (BUTTON, 2))
    )
    assert response.status_code == 422


def test_incompatible_selection_needs_acknowledgement(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    draft = recommended(authed, provider)
    edited = authed.put(
        f"{API}/drafts/{draft['id']}/selection",
        json=selection((BUTTON, 30), board_slug="arduino-uno-r3"),
    ).json()
    assert edited["proposal"]["report"]["status"] == "incompatible"

    blocked = confirm(authed, draft)
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "incompatible_selection"

    accepted = confirm(authed, draft, acknowledge_errors=True).json()
    project = authed.get(f"/api/v1/projects/{accepted['project_id']}").json()
    assert any("signal pins" in w for w in project["spec"]["documentation"]["warnings"])


def test_reconsider_passes_feedback_and_resets_user_edits(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    draft = recommended(authed, provider)
    authed.put(f"{API}/drafts/{draft['id']}/selection", json=selection((BUTTON, 1)))
    again = authed.post(
        f"{API}/drafts/{draft['id']}/recommend", json={"feedback": "Use a smaller board"}
    ).json()
    assert "Use a smaller board" in provider.calls[-1]["user"]
    assert again["proposal"]["is_user_edited"] is False


def test_confirm_twice_creates_one_project(authed: TestClient, provider: ScriptedProvider) -> None:
    draft = recommended(authed, provider)
    first = confirm(authed, draft).json()
    second = confirm(authed, draft).json()
    assert first["project_id"] == second["project_id"]
    assert authed.get("/api/v1/projects").json()["total"] == 1


def test_confirmed_draft_cannot_be_changed(authed: TestClient, provider: ScriptedProvider) -> None:
    draft = recommended(authed, provider)
    confirm(authed, draft)
    assert authed.post(f"{API}/drafts/{draft['id']}/recommend", json={}).status_code == 409


def test_drafts_are_private(
    authed: TestClient, other_user: TestClient, provider: ScriptedProvider
) -> None:
    draft = recommended(authed, provider)
    url = f"{API}/drafts/{draft['id']}"
    assert other_user.get(url).status_code == 404
    assert other_user.post(f"{url}/recommend", json={}).status_code == 404
    assert other_user.put(f"{url}/selection", json=selection()).status_code == 404
    assert confirm(other_user, draft).status_code == 404


@pytest.mark.parametrize("prompt", ["short", "x" * 4001])
def test_prompt_length_is_bounded(authed: TestClient, provider, prompt: str) -> None:
    assert authed.post(f"{API}/drafts", json={"prompt": prompt}).status_code == 422


def test_generated_project_still_works_in_workspace_save_path(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    draft = recommended(authed, provider)
    saved = confirm(authed, draft).json()
    url = f"/api/v1/projects/{saved['project_id']}"
    project = authed.get(url).json()
    response = authed.patch(
        url, json={"expected_revision": 1, "name": "Renamed", "spec": project["spec"]}
    )
    assert response.status_code == 200
    assert response.json()["spec"]["requirements"]["functional"]


def test_projects_without_new_spec_fields_still_load(authed: TestClient) -> None:
    created = authed.post("/api/v1/projects", json={"name": "Old project"}).json()
    legacy = {"schema_version": 1, "requirements": {"summary": "x"}, "board": {"slug": ESP32}}
    response = authed.patch(
        f"/api/v1/projects/{created['id']}", json={"expected_revision": 1, "spec": legacy}
    )
    assert response.status_code == 200
    assert response.json()["spec"]["requirements"]["functional"] == []


def test_confirm_generates_a_wired_project_with_matching_code(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    draft = recommended(authed, provider)
    project_id = confirm(authed, draft).json()["project_id"]
    project = authed.get(f"/api/v1/projects/{project_id}").json()
    spec = project["spec"]
    assert len(spec["connections"]) > 8
    assert all(c["signal"] for c in spec["connections"])
    assert {f["path"] for f in spec["firmware"]["files"]} == {"main.ino", "ardiground_pins.h"}
    assert spec["circuit_layout"]["positions"]["board:0"]
    assert spec["enclosure"]["features"] == []
    prompt = next(c for c in provider.calls if "firmware" in c["system"])["user"]
    assert "const uint8_t TFT_CS" in prompt

    check = authed.post(f"/api/v1/projects/{project_id}/validate", json=spec).json()
    assert check["firmware"]["status"] != "error"
    assert check["circuit"]["pin_assignments"]
    assert check["build"]["state"] == "unavailable"
    assert check["ready"] is False


def test_a_failed_code_step_still_saves_the_circuit(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    draft = recommended(authed, provider)
    provider.script(AIUnavailable())
    project_id = confirm(authed, draft).json()["project_id"]
    spec = authed.get(f"/api/v1/projects/{project_id}").json()["spec"]
    assert spec["connections"]
    assert spec["firmware"]["files"] == []
    assert any("Code wasn't generated" in w for w in spec["documentation"]["warnings"])
