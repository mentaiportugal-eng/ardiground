"""Exporting a project as Wokwi files, for boards Ardiground can't simulate."""

import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient

from app.project import wokwi_export as wokwi
from app.schemas.project_spec import ProjectSpec

API = "/api/v1/projects"

# Every pin name Wokwi documents for the parts and boards the exporter uses.
ESP32_PINS = {
    "3V3", "EN", "VP", "VN", "34", "35", "32", "33", "25", "26", "27", "14", "12", "GND.1",
    "13", "D2", "D3", "CMD", "5V", "GND.2", "23", "22", "TX", "RX", "21", "GND.3", "19", "18",
    "5", "17", "16", "4", "0", "2", "15", "D1", "D0", "CLK",
}  # fmt: skip
UNO_PINS = {str(n) for n in range(14)} | {f"A{n}" for n in range(6)} | {
    "GND.1", "GND.2", "GND.3", "VIN", "5V", "3.3V",
}  # fmt: skip
PART_PINS = {
    "wokwi-led": {"A", "C"},
    "wokwi-pushbutton": {"1.l", "1.r", "2.l", "2.r"},
    "wokwi-buzzer": {"1", "2"},
    "wokwi-dht22": {"VCC", "SDA", "NC", "GND"},
    "wokwi-hc-sr04": {"VCC", "TRIG", "ECHO", "GND"},
    "wokwi-tm1637-7segment": {"CLK", "DIO", "VCC", "GND"},
    "board-ssd1306": {"GND", "VCC", "SCL", "SDA"},
}


def esp32_project(extra: list[dict[str, object]] | None = None) -> ProjectSpec:
    return ProjectSpec.model_validate(
        {
            "board": {"slug": "esp32-devkitc-v4-wroom-32e"},
            "components": [
                {"instance_id": "led", "slug": "kingbright-wp7113srd-d", "label": "Status LED"},
                {"instance_id": "btn", "slug": "omron-b3f-1000"},
                {"instance_id": "tft", "slug": "adafruit-tft-18-358"},
            ],
            "connections": [
                {
                    "source": {"instance_id": "board", "pin": "IO4"},
                    "target": {"instance_id": "led", "pin": "Anode"},
                    "signal_type": "digital",
                    "constraints": ["220 ohm series resistor"],
                },
                {
                    "source": {"instance_id": "led", "pin": "Cathode"},
                    "target": {"instance_id": "board", "pin": "GND"},
                    "signal_type": "ground",
                },
                {
                    "source": {"instance_id": "board", "pin": "IO16"},
                    "target": {"instance_id": "btn", "pin": "Signal"},
                },
                {
                    "source": {"instance_id": "btn", "pin": "Common"},
                    "target": {"instance_id": "board", "pin": "GND"},
                },
                {
                    "source": {"instance_id": "board", "pin": "IO18"},
                    "target": {"instance_id": "tft", "pin": "SCLK"},
                },
                *(extra or []),
            ],
            "firmware": {
                "files": [
                    {
                        "path": "main.ino",
                        "content": '#include "ardiground_pins.h"\nvoid setup(){}\nvoid loop(){}\n',
                    },
                    {"path": "ardiground_pins.h", "content": "#pragma once\n#define LED_PIN 4\n"},
                ],
                "libraries": [{"name": "Servo", "version": "1.3.0", "added": True}],
            },
        }
    )


def test_an_esp32_project_becomes_a_wokwi_project() -> None:
    exported = wokwi.export(esp32_project(), "Doorbell", {"adafruit-tft-18-358": "1.8in TFT"})
    diagram = json.loads(exported.files["diagram.json"])
    assert diagram["version"] == 1 and diagram["editor"] == "wokwi"
    types = {p["id"]: p["type"] for p in diagram["parts"]}
    assert types == {
        "board": "board-esp32-devkit-c-v4",
        "led1": "wokwi-led",
        "btn1": "wokwi-pushbutton",
    }
    wires = {(a, b) for a, b, *_ in diagram["connections"]}
    assert ("board:4", "led1:A") in wires and ("led1:C", "board:GND.1") in wires
    assert ("board:16", "btn1:1.l") in wires and ("btn1:2.l", "board:GND.1") in wires
    # The Serial Monitor listens on the ESP32's UART.
    assert ("board:TX", "$serialMonitor:RX") in wires
    # Every pin used exists on the Wokwi part.
    for a, b, *_ in diagram["connections"]:
        for end in (a, b):
            part, pin = end.split(":", 1)
            if part == "$serialMonitor":
                continue
            allowed = ESP32_PINS if part == "board" else PART_PINS[types[part]]
            assert pin in allowed, end
    # The sketch runs as sketch.ino; other files keep their names; libraries are listed.
    assert exported.files["sketch.ino"].startswith('#include "ardiground_pins.h"')
    assert "ardiground_pins.h" in exported.files
    assert "Servo@1.3.0" in exported.files["libraries.txt"]
    assert exported.new_project == "https://wokwi.com/projects/new/esp32"
    # What couldn't be exported is named, not guessed.
    readme = exported.files["README.txt"]
    assert "1.8in TFT: no matching Wokwi part" in readme
    assert "Resistors named in the wiring notes" in readme


def test_a_board_wokwi_cant_take_is_refused() -> None:
    spec = ProjectSpec.model_validate({"board": {"slug": "raspberry-pi-pico"}})
    with pytest.raises(wokwi.WokwiUnsupported):
        wokwi.export(spec, "Pico", {})


def test_the_api_serves_the_files_for_an_uno_project(authed: TestClient) -> None:
    project = authed.post(f"{API}/from-example/doorbell").json()
    response = authed.get(f"{API}/{project['id']}/wokwi")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/zip"
    assert response.headers["x-wokwi-new-project"].startswith("https://wokwi.com/projects/new/")
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        diagram = json.loads(archive.read("diagram.json"))
        assert "sketch.ino" in archive.namelist() and "libraries.txt" in archive.namelist()
    types = {p["id"]: p["type"] for p in diagram["parts"]}
    assert types["board"] == "wokwi-arduino-uno"
    for a, b, *_ in diagram["connections"]:
        for end in (a, b):
            part, pin = end.split(":", 1)
            allowed = UNO_PINS if part == "board" else PART_PINS[types[part]]
            assert pin in allowed, end
    capabilities = authed.get("/api/v1/capabilities").json()
    assert "esp32-devkitc-v4-wroom-32e" in capabilities["wokwi_boards"]
