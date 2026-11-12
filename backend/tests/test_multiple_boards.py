"""Projects with more than one board: each board has its own code, and wires may join boards."""

from typing import Any

import pytest
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.circuit.services.circuit_validator import validate_circuit
from app.circuit.services.schematic_generator import pin_assignments
from app.firmware.services.firmware_validator import pin_header_for
from app.schemas.project_spec import ProjectSpec
from app.services.hardware.compatibility import PartFacts, load_catalogue_facts

UNO = "arduino-uno-r3"
NANO = "arduino-nano"
ESP32 = "esp32-devkitc-v4-wroom-32e"
BUTTON = "omron-b3f-1000"


@pytest.fixture
def facts(db: Session) -> dict[str, PartFacts]:
    return load_catalogue_facts(db)


def end(instance_id: str, pin: str) -> dict[str, Any]:
    return {"instance_id": instance_id, "pin": pin}


def link(a: tuple[str, str], b: tuple[str, str]) -> dict[str, Any]:
    return {"source": end(*a), "target": end(*b)}


def project(
    extra: list[tuple[str, str]],
    wires: list[dict[str, Any]],
    parts: list[tuple[str, str]] = (),  # type: ignore[assignment]
    main: str = UNO,
) -> ProjectSpec:
    return ProjectSpec.model_validate(
        {
            "board": {"slug": main},
            "boards": [{"instance_id": i, "slug": s} for i, s in extra],
            "components": [{"instance_id": i, "slug": s} for i, s in parts],
            "connections": wires,
        }
    )


def checks_on(report: Any, index: int) -> list[Any]:
    return [c for c in report.checks if c.connection == index]


def test_a_one_board_project_has_no_extra_boards() -> None:
    spec = ProjectSpec.model_validate({"board": {"slug": UNO}})
    assert spec.boards == []
    assert spec.board_ids() == ["board"]


def test_extra_boards_need_their_own_ids_and_a_main_board() -> None:
    with pytest.raises(ValidationError, match="main board"):
        ProjectSpec.model_validate({"boards": [{"instance_id": "esp", "slug": ESP32}]})
    with pytest.raises(ValidationError, match="own instance_id"):
        project([("board", ESP32)], [])
    with pytest.raises(ValidationError, match="share an instance_id"):
        project([("b", ESP32)], [], parts=[("b", BUTTON)])
    with pytest.raises(ValidationError, match="unknown instance"):
        project([], [link(("board", "D2"), ("esp", "IO4"))])


def test_each_board_keeps_its_own_code() -> None:
    spec = ProjectSpec.model_validate(
        {
            "board": {"slug": UNO},
            "firmware": {"files": [{"path": "main.ino", "content": "// uno"}]},
            "boards": [
                {
                    "instance_id": "esp",
                    "slug": ESP32,
                    "firmware": {"files": [{"path": "main.ino", "content": "// esp"}]},
                }
            ],
        }
    )
    assert spec.firmware_of("board").files[0].content == "// uno"  # type: ignore[union-attr]
    assert spec.firmware_of("esp").files[0].content == "// esp"  # type: ignore[union-attr]
    changed = spec.with_firmware("esp", spec.firmware.model_copy(update={"files": []}))
    assert changed.firmware_of("esp").files == []  # type: ignore[union-attr]
    assert changed.firmware.files[0].content == "// uno"


def test_wires_between_two_5v_boards_pass(facts) -> None:
    report = validate_circuit(
        project(
            [("nano", NANO)],
            [link(("board", "GND"), ("nano", "GND")), link(("board", "D2"), ("nano", "D3"))],
        ),
        facts,
    )
    assert {c.severity for c in checks_on(report, 0)} == {"ok"}
    assert {c.severity for c in checks_on(report, 1)} == {"ok"}
    assert report.status != "errors"


def test_a_5v_signal_into_a_3v3_board_needs_a_level_shifter(facts) -> None:
    report = validate_circuit(
        project([("esp", ESP32)], [link(("board", "D1"), ("esp", "RX"))]), facts
    )
    [check] = checks_on(report, 0)
    assert check.severity == "error"
    assert check.code == "signal_level"
    assert "level shifter" in check.message


def test_board_supply_mistakes_are_caught(facts) -> None:
    report = validate_circuit(
        project(
            [("esp", ESP32)],
            [
                link(("board", "+5V"), ("esp", "3V3")),
                link(("board", "GND"), ("esp", "IO4")),
                link(("board", "+5V"), ("esp", "IO5")),
            ],
        ),
        facts,
    )
    assert "5 V and a 3.3 V supply" in checks_on(report, 0)[0].message
    assert checks_on(report, 1)[0].severity == "error"
    assert "supply pin to a signal" in checks_on(report, 2)[0].message


def test_parts_are_checked_against_the_board_they_are_wired_to(facts) -> None:
    # The same button pin names on each board: IO25 exists only on the ESP32, D2 only on the Uno.
    report = validate_circuit(
        project(
            [("esp", ESP32)],
            [
                link(("a", "Signal"), ("board", "D2")),
                link(("a", "Common"), ("board", "GND")),
                link(("b", "Signal"), ("esp", "IO25")),
                link(("b", "Common"), ("esp", "GND")),
            ],
            parts=[("a", BUTTON), ("b", BUTTON)],
        ),
        facts,
    )
    assert report.status != "errors"
    assert not [c for c in report.checks if c.severity == "error"]


