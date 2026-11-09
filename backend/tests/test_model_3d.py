from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.ai.schemas.assistant import ChangeSummary, PlanEnclosure, PlanFeature, ProjectChangePlan
from app.api.v1.ai import get_llm_provider
from app.main import app
from app.model_3d.services.enclosure_validator import resolve_model
from app.schemas.project_spec import ComponentOverride, EnclosureConfig, ModelFeature, ProjectSpec
from app.services.hardware.compatibility import PartFacts, load_catalogue_facts
from tests.ai_support import ScriptedProvider

ESP32 = "esp32-devkitc-v4-wroom-32e"
NANO = "arduino-nano"
OLED = "adafruit-oled-128x64-326"
BUTTON = "omron-b3f-1000"
SONAR = "hc-sr04"


@pytest.fixture
def facts(db: Session) -> dict[str, PartFacts]:
    return load_catalogue_facts(db)


def project(board: str, *parts: tuple[str, str, int]) -> ProjectSpec:
    return ProjectSpec.model_validate(
        {
            "board": {"slug": board},
            "components": [{"instance_id": i, "slug": s, "quantity": q} for i, s, q in parts],
        }
    )


def codes(result: Any) -> set[str]:
    return {c.code for c in result.checks}


def test_default_case_holds_the_parts(facts) -> None:
    result = resolve_model(EnclosureConfig(), project(NANO, ("s", SONAR, 1)), facts)
    assert result.width == result.required_width
    assert "components_fit" in codes(result)
    assert not codes(result) & {"component_hits_wall", "components_overlap"}


def test_shrinking_the_case_is_reported_without_moving_the_parts(facts) -> None:
    spec = project(NANO, ("s", SONAR, 1))
    before = resolve_model(EnclosureConfig(), spec, facts)
    small = resolve_model(EnclosureConfig(width_mm=20, depth_mm=20), spec, facts)
    assert {"component_hits_wall", "too_small"} <= codes(small)
    assert small.status == "issues"
    assert [p.x for p in small.placements] == [p.x for p in before.placements]


def test_a_part_that_is_too_tall_is_an_error(facts) -> None:
    result = resolve_model(EnclosureConfig(height_mm=8), project(NANO, ("s", SONAR, 1)), facts)
    assert any(c.code == "component_hits_lid" for c in result.checks)


def test_estimated_sizes_are_never_called_compatible(facts) -> None:
    result = resolve_model(EnclosureConfig(), project(ESP32), facts)
    assert "size_estimated" in codes(result)
    assert result.status != "compatible"


def test_measured_sizes_replace_the_estimate(facts) -> None:
    config = EnclosureConfig(
        overrides=[ComponentOverride(key="board:0", length_mm=55, width_mm=28, height_mm=8)]
    )
    result = resolve_model(config, project(ESP32), facts)
    board = result.placements[0]
    assert (board.length, board.dims_source) == (55, "user")
    assert "size_estimated" not in codes(result)


def test_connector_position_stays_unconfirmed(facts) -> None:
    result = resolve_model(EnclosureConfig(), project(NANO), facts)
    assert "connector_unconfirmed" in codes(result)
    assert result.status != "compatible"


def test_a_blocked_connector_warns(facts) -> None:
    config = EnclosureConfig(overrides=[ComponentOverride(key="board:0", opening=False)])
    assert "connector_blocked" in codes(resolve_model(config, project(NANO), facts))


def test_moving_the_connector_changes_its_face(facts) -> None:
    config = EnclosureConfig(overrides=[ComponentOverride(key="board:0", connector_face="back")])
    connector = resolve_model(config, project(NANO), facts).placements[0].connectors[0]
    assert connector.face == "back"


def test_thin_walls_warn(facts) -> None:
    assert "thin_wall" in codes(resolve_model(EnclosureConfig(wall_mm=1), project(NANO), facts))


def feature(**values: Any) -> ModelFeature:
    return ModelFeature.model_validate({"id": "f1", "name": "F", "kind": "primitive", **values})


def test_added_geometry_cannot_occupy_a_part(facts) -> None:
    spec = project(NANO)
    board = resolve_model(EnclosureConfig(), spec, facts).placements[0]
    config = EnclosureConfig(features=[feature(position=(board.x, board.y + 2, board.z))])
    assert "feature_hits_part" in codes(resolve_model(config, spec, facts))


def test_a_cut_into_a_part_warns(facts) -> None:
    spec = project(NANO)
    board = resolve_model(EnclosureConfig(), spec, facts).placements[0]
    cut = feature(kind="opening", operation="subtract", position=(board.x, board.y + 1, board.z))
    assert "cut_through_part" in codes(resolve_model(EnclosureConfig(features=[cut]), spec, facts))


