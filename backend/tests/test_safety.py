"""The safe-to-build verdict: would building this damage real hardware?"""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.circuit.services.circuit_validator import validate_circuit
from app.custom_board.checks import check_board
from app.custom_board.modules import add_module
from app.custom_board.starter import monitoring_board, starter_board
from app.safety.verdict import build_report, circuit_safety, kind_of
from app.schemas.project_spec import ProjectSpec
from app.services.hardware.compatibility import PartFacts, load_catalogue_facts

UNO = "arduino-uno-r3"
NANO = "arduino-nano"
LED = "kingbright-wp7113srd-d"
RESISTOR = "generic-resistor"
SUPPLY = "generic-adjustable-supply"
NINE_V = "energizer-522-9v"


@pytest.fixture
def facts(db: Session) -> dict[str, PartFacts]:
    return load_catalogue_facts(db)


def end(instance: str, pin: str) -> dict[str, Any]:
    return {"instance_id": instance, "pin": pin, "unit": 0}


def make(board: str, parts: list[tuple[str, str, float | None]], wires: list[tuple]) -> ProjectSpec:  # type: ignore[type-arg]
    components = []
    for instance, slug, value in parts:
        item: dict[str, Any] = {"instance_id": instance, "slug": slug, "quantity": 1}
        if value is not None:
            item["value"] = value
        components.append(item)
    return ProjectSpec.model_validate(
        {
            "board": {"slug": board},
            "components": components,
            "connections": [{"source": end(*a), "target": end(*b)} for a, b in wires],
        }
    )


def test_findings_are_sorted_by_what_they_can_do() -> None:
    assert kind_of("error", "signal_level") == "damage"
    assert kind_of("error", "supply_over") == "damage"
    assert kind_of("error", "supply_under") == "malfunction"
    assert kind_of("warning", "derating") == "wear"
    assert kind_of("unknown", "choose_part") == "unverified"
    assert kind_of("pass", "anything") is None
    assert kind_of("ok", "anything") is None


def test_the_verdict_is_the_worst_thing_found() -> None:
    clear = build_report([("pass", "module_supply", "fine", None)])
    assert clear.verdict == "clear" and clear.risks == []
    unproven = build_report([("unknown", "choose_part", "choose", "L1")])
    assert unproven.verdict == "unproven" and unproven.unverified == 1
    worse = build_report(
        [("unknown", "choose_part", "x", None), ("error", "pin_current", "too much", "LED")]
    )
    assert worse.verdict == "damage" and worse.risks[0].kind == "damage"
    assert "guarantee" in worse.limits


def test_an_led_with_too_small_a_resistor_would_damage_hardware(
    facts: dict[str, PartFacts],
) -> None:
    spec = make(
        UNO,
        [("l", LED, None), ("r", RESISTOR, 10)],
        [
            (("r", "A"), ("board", "D5")),
            (("r", "B"), ("l", "Anode")),
            (("l", "Cathode"), ("board", "GND")),
        ],
    )
    report = circuit_safety(validate_circuit(spec, facts).checks)
    assert report.verdict == "damage"
    assert any(r.code == "led_current" for r in report.risks)


def test_a_supply_above_what_the_board_takes_would_damage_it(facts: dict[str, PartFacts]) -> None:
    spec = make(
        UNO,
        [("s", SUPPLY, 30)],
        [(("s", "+"), ("board", "VIN")), (("s", "-"), ("board", "GND"))],
    )
    assert circuit_safety(validate_circuit(spec, facts).checks).verdict == "damage"


def test_a_supply_too_low_means_it_will_not_work_but_not_that_it_damages(
    facts: dict[str, PartFacts],
) -> None:
    spec = make(
        UNO,
        [("s", SUPPLY, 3.3)],
        [(("s", "+"), ("board", "VIN")), (("s", "-"), ("board", "GND"))],
    )
    assert circuit_safety(validate_circuit(spec, facts).checks).verdict == "malfunction"


def test_a_battery_that_sags_below_the_boards_minimum_is_not_proven_safe(
    facts: dict[str, PartFacts],
) -> None:
    spec = make(
        UNO,
        [("b", NINE_V, None)],
        [(("b", "+"), ("board", "VIN")), (("b", "-"), ("board", "GND"))],
    )
    report = circuit_safety(validate_circuit(spec, facts).checks)
    assert report.verdict == "unproven" and report.wear >= 1 and report.damage == 0


def test_a_board_with_a_5v_sensor_on_a_3v3_controller_would_damage_a_pin(
    facts: dict[str, PartFacts],
) -> None:
    board = add_module(monitoring_board(), "hc-sr04", "M1", facts).board
    from app.custom_board.modules import circuit_findings

    findings = [*check_board(board).findings, *circuit_findings(board, facts)]
    from app.custom_board.checks import safety_of

    report = safety_of(findings)
    assert report.verdict == "damage"
    assert any(r.code == "module_signal_level" and r.where == "M1" for r in report.risks)


def test_a_plain_board_is_unproven_until_its_parts_are_chosen() -> None:
    result = check_board(starter_board())
    assert result.safety is not None
    assert result.safety.verdict == "unproven" and result.safety.unverified > 0


def test_the_api_returns_the_verdict(authed: TestClient) -> None:
    board = starter_board().model_dump(mode="json")
    body = authed.post("/api/v1/custom-board/check", json=board).json()
    assert body["safety"]["verdict"] in ("unproven", "clear")
    project = authed.post("/api/v1/projects", json={"name": "Safety"}).json()
    spec = project["spec"]
    spec["board"] = {"slug": UNO}
    checked = authed.post(f"/api/v1/projects/{project['id']}/validate", json=spec).json()
    assert checked["safety"]["verdict"] in ("unproven", "clear", "malfunction", "damage")
