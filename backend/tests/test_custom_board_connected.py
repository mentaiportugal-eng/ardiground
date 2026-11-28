"""A monitoring board that talks: GSM (SIM800L) and Ethernet (ENC28J60), and its code."""

import subprocess
from pathlib import Path
from typing import Any

import pytest

from app.core.config import get_settings
from app.custom_board.checks import check_board
from app.custom_board.kicad.export import project_files
from app.custom_board.monitor_firmware import NotMonitorable, monitoring_firmware
from app.custom_board.starter import starter_board
from app.firmware.services.arduino_compiler import compile_firmware, toolchain_reason
from app.schemas.project_spec import CustomBoard
from tests.test_custom_board_kicad import _kicad_cli, kicad_drc
from tests.test_custom_board_monitoring import end, monitoring_board


def connected_board() -> dict[str, Any]:
    """The monitoring board, with a SIM800L on its own 4.0 V converter and an ENC28J60 on
    its own 3.3 V one. The loads outgrow the 1 A converter, so 5 V comes from the 2 A one, and
    a linear regulator from 5 V would run the Ethernet's 180 mA too hot (131 °C)."""
    document = monitoring_board()
    for block in document["blocks"]:
        if block["instance_id"] == "buck":
            block["block"] = "buck-lmr36520"
            block["parameters"] = {"output_v": 5.0}
    document["outline"] = {"width_mm": 240, "height_mm": 170}
    document["blocks"] += [
        {
            "instance_id": "gsmpower",
            "block": "buck-lmr36520",
            "label": "GSM supply",
            "parameters": {"output_v": 4.0},
        },
        {"instance_id": "gsm", "block": "gsm-sim800l", "label": "GSM"},
        {
            "instance_id": "ethpower",
            "block": "buck-lmr36520",
            "label": "Ethernet 3.3 V",
            "parameters": {"output_v": 3.3},
        },
        {"instance_id": "eth", "block": "ethernet-enc28j60", "label": "Ethernet"},
    ]
    nets = {n["name"]: n for n in document["nets"]}
    nets["+24V"]["members"].append(end("gsmpower", "VIN"))
    nets["+24V"]["members"].append(end("ethpower", "VIN"))
    nets["+3V3"]["members"].append(end("gsm", "V3V3"))
    nets["GND"]["members"] += [end(b, "GND") for b in ("gsmpower", "gsm", "ethpower", "eth")]
    document["nets"] += [
        {"name": "+4V_GSM", "members": [end("gsmpower", "VOUT"), end("gsm", "VBAT")]},
        {"name": "+3V3_ETH", "members": [end("ethpower", "VOUT"), end("eth", "V3V3")]},
        {"name": "GSM_TX", "members": [end("esp", "IO17"), end("gsm", "TX")]},
        {"name": "GSM_RX", "members": [end("esp", "IO16"), end("gsm", "RX")]},
        {"name": "GSM_RESET", "members": [end("esp", "IO14"), end("gsm", "RESET")]},
        {"name": "ETH_SCK", "members": [end("esp", "IO18"), end("eth", "SCK")]},
        {"name": "ETH_MOSI", "members": [end("esp", "IO23"), end("eth", "MOSI")]},
        {"name": "ETH_MISO", "members": [end("esp", "IO19"), end("eth", "MISO")]},
        {"name": "ETH_CS", "members": [end("esp", "IO5"), end("eth", "CS")]},
    ]
    return document


def board() -> CustomBoard:
    return CustomBoard.model_validate(connected_board())


def test_the_checks_catch_an_overloaded_supply_and_a_hot_regulator() -> None:
    # The same board on the 1 A converter, with the Ethernet's 3.3 V from a linear regulator.
    document = connected_board()
    for block in document["blocks"]:
        if block["instance_id"] == "buck":
            block["block"], block["parameters"] = "buck-lmr36510", {"output_v": 5.0}
        if block["instance_id"] == "ethpower":
            block["block"], block["parameters"] = "ldo-tlv75533", {}
    for net in document["nets"]:
        if net["name"] == "+24V":
            net["members"].remove(end("ethpower", "VIN"))
        if net["name"] == "+5V":
            net["members"].append(end("ethpower", "VIN"))
    errors = [f.message for f in check_board(CustomBoard.model_validate(document)).findings
              if f.severity == "error"]  # fmt: skip
    assert any("rated for 1 A" in e for e in errors)
    assert any("Ethernet 3.3 V U1: junction temperature" in e for e in errors)


def test_the_connected_board_checks_out() -> None:
    result = check_board(board())
    assert result.ok, [f.message for f in result.findings if f.severity == "error"]
    rails = {r.net: r for r in result.rails}
    # 4.01 V from 100k/33.2k, within the SIM800L's 3.4-4.4 V; its 2 A bursts on a 2 A converter.
    assert rails["+4V_GSM"].voltage_min == 4.0
    assert rails["+4V_GSM"].demand_a == pytest.approx(2.0)
    assert rails["+3V3_ETH"].demand_a == pytest.approx(0.18)


