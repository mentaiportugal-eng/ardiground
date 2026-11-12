from typing import Any

import pytest
from sqlalchemy.orm import Session

from app.circuit.footprints import footprint_for
from app.circuit.services.circuit_validator import validate_circuit
from app.schemas.project_spec import ProjectSpec
from app.services.hardware.compatibility import PartFacts, load_catalogue_facts
from app.services.hardware.seed import CATALOGUE
from app.services.hardware.seed_board_pins import BOARD_PINS
from app.services.hardware.seed_electrical import ADDITIONAL_ITEMS

ESP32 = "esp32-devkitc-v4-wroom-32e"
UNO = "arduino-uno-r3"
BUTTON = "omron-b3f-1000"
OLED = "adafruit-oled-128x64-326"
HCSR = "hc-sr04"


@pytest.fixture
def facts(db: Session) -> dict[str, PartFacts]:
    return load_catalogue_facts(db)


def wire(part: str, pin: str, board_pin: str, unit: int = 0) -> dict[str, Any]:
    return {
        "source": {"instance_id": part, "pin": pin, "unit": unit},
        "target": {"instance_id": "board", "pin": board_pin},
    }


def spec(board: str, parts: list[tuple[str, str, int]], wires: list[dict[str, Any]]) -> ProjectSpec:
    return ProjectSpec.model_validate(
        {
            "board": {"slug": board},
            "components": [{"instance_id": i, "slug": s, "quantity": q} for i, s, q in parts],
            "connections": wires,
        }
    )


def severities(report: Any, group: str) -> set[str]:
    return {c.severity for c in report.checks if c.group == group}


def test_board_pins_cite_a_declared_source() -> None:
    sources = {item.slug: item.sources for item in [*CATALOGUE, *ADDITIONAL_ITEMS]}
    for slug, pins in BOARD_PINS.items():
        assert len({name for name, *_ in pins}) == len(pins), slug
        for name, _, source, kind in pins:
            assert source in sources[slug], f"{slug}:{name}"
            assert len(kind) <= 16


def test_a_fully_wired_button_passes(facts) -> None:
    report = validate_circuit(
        spec(ESP32, [("b", BUTTON, 1)], [wire("b", "Signal", "IO25"), wire("b", "Common", "GND")]),
        facts,
    )
    assert report.status != "errors"
    assert severities(report, "ground") == {"ok"}
    assert severities(report, "missing") == {"ok"}


def test_each_unit_needs_its_own_wiring(facts) -> None:
    report = validate_circuit(
        spec(ESP32, [("b", BUTTON, 2)], [wire("b", "Signal", "IO25"), wire("b", "Common", "GND")]),
        facts,
    )
    assert any("#2: Signal is not connected" in c.message for c in report.checks)
    assert any("#2: Common is not connected" in c.message for c in report.checks)


def test_two_signals_on_one_pin_conflict(facts) -> None:
    report = validate_circuit(
        spec(
            ESP32,
            [("a", BUTTON, 1), ("b", BUTTON, 1)],
            [wire("a", "Signal", "IO25"), wire("b", "Signal", "IO25")],
        ),
        facts,
    )
    assert report.status == "errors"
    assert "error" in severities(report, "gpio")


def test_shared_bus_pins_do_not_conflict(facts) -> None:
    report = validate_circuit(
        spec(
            UNO,
            [("a", OLED, 1), ("b", OLED, 1)],
            [wire("a", "Data", "A4/SDA"), wire("b", "Data", "A4/SDA")],
        ),
        facts,
    )
    assert "error" not in severities(report, "gpio")


def test_wrong_supply_voltage_is_an_error(facts) -> None:
    report = validate_circuit(spec(ESP32, [("s", HCSR, 1)], [wire("s", "Vcc", "3V3")]), facts)
    assert "error" in severities(report, "voltage")


def test_ground_pin_on_a_signal_pin_is_an_error(facts) -> None:
    report = validate_circuit(spec(ESP32, [("b", BUTTON, 1)], [wire("b", "Common", "IO25")]), facts)
    assert "error" in severities(report, "ground")


def test_signal_on_a_power_pin_is_an_error(facts) -> None:
    report = validate_circuit(spec(ESP32, [("b", BUTTON, 1)], [wire("b", "Signal", "5V")]), facts)
    assert "error" in severities(report, "pins")


def test_flash_pin_warns(facts) -> None:
    report = validate_circuit(spec(ESP32, [("b", BUTTON, 1)], [wire("b", "Signal", "CLK")]), facts)
    assert "warning" in severities(report, "gpio")


def test_the_cores_default_bus_pin_passes(facts) -> None:
    report = validate_circuit(spec(ESP32, [("o", OLED, 1)], [wire("o", "Data", "IO21")]), facts)
    assert severities(report, "pins") == {"ok"}


def test_a_non_default_bus_pin_warns(facts) -> None:
    report = validate_circuit(spec(ESP32, [("o", OLED, 1)], [wire("o", "Data", "IO25")]), facts)
    assert "warning" in severities(report, "pins")


def test_a_strapping_pin_warns(facts) -> None:
    report = validate_circuit(spec(ESP32, [("b", BUTTON, 1)], [wire("b", "Signal", "IO2")]), facts)
    assert "warning" in severities(report, "gpio")


def test_unknown_pin_is_an_error(facts) -> None:
    report = validate_circuit(spec(ESP32, [("b", BUTTON, 1)], [wire("b", "Signal", "IO99")]), facts)
    assert any("no pin named IO99" in c.message for c in report.checks)


def test_no_board_is_reported(facts) -> None:
    assert validate_circuit(ProjectSpec(), facts).status == "no_board"


def test_every_catalogue_pin_has_a_footprint_position(facts) -> None:
    for part in facts.values():
        footprint = footprint_for(part.slug, part.category, [p.name for p in part.pins])
        placed = {pin.name for pin in footprint.pins}
        assert {p.name for p in part.pins} == placed, part.slug
        for pin in footprint.pins:
            assert 0 <= pin.x <= footprint.width, f"{part.slug}:{pin.name}"
            assert 0 <= pin.y <= footprint.height, f"{part.slug}:{pin.name}"
        spots = [(pin.x, pin.y) for pin in footprint.pins]
        assert len(spots) == len(set(spots)), f"{part.slug} has two pins in one place"


def test_a_repeated_header_pin_is_not_a_second_edit_target(facts) -> None:
    esp32 = facts[ESP32]
    footprint = footprint_for(ESP32, "board", [p.name for p in esp32.pins])
    grounds = [pin for pin in footprint.pins if pin.name == "GND"]
    assert len(grounds) == 3
    assert [pin.primary for pin in grounds] == [True, False, False]
