"""A generic resistor and an adjustable power source: values the person sets, and the alerts."""

from typing import Any

import pytest
from sqlalchemy.orm import Session

from app.circuit.services.circuit_generator import generate_circuit
from app.circuit.services.circuit_validator import validate_circuit
from app.circuit.services.schematic_generator import pin_assignments
from app.schemas.project_spec import ProjectSpec
from app.services.hardware.compatibility import PartFacts, load_catalogue_facts, with_value

UNO = "arduino-uno-r3"
ESP32 = "esp32-devkitc-v4-wroom-32e"
LED = "kingbright-wp7113srd-d"
RESISTOR = "generic-resistor"
SUPPLY = "generic-adjustable-supply"


@pytest.fixture
def facts(db: Session) -> dict[str, PartFacts]:
    return load_catalogue_facts(db)


def end(instance: str, pin: str) -> dict[str, Any]:
    return {"instance_id": instance, "pin": pin, "unit": 0}


def link(a: tuple[str, str], b: tuple[str, str]) -> dict[str, Any]:
    return {"source": end(*a), "target": end(*b)}


def make(
    board: str, parts: list[tuple[str, str, float | None]], wires: list[dict[str, Any]]
) -> ProjectSpec:
    components = []
    for instance, slug, value in parts:
        item: dict[str, Any] = {"instance_id": instance, "slug": slug, "quantity": 1}
        if value is not None:
            item["value"] = value
        components.append(item)
    return ProjectSpec.model_validate(
        {"board": {"slug": board}, "components": components, "connections": wires}
    )


def messages(report: Any, severity: str) -> list[str]:
    return [c.message for c in report.checks if c.severity == severity]


def test_the_catalogue_has_both_parts_with_a_settable_value(facts: dict[str, PartFacts]) -> None:
    resistor = facts[RESISTOR]
    key, low, high, default = resistor.settable()  # type: ignore[misc]
    assert (key, int(low), int(high), int(default)) == ("resistance", 1, 10_000_000, 220)
    supply = facts[SUPPLY]
    assert supply.settable()[0] == "vout"  # type: ignore[index]


def test_a_value_replaces_the_default(facts: dict[str, PartFacts]) -> None:
    assert int(with_value(facts[RESISTOR], 470).low("resistance")) == 470  # type: ignore[arg-type]
    assert int(with_value(facts[RESISTOR], None).low("resistance")) == 220  # type: ignore[arg-type]
    assert float(with_value(facts[SUPPLY], 12).low("vout")) == 12  # type: ignore[arg-type]


def wired_supply(volts: float | None, board: str = UNO, pin: str = "VIN") -> ProjectSpec:
    return make(
        board,
        [("s", SUPPLY, volts)],
        [link(("s", "+"), ("board", pin)), link(("s", "-"), ("board", "GND"))],
    )


def test_a_supply_inside_the_boards_vin_range_passes(facts: dict[str, PartFacts]) -> None:
    report = validate_circuit(wired_supply(9), facts)
    assert not messages(report, "error")
    assert any("stays within" in m for m in messages(report, "ok"))


@pytest.mark.parametrize("volts", [3.3, 24, 48])
def test_a_supply_outside_the_boards_vin_range_alerts(
    facts: dict[str, PartFacts], volts: float
) -> None:
    report = validate_circuit(wired_supply(volts), facts)
    assert any("outside" in m for m in messages(report, "error"))


def test_the_voltage_can_be_changed_to_cure_the_alert(facts: dict[str, PartFacts]) -> None:
    assert messages(validate_circuit(wired_supply(30), facts), "error")
    assert not messages(validate_circuit(wired_supply(12), facts), "error")


def test_a_supply_value_outside_what_it_allows_is_an_error(facts: dict[str, PartFacts]) -> None:
    report = validate_circuit(wired_supply(100), facts)
    assert any("can be set from" in m for m in messages(report, "error"))


def led_circuit(board: str, ohms: float | None) -> ProjectSpec:
    return make(
        board,
        [("l", LED, None), ("r", RESISTOR, ohms)],
        [
            link(("r", "A"), ("board", "D5" if board == UNO else "IO25")),
            link(("r", "B"), ("l", "Anode")),
            link(("l", "Cathode"), ("board", "GND")),
        ],
    )


def test_a_resistor_that_keeps_the_led_current_in_range_passes(
    facts: dict[str, PartFacts],
) -> None:
    report = validate_circuit(led_circuit(ESP32, 220), facts)
    assert not messages(report, "error")
    assert any("mA through 220 ohms" in m for m in messages(report, "ok"))


def test_a_resistor_too_small_for_the_led_alerts_with_a_safe_value(
    facts: dict[str, PartFacts],
) -> None:
    report = validate_circuit(led_circuit(UNO, 10), facts)
    errors = messages(report, "error")
    assert any("above its 30 mA maximum" in m and "at least 105 ohms" in m for m in errors)


def test_a_large_resistor_warns_that_the_led_is_dim(facts: dict[str, PartFacts]) -> None:
    report = validate_circuit(led_circuit(UNO, 100_000), facts)
    assert any("very dim" in m for m in messages(report, "warning"))


def test_auto_wiring_puts_the_resistor_in_series_with_the_led(
    facts: dict[str, PartFacts],
) -> None:
    spec = make(UNO, [("l", LED, None), ("r", RESISTOR, 330)], [])
    wired, problems = generate_circuit(spec, facts)
    assert problems == []
    pairs = {
        (c.source.instance_id, c.source.pin, c.target.instance_id, c.target.pin)
        for c in wired.connections
    }
    assert ("r", "B", "l", "Anode") in pairs
    assert any(a[0] == "r" and a[1] == "A" and a[2] == "board" for a in pairs)
    # The firmware sees the pin as the LED's, whichever part is on the board pin.
    signals = {a.signal for a in pin_assignments(wired, facts)}
    assert "LED_ANODE" in signals
    assert not messages(validate_circuit(wired, facts), "error")