def test_a_misaligned_display_opening_warns(facts) -> None:
    spec = project(NANO, ("o", OLED, 1))
    display = next(
        p for p in resolve_model(EnclosureConfig(), spec, facts).placements if p.key == "o:0"
    )
    cut = feature(
        kind="opening",
        operation="subtract",
        opening_kind="display",
        component="o:0",
        body="lid",
        position=(display.x + 5, 40, display.z),
    )
    assert "display_misaligned" in codes(
        resolve_model(EnclosureConfig(features=[cut]), spec, facts)
    )


@pytest.mark.parametrize(
    "bad",
    [
        {"kind": "extrude"},
        {"kind": "chamfer"},
        {"size": (0, 1, 1)},
        {"position": (9999, 0, 0)},
    ],
)
def test_invalid_features_are_refused(bad: dict[str, Any]) -> None:
    with pytest.raises(ValueError):
        feature(**bad)


def test_feature_ids_must_be_unique() -> None:
    with pytest.raises(ValueError):
        EnclosureConfig(features=[feature(), feature()])


EMPTY = ChangeSummary(hardware=[], circuit=[], code=[], model=["Change it."], documentation=[])


def enclosure_plan(**values: Any) -> ProjectChangePlan:
    fields = dict.fromkeys(PlanEnclosure.model_fields)
    return ProjectChangePlan(
        reply="Done.",
        summary=EMPTY,
        board_slug=None,
        add_components=[],
        remove_instance_ids=[],
        quantity_changes=[],
        add_connections=[],
        remove_connections=[],
        firmware_request=None,
        enclosure=PlanEnclosure(**{**fields, **values}),
        documentation_notes=None,
    )


@pytest.fixture
def provider():
    scripted = ScriptedProvider()
    app.dependency_overrides[get_llm_provider] = lambda: scripted
    yield scripted
    app.dependency_overrides.pop(get_llm_provider, None)


@pytest.fixture
def made(authed: TestClient) -> dict[str, Any]:
    created = authed.post("/api/v1/projects", json={"name": "Case"}).json()
    return authed.patch(
        f"/api/v1/projects/{created['id']}",
        json={"expected_revision": 1, "spec": {"board": {"slug": NANO}, "enclosure": {}}},
    ).json()


def test_ai_change_is_validated_and_only_applied_on_acceptance(authed, provider, made) -> None:
    slot = PlanFeature(
        name="Vent",
        kind="opening",
        body="case",
        operation="subtract",
        shape="box",
        position=[0, 10, 20],
        rotation=[0, 0, 0],
        size=[10, 4, 6],
        opening_kind="vent",
        component=None,
        face_point=None,
        face_normal=None,
        distance=None,
        inset=None,
    )
    provider.script(enclosure_plan(width_mm=20.0, front_slope_deg=10.0, add_features=[slot]))
    url = f"/api/v1/projects/{made['id']}"
    proposal = authed.post(
        f"{url}/assistant/proposals", json={"message": "smaller", "tab": "model"}
    ).json()
    assert proposal["status"] == "pending"
    assert proposal["proposed_enclosure"]["width_mm"] == 20.0
    assert proposal["proposed_enclosure"]["features"][0]["name"] == "Vent"
    assert "resolved_enclosure" in provider.calls[0]["user"]
    assert any(c["code"] == "too_small" for c in proposal["model_report"]["checks"])
    assert authed.get(url).json()["spec"]["enclosure"]["width_mm"] is None
    authed.post(f"{url}/assistant/proposals/{proposal['id']}/apply", json={})
    assert authed.get(url).json()["spec"]["enclosure"]["front_slope_deg"] == 10.0


def test_model_revisions_compare_and_restore(authed, made) -> None:
    url = f"/api/v1/projects/{made['id']}"
    first = made["revision"]
    spec = {**made["spec"], "enclosure": {**made["spec"]["enclosure"], "width_mm": 90.0}}
    changed = authed.patch(url, json={"expected_revision": first, "spec": spec}).json()
    second = changed["revision"]
    assert [r["revision"] for r in authed.get(f"{url}/model/revisions").json()][0] == second
    comparison = authed.get(
        f"{url}/model/compare", params={"first": first, "second": second}
    ).json()
    assert comparison["changes"] == ["width: auto → 90.0"]
    authed.post(f"{url}/model/save", json={"note": "Before printing"})
    assert authed.get(f"{url}/model/revisions").json()[0]["note"] == "Before printing"
    restored = authed.post(
        f"{url}/model/revisions/{first}/restore", json={"expected_revision": second}
    ).json()
    assert restored["spec"]["enclosure"]["width_mm"] is None
    assert restored["revision"] == second + 1


def test_validation_reports_the_model(authed, made) -> None:
    url = f"/api/v1/projects/{made['id']}"
    body = authed.post(f"{url}/validate", json=made["spec"]).json()
    assert body["model"]["placements"][0]["key"] == "board:0"
