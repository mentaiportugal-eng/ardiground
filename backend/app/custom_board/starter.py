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