def test_a_pin_used_by_a_part_and_another_board_conflicts(facts) -> None:
    report = validate_circuit(
        project(
            [("nano", NANO)],
            [link(("a", "Signal"), ("board", "D2")), link(("board", "D2"), ("nano", "D3"))],
            parts=[("a", BUTTON)],
        ),
        facts,
    )
    assert any(c.group == "gpio" and c.severity == "error" for c in report.checks)


def test_each_board_gets_its_own_pin_names(facts) -> None:
    spec = project(
        [("esp", ESP32)],
        [
            link(("a", "Signal"), ("board", "D2")),
            link(("b", "Signal"), ("esp", "IO25")),
            link(("board", "D1"), ("esp", "RX")),
            link(("board", "GND"), ("esp", "GND")),
        ],
        parts=[("a", BUTTON), ("b", BUTTON)],
    )
    main = {a.signal: a.board_pin for a in pin_assignments(spec, facts)}
    esp = {a.signal: a.board_pin for a in pin_assignments(spec, facts, "esp")}
    assert main == {"BUTTON_1_SIGNAL": "D2", "ESP32_RX": "D1"}
    assert esp == {"BUTTON_2_SIGNAL": "IO25", "UNO_D1": "RX"}
    assert "const uint8_t ESP32_RX = 1;" in pin_header_for(spec, facts)
    report = validate_circuit(spec, facts)
    assert [b.instance_id for b in report.boards] == ["esp"]
    assert {a.signal for a in report.boards[0].pin_assignments} == set(esp)


def test_a_label_names_the_board(facts) -> None:
    spec = ProjectSpec.model_validate(
        {
            "board": {"slug": UNO},
            "boards": [{"instance_id": "esp", "slug": ESP32, "label": "Remote"}],
            "connections": [link(("board", "D1"), ("esp", "RX"))],
        }
    )
    assert [a.signal for a in pin_assignments(spec, facts)] == ["REMOTE_RX"]


def test_a_supply_output_must_not_drive_a_board_pin(facts) -> None:
    # The Hi-Link converter's +Vo is 24 V: never on a GPIO pin, and not to ground.
    spec = project(
        [],
        [link(("dcdc", "+Vo"), ("board", "D2")), link(("dcdc", "+Vo"), ("board", "GND"))],
        parts=[("dcdc", "hi-link-b0524s-1wr3")],
    )
    report = validate_circuit(spec, facts)
    assert checks_on(report, 0)[0].severity == "error"
    assert "shorts it" in checks_on(report, 1)[0].message
    powered = validate_circuit(
        project(
            [], [link(("dcdc", "+Vin"), ("board", "+5V"))], parts=[("dcdc", "hi-link-b0524s-1wr3")]
        ),
        facts,
    )
    assert checks_on(powered, 0)[0].severity == "ok"


def test_regenerating_the_circuit_keeps_the_other_boards_wiring(facts) -> None:
    from app.circuit.services.circuit_generator import generate_circuit

    spec = project(
        [("esp", ESP32)],
        [link(("b", "Signal"), ("esp", "IO25")), link(("board", "GND"), ("esp", "GND"))],
        parts=[("a", BUTTON), ("b", BUTTON)],
    )
    wired, _ = generate_circuit(spec, facts)
    assert [b.instance_id for b in wired.boards] == ["esp"]
    kept = [c for c in wired.connections if "esp" in (c.source.instance_id, c.target.instance_id)]
    assert len(kept) == 2
    # The main board's part was wired; the ESP32's button wasn't moved to the main board.
    on_main = {
        e.instance_id
        for c in wired.connections
        if "board" in (c.source.instance_id, c.target.instance_id)
        for e in (c.source, c.target)
    }
    assert "a" in on_main and "b" not in on_main


NODEMCU = "mauser-096-6784-nodemcu-v3"


def test_the_nodemcu_numbers_its_pins_like_the_esp8266_core() -> None:
    from app.circuit.board_profiles import arduino_pin

    assert [arduino_pin(NODEMCU, p) for p in ("D0", "D1", "D2", "D4", "D8", "TX", "A0")] == [
        "16",
        "5",
        "4",
        "2",
        "15",
        "1",
        "17",
    ]
    assert arduino_pin(NODEMCU, "SK") is None


def test_a_pin_nobody_documents_is_not_checked_as_fine(facts) -> None:
    spec = project(
        [], [link(("b", "Signal"), ("board", "VU"))], parts=[("b", BUTTON)], main=NODEMCU
    )
    [check] = checks_on(validate_circuit(spec, facts), 0)
    assert check.severity == "unknown"
    assert "Nothing documents" in check.message


def test_a_board_whose_core_is_not_installed_says_so() -> None:
    from app.firmware.services.arduino_compiler import prepare_build
    from app.schemas.project_spec import SourceFile

    result = prepare_build(
        NODEMCU, [SourceFile(path="main.ino", content="void setup(){}")], "x" * 64
    )
    assert not isinstance(result, tuple)
    assert result.status == "unavailable"
    assert "esp8266:esp8266" in result.message
