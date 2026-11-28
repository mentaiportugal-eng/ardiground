"""The board a new custom-board project starts from: 24 V in, protected, 5 V for an
ATmega328P, 3.3 V on a header, and a screw terminal for each."""

from typing import Any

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


def _screw(instance_id: str, value: str, purpose: str, pins: int = 2) -> dict[str, str]:
    """A screw terminal of 2, 3 or 4 ways, for a wire to a sensor or an actuator."""
    return {
        "instance_id": instance_id,
        "symbol": f"Connector:Screw_Terminal_01x{pins:02d}",
        "footprint": (
            f"TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-{pins}_1x{pins:02d}"
            "_P5.00mm_Horizontal"
        ),
        "value": value,
        "purpose": purpose,
    }


def maxbox_board() -> CustomBoard:
    """MAXBOX, from Afrizona's MAXBOX documentation (AFRZ/MAXDT003-2025, version 1.3).

    An ESP32 monitoring box: 19 V to 30 V in, a 12 V battery that rides through outages, five
    relay outputs (four outputs and a fan), two HC-SR04 level sensors, temperature and
    humidity, a flood input, a gas sensor, two current clamps, three signalling LEDs, eight
    customizable inputs, an MCP23017 expander that drives the relays, the LEDs and the inputs,
    I2C headers for a display and for more expanders, and sockets for a SIM800L GSM module and
    an ENC28J60 Ethernet module.

    Where the board here differs from the document: the document accepts 5 V to 30 V, but the
    library's battery-backup block float-charges from 18 V up (after the input diode), so this
    board takes 19 V to 30 V; the document's DHT11 is the DHT22 block
    (the library has no DHT11), its two adjustable LM2575 regulators are the 2 A buck blocks,
    and its supply sensing is limited to the battery, because the ESP32 has four analog pins
    and the gas sensor and both current clamps use three of them.
    """
    expander_pins = [f"GPA{n}" for n in range(8)] + [f"GPB{n}" for n in range(8)]
    relays = ("out1", "out2", "out3", "out4", "fan")
    lights = ("led_signal", "led_gsm", "led_wifi")
    inputs = tuple(f"in{n}" for n in range(1, 9))
    # What each of the expander's 16 pins does, in order: relays, lights, then the inputs.
    driven = [*relays, *lights, *inputs]
    # dict[str, Any]: the items mix plain dicts (dict[str, str]) and ones with lists or numbers.
    blocks: list[dict[str, Any]] = [
        {
            "instance_id": "power",
            "block": "power-input-24v",
            "label": "Power input 19 V to 30 V",
            "parameters": {"supply_min_v": 19.0, "supply_max_v": 30.0},
        },
        {"instance_id": "backup", "block": "battery-backup-12v", "label": "12 V battery"},
        {
            "instance_id": "supply",
            "block": "buck-lmr36520",
            "label": "5 V supply",
            "parameters": {"output_v": 5.0},
        },
        {
            "instance_id": "gsmpower",
            "block": "buck-lmr36520",
            "label": "GSM supply",
            "parameters": {"output_v": 4.0},
        },
        {"instance_id": "esp", "block": "mcu-esp32-devkitc", "label": "ESP32 DevKit V1"},
        {"instance_id": "expander", "block": "expander-mcp23017", "label": "Internal expander"},
        {"instance_id": "display", "block": "i2c-header", "label": "I2C display"},
        {"instance_id": "extra", "block": "i2c-header", "label": "I2C expanders"},
        {"instance_id": "gsm", "block": "gsm-sim800l", "label": "GSM module (SIM800L)"},
        {"instance_id": "eth", "block": "ethernet-enc28j60", "label": "Ethernet (ENC28J60)"},
        {"instance_id": "level1", "block": "input-hcsr04", "label": "Fluid 1 (ultrasonic)"},
        {"instance_id": "level2", "block": "input-hcsr04", "label": "Fluid 2 (ultrasonic)"},
        {"instance_id": "climate", "block": "input-dht22", "label": "Temperature and humidity"},
        {"instance_id": "flood", "block": "input-contact", "label": "Flood sensor"},
        {"instance_id": "gas", "block": "input-mq2", "label": "Gas and smoke (MQ-2)"},
        {
            "instance_id": "sct1",
            "block": "input-sct013",
            "label": "Current clamp 1",
            "parameters": {"full_scale_a": 30.0},
        },
        {
            "instance_id": "sct2",
            "block": "input-sct013",
            "label": "Current clamp 2",
            "parameters": {"full_scale_a": 30.0},
        },
        *(
            {"instance_id": r, "block": "relay-g5le", "label": label}
            for r, label in zip(
                relays, ("Output 1", "Output 2", "Output 3", "Output 4", "Fan"), strict=True
            )
        ),
        *(
            {"instance_id": led, "block": "indicator-led", "label": label}
            for led, label in zip(lights, ("Signal", "GSM", "Wi-Fi"), strict=True)
        ),
        *(
            {"instance_id": i, "block": "input-contact", "label": f"Input {n}"}
            for n, i in enumerate(inputs, start=1)
        ),
    ]
    ground = [
        "power", "backup", "supply", "gsmpower", "esp", "expander", "display", "extra", "gsm",
        "eth", "level1", "level2", "climate", "flood", "gas", "sct1", "sct2", *relays, *lights,
        *inputs,
    ]  # fmt: skip
    nets: list[dict[str, Any]] = [
        {"name": "VIN", "members": [_end("J1", "1"), _end("power", "VIN")]},
        {"name": "+VIN", "members": [_end("power", "VOUT"), _end("backup", "VIN")]},
        {
            "name": "+VSYS",
            "members": [_end("backup", "VOUT"), _end("supply", "VIN"), _end("gsmpower", "VIN")],
        },
        {
            "name": "+5V",
            "members": [
                _end("supply", "VOUT"),
                _end("esp", "V5"),
                _end("gas", "V5"),
                _end("level1", "VCC"),
                _end("level2", "VCC"),
                *(_end(r, "VCOIL") for r in relays),
            ],
        },
        {
            "name": "+3V3",
            "members": [
                _end("esp", "V3V3"),
                _end("expander", "VDD"),
                _end("display", "VDD"),
                _end("extra", "VDD"),
                _end("gsm", "V3V3"),
                _end("eth", "V3V3"),
                _end("climate", "VDD"),
                _end("flood", "V3V3"),
                _end("sct1", "V3V3"),
                _end("sct2", "V3V3"),
                *(_end(i, "V3V3") for i in inputs),
            ],
        },
        {"name": "+4V_GSM", "members": [_end("gsmpower", "VOUT"), _end("gsm", "VBAT")]},
        {"name": "GND", "members": [_end("J1", "2"), *(_end(b, "GND") for b in ground)]},
        # I2C: the expander, the display header and the expansion header share one bus.
        {
            "name": "SDA",
            "members": [
                _end("esp", "IO21"),
                _end("expander", "SDA"),
                _end("display", "SDA"),
                _end("extra", "SDA"),
            ],
        },
        {
            "name": "SCL",
            "members": [
                _end("esp", "IO22"),
                _end("expander", "SCL"),
                _end("display", "SCL"),
                _end("extra", "SCL"),
            ],
        },
        # What the expander drives (relays and lights) and reads (the eight inputs).
        *(
            {"name": name.upper(), "members": [_end("expander", pin), _end(name, port)]}
            for name, pin, port in zip(driven, expander_pins, ["IN"] * 8 + ["OUT"] * 8, strict=True)
        ),
        # Ethernet on the ESP32's SPI pins.
        {"name": "ETH_SCK", "members": [_end("esp", "IO18"), _end("eth", "SCK")]},
        {"name": "ETH_MISO", "members": [_end("esp", "IO19"), _end("eth", "MISO")]},
        {"name": "ETH_MOSI", "members": [_end("esp", "IO23"), _end("eth", "MOSI")]},
        {"name": "ETH_CS", "members": [_end("esp", "IO5"), _end("eth", "CS")]},
        {"name": "ETH_INT", "members": [_end("esp", "IO33"), _end("eth", "INT")]},
        {"name": "ETH_RESET", "members": [_end("esp", "IO32"), _end("eth", "RESET")]},
        # GSM on the second UART.
        {"name": "GSM_TX", "members": [_end("esp", "IO17"), _end("gsm", "TX")]},
        {"name": "GSM_RX", "members": [_end("esp", "IO16"), _end("gsm", "RX")]},
        {"name": "GSM_RESET", "members": [_end("esp", "IO14"), _end("gsm", "RESET")]},
        # Sensors on the controller.
        {"name": "FLUID1_TRIG", "members": [_end("esp", "IO25"), _end("level1", "TRIG")]},
        {"name": "FLUID1_ECHO", "members": [_end("esp", "IO26"), _end("level1", "ECHO")]},
        {"name": "FLUID2_TRIG", "members": [_end("esp", "IO27"), _end("level2", "TRIG")]},
        {"name": "FLUID2_ECHO", "members": [_end("esp", "IO13"), _end("level2", "ECHO")]},
        {"name": "DHT", "members": [_end("esp", "IO4"), _end("climate", "DATA")]},
        {"name": "FLOOD", "members": [_end("esp", "IO2"), _end("flood", "OUT")]},
        {"name": "GAS", "members": [_end("esp", "IO34"), _end("gas", "OUT")]},
        {"name": "CURRENT1", "members": [_end("esp", "IO35"), _end("sct1", "OUT")]},
        {"name": "CURRENT2", "members": [_end("esp", "IO36"), _end("sct2", "OUT")]},
        {
            "name": "BATTERY_SENSE",
            "members": [_end("esp", "IO39"), _end("backup", "BATTERY_SENSE")],
        },
    ]
    return CustomBoard.model_validate(
        {
            "outline": {"width_mm": 260, "height_mm": 180},
            "mcu": "esp",
            "blocks": blocks,
            "parts": [
                _screw(
                    "J1", "Power in", "Supply input, 19 V to 30 V: pin 1 positive, pin 2 ground."
                ),
            ],
            "nets": nets,
        }
    )


STARTERS = {
    "industrial": starter_board,
    "monitoring": monitoring_board,
    "maxbox": maxbox_board,
}
