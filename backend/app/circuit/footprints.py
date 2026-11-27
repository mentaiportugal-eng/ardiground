"""Where each part's pins physically sit, in canvas units. Rendering and placement both read this.

Header order comes from the same documents as the pin names. Exceptions are recorded in
`pin_layout`: "documented" means the source lists the pins in header order, "catalogue_order"
means they are simply evenly spaced, and "standard" means the board's published pinout figure,
which could not be machine-read. Drawn sizes follow recorded dimensions where they exist;
parts too small to draw legibly are enlarged, so artwork is not to scale.
"""

from collections.abc import Sequence
from typing import Literal

from pydantic import BaseModel

_MM = 5.5
_PITCH = 14

Side = Literal["top", "bottom", "left", "right"]
PinLayout = Literal["documented", "standard", "catalogue_order"]


class FootprintPin(BaseModel):
    name: str
    x: float
    y: float
    side: Side
    # A net can reach several header pins, such as GND; only the first is an edit target.
    primary: bool = True


class Footprint(BaseModel):
    art: str
    width: float
    height: float
    pin_layout: PinLayout
    pins: list[FootprintPin]


Placed = tuple[str, float, float, Side]


def _build(
    art: str, width: float, height: float, layout: PinLayout, placed: list[Placed]
) -> Footprint:
    seen: set[str] = set()
    pins: list[FootprintPin] = []
    for name, x, y, side in placed:
        pins.append(FootprintPin(name=name, x=x, y=y, side=side, primary=name not in seen))
        seen.add(name)
    return Footprint(art=art, width=width, height=height, pin_layout=layout, pins=pins)


def _column(names: Sequence[str], x: float, top: float, side: Side) -> list[Placed]:
    return [(name, x, top + i * _PITCH, side) for i, name in enumerate(names)]


def _row(
    names: Sequence[str], left: float, y: float, side: Side, step: float = _PITCH
) -> list[Placed]:
    return [(name, left + i * step, y, side) for i, name in enumerate(names)]


_ESP32_J2 = [
    "3V3",
    "EN",
    "VP",
    "VN",
    "IO34",
    "IO35",
    "IO32",
    "IO33",
    "IO25",
    "IO26",
    "IO27",
    "IO14",
    "IO12",
    "GND",
    "IO13",
    "D2",
    "D3",
    "CMD",
    "5V",
]
_ESP32_J3 = [
    "GND",
    "IO23",
    "IO22",
    "TX",
    "RX",
    "IO21",
    "GND",
    "IO19",
    "IO18",
    "IO5",
    "IO17",
    "IO16",
    "IO4",
    "IO0",
    "IO2",
    "IO15",
    "D1",
    "D0",
    "CLK",
]
_NANO_D = ["D1/TX1", "D0/RX0", *(f"D{n}" for n in range(2, 14)), "Reset", "GND"]
_NANO_A = ["+3V3", *(f"A{n}" for n in range(8)), "+5V", "Reset", "GND", "VIN"]
_PICO_L = [
    "GP0",
    "GP1",
    "GND",
    "GP2",
    "GP3",
    "GP4",
    "GP5",
    "GND",
    "GP6",
    "GP7",
    "GP8",
    "GP9",
    "GND",
    "GP10",
    "GP11",
    "GP12",
    "GP13",
    "GND",
    "GP14",
    "GP15",
]
_PICO_R = [
    "VBUS",
    "VSYS",
    "GND",
    "3V3_EN",
    "3V3",
    "ADC_VREF",
    "GP28",
    "AGND",
    "GP27",
    "GP26",
    "RUN",
    "GP22",
    "GND",
    "GP21",
    "GP20",
    "GP19",
    "GP18",
    "GND",
    "GP17",
    "GP16",
]
_UNO_POWER = ["IOREF", "Reset", "+3V3", "+5V", "GND", "GND", "VIN"]
_UNO_ANALOG = ["A0", "A1", "A2", "A3", "A4/SDA", "A5/SCL"]
_UNO_DIGITAL_RIGHT = [f"D{n}" for n in range(8)]
_UNO_DIGITAL_LEFT = ["D8", "D9", "D10/SS", "D11/MOSI", "D12/MISO", "D13/SCK", "GND", "AREF"]


def _dual(
    art: str, width: float, left: Sequence[str], right: Sequence[str], layout: PinLayout
) -> Footprint:
    top = 66.0
    rows = max(len(left), len(right))
    placed = [*_column(left, 9, top, "left"), *_column(right, width - 9, top, "right")]
    return _build(art, width, top + rows * _PITCH + 26, layout, placed)


def _uno() -> Footprint:
    width, height = 378.0, 294.0
    placed: list[Placed] = []
    placed += [(n, 352 - i * _PITCH, 9, "top") for i, n in enumerate(_UNO_DIGITAL_RIGHT)]
    placed += [(n, 232 - i * _PITCH, 9, "top") for i, n in enumerate(_UNO_DIGITAL_LEFT)]
    placed += _row(_UNO_POWER, 130, height - 9, "bottom")
    placed += _row(_UNO_ANALOG, 244, height - 9, "bottom")
    return _build("uno", width, height, "documented", placed)


