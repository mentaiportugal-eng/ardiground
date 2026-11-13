"""The board a new custom-board project starts from: 24 V in, protected, 5 V for an
ATmega328P, 3.3 V on a header, and a screw terminal for each."""

from app.schemas.project_spec import CustomBoard


def _end(instance_id: str, port: str) -> dict[str, str]:
    return {"instance_id": instance_id, "port": port}


def starter_board() -> CustomBoard:
    return CustomBoard.model_validate(
        {
            "outline": {"width_mm": 100, "height_mm": 80},
            "mcu": "mcu",
            "blocks": [
                {"instance_id": "power", "block": "power-input-24v", "label": "24 V input"},
                {"instance_id": "buck", "block": "buck-lmr36510", "label": "5 V supply"},
                {"instance_id": "ldo", "block": "ldo-tlv75533", "label": "3.3 V supply"},
                {"instance_id": "mcu", "block": "mcu-atmega328p", "label": "Controller"},
            ],
            "parts": [
                {
                    "instance_id": "J1",
                    "symbol": "Connector:Screw_Terminal_01x02",
                    "footprint": (
                        "TerminalBlock_Phoenix:"
                        "TerminalBlock_Phoenix_MKDS-1,5-2_1x02_P5.00mm_Horizontal"
                    ),
                    "value": "24 V in",
                    "purpose": "Supply input: pin 1 positive, pin 2 ground.",
                },
                {
                    "instance_id": "J2",
                    "symbol": "Connector_Generic:Conn_01x02",
                    "footprint": "Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical",
                    "value": "3.3 V out",
                },
            ],
            "nets": [
                {"name": "VIN", "members": [_end("J1", "1"), _end("power", "VIN")]},
                {"name": "+24V", "members": [_end("power", "VOUT"), _end("buck", "VIN")]},
                {
                    "name": "+5V",
                    "members": [_end("buck", "VOUT"), _end("ldo", "VIN"), _end("mcu", "VCC")],
                },
                {"name": "+3V3", "members": [_end("ldo", "VOUT"), _end("J2", "1")]},
                {
                    "name": "GND",
                    "members": [
                        _end("J1", "2"),
                        _end("J2", "2"),
                        _end("power", "GND"),
                        _end("buck", "GND"),
                        _end("ldo", "GND"),
                        _end("mcu", "GND"),
                    ],
                },
            ],
        }
    )


def _terminal(instance_id: str, value: str, purpose: str) -> dict[str, str]:
    return {
        "instance_id": instance_id,
        "symbol": "Connector:Screw_Terminal_01x02",
        "footprint": (
            "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2_1x02_P5.00mm_Horizontal"
        ),
        "value": value,
        "purpose": purpose,
    }


def monitoring_board() -> CustomBoard:
    """A monitoring and alarm controller: 24 V in with a 12 V battery to ride through outages,
    an ESP32 in a socket, temperature and humidity, a door or flood contact, gas, mains current,
    an alarm siren relay, a spare relay, an alarm light, and a GSM module for SMS alarms."""
    sensors = ("climate", "door", "gas", "mains")
    return CustomBoard.model_validate(
        {
            "outline": {"width_mm": 200, "height_mm": 140},
            "mcu": "esp",
            "blocks": [
                {"instance_id": "power", "block": "power-input-24v", "label": "24 V input"},
                {"instance_id": "backup", "block": "battery-backup-12v", "label": "Battery backup"},
                {
                    "instance_id": "supply",
                    "block": "buck-lmr36520",
                    "label": "5 V supply",
                    "parameters": {"output_v": 5.0},
                },
                {"instance_id": "esp", "block": "mcu-esp32-devkitc", "label": "Controller"},
                {"instance_id": "siren", "block": "relay-g5le", "label": "Alarm siren"},
                {"instance_id": "output", "block": "relay-g5le", "label": "Output 1"},
                {"instance_id": "light", "block": "indicator-led", "label": "Alarm light"},
                {"instance_id": "climate", "block": "input-dht22", "label": "Temperature"},
                {"instance_id": "door", "block": "input-contact", "label": "Door or flood"},
                {"instance_id": "gas", "block": "input-mq2", "label": "Gas"},
                {
                    "instance_id": "mains",
                    "block": "input-sct013",
                    "label": "Mains current",
                    "parameters": {"full_scale_a": 30.0},
                },
                {
                    "instance_id": "gsmpower",
                    "block": "buck-lmr36520",
                    "label": "GSM supply",
                    "parameters": {"output_v": 4.0},
                },
                {"instance_id": "gsm", "block": "gsm-sim800l", "label": "GSM"},
            ],
            "parts": [
                _terminal("J1", "24 V in", "Supply input: pin 1 positive, pin 2 ground."),
            ],
            "nets": [
                {"name": "VIN", "members": [_end("J1", "1"), _end("power", "VIN")]},
                {"name": "+24V", "members": [_end("power", "VOUT"), _end("backup", "VIN")]},
                {
                    "name": "+VSYS",
                    "members": [
                        _end("backup", "VOUT"),
                        _end("supply", "VIN"),
                        _end("gsmpower", "VIN"),
                    ],
                },
                {
                    "name": "+5V",
                    "members": [
                        _end("supply", "VOUT"),
                        _end("esp", "V5"),
                        _end("siren", "VCOIL"),
                        _end("output", "VCOIL"),
                        _end("gas", "V5"),
                    ],
                },
                {
                    "name": "+3V3",
                    "members": [
                        _end("esp", "V3V3"),
                        _end("climate", "VDD"),
                        _end("door", "V3V3"),
                        _end("mains", "V3V3"),
                        _end("gsm", "V3V3"),
                    ],
                },
                {"name": "+4V_GSM", "members": [_end("gsmpower", "VOUT"), _end("gsm", "VBAT")]},
                {
                    "name": "GND",
                    "members": [
                        _end("J1", "2"),
                        *(
                            _end(b, "GND")
                            for b in ("power", "backup", "supply", "esp", "siren", "output")
                        ),
                        *(_end(b, "GND") for b in ("light", *sensors, "gsmpower", "gsm")),
                    ],
                },
                {"name": "SIREN", "members": [_end("esp", "IO25"), _end("siren", "IN")]},
                {"name": "OUTPUT1", "members": [_end("esp", "IO26"), _end("output", "IN")]},
                {"name": "ALARM_LED", "members": [_end("esp", "IO4"), _end("light", "IN")]},
                {"name": "DHT", "members": [_end("esp", "IO27"), _end("climate", "DATA")]},
                {"name": "DOOR", "members": [_end("esp", "IO13"), _end("door", "OUT")]},
                {"name": "GAS", "members": [_end("esp", "IO34"), _end("gas", "OUT")]},
                {"name": "CURRENT", "members": [_end("esp", "IO35"), _end("mains", "OUT")]},
                {"name": "GSM_TX", "members": [_end("esp", "IO17"), _end("gsm", "TX")]},
                {"name": "GSM_RX", "members": [_end("esp", "IO16"), _end("gsm", "RX")]},
                {"name": "GSM_RESET", "members": [_end("esp", "IO14"), _end("gsm", "RESET")]},
                {
                    "name": "SUPPLY_SENSE",
                    "members": [_end("esp", "IO36"), _end("backup", "SUPPLY_SENSE")],
                },
                {
                    "name": "BATTERY_SENSE",
                    "members": [_end("esp", "IO39"), _end("backup", "BATTERY_SENSE")],
                },
            ],
        }
    )


STARTERS = {"industrial": starter_board, "monitoring": monitoring_board}