def test_monitoring_code_follows_the_board() -> None:
    made = monitoring_firmware(board())
    files = {f.path: f.content for f in made.files}
    assert set(files) == {"ardiground_pins.h", "config.h", "main.ino"}
    sketch = files["main.ino"]
    # Every sensor block, read through the pins named after the board's nets.
    assert "DHT climate(DHT_PIN, DHT22);" in sketch
    assert "pulseIn(ECHO_PIN, HIGH, 30000)" in sketch
    assert "flood_closed = digitalRead(FLOOD_PIN) == LOW;" in sketch
    assert "analogReadMilliVolts(GAS_PIN)" in sketch
    # The 30 A range's 51 ohm burden.
    assert "rms_mv / 1000.0 / 51 * 2000.0" in sketch
    # The siren relay sounds on alarms; the others answer MQTT; the pump is on the expander.
    assert "digitalWrite(SIREN_PIN, on ? HIGH : LOW);" in sketch
    assert 'strcmp(name, "relay2") == 0) digitalWrite(FAN_PIN' in sketch
    assert "const uint8_t RELAY3_IN_EXPANDER = 0;  // GPA0" in sketch
    assert "expander.digitalWrite(RELAY3_IN_EXPANDER, on ? HIGH : LOW);" in sketch
    assert "Wire.begin(SDA_PIN, SCL_PIN);" in sketch
    assert "SPI.begin(ETH_SCK_PIN, ETH_MISO_PIN, ETH_MOSI_PIN, ETH_CS_PIN);" in sketch
    assert "EXPANDER_ADDRESS = 0x21;" in sketch
    # GSM on UART2 with SMS alarms, Ethernet on its chip select, Wi-Fi as well.
    assert "gsmSerial.begin(9600, SERIAL_8N1, GSM_RX_PIN, GSM_TX_PIN);" in sketch
    assert "modem.sendSMS(number, text);" in sketch
    assert "Ethernet.init(ETH_CS_PIN);" in sketch
    assert "#define NETWORK NETWORK_ETHERNET" in files["config.h"]
    assert "ESP_RST_BROWNOUT" in sketch
    assert 'Serial.println("ARDIGROUND " + readingsJson());' in sketch
    libraries = {lib.name: lib.version for lib in made.libraries}
    assert libraries == {
        "PubSubClient": "2.8.0",
        "DHT sensor library": None,
        "TinyGSM": "0.12.0",
        "EthernetENC": "2.0.5",
        "Adafruit MCP23017 Arduino Library": "2.3.2",
    }
    assert any("display isn't driven" in n for n in made.notes)


def test_ardiground_accepts_the_monitoring_code() -> None:
    from app.firmware.services.firmware_validator import validate_firmware
    from app.schemas.project_spec import ProjectSpec

    made = monitoring_firmware(board())
    spec = ProjectSpec.model_validate(
        {
            "custom_board": connected_board(),
            "firmware": {
                "files": [f.model_dump() for f in made.files],
                "libraries": [lib.model_dump() for lib in made.libraries],
            },
        }
    )
    checks = validate_firmware(spec, {}).checks
    assert [c.message for c in checks if c.severity in ("error", "warning")] == []
    # Only the expander's pins can't be confirmed: the wiring names the controller's pins.
    assert all("EXPANDER" in c.message for c in checks)


def test_only_an_esp32_board_gets_monitoring_code() -> None:
    with pytest.raises(NotMonitorable):
        monitoring_firmware(starter_board())


@pytest.mark.skipif(
    toolchain_reason(get_settings()) is not None, reason="the Arduino toolchain isn't installed"
)
def test_the_monitoring_code_compiles() -> None:
    made = monitoring_firmware(board())
    result = compile_firmware(get_settings(), "mcu-esp32-devkitc", made.files, made.libraries)
    assert result.status == "passed", result.message + "\n" + result.output[-3000:]


@pytest.mark.skipif(_kicad_cli() is None, reason="KiCad isn't installed")
def test_kicad_finds_no_errors_on_the_connected_board(tmp_path: Path) -> None:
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


def test_the_api_makes_monitoring_code(authed: Any) -> None:
    made = authed.post("/api/v1/custom-board/monitoring-code", json=connected_board())
    assert made.status_code == 200, made.text
    body = made.json()
    assert {f["path"] for f in body["files"]} == {"ardiground_pins.h", "config.h", "main.ino"}
    assert any(lib["name"] == "TinyGSM" for lib in body["libraries"])
    refused = authed.post(
        "/api/v1/custom-board/monitoring-code", json=starter_board().model_dump(mode="json")
    )
    assert refused.status_code == 422
    assert "ESP32" in refused.json()["error"]["message"]
