"""The Monitoring controller starter: a working ESP32 monitoring and alarm board."""

import subprocess
from pathlib import Path
from typing import Any

import pytest

from app.custom_board.checks import check_board
from app.custom_board.kicad.export import project_files
from app.custom_board.kicad.netlist import expand
from app.custom_board.kicad.pcb import parts_off_board
from app.custom_board.monitor_firmware import monitoring_firmware
from app.custom_board.starter import monitoring_board
from app.firmware.services.firmware_validator import validate_firmware
from app.schemas.project_spec import ProjectSpec
from tests.test_custom_board_kicad import _kicad_cli, kicad_drc


def test_the_api_offers_both_starters(authed: Any) -> None:
    industrial = authed.get("/api/v1/custom-board/starter").json()
    assert industrial["mcu"] == "mcu"
    monitoring = authed.get("/api/v1/custom-board/starter?kind=monitoring").json()
    assert monitoring["mcu"] == "esp"
    assert authed.get("/api/v1/custom-board/starter?kind=other").status_code == 422


def test_the_starter_checks_out_and_fits() -> None:
    board = monitoring_board()
    result = check_board(board)
    assert result.ok, [f.message for f in result.findings if f.severity == "error"]
    assert parts_off_board(expand(board), board.outline, board.placement) == []
    # The one part near its limit is said so: the GSM supply during the module's 2 A bursts.
    worn = [s.part for s in result.stresses if s.status == "warning"]
    assert worn == ["GSM supply U1"]


def test_the_starter_gets_monitoring_code_ardiground_accepts() -> None:
    made = monitoring_firmware(monitoring_board())
    sketch = next(f.content for f in made.files if f.path == "main.ino")
    for wanted in (
        "digitalWrite(SIREN_PIN, on ? HIGH : LOW);",  # sounds on any alarm
        'strcmp(name, "output") == 0',  # the spare relay answers MQTT
        "DHT climate(DHT_PIN, DHT22);",
        "door_closed = digitalRead(DOOR_PIN) == LOW;",
        "analogReadMilliVolts(GAS_PIN)",
        "analogReadMilliVolts(CURRENT_PIN)",
        '{"backup_mains_lost", false, 0},',
        "modem.sendSMS(number, text);",
    ):
        assert wanted in sketch
    assert made.notes == []
    spec = ProjectSpec.model_validate(
        {
            "custom_board": monitoring_board().model_dump(mode="json"),
            "firmware": {
                "files": [f.model_dump() for f in made.files],
                "libraries": [lib.model_dump() for lib in made.libraries],
            },
        }
    )
    checks = validate_firmware(spec, {}).checks
    assert [c.message for c in checks if c.severity != "ok"] == []


@pytest.mark.skipif(_kicad_cli() is None, reason="KiCad isn't installed")
def test_kicad_finds_no_errors_on_the_starter(tmp_path: Path) -> None:
    cli = _kicad_cli()
    assert cli is not None
    for name, text in project_files(monitoring_board()).files.items():
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_text(text, encoding="utf-8")
    erc = subprocess.run(  # noqa: S603
        [cli, "sch", "erc", "--severity-error", "--exit-code-violations",
         "-o", str(tmp_path / "erc.rpt"), str(tmp_path / "board.kicad_sch")],
        capture_output=True, text=True, check=False,
    )  # fmt: skip
    assert erc.returncode == 0, (tmp_path / "erc.rpt").read_text(encoding="utf-8")
    report = kicad_drc(cli, tmp_path / "board.kicad_pcb")
    assert [v for v in report["violations"] if v["severity"] == "error"] == []
    assert report["schematic_parity"] == []
