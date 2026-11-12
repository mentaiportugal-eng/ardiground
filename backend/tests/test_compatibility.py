from decimal import Decimal

import pytest
from sqlalchemy.orm import Session

from app.services.hardware.compatibility import (
    PartFacts,
    PinFact,
    SelectedPart,
    SpecFact,
    boards_meeting,
    load_catalogue_facts,
    validate_selection,
)

ESP32 = "esp32-devkitc-v4-wroom-32e"
UNO = "arduino-uno-r3"
TFT = "adafruit-tft-18-358"
OLED = "adafruit-oled-128x64-326"
BUTTON = "omron-b3f-1000"
BUZZER = "tdk-ps1240-buzzer"
LED = "kingbright-wp7113srd-d"


@pytest.fixture
def facts(db: Session) -> dict[str, PartFacts]:
    return load_catalogue_facts(db)


def run(facts: dict[str, PartFacts], board: str, items: dict[str, int], caps: tuple = ()):
    return validate_selection(
        facts[board], [SelectedPart(facts[s], q) for s, q in items.items()], caps
    )


def codes(report) -> set[str]:
    return {c.code for c in report.checks}


def spec(low: str, high: str | None = None) -> SpecFact:
    return SpecFact(low, Decimal(low), Decimal(high or low))


def test_pomodoro_selection_passes_with_honest_notes(facts) -> None:
    report = run(facts, ESP32, {TFT: 1, BUTTON: 2, BUZZER: 1})
    assert report.status == "compatible_with_notes"
    assert not report.errors()
    # 5 TFT signal lines (SCLK, MOSI, CS, D/C, RST) + 2 buttons + 1 buzzer.
    assert (report.gpio_used, report.gpio_available) == (8, 22)
    # Rail limits and simulator support aren't known, so neither is claimed as passing.
    severity = {c.code: c.severity for c in report.checks}
    assert severity["power_budget"] == "unknown"
    assert severity["simulation"] == "unknown"


def test_missing_wifi_is_an_error(facts) -> None:
    report = run(facts, UNO, {BUTTON: 1}, ("wifi",))
    assert report.status == "incompatible"
    assert "capability_missing" in codes(report)


def test_too_many_pins_is_an_error(facts) -> None:
    report = run(facts, UNO, {BUTTON: 15})
    assert "gpio_exceeded" in codes(report)
    assert report.status_of(UNO) == "error"


def test_shared_bus_pins_are_counted_once(facts) -> None:
    report = run(facts, ESP32, {OLED: 2})
    assert report.gpio_used == 2


def test_third_oled_runs_out_of_i2c_addresses(facts) -> None:
    report = run(facts, ESP32, {OLED: 3})
    assert "i2c_address_conflict" in codes(report)
    assert report.status_of(OLED) == "error"


def test_five_volt_sensor_on_3v3_board_warns_about_levels(facts) -> None:
    report = run(facts, ESP32, {"hc-sr04": 1})
    assert "logic_level" in codes(report)
    assert report.status == "compatible_with_notes"
    assert report.status_of("hc-sr04") == "warning"


def test_level_shifting_module_needs_no_warning(facts) -> None:
    report = run(facts, UNO, {TFT: 1})
    assert "logic_level" not in codes(report)


def test_led_requires_series_resistor_with_calculated_minimum(facts) -> None:
    report = run(facts, UNO, {LED: 1})
    message = next(c.message for c in report.checks if c.code == "series_resistor")
    # (5 V - 1.85 V) / 20 mA = 157.5 ohms.
    assert "157 ohms" in message


def test_bare_ic_is_rejected(facts) -> None:
    report = run(facts, ESP32, {"solomon-ssd1306": 1})
    assert "not_buildable" in codes(report)


def test_board_cannot_be_a_component(facts) -> None:
    assert "second_board" in codes(run(facts, ESP32, {UNO: 1}))


def test_component_cannot_be_the_board(facts) -> None:
    assert "not_a_board" in codes(run(facts, BUTTON, {}))


def test_supply_outside_every_rail_is_an_error(facts) -> None:
    motor = PartFacts(slug="m", name="Motor", category="actuator", specs={"vcc": spec("9", "12")})
    report = validate_selection(facts[UNO], [SelectedPart(motor, 1)])
    assert "supply_mismatch" in codes(report)


def test_passive_part_rating_is_checked_against_logic_level(facts) -> None:
    part = PartFacts(
        slug="p", name="Part", category="input", specs={"rating_voltage": spec("12", "24")}
    )
    assert "rating_mismatch" in codes(validate_selection(facts[UNO], [SelectedPart(part, 1)]))


def test_missing_pin_data_is_reported_not_assumed(facts) -> None:
    part = PartFacts(slug="p", name="Part", category="sensor")
    report = validate_selection(facts[UNO], [SelectedPart(part, 1)])
    assert "pins_unknown" in codes(report)
    assert report.status_of("p") == "unknown"


def test_optional_pins_are_not_counted(facts) -> None:
    part = PartFacts(
        slug="p",
        name="Part",
        category="sensor",
        pins=(PinFact("A", "digital"), PinFact("B", "digital", optional=True)),
    )
    assert validate_selection(facts[UNO], [SelectedPart(part, 1)]).gpio_used == 1


def test_board_shortlist_filters_on_capabilities(facts) -> None:
    wifi = {b.slug for b in boards_meeting(facts.values(), ["wifi"])}
    assert wifi == {ESP32, "mauser-096-6784-nodemcu-v3"}
    assert len(boards_meeting(facts.values(), [])) == 6


def test_every_board_declares_rails_and_a_signal_pin_count(facts) -> None:
    for board in boards_meeting(facts.values(), []):
        # Every board documents at least one supply rail; a rail nothing documents stays out.
        assert board.has("rail_5v") or board.has("rail_3v3"), board.slug
        assert board.low("digital_io", "gpio") is not None, board.slug
        assert board.low("logic_voltage") is not None, board.slug
