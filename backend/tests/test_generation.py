from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from sqlalchemy.orm import Session

from app.circuit.board_profiles import arduino_pin
from app.circuit.services.circuit_generator import complete_wiring, generate_circuit
from app.circuit.services.circuit_validator import validate_circuit
from app.circuit.services.pin_allocator import allocate
from app.circuit.services.schematic_generator import build_nets, pin_assignments
from app.firmware.services import arduino_compiler
from app.firmware.services.firmware_validator import (
    PIN_HEADER,
    pin_header_for,
    sync_pin_header,
    validate_firmware,
)
from app.project.services.project_consistency_validator import validate_project
from app.schemas.project_spec import ProjectSpec, SourceFile
from app.services.hardware.compatibility import PartFacts, load_catalogue_facts

ESP32 = "esp32-devkitc-v4-wroom-32e"
UNO = "arduino-uno-r3"
BUTTON = "omron-b3f-1000"
BUZZER = "tdk-ps1240-buzzer"
OLED = "adafruit-oled-128x64-326"
TFT = "adafruit-tft-18-358"
LED = "kingbright-wp7113srd-d"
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


POMODORO = (("oled", OLED, 1), ("btn", BUTTON, 3), ("buzz", BUZZER, 1))


def board_pin(spec: ProjectSpec, instance: str, pin: str, unit: int = 0) -> str:
    return next(
        c.target.pin
        for c in spec.connections
        if (c.source.instance_id, c.source.pin, c.source.unit) == (instance, pin, unit)
    )


def test_a_generated_circuit_connects_every_required_pin(facts) -> None:
    wired, problems = generate_circuit(project(ESP32, *POMODORO), facts)
    assert problems == []
    report = validate_circuit(wired, facts)
    assert report.status != "errors"
    assert {c.severity for c in report.checks if c.group in ("missing", "ground")} == {"ok"}
    # 4 OLED pins + 2 per button unit + 2 for the buzzer.
    assert len(wired.connections) == 4 + 6 + 2


def test_buses_use_the_arduino_core_defaults(facts) -> None:
    wired, _ = generate_circuit(project(ESP32, ("oled", OLED, 1)), facts)
    assert board_pin(wired, "oled", "Data") == "IO21"
    assert board_pin(wired, "oled", "Clk") == "IO22"
    uno, _ = generate_circuit(project(UNO, ("oled", OLED, 1)), facts)
    assert board_pin(uno, "oled", "Data") == "A4/SDA"


def test_allocation_avoids_pins_with_side_effects(facts) -> None:
    wired, _ = generate_circuit(project(ESP32, ("btn", BUTTON, 4)), facts)
    used = {c.target.pin for c in wired.connections} - {"GND"}
    assert not used & {"IO0", "IO2", "IO5", "IO12", "IO15", "TX", "RX", "D0", "CLK", "VP", "IO34"}


def test_uart_pins_are_left_free_on_an_uno(facts) -> None:
    wired, _ = generate_circuit(project(UNO, ("btn", BUTTON, 6)), facts)
    assert not {c.target.pin for c in wired.connections} & {"D0", "D1"}


def test_allocation_is_deterministic(facts) -> None:
    one, _ = generate_circuit(project(ESP32, *POMODORO), facts)
    two, _ = generate_circuit(project(ESP32, *POMODORO), facts)
    assert one.model_dump() == two.model_dump()


def test_running_out_of_pins_is_reported(facts) -> None:
    allocation = allocate(project(UNO, ("btn", BUTTON, 40)), facts)
    assert any("No free pin" in p for p in allocation.problems)


def test_supply_uses_a_rail_the_part_accepts(facts) -> None:
    wired, _ = generate_circuit(project(ESP32, ("s", SONAR, 1)), facts)
    assert board_pin(wired, "s", "Vcc") == "5V"


def test_connections_carry_electrical_detail(facts) -> None:
    wired, _ = generate_circuit(project(ESP32, ("oled", OLED, 1), ("led", LED, 1)), facts)
    vcc = next(c for c in wired.connections if c.source.pin == "Vin")
    assert (vcc.signal_type, vcc.voltage, vcc.wire_color) == ("power", 3.3, "#d62828")
    anode = next(c for c in wired.connections if c.source.pin == "Anode")
    assert "series resistor" in anode.constraints[0]


def test_completion_keeps_existing_wires(facts) -> None:
    wired, _ = generate_circuit(project(ESP32, ("btn", BUTTON, 1)), facts)
    bigger = wired.model_copy(
        update={
            "components": [
                *wired.components,
                *project(ESP32, ("buzz", BUZZER, 1)).components,
            ]
        }
    )
    done, problems = complete_wiring(bigger, facts)
    assert problems == []
    assert done.connections[: len(wired.connections)] == wired.connections
    assert board_pin(done, "buzz", "Signal") != board_pin(done, "btn", "Signal")


def test_nets_group_shared_pins(facts) -> None:
    wired, _ = generate_circuit(project(ESP32, ("btn", BUTTON, 2)), facts)
    nets = {n.name: n for n in build_nets(wired, facts)}
    assert nets["GND"].signal_type == "ground"
    assert len(nets["GND"].members) == 3


