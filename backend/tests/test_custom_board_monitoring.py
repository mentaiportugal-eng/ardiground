"""Monitoring boards: an ESP32 in a socket, relay outputs and sensor inputs."""

import io
import subprocess
import zipfile
from pathlib import Path
from typing import Any

import pytest

from app.custom_board.checks import check_board
from app.custom_board.firmware import pin_assignments
from app.custom_board.kicad.export import export_kicad, project_files
from app.custom_board.kicad.parts import footprint
from app.custom_board.kicad.sexpr import children, head
from app.custom_board.library import library
from app.schemas.project_spec import CustomBoard
from tests.test_custom_board_kicad import _kicad_cli, kicad_drc


def end(instance_id: str, port: str) -> dict[str, str]:
    return {"instance_id": instance_id, "port": port}


def monitoring_board() -> dict[str, Any]:
    """24 V in, 5 V for an ESP32 DevKitC and two relays, and three sensor inputs."""
    return {
        "outline": {"width_mm": 200, "height_mm": 140},
        "mcu": "esp",
        "blocks": [
            {"instance_id": "power", "block": "power-input-24v", "label": "24 V input"},
            {"instance_id": "buck", "block": "buck-lmr36510", "label": "5 V supply"},
            {"instance_id": "esp", "block": "mcu-esp32-devkitc", "label": "Controller"},
            {"instance_id": "relay1", "block": "relay-g5le", "label": "Siren relay"},
            {"instance_id": "relay2", "block": "relay-g5le", "label": "Fan relay"},
            {"instance_id": "climate", "block": "input-dht22", "label": "Temperature"},
            {"instance_id": "tank", "block": "input-hcsr04", "label": "Tank level"},
            {"instance_id": "flood", "block": "input-contact", "label": "Flood alarm"},
            {"instance_id": "gas", "block": "input-mq2", "label": "Gas"},
            {
                "instance_id": "mains",
                "block": "input-sct013",
                "label": "Mains current",
                "parameters": {"full_scale_a": 30.0},
            },
            {"instance_id": "alarm", "block": "indicator-led", "label": "Alarm light"},
            {
                "instance_id": "io",
                "block": "expander-mcp23017",
                "label": "More I/O",
                "parameters": {"address": 33.0},
            },
            {"instance_id": "relay3", "block": "relay-g5le", "label": "Pump relay"},
            {"instance_id": "display", "block": "i2c-header", "label": "Display"},
        ],
        "parts": [
            {
                "instance_id": "J1",
                "symbol": "Connector:Screw_Terminal_01x02",
                "footprint": (
                    "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2_1x02_P5.00mm_Horizontal"
                ),
                "value": "24 V in",
            }
        ],
        "nets": [
            {"name": "VIN", "members": [end("J1", "1"), end("power", "VIN")]},
            {"name": "+24V", "members": [end("power", "VOUT"), end("buck", "VIN")]},
            {
                "name": "+5V",
                "members": [
                    end("buck", "VOUT"),
                    end("esp", "V5"),
                    end("relay1", "VCOIL"),
                    end("relay2", "VCOIL"),
                    end("tank", "VCC"),
                    end("gas", "V5"),
                    end("relay3", "VCOIL"),
                ],
            },
            {
                "name": "+3V3",
                "members": [
                    end("esp", "V3V3"),
                    end("climate", "VDD"),
                    end("flood", "V3V3"),
                    end("mains", "V3V3"),
                    end("io", "VDD"),
                    end("display", "VDD"),
                ],
            },
            {
                "name": "GND",
                "members": [
                    end("J1", "2"),
                    *(end(b, "GND") for b in ("power", "buck", "esp", "relay1", "relay2")),
                    *(end(b, "GND") for b in ("climate", "tank", "flood", "gas", "mains")),
                    *(end(b, "GND") for b in ("alarm", "io", "relay3", "display")),
                ],
            },
            {"name": "SIREN", "members": [end("esp", "IO25"), end("relay1", "IN")]},
            {"name": "FAN", "members": [end("esp", "IO26"), end("relay2", "IN")]},
            {"name": "DHT", "members": [end("esp", "IO27"), end("climate", "DATA")]},
            {"name": "TRIG", "members": [end("esp", "IO32"), end("tank", "TRIG")]},
            {"name": "ECHO", "members": [end("esp", "IO33"), end("tank", "ECHO")]},
            {"name": "FLOOD", "members": [end("esp", "IO13"), end("flood", "OUT")]},
            {"name": "GAS", "members": [end("esp", "IO34"), end("gas", "OUT")]},
            {"name": "CURRENT", "members": [end("esp", "IO35"), end("mains", "OUT")]},
            {"name": "ALARM_LED", "members": [end("esp", "IO4"), end("alarm", "IN")]},
            {
                "name": "SDA",
                "members": [end("esp", "IO21"), end("io", "SDA"), end("display", "SDA")],
            },
            {
                "name": "SCL",
                "members": [end("esp", "IO22"), end("io", "SCL"), end("display", "SCL")],
            },
            {"name": "PUMP", "members": [end("io", "GPA0"), end("relay3", "IN")]},
        ],
    }


def board() -> CustomBoard:
    return CustomBoard.model_validate(monitoring_board())


