"""Batteries in projects: the catalogue entries, wiring to a board, and the charger/boost chain."""

from typing import Any

import pytest
from sqlalchemy.orm import Session

from app.circuit.services.circuit_generator import generate_circuit
from app.circuit.services.circuit_validator import validate_circuit
from app.schemas.project_spec import ProjectSpec
from app.services.hardware.compatibility import PartFacts, load_catalogue_facts
from app.services.hardware.seed_batteries import BATTERY_ITEMS, BATTERY_PIN_KINDS

UNO = "arduino-uno-r3"
NANO = "arduino-nano"
ESP32 = "esp32-devkitc-v4-wroom-32e"
NINE_V = "energizer-522-9v"
AA4 = "adafruit-4xaa-holder-830"
LIPO = "adafruit-lipo-1200mah-258"
CELL = "samsung-inr18650-25r"
BOOST = "adafruit-powerboost-1000c"


@pytest.fixture
def facts(db: Session) -> dict[str, PartFacts]:
    return load_catalogue_facts(db)


def end(instance: str, pin: str) -> dict[str, Any]:
    return {"instance_id": instance, "pin": pin, "unit": 0}


def link(a: tuple[str, str], b: tuple[str, str]) -> dict[str, Any]:
    return {"source": end(*a), "target": end(*b)}


def make(board: str, parts: list[tuple[str, str]], wires: list[dict[str, Any]]) -> ProjectSpec:
    return ProjectSpec.model_validate(
        {
            "board": {"slug": board},
            "components": [{"instance_id": i, "slug": s, "quantity": 1} for i, s in parts],
            "connections": wires,
        }
    )


def messages(report: Any, severity: str) -> list[str]:
    return [c.message for c in report.checks if c.severity == severity]


def test_every_battery_pin_has_a_kind_and_a_source() -> None:
    for item in BATTERY_ITEMS:
        assert item.pins, item.slug
        for name, _, source in item.pins:
            assert source in item.sources, f"{item.slug}:{name}"
            assert (item.slug, name) in BATTERY_PIN_KINDS, f"{item.slug}:{name}"
        for spec in item.specs:
            assert spec.source in item.sources, f"{item.slug}:{spec.key}"


def test_the_catalogue_loads_the_batteries(facts: dict[str, PartFacts]) -> None:
    for slug in (NINE_V, AA4, LIPO, CELL, BOOST):
        assert slug in facts
        assert facts[slug].category == "power"
    assert facts[NINE_V].bounds("vout") is not None


def test_a_9v_battery_on_the_uno_vin_warns_that_it_sags_below_6v(
    facts: dict[str, PartFacts],
) -> None:
    report = validate_circuit(
        make(
            UNO,
            [("b", NINE_V)],
            [link(("b", "+"), ("board", "VIN")), link(("b", "-"), ("board", "GND"))],
        ),
        facts,
    )
    assert not messages(report, "error")
    assert any("falls to 4.8 V" in m for m in messages(report, "warning"))


def test_four_aa_cells_never_reach_the_nanos_vin_range(facts: dict[str, PartFacts]) -> None:
    report = validate_circuit(
        make(
            NANO,
            [("b", AA4)],
            [link(("b", "+"), ("board", "VIN")), link(("b", "-"), ("board", "GND"))],
        ),
        facts,
    )
    assert any("outside" in m for m in messages(report, "error"))


def test_four_aa_cells_on_the_uno_work_until_they_sag_below_6v(facts: dict[str, PartFacts]) -> None:
    wires = [link(("b", "+"), ("board", "VIN")), link(("b", "-"), ("board", "GND"))]
    report = validate_circuit(make(UNO, [("b", AA4)], wires), facts)
    assert not messages(report, "error")
    assert any("falls to 4 V" in m for m in messages(report, "warning"))


def test_a_bare_lipo_never_reaches_the_unos_vin(facts: dict[str, PartFacts]) -> None:
    report = validate_circuit(
        make(
            UNO,
            [("b", LIPO)],
            [link(("b", "+"), ("board", "VIN")), link(("b", "-"), ("board", "GND"))],
        ),
        facts,
    )
    assert any("outside" in m for m in messages(report, "error"))


def test_a_battery_cannot_feed_a_3v3_pin_above_its_range(facts: dict[str, PartFacts]) -> None:
    report = validate_circuit(
        make(
            ESP32,
            [("b", NINE_V)],
            [link(("b", "+"), ("board", "3V3")), link(("b", "-"), ("board", "GND"))],
        ),
        facts,
    )
    assert messages(report, "error")


def test_a_battery_plus_to_ground_is_a_short(facts: dict[str, PartFacts]) -> None:
    report = validate_circuit(
        make(UNO, [("b", NINE_V)], [link(("b", "+"), ("board", "GND"))]), facts
    )
    assert any("shorts it" in m for m in messages(report, "error"))


def test_a_lipo_through_the_boost_module_powers_the_uno(facts: dict[str, PartFacts]) -> None:
    wires = [
        link(("p", "BAT"), ("b", "+")),
        link(("p", "5V"), ("board", "+5V")),
        link(("p", "GND"), ("board", "GND")),
        link(("b", "-"), ("board", "GND")),
    ]
    report = validate_circuit(make(UNO, [("b", LIPO), ("p", BOOST)], wires), facts)
    assert not messages(report, "error"), messages(report, "error")
    assert any("feeds" in m for m in messages(report, "ok"))
    assert any("stays within" in m for m in messages(report, "ok"))


def test_the_boost_module_refuses_a_9v_battery(facts: dict[str, PartFacts]) -> None:
    report = validate_circuit(
        make(UNO, [("b", NINE_V), ("p", BOOST)], [link(("p", "BAT"), ("b", "+"))]), facts
    )
    assert any("outside" in m for m in messages(report, "error"))


def test_auto_wiring_chains_the_battery_into_the_boost_module(facts: dict[str, PartFacts]) -> None:
    spec = make(UNO, [("b", CELL), ("p", BOOST)], [])
    wired, problems = generate_circuit(spec, facts)
    assert problems == []
    pairs = {
        (c.source.instance_id, c.source.pin, c.target.instance_id, c.target.pin)
        for c in wired.connections
    }
    assert ("p", "BAT", "b", "+") in pairs
    assert ("p", "5V", "board", "+5V") in pairs
    # The battery's plus goes to the boost module only, never to a board pin as well.
    assert not any(c.source.instance_id == "b" and c.source.pin == "+" for c in wired.connections)
    report = validate_circuit(wired, facts)
    assert not messages(report, "error"), messages(report, "error")


def test_auto_wiring_puts_a_9v_battery_on_vin(facts: dict[str, PartFacts]) -> None:
    wired, problems = generate_circuit(make(UNO, [("b", NINE_V)], []), facts)
    assert problems == []
    assert any(
        c.source.instance_id == "b" and c.source.pin == "+" and c.target.pin == "VIN"
        for c in wired.connections
    )
