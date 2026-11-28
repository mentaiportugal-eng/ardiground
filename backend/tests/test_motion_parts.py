"""Motors, the motor driver and the Bluetooth module: catalogue entries and how they wire up."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.circuit.services.circuit_validator import validate_circuit
from app.schemas.project_spec import ProjectSpec
from app.services.hardware.compatibility import PartFacts, load_catalogue_facts
from app.services.hardware.seed_motion import (
    ADAFRUIT_DRV8833,
    ADAFRUIT_TT_MOTOR,
    HC05,
    MOTION_ITEMS,
    MOTION_PIN_KINDS,
)

UNO = "arduino-uno-r3"
AA4 = "adafruit-4xaa-holder-830"


@pytest.fixture
def facts(db: Session) -> dict[str, PartFacts]:
    return load_catalogue_facts(db)


def end(instance: str, pin: str, unit: int = 0) -> dict[str, Any]:
    return {"instance_id": instance, "pin": pin, "unit": unit}


def link(a: tuple[str, str], b: tuple[str, str]) -> dict[str, Any]:
    return {"source": end(*a), "target": end(*b)}


def make(parts: list[tuple[str, str]], wires: list[dict[str, Any]]) -> ProjectSpec:
    return ProjectSpec.model_validate(
        {
            "board": {"slug": UNO},
            "components": [{"instance_id": i, "slug": s, "quantity": 1} for i, s in parts],
            "connections": wires,
        }
    )


def messages(report: Any, severity: str) -> list[str]:
    return [c.message for c in report.checks if c.severity == severity]


def test_every_pin_and_value_has_a_source_and_a_kind() -> None:
    for item in MOTION_ITEMS:
        assert item.pins, item.slug
        for name, _, source in item.pins:
            assert source in item.sources, f"{item.slug}:{name}"
            assert (item.slug, name) in MOTION_PIN_KINDS, f"{item.slug}:{name}"
        for spec in item.specs:
            assert spec.source in item.sources, f"{item.slug}:{spec.key}"


def test_the_parts_can_be_wired(authed: TestClient) -> None:
    for slug in (ADAFRUIT_TT_MOTOR, ADAFRUIT_DRV8833, HC05):
        detail = authed.get(f"/api/v1/hardware/{slug}").json()
        assert detail["engineering_ready"] is True, slug
        assert detail["pins"], slug


def test_a_motor_on_the_driver_is_checked_against_its_current(
    facts: dict[str, PartFacts],
) -> None:
    report = validate_circuit(
        make(
            [("m", ADAFRUIT_TT_MOTOR), ("d", ADAFRUIT_DRV8833), ("b", AA4)],
            [
                link(("m", "M+"), ("d", "AOUT1")),
                link(("m", "M-"), ("d", "AOUT2")),
                link(("b", "+"), ("d", "Vmotor")),
                link(("b", "-"), ("board", "GND")),
                link(("d", "GND"), ("board", "GND")),
                link(("d", "AIN1"), ("board", "D5")),
                link(("d", "AIN2"), ("board", "D6")),
                link(("d", "SLP"), ("board", "D7")),
            ],
        ),
        facts,
    )
    # The motor stalls at 1.1 to 1.5 A, past the board's 1 A per motor: started gently.
    assert any("stalls" in m and "1 A" in m for m in messages(report, "warning"))
    # Four AA cells (4 to 6 V) are inside the driver's 2.7 to 10.8 V.
    assert not [m for m in messages(report, "error") if "Vmotor" in m]


def test_a_motor_cannot_go_straight_to_a_board_pin(facts: dict[str, PartFacts]) -> None:
    report = validate_circuit(
        make([("m", ADAFRUIT_TT_MOTOR)], [link(("m", "M+"), ("board", "D5"))]),
        facts,
    )
    assert any("can't drive a motor" in m for m in messages(report, "error"))


def test_the_bluetooth_module_runs_from_5v(facts: dict[str, PartFacts]) -> None:
    report = validate_circuit(
        make(
            [("bt", HC05)],
            [
                link(("bt", "VCC"), ("board", "+5V")),
                link(("bt", "GND"), ("board", "GND")),
                link(("bt", "TXD"), ("board", "D0")),
                link(("bt", "RXD"), ("board", "D1")),
            ],
        ),
        facts,
    )
    assert not [m for m in messages(report, "error") if "HC-05" in m]
