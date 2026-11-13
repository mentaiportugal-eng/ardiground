"""Firmware for custom boards (docs/CUSTOM_BOARDS.md, milestone 5): the pin header comes from
the nets on the microcontroller's pins, and the code compiles for the block's core."""

from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.custom_board.firmware import constant_name, pin_assignments
from app.firmware.services import arduino_compiler
from app.firmware.services.firmware_validator import (
    PIN_HEADER,
    sync_pin_header,
    validate_firmware,
)
from app.schemas.project_spec import CustomBoard, ProjectSpec, SourceFile
from tests.test_custom_board_checks import board, end

API = "/api/v1/projects"
SKETCH = """#include "ardiground_pins.h"

void setup() {
  pinMode(RELAY1_PIN, OUTPUT);
  pinMode(NET_1WIRE_PIN, INPUT_PULLUP);
}

void loop() {
  digitalWrite(RELAY1_PIN, analogRead(SENSOR_PIN) > 512 ? HIGH : LOW);
  delay(100);
}
"""


def with_signals() -> dict[str, Any]:
    """The reference board with a relay output, an analog input and a 1-Wire line."""
    document = board()
    document["parts"].append(
        {
            "instance_id": "J3",
            "symbol": "Connector_Generic:Conn_01x03",
            "footprint": "Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical",
            "value": "Signals",
        }
    )
    document["nets"] += [
        {"name": "RELAY1", "members": [end("mcu", "PD7"), end("J3", "1")]},
        {"name": "SENSOR", "members": [end("mcu", "ADC6"), end("J3", "2")]},
        {"name": "1WIRE", "members": [end("mcu", "PB0"), end("J3", "3")]},
    ]
    return document


def spec(files: list[SourceFile] | None = None) -> ProjectSpec:
    return ProjectSpec.model_validate(
        {
            "custom_board": with_signals(),
            "firmware": {"files": [f.model_dump() for f in files or []]},
        }
    )


def synced() -> ProjectSpec:
    return sync_pin_header(spec([SourceFile(path="main.ino", content=SKETCH)]), {})


def test_nets_on_the_microcontroller_become_named_pins() -> None:
    assignments = pin_assignments(CustomBoard.model_validate(with_signals()))
    found = {a.signal: (a.board_pin, a.arduino_pin, a.signal_type) for a in assignments}
    # From the AVR core's standard variant: PD7 is D7, ADC6 is A6, PB0 is D8.
    assert found == {
        "RELAY1_PIN": ("PD7", "7", "digital"),
        "SENSOR_PIN": ("ADC6", "A6", "analog"),
        "NET_1WIRE_PIN": ("PB0", "8", "digital"),
    }


@pytest.mark.parametrize(
    ("net", "name"),
    [("RELAY1", "RELAY1_PIN"), ("led-status", "LED_STATUS_PIN"), ("1WIRE", "NET_1WIRE_PIN")],
)
def test_constant_names_are_c_identifiers(net: str, name: str) -> None:
    assert constant_name(net) == name


def test_the_spec_treats_the_microcontroller_as_the_main_board() -> None:
    project = spec()
    assert project.board_slug() == "mcu-atmega328p"
    assert project.firmware_of() is project.firmware
    no_mcu = ProjectSpec.model_validate({"custom_board": {**with_signals(), "mcu": None}})
    assert no_mcu.board_slug() is None and no_mcu.firmware_of() is None


def test_sync_writes_the_header_and_the_code_validates() -> None:
    project = synced()
    header = next(f for f in project.firmware.files if f.path == PIN_HEADER)
    assert "const uint8_t RELAY1_PIN = 7;" in header.content
    assert "const uint8_t SENSOR_PIN = A6;" in header.content
    report = validate_firmware(project, {})
    assert not [c.message for c in report.checks if c.severity == "error"]


def test_a_fixed_pin_number_is_an_error() -> None:
    project = synced()
    files = [
        f
        if f.path != "main.ino"
        else SourceFile(path=f.path, content=SKETCH.replace("RELAY1_PIN, OUTPUT", "7, OUTPUT"))
        for f in project.firmware.files
    ]
    report = validate_firmware(
        project.with_firmware("board", project.firmware.model_copy(update={"files": files})), {}
    )
    assert any(c.code == "hard_coded_pin" for c in report.checks)


def test_a_changed_design_makes_the_header_stale() -> None:
    project = synced()
    document = with_signals()
    document["nets"][-3]["members"][0] = end("mcu", "PD6")
    moved = project.model_copy(update={"custom_board": CustomBoard.model_validate(document)})
    assert any(c.code == "out_of_sync" for c in validate_firmware(moved, {}).checks)


def test_the_desktop_app_gets_a_compile_job_for_the_core(authed: TestClient) -> None:
    created = authed.post(API, json={"name": "24 V controller"}).json()
    saved = authed.patch(
        f"{API}/{created['id']}",
        json={"expected_revision": created["revision"], "spec": synced().model_dump(mode="json")},
    )
    assert saved.status_code == 200, saved.text
    job = authed.post(f"{API}/{created['id']}/firmware/compile-job").json()["job"]
    assert job["fqbn"] == "arduino:avr:uno"
    assert {f["path"] for f in job["files"]} == {"main.ino", PIN_HEADER}
    recorded = authed.post(
        f"{API}/{created['id']}/firmware/builds",
        json={"source_hash": job["source_hash"], "status": "passed", "message": "Built."},
    )
    assert recorded.status_code == 200, recorded.text
    assert authed.get(f"{API}/{created['id']}/firmware/build").json()["status"] == "passed"
    validation = authed.post(f"{API}/{created['id']}/validate", json=saved.json()["spec"])
    assert validation.status_code == 200, validation.text
    assert validation.json()["firmware"]["status"] in ("valid", "warning")


# ---- A real build, with the toolchain from scripts/setup_toolchain.py

CLI = Path(__file__).resolve().parents[1] / ".tools" / "arduino" / "arduino-cli.exe"
AVR = CLI.parent / "data" / "packages" / "arduino" / "hardware" / "avr"


@pytest.mark.skipif(not AVR.is_dir(), reason="the AVR toolchain isn't installed here")
def test_the_code_compiles_for_the_atmega328p() -> None:
    settings = SimpleNamespace(
        environment="development",
        compile_sandboxed=False,
        compile_timeout_seconds=300,
        arduino_cli_path=str(CLI),
        compiler_url=None,
    )
    project = synced()
    result = arduino_compiler.compile_firmware(
        settings,  # type: ignore[arg-type]
        "mcu-atmega328p",
        project.firmware.files,
    )
    assert result.status == "passed", result.output
    assert result.fqbn == "arduino:avr:uno"