def _mega() -> Footprint:
    width, height = 572.0, 330.0
    top = [
        "D21/SCL",
        "D20/SDA",
        "AREF",
        "GND",
        *(f"D{n}" for n in range(13, -1, -1)),
        *(f"D{n}" for n in range(14, 20)),
        "D20/SDA",
        "D21/SCL",
    ]
    bottom = [*_UNO_POWER, *(f"A{n}" for n in range(16))]
    placed = _row(top, 70, 9, "top", 13.5) + _row(bottom, 100, height - 9, "bottom", 13.5)
    even = ["+5V", *(f"D{n}" for n in range(22, 54, 2)), "GND"]
    odd = ["+5V", *(f"D{n}" for n in range(23, 54, 2)), "GND"]
    placed += _column(even, width - 46, 34, "right")
    placed += _column(odd, width - 9, 34, "right")
    return _build("mega", width, height, "documented", placed)


_NODEMCU_LEFT = [
    "3V3",
    "GND",
    "TX",
    "RX",
    "D8",
    "D7",
    "D6",
    "D5",
    "GND",
    "3V3",
    "D4",
    "D3",
    "D2",
    "D1",
    "D0",
]
_NODEMCU_RIGHT = [
    "VIN",
    "GND",
    "RST",
    "EN",
    "3V3",
    "GND",
    "SK",
    "SO",
    "SC",
    "S1",
    "S2",
    "S3",
    "VU",
    "GND",
    "A0",
]


def _boards() -> dict[str, Footprint]:
    return {
        "mauser-096-6784-nodemcu-v3": _dual(
            "nodemcu", 150, _NODEMCU_LEFT, _NODEMCU_RIGHT, "documented"
        ),
        "esp32-devkitc-v4-wroom-32e": _dual("esp32", 154, _ESP32_J2, _ESP32_J3, "documented"),
        "arduino-nano": _dual("nano", 112, _NANO_D, _NANO_A, "documented"),
        "raspberry-pi-pico": _dual("pico", 124, _PICO_L, _PICO_R, "standard"),
        "arduino-uno-r3": _uno(),
        "arduino-mega-2560-r3": _mega(),
    }


_BOARDS = _boards()
_MODULE_ART = {
    "adafruit-oled-128x64-326": ("oled", 170.0, 150.0, "top"),
    "mauser-096-7806-oled-128x64": ("oled", 170.0, 150.0, "top"),
    "adafruit-tft-18-358": ("tft", 308.0, 188.0, "top"),
    "hc-sr04": ("sonar", 248.0, 112.0, "bottom"),
    "aosong-am2302-dht22": ("dht", 84.0, 132.0, "bottom"),
    "tdk-ps1240-buzzer": ("buzzer", 92.0, 92.0, "bottom"),
    "kingbright-wp7113srd-d": ("led", 56.0, 92.0, "bottom"),
    "mauser-017-0210-led-5mm-red": ("led", 56.0, 92.0, "bottom"),
    "seeed-grove-4-digit-display": ("tm1637", 231.0, 132.0, "bottom"),
}


def footprint_for(slug: str, category: str, pin_names: Sequence[str]) -> Footprint:
    """Every catalogue pin gets a position, so nothing depends on artwork existing."""
    board = _BOARDS.get(slug)
    if board is not None:
        return board
    if slug in ("omron-b3f-1000", "omron-b3f-1025") and len(pin_names) == 2:
        placed: list[Placed] = [
            (pin_names[0], 0, 40, "left"),
            (pin_names[1], 80, 40, "right"),
        ]
        return _build("button", 80, 80, "catalogue_order", placed)
    if slug == "generic-resistor" and len(pin_names) == 2:
        placed_r: list[Placed] = [
            (pin_names[0], 0, 18, "left"),
            (pin_names[1], 110, 18, "right"),
        ]
        return _build("resistor", 110, 36, "catalogue_order", placed_r)
    module = _MODULE_ART.get(slug)
    if module is not None:
        art, width, height, edge = module
        span = _PITCH * max(len(pin_names) - 1, 0)
        step = (
            _PITCH if span + 40 >= width else min(24.0, (width - 40) / max(len(pin_names) - 1, 1))
        )
        left = (width - step * max(len(pin_names) - 1, 0)) / 2
        y = 9.0 if edge == "top" else height - 9
        side: Side = "top" if edge == "top" else "bottom"
        return _build(art, width, height, "catalogue_order", _row(pin_names, left, y, side, step))
    height = 48.0 + max(len(pin_names), 1) * _PITCH + 14
    art = "chip" if category == "display" else "module"
    return _build(art, 150, height, "catalogue_order", _column(pin_names, 9, 54, "left"))
