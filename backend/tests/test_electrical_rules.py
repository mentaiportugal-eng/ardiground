"""The wiring stays inside each part's datasheet limits: levels, pin current, ADC, shorts, rails."""

from dataclasses import replace
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy.orm import Session

from app.circuit.services.circuit_validator import validate_circuit
from app.services.hardware.compatibility import PartFacts, PinFact, SpecFact, load_catalogue_facts
from tests.test_circuit import ESP32, HCSR, UNO, spec, wire

DHT = "aosong-am2302-dht22"
LED = "kingbright-wp7113srd-d"
OLED = "adafruit-oled-128x64-326"


@pytest.fixture
def facts(db: Session) -> dict[str, PartFacts]:
    return load_catalogue_facts(db)


def findings(report: Any, code: str) -> list[Any]:
    return [c for c in report.checks if c.code == code]


def number(value: str) -> SpecFact:
    return SpecFact(value, Decimal(value), Decimal(value))


def test_a_5v_sensor_into_a_3v3_board_is_an_error(facts) -> None:
    # HC-SR04 runs only at 5 V; its Echo output would put 5 V on an ESP32 pin (3.3 V logic).
    report = validate_circuit(
        spec(
            ESP32,
            [("s", HCSR, 1)],
            [
                wire("s", "Vcc", "5V"),
                wire("s", "GND", "GND"),
                wire("s", "Trig", "IO25"),
                wire("s", "Echo", "IO34"),
            ],
        ),
        facts,
    )
    errors = [c for c in findings(report, "signal_level") if c.severity == "error"]
    assert {c.connection for c in errors} == {2, 3}
    assert "5 V on IO34" in errors[1].message and "level shifter" in errors[1].message
    assert report.status == "errors"
    # The general "confirm signal levels" note isn't repeated on top of the precise finding.
    assert not findings(report, "logic_level")


def test_the_same_sensor_at_the_board_level_passes(facts) -> None:
    # The DHT22 accepts 3.3 to 5.5 V, so powering it from 3V3 keeps its data line at 3.3 V.
    ok = validate_circuit(
        spec(
            ESP32,
            [("t", DHT, 1)],
            [wire("t", "Red", "3V3"), wire("t", "Black", "GND"), wire("t", "Yellow", "IO25")],
        ),
        facts,
    )
    assert not [c for c in findings(ok, "signal_level") if c.severity == "error"]
    too_high = validate_circuit(
        spec(
            ESP32,
            [("t", DHT, 1)],
            [wire("t", "Red", "5V"), wire("t", "Black", "GND"), wire("t", "Yellow", "IO25")],
        ),
        facts,
    )
    assert [c.severity for c in findings(too_high, "signal_level")] == ["error"]


def test_parts_rated_for_both_levels_are_fine(facts) -> None:
    # The Adafruit OLED is rated for 3 V or 5 V logic on its own.
    report = validate_circuit(
        spec(
            UNO,
            [("d", OLED, 1)],
            [
                wire("d", "Vin", "+5V"),
                wire("d", "GND", "GND"),
                wire("d", "Data", "A4/SDA"),
                wire("d", "Clk", "A5/SCL"),
            ],
        ),
        facts,
    )
    assert not findings(report, "signal_level")


def test_a_5v_board_driving_a_3v3_only_part_is_an_error(facts) -> None:
    low_voltage = PartFacts(
        slug="test-3v3-part",
        name="3.3 V sensor",
        category="sensor",
        specs={"vcc": SpecFact("1.8 to 3.6 V", Decimal("1.8"), Decimal("3.6"))},
        pins=(PinFact("VCC", "power"), PinFact("GND", "ground"), PinFact("SIG", "digital")),
    )
    report = validate_circuit(
        spec(
            UNO,
            [("p", "test-3v3-part", 1)],
            [wire("p", "VCC", "+3V3"), wire("p", "GND", "GND"), wire("p", "SIG", "D2")],
        ),
        {**facts, "test-3v3-part": low_voltage},
    )
    [finding] = findings(report, "signal_level")
    assert finding.severity == "error" and "D2 at 5 V, above the 3.6 V" in finding.message


def test_led_current_within_the_pin_limit(facts) -> None:
    report = validate_circuit(
        spec(ESP32, [("l", LED, 1)], [wire("l", "Anode", "IO25"), wire("l", "Cathode", "GND")]),
        facts,
    )
    [finding] = findings(report, "pin_current")
    assert finding.severity == "ok" and "20 mA" in finding.message and "40 mA" in finding.message


def test_too_much_current_from_one_pin_is_an_error(facts) -> None:
    hungry = replace(
        facts[LED],
        slug="test-big-led",
        name="Big LED",
        specs={**facts[LED].specs, "current": number("60")},
    )
    report = validate_circuit(
        spec(
            ESP32,
            [("l", "test-big-led", 1)],
            [wire("l", "Anode", "IO25"), wire("l", "Cathode", "GND")],
        ),
        {**facts, "test-big-led": hungry},
    )
    [finding] = findings(report, "pin_current")
    assert finding.severity == "error" and "transistor" in finding.message


def test_unknown_pin_limit_is_reported_not_assumed(facts) -> None:
    # The Uno's per-pin limit isn't in the catalogue, so the LED's 20 mA can't be confirmed.
    report = validate_circuit(
        spec(UNO, [("l", LED, 1)], [wire("l", "Anode", "D3"), wire("l", "Cathode", "GND")]), facts
    )
    [finding] = findings(report, "pin_current")
    assert finding.severity == "unknown"


def test_a_part_pin_on_a_rail_and_ground_is_a_short(facts) -> None:
    report = validate_circuit(
        spec(
            ESP32,
            [("s", HCSR, 1)],
            [wire("s", "Vcc", "5V"), wire("s", "Vcc", "GND"), wire("s", "GND", "GND")],
        ),
        facts,
    )
    shorts = findings(report, "rail_short")
    assert shorts and all(c.severity == "error" for c in shorts)
    assert "short circuit to ground" in shorts[0].message


def test_analog_signals_need_an_adc_pin(facts) -> None:
    pot = PartFacts(
        slug="test-pot",
        name="Potentiometer",
        category="input",
        pins=(PinFact("VCC", "power"), PinFact("GND", "ground"), PinFact("Wiper", "analog")),
    )
    on_analog = validate_circuit(
        spec(
            UNO,
            [("p", "test-pot", 1)],
            [wire("p", "VCC", "+5V"), wire("p", "GND", "GND"), wire("p", "Wiper", "A0")],
        ),
        {**facts, "test-pot": pot},
    )
    assert [c.severity for c in findings(on_analog, "analog_pin")] == ["ok"]
    on_digital = validate_circuit(
        spec(
            UNO,
            [("p", "test-pot", 1)],
            [wire("p", "VCC", "+5V"), wire("p", "GND", "GND"), wire("p", "Wiper", "D2")],
        ),
        {**facts, "test-pot": pot},
    )
    [finding] = findings(on_digital, "analog_pin")
    assert finding.severity in ("error", "unknown")


def test_a_rail_limit_is_enforced_when_recorded(facts) -> None:
    board = replace(facts[ESP32], specs={**facts[ESP32].specs, "rail_5v_current": number("10")})
    report = validate_circuit(
        spec(ESP32, [("s", HCSR, 1)], [wire("s", "Vcc", "5V"), wire("s", "GND", "GND")]),
        {**facts, ESP32: board},
    )
    [finding] = findings(report, "rail_current")
    assert finding.severity == "error" and "15 mA" in finding.message and "10 mA" in finding.message