def test_the_new_blocks_cite_their_sources() -> None:
    blocks = library()
    for slug in (
        "mcu-esp32-devkitc",
        "relay-g5le",
        "input-dht22",
        "input-hcsr04",
        "input-contact",
        "input-mq2",
        "input-sct013",
        "indicator-led",
        "expander-mcp23017",
        "i2c-header",
    ):
        block = blocks[slug]
        assert all(str(s.url).startswith("https://") for s in block.sources)
        assert all(p.cite.where for p in block.parts)
    esp = blocks["mcu-esp32-devkitc"]
    assert esp.mcu is not None and esp.mcu.fqbn == "esp32:esp32:esp32"
    # The module's flash pins and the USB serial port are never offered.
    names = {p.name for p in esp.ports}
    assert not names & {"SD0", "SD1", "SD2", "SD3", "CMD", "CLK", "TXD0", "RXD0"}
    assert {"IO34", "IO35", "IO36", "IO39"} <= {p.name for p in esp.ports if p.kind == "analog_in"}


def test_a_monitoring_board_checks_out() -> None:
    result = check_board(board())
    assert result.ok, [f.message for f in result.findings if f.severity == "error"]
    rails = {r.net: r for r in result.rails}
    # The ESP32's 0.5 A, three relay coils at 79.4 mA, the gas sensor's 186 mA heater, the
    # level sensor's 15 mA, and the 3.3 V it passes on, which the DevKitC's regulator doesn't
    # rate: so the total can't be confirmed.
    assert rails["+5V"].demand_a >= 0.5 + 3 * 0.0794 + 0.015 + 0.186 - 1e-9
    assert rails["+5V"].status == "unknown"
    assert rails["+3V3"].limit_a is None


def test_firmware_pins_are_gpio_numbers() -> None:
    pins = {a.signal: a.arduino_pin for a in pin_assignments(board())}
    assert pins == {
        "SIREN_PIN": "25",
        "FAN_PIN": "26",
        "DHT_PIN": "27",
        "TRIG_PIN": "32",
        "ECHO_PIN": "33",
        "FLOOD_PIN": "13",
        "GAS_PIN": "34",
        "CURRENT_PIN": "35",
        "ALARM_LED_PIN": "4",
        "SDA_PIN": "21",
        "SCL_PIN": "22",
    }


def test_the_socket_footprint_travels_with_the_project() -> None:
    files = project_files(board()).files
    assert "Ardiground" in files["fp-lib-table"]
    socket = files["Ardiground.pretty/ESP32-DevKitC-V4_Socket.kicad_mod"]
    assert socket.startswith('(footprint "ESP32-DevKitC-V4_Socket"')
    with zipfile.ZipFile(io.BytesIO(export_kicad(board()))) as archive:
        assert "board/fp-lib-table" in archive.namelist()
    pads = {
        str(p[1]): (float(p[4][1]), float(p[4][2]))
        for p in children(footprint("Ardiground:ESP32-DevKitC-V4_Socket"), "pad")
        if head(p) == "pad"
    }
    # Espressif's drawing: rows 25.40 mm apart, 2.54 mm pitch, counter-clockwise numbering.
    assert pads["1"] == (0, 0) and pads["19"] == (0, 45.72)
    assert pads["20"] == (25.4, 45.72) and pads["38"] == (25.4, 0)


@pytest.mark.skipif(_kicad_cli() is None, reason="KiCad isn't installed")
def test_kicad_finds_no_errors_on_a_monitoring_board(tmp_path: Path) -> None:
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


def test_the_current_clamp_and_expander_follow_their_settings() -> None:
    blocks = library()
    burden = {
        a: next(
            p.value for p in blocks["input-sct013"].parts_for({"full_scale_a": a}) if p.ref == "R1"
        )
        for a in (100.0, 50.0, 30.0, 20.0)
    }
    assert burden == {100.0: "15 1%", 50.0: "30 1%", 30.0: "51 1%", 20.0: "75 1%"}
    # 0x21: A0 high, A1 and A2 low; no pull-ups when they are elsewhere on the bus.
    parts = blocks["expander-mcp23017"].parts_for({"address": 33.0, "pullups": False})
    u1 = next(p for p in parts if p.ref == "U1")
    assert (u1.pins["15"], u1.pins["16"], u1.pins["17"]) == ("VDD", "GND", "GND")
    assert not any(p.ref in ("R2", "R3") for p in parts)


def test_internal_nets_never_match_a_board_net_in_any_case() -> None:
    # The board's ALARM_LED and the LED block's internal "alarm_LED" would be one net to the
    # autorouter, which compares names without case.
    from app.custom_board.kicad.netlist import expand

    nets = expand(board()).nets()
    lowered = [n.lower() for n in nets]
    assert len(lowered) == len(set(lowered))
    assert "ALARM_LED" in nets and "alarm__LED" in nets


def test_parts_that_dont_fit_are_refused_before_routing() -> None:
    from app.core.config import get_settings as _settings
    from app.custom_board.kicad.fabricate import find_tools

    if isinstance(find_tools(_settings()), str):
        pytest.skip("KiCad, Java or Freerouting is missing")
    from app.core.config import get_settings
    from app.custom_board.kicad.fabricate import FabricationError, route_board
    from app.custom_board.kicad.netlist import expand
    from app.custom_board.kicad.pcb import parts_off_board

    crowded = monitoring_board()
    crowded["outline"] = {"width_mm": 170, "height_mm": 120}
    small = CustomBoard.model_validate(crowded)
    off = parts_off_board(expand(small), small.outline, small.placement)
    assert off, "the board is full, so some parts land below it"
    assert parts_off_board(expand(board()), board().outline, board().placement) == []
    try:
        route_board(small, get_settings())
    except FabricationError as error:
        assert "don't fit on the board" in str(error)
    else:
        raise AssertionError("a board with parts off it was routed")
