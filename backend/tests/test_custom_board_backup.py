"""A monitoring board that keeps running on a 12 V battery when its supply fails."""

import subprocess
from pathlib import Path
from typing import Any

import pytest

from app.custom_board.checks import check_board
from app.custom_board.kicad.export import project_files
from app.custom_board.monitor_firmware import monitoring_firmware
from app.firmware.services.firmware_validator import validate_firmware
from app.schemas.project_spec import CustomBoard, ProjectSpec
from tests.test_custom_board_connected import connected_board
from tests.test_custom_board_kicad import _kicad_cli, kicad_drc
from tests.test_custom_board_monitoring import end

FED_BY_BACKUP = (("buck", "VIN"), ("gsmpower", "VIN"), ("ethpower", "VIN"))


def backup_board() -> dict[str, Any]:
    """The connected board, its converters fed through a battery backup."""
    document = connected_board()
    document["outline"] = {"width_mm": 260, "height_mm": 180}
    document["blocks"].append(
        {"instance_id": "backup", "block": "battery-backup-12v", "label": "Battery backup"}
    )
    nets = {n["name"]: n for n in document["nets"]}
    nets["+24V"]["members"] = [
        m for m in nets["+24V"]["members"] if (m["instance_id"], m["port"]) not in FED_BY_BACKUP
    ] + [end("backup", "VIN")]
    nets["GND"]["members"].append(end("backup", "GND"))
    document["nets"] += [
        {"name": "+VSYS", "members": [end("backup", "VOUT"), *(end(*m) for m in FED_BY_BACKUP)]},
        {"name": "SUPPLY_SENSE", "members": [end("esp", "IO36"), end("backup", "SUPPLY_SENSE")]},
        {"name": "BATTERY_SENSE", "members": [end("esp", "IO39"), end("backup", "BATTERY_SENSE")]},
    ]
    return document


def board(ambient_c: float = 60.0) -> CustomBoard:
    document = backup_board()
    document["ambient_max_c"] = ambient_c
    return CustomBoard.model_validate(document)


def test_the_board_runs_from_the_supply_or_the_battery() -> None:
    result = check_board(board())
    assert result.ok, [f.message for f in result.findings if f.severity == "error"]
    rail = next(r for r in result.rails if r.net == "+VSYS")
    # On battery the rail sags to 10.5 V less the diode. The highest voltage is the supply's
    # 28.8 V: diode drops are taken off the lowest voltage only, the safe side for limits.
    assert rail.voltage_min == pytest.approx(9.71)
    assert rail.voltage_max == pytest.approx(28.8)
    assert rail.limit_a == 3.0


def test_the_charger_runs_cool_enough_until_it_is_hot_around_it() -> None:
    def charger(ambient: float):  # noqa: ANN202
        return next(
            s for s in check_board(board(ambient)).stresses
            if s.part == "Battery backup U2" and s.kind == "linear_junction"
        )  # fmt: skip

    # 41 °C/W × 0.93 W: 98 °C at 60 °C around the board, within the derated 110 °C.
    assert charger(60).status == "pass"
    assert charger(60).value == pytest.approx(60 + 41 * 0.93, abs=0.01)
    # At 85 °C it passes 110 °C: the part that wears out first, though below its 125 °C.
    assert charger(85).status == "warning"


def test_the_code_reports_mains_lost_and_battery_low() -> None:
    made = monitoring_firmware(board())
    files = {f.path: f.content for f in made.files}
    sketch = files["main.ino"]
    assert "backup_supply_v = analogReadMilliVolts(SUPPLY_SENSE_PIN) * 16 / 1000.0f;" in sketch
    assert '{"backup_mains_lost", false, 0},' in sketch
    assert '{"backup_battery_low", false, 0},' in sketch
    assert "#define BACKUP_BATTERY_LOW_V 11.8" in files["config.h"]
    spec = ProjectSpec.model_validate(
        {
            "custom_board": backup_board(),
            "firmware": {
                "files": [f.model_dump() for f in made.files],
                "libraries": [lib.model_dump() for lib in made.libraries],
            },
        }
    )
    checks = validate_firmware(spec, {}).checks
    assert [c.message for c in checks if c.severity in ("error", "warning")] == []


@pytest.mark.skipif(_kicad_cli() is None, reason="KiCad isn't installed")
def test_kicad_finds_no_errors_on_the_backup_board(tmp_path: Path) -> None:
    cli = _kicad_cli()
    assert cli is not None
    for name, text in project_files(board()).files.items():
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