@pytest.mark.parametrize(
    ("board", "pin", "expected"),
    [(ESP32, "IO25", "25"), (ESP32, "VP", "36"), (UNO, "A4/SDA", "A4"), (UNO, "D10/SS", "10")],
)
def test_arduino_pin_numbers(board: str, pin: str, expected: str) -> None:
    assert arduino_pin(board, pin) == expected


def with_code(spec: ProjectSpec, facts: Any, code: str) -> ProjectSpec:
    files = [
        SourceFile(path="main.ino", content=code),
        SourceFile(path=PIN_HEADER, content=pin_header_for(spec, facts)),
    ]
    return spec.model_copy(update={"firmware": spec.firmware.model_copy(update={"files": files})})


GOOD = """#include "ardiground_pins.h"
void setup() { pinMode(BUTTON_SIGNAL, INPUT_PULLUP); pinMode(BUZZER_SIGNAL, OUTPUT); }
void loop() { digitalWrite(BUZZER_SIGNAL, digitalRead(BUTTON_SIGNAL)); }
"""


@pytest.fixture
def wired(facts) -> ProjectSpec:
    spec, _ = generate_circuit(project(ESP32, ("btn", BUTTON, 1), ("buzz", BUZZER, 1)), facts)
    return spec


def codes(report: Any) -> set[str]:
    return {c.code for c in report.checks}


def test_matching_firmware_is_valid(wired, facts) -> None:
    assert validate_firmware(with_code(wired, facts, GOOD), facts).status == "valid"


def test_header_constants_match_the_wiring(wired, facts) -> None:
    header = pin_header_for(wired, facts)
    number = board_pin(wired, "btn", "Signal").removeprefix("IO")
    assert f"const uint8_t BUTTON_SIGNAL = {number};" in header
    assert "GND" not in header


def test_changing_the_circuit_invalidates_the_code(wired, facts) -> None:
    spec = with_code(wired, facts, GOOD)
    moved = spec.connections[0].model_copy(
        update={"target": spec.connections[0].target.model_copy(update={"pin": "IO4"})}
    )
    changed = spec.model_copy(update={"connections": [moved, *spec.connections[1:]]})
    assert "out_of_sync" in codes(validate_firmware(changed, facts))
    assert validate_firmware(sync_pin_header(changed, facts), facts).status == "valid"


def test_a_fixed_pin_number_is_an_error(wired, facts) -> None:
    report = validate_firmware(
        with_code(wired, facts, GOOD + "\nvoid x() { pinMode(12, OUTPUT); }"), facts
    )
    assert report.status == "error"
    assert "hard_coded_pin" in codes(report)


def test_comments_are_not_mistaken_for_code(wired, facts) -> None:
    code = GOOD + "\n// pinMode(12, OUTPUT);\n/* digitalWrite(4, HIGH); */\n"
    assert validate_firmware(with_code(wired, facts, code), facts).status == "valid"


def test_code_must_include_the_pin_header(wired, facts) -> None:
    report = validate_firmware(
        with_code(wired, facts, GOOD.replace('#include "ardiground_pins.h"', "")), facts
    )
    assert "header_unused" in codes(report)


def test_a_library_for_a_missing_part_is_an_error(wired, facts) -> None:
    report = validate_firmware(
        with_code(wired, facts, "#include <Adafruit_SSD1306.h>\n" + GOOD), facts
    )
    assert "library_without_part" in codes(report)


def test_wired_but_unused_signal_warns(wired, facts) -> None:
    code = """#include "ardiground_pins.h"
void setup() { pinMode(BUTTON_SIGNAL, INPUT_PULLUP); }
void loop() { digitalRead(BUTTON_SIGNAL); }
"""
    report = validate_firmware(with_code(wired, facts, code), facts)
    assert report.status == "warning"
    assert "unused_pin" in codes(report)


def test_missing_setup_is_an_error(wired, facts) -> None:
    report = validate_firmware(
        with_code(wired, facts, '#include "ardiground_pins.h"\nvoid loop() {}'), facts
    )
    assert "missing_entry" in codes(report)


def test_a_project_is_not_ready_without_a_build(wired, facts) -> None:
    result = validate_project(with_code(wired, facts, GOOD), facts, None, None)
    assert not result.ready
    assert "hasn't been compiled" in " ".join(result.blocking)


def test_a_passing_build_of_this_code_makes_it_ready(wired, facts) -> None:
    spec = with_code(wired, facts, GOOD)
    build = SimpleNamespace(
        source_hash=arduino_compiler.source_hash(ESP32, spec.firmware.files),
        status="passed",
        message="ok",
        size=None,
        output="",
    )
    result = validate_project(spec, facts, build, None)  # type: ignore[arg-type]
    assert result.ready, result.blocking


def test_an_unavailable_compiler_never_counts_as_ready(wired, facts) -> None:
    result = validate_project(with_code(wired, facts, GOOD), facts, None, "No toolchain.")
    assert result.build.state == "unavailable"
    assert not result.ready


def test_a_stale_build_does_not_count(wired, facts) -> None:
    build = SimpleNamespace(source_hash="old", status="passed", message="", size=None, output="")
    result = validate_project(with_code(wired, facts, GOOD), facts, build, None)  # type: ignore[arg-type]
    assert result.build.state == "none" or result.build.state == "stale"
    assert not result.ready


def test_a_resistor_needs_a_person_to_confirm(facts) -> None:
    spec, _ = generate_circuit(project(ESP32, ("led", LED, 1)), facts)
    result = validate_project(spec, facts, None, None)
    check = next(c for c in result.circuit.checks if c.needs_confirmation)
    assert result.status == "requires_confirmation"
    accepted = spec.model_copy(update={"confirmed_checks": [check.key]})
    assert validate_project(accepted, facts, None, None).status != "requires_confirmation"


def test_pin_assignments_cover_only_signals(wired, facts) -> None:
    names = {a.signal for a in pin_assignments(wired, facts)}
    assert names == {"BUTTON_SIGNAL", "BUZZER_SIGNAL"}


# Compiler behaviour, with Arduino CLI replaced. These prove the wrapper, not real compilation.
class Settings(SimpleNamespace):
    environment = "development"
    compile_sandboxed = False
    compile_timeout_seconds = 30
    arduino_cli_path: str | None = None
    compiler_url: str | None = None


GOOD_FILES = [SourceFile(path="main.ino", content="void setup() {}\nvoid loop() {}\n")]


def test_no_toolchain_is_unavailable_not_failed() -> None:
    assert arduino_compiler.compile_firmware(Settings(), ESP32, GOOD_FILES).status == "unavailable"  # type: ignore[arg-type]


def test_production_needs_declared_isolation(monkeypatch) -> None:
    monkeypatch.setattr(arduino_compiler, "_binary", lambda _: Path("arduino-cli"))
    settings = Settings(environment="production")
    assert "isolated" in (arduino_compiler.toolchain_reason(settings) or "")  # type: ignore[arg-type]
    allowed = Settings(environment="production", compile_sandboxed=True)
    assert arduino_compiler.toolchain_reason(allowed) is None  # type: ignore[arg-type]


@pytest.mark.parametrize(
    "line",
    [
        '#include "/etc/passwd"',
        '#include "../../secret.h"',
        'asm(".incbin \\"/x\\"");',
        "#include <C:/a.h>",
    ],
)
def test_builds_refuse_to_read_outside_the_sketch(monkeypatch, line: str) -> None:
    monkeypatch.setattr(arduino_compiler, "_binary", lambda _: Path("arduino-cli"))
    monkeypatch.setattr(arduino_compiler, "_core_missing", lambda *_: False)
    files = [SourceFile(path="main.ino", content=f"{line}\nvoid setup() {{}}\nvoid loop() {{}}\n")]
    result = arduino_compiler.compile_firmware(Settings(arduino_cli_path="x"), UNO, files)  # type: ignore[arg-type]
    assert result.status == "failed"
    assert "isn't allowed" in result.message


def test_compile_runs_the_cli_in_a_scratch_sketch(monkeypatch, tmp_path) -> None:
    seen: dict[str, Any] = {}

    def fake_run(command, **kwargs):  # noqa: ANN001, ANN202
        seen["command"] = command
        sketch = Path(command[-1])
        seen["files"] = sorted(p.name for p in sketch.iterdir())
        out = Path(command[command.index("--output-dir") + 1])
        out.mkdir(parents=True)
        (out / "sketch.ino.hex").write_text(":00000001FF\n")
        return SimpleNamespace(
            returncode=0, stdout="Sketch uses 924 bytes (2%) of program\n", stderr=""
        )

    monkeypatch.setattr(arduino_compiler, "_binary", lambda _: tmp_path / "arduino-cli")
    monkeypatch.setattr(arduino_compiler.subprocess, "run", fake_run)
    files = [*GOOD_FILES, SourceFile(path=PIN_HEADER, content="#pragma once\n")]
    result = arduino_compiler.compile_firmware(Settings(arduino_cli_path="x"), UNO, files)  # type: ignore[arg-type]
    assert result.status == "passed"
    assert seen["command"][2:4] == ["--fqbn", "arduino:avr:uno"]
    assert seen["files"] == [PIN_HEADER, "sketch.ino"]
    assert result.size.startswith("Sketch uses")
    assert result.hex


def test_compile_failure_keeps_the_compiler_output(monkeypatch, tmp_path) -> None:
    def fake_run(command, **kwargs):  # noqa: ANN001, ANN202
        return SimpleNamespace(
            returncode=1, stdout="", stderr=f"{command[-1]}/sketch.ino:1: error: nope"
        )

    monkeypatch.setattr(arduino_compiler, "_binary", lambda _: tmp_path / "arduino-cli")
    monkeypatch.setattr(arduino_compiler.subprocess, "run", fake_run)
    result = arduino_compiler.compile_firmware(Settings(arduino_cli_path="x"), UNO, GOOD_FILES)  # type: ignore[arg-type]
    assert result.status == "failed"
    assert "main.ino:1: error" in result.output
    assert str(tmp_path) not in result.output
