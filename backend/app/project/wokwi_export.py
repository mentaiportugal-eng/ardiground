"""Exports a project as the files of a Wokwi project (https://wokwi.com), to simulate it there.

Wokwi has no documented way to open a project from another site, so this makes the files a
person pastes into a new Wokwi project: diagram.json (the circuit), the sketch and its files,
and libraries.txt. Built for boards Ardiground can't simulate itself, such as the ESP32.

Every Wokwi part type and pin name below was checked against Wokwi's reference
(docs.wokwi.com/parts/<type>; the ESP32 board in github.com/wokwi/wokwi-boards,
boards/esp32-devkit-c-v4/board.json). A part or pin without a confirmed match isn't guessed:
it's listed in the README for the person to add by hand.
"""

import io
import json
import re
import zipfile
from dataclasses import dataclass, field

from app.firmware.services.firmware_validator import main_file
from app.schemas.project_spec import BOARD_INSTANCE_ID, PinRef, ProjectSpec

BOARD_ID = "board"


@dataclass(frozen=True)
class WokwiBoard:
    type: str
    # Wokwi's name for each Ardiground pin name, or None to keep it out.
    pin: "PinMapper"
    new_project: str
    # Boards whose Serial Monitor needs wiring to TX/RX. Wokwi's Uno and Mega connect it
    # automatically (docs.wokwi.com/guides/serial-monitor).
    serial_wires: bool = False


class PinMapper:
    def __init__(self, fixed: dict[str, str], numbered: re.Pattern[str]) -> None:
        self.fixed = fixed
        self.numbered = numbered

    def __call__(self, name: str) -> str | None:
        head = name.split("/")[0]
        if head in self.fixed:
            return self.fixed[head]
        match = self.numbered.fullmatch(head)
        return match.group(1) if match else None


_ESP32_PASS = {"3V3", "5V", "EN", "VP", "VN", "TX", "RX", "D0", "D1", "D2", "D3", "CMD", "CLK"}
BOARDS: dict[str, WokwiBoard] = {
    # board.json pins: 3V3, EN, VP, VN, 34 … 12, GND.1, 13, D2, D3, CMD, 5V, GND.2, 23, 22, TX, RX,
    # 21, GND.3, 19, 18, 5, 17, 16, 4, 0, 2, 15, D1, D0, CLK. Ardiground writes GPIOs as IO25.
    "esp32-devkitc-v4-wroom-32e": WokwiBoard(
        type="board-esp32-devkit-c-v4",
        pin=PinMapper({**{p: p for p in _ESP32_PASS}, "GND": "GND.1"}, re.compile(r"IO(\d+)")),
        new_project="https://wokwi.com/projects/new/esp32",
        serial_wires=True,
    ),
    # wokwi-arduino-uno pins: 0-13, A0-A5, GND.1-3, VIN, 5V, and 3.3V (not simulated).
    "arduino-uno-r3": WokwiBoard(
        type="wokwi-arduino-uno",
        pin=PinMapper(
            {
                "+5V": "5V",
                "+3V3": "3.3V",
                "VIN": "VIN",
                "GND": "GND.1",
                **{f"A{i}": f"A{i}" for i in range(6)},
            },
            re.compile(r"D(\d+)"),
        ),
        new_project="https://wokwi.com/projects/new/arduino-uno",
    ),
    # wokwi-arduino-mega pins: 0-53, A0-A15, VIN, 5V, GND.1-5, and 3.3V (not simulated).
    "arduino-mega-2560-r3": WokwiBoard(
        type="wokwi-arduino-mega",
        pin=PinMapper(
            {
                "+5V": "5V",
                "+3V3": "3.3V",
                "VIN": "VIN",
                "GND": "GND.1",
                **{f"A{i}": f"A{i}" for i in range(16)},
            },
            re.compile(r"D(\d+)"),
        ),
        new_project="https://wokwi.com/projects/new/arduino-mega",
    ),
}


@dataclass(frozen=True)
class WokwiPart:
    type: str
    pins: dict[str, str]
    attrs: dict[str, str] = field(default_factory=dict)


PARTS: dict[str, WokwiPart] = {
    # wokwi-led: A (anode), C (cathode).
    "kingbright-wp7113srd-d": WokwiPart(
        "wokwi-led", {"Anode": "A", "Cathode": "C"}, {"color": "red"}
    ),
    # wokwi-pushbutton: 1.l/1.r are one contact, 2.l/2.r the other; pressing joins them.
    "omron-b3f-1000": WokwiPart("wokwi-pushbutton", {"Signal": "1.l", "Common": "2.l"}),
    # wokwi-buzzer: 1 is negative, 2 positive.
    "tdk-ps1240-buzzer": WokwiPart("wokwi-buzzer", {"Signal": "2", "Ground": "1"}),
    # wokwi-dht22: VCC, SDA (data), NC, GND.
    "aosong-am2302-dht22": WokwiPart(
        "wokwi-dht22", {"Red": "VCC", "Yellow": "SDA", "Black": "GND"}
    ),
    # wokwi-hc-sr04: VCC, TRIG, ECHO, GND.
    "hc-sr04": WokwiPart(
        "wokwi-hc-sr04", {"Vcc": "VCC", "Trig": "TRIG", "Echo": "ECHO", "GND": "GND"}
    ),
    # wokwi-tm1637-7segment: CLK, DIO, VCC, GND.
    "seeed-grove-4-digit-display": WokwiPart(
        "wokwi-tm1637-7segment", {"CLK": "CLK", "DIO": "DIO", "VCC": "VCC", "GND": "GND"}
    ),
    # board-ssd1306: GND, VCC, SCL, SDA (I2C address 0x3c). It has no reset pin.
    "adafruit-oled-128x64-326": WokwiPart(
        "board-ssd1306", {"Vin": "VCC", "GND": "GND", "Data": "SDA", "Clk": "SCL"}
    ),
}

_WIRE_COLOURS = {"ground": "black", "power": "red"}


class WokwiUnsupported(ValueError):
    """The project's board has no Wokwi equivalent this exporter knows."""


@dataclass
class WokwiExport:
    files: dict[str, str]
    new_project: str
    left_out: list[str]


def _part_id(ref: PinRef) -> str:
    return BOARD_ID if ref.instance_id == BOARD_INSTANCE_ID else f"{ref.instance_id}{ref.unit + 1}"


def export(spec: ProjectSpec, project_name: str, names: dict[str, str]) -> WokwiExport:
    """The Wokwi files for a project. `names` gives each catalogue slug's display name."""
    if spec.board is None or spec.board.slug not in BOARDS:
        raise WokwiUnsupported("This board can't be exported to Wokwi yet.")
    board = BOARDS[spec.board.slug]
    left_out: list[str] = []
    slugs: dict[str, str] = {}
    parts: list[dict[str, object]] = [
        {"type": board.type, "id": BOARD_ID, "top": 0, "left": 0, "attrs": {}}
    ]
    positions = spec.circuit_layout.positions
    column = 0
    for extra in spec.boards:
        title = extra.label or names.get(extra.slug, extra.slug)
        left_out.append(
            f"{title}: only the main board is exported, so add this board, its code and its "
            "wires in Wokwi by hand."
        )
    for component in spec.components:
        slugs[component.instance_id] = component.slug
        mapped = PARTS.get(component.slug)
        title = component.label or names.get(component.slug, component.slug)
        if mapped is None:
            left_out.append(f"{title}: no matching Wokwi part. Add one by hand.")
            continue
        for unit in range(component.quantity):
            placed = positions.get(f"{component.instance_id}:{unit}")
            left = placed.x if placed else 260 + 110 * column
            top = placed.y if placed else 0
            column += 1
            part: dict[str, object] = {
                "type": mapped.type,
                "id": f"{component.instance_id}{unit + 1}",
                "top": round(top, 1),
                "left": round(left, 1),
                "attrs": dict(mapped.attrs),
            }
            if placed and placed.rotation:
                part["rotate"] = placed.rotation
            parts.append(part)

    def wokwi_pin(ref: PinRef) -> str | None:
        if ref.instance_id == BOARD_INSTANCE_ID:
            return board.pin(ref.pin)
        mapped = PARTS.get(slugs.get(ref.instance_id, ""))
        return mapped.pins.get(ref.pin) if mapped else None

    connections: list[list[object]] = []
    if board.serial_wires:
        # Wokwi's Serial Monitor on the board's UART: its RX takes the board's TX, and back.
        connections += [
            [f"{BOARD_ID}:TX", "$serialMonitor:RX", "", []],
            [f"{BOARD_ID}:RX", "$serialMonitor:TX", "", []],
        ]

    def exported(ref: PinRef) -> bool:
        """Whether the part at this end is in the diagram (the board, or a mapped part)."""
        return ref.instance_id == BOARD_INSTANCE_ID or slugs.get(ref.instance_id, "") in PARTS

    for wire in spec.connections:
        source, target = wokwi_pin(wire.source), wokwi_pin(wire.target)
        if source is None or target is None:
            # Wires to a part that isn't in the diagram are covered by that part's note.
            if exported(wire.source) and exported(wire.target):
                left_out.append(
                    f"Wire {wire.source.instance_id}:{wire.source.pin} to "
                    f"{wire.target.instance_id}:{wire.target.pin}: no matching Wokwi pin."
                )
            continue
        colour = _WIRE_COLOURS.get(wire.signal_type or "", "green")
        connections.append(
            [f"{_part_id(wire.source)}:{source}", f"{_part_id(wire.target)}:{target}", colour, []]
        )
    resistors = [
        c for wire in spec.connections for c in wire.constraints if "resistor" in c.lower()
    ]
    if resistors:
        left_out.append(
            "Resistors named in the wiring notes aren't drawn; add them to match the real circuit."
        )

    diagram = {
        "version": 1,
        "author": "Ardiground",
        "editor": "wokwi",
        "parts": parts,
        "connections": connections,
    }
    files: dict[str, str] = {"diagram.json": json.dumps(diagram, indent=2) + "\n"}
    main = main_file(list(spec.firmware.files))
    for source_file in spec.firmware.files:
        # Wokwi runs the sketch named sketch.ino; the other files keep their names.
        name = "sketch.ino" if main and source_file.path == main.path else source_file.path
        files[name] = source_file.content
    library_lines = [
        f"{lib.name}@{lib.version}" if lib.version else lib.name for lib in spec.firmware.libraries
    ]
    files["libraries.txt"] = "# Libraries this project uses, from Ardiground.\n" + "".join(
        f"{line}\n" for line in library_lines
    )
    files["README.txt"] = _readme(project_name, board.new_project, sorted(files), left_out)
    return WokwiExport(files=files, new_project=board.new_project, left_out=left_out)


def _readme(project: str, new_project: str, names: list[str], left_out: list[str]) -> str:
    lines = [
        f"{project}: files for Wokwi (https://wokwi.com), exported from Ardiground.",
        "",
        f"1. Open a new Wokwi project for this board: {new_project}",
        "2. Replace the contents of diagram.json and sketch.ino with these files.",
        "3. Add each other file with the + button above the editor, using the same name:",
        *[f"   - {n}" for n in names if n not in ("diagram.json", "sketch.ino", "README.txt")],
        "4. Press the green Start button to run the simulation.",
        "",
        "Parts and pins use Wokwi's own parts, so they may look different from Ardiground.",
    ]
    if left_out:
        lines += [
            "",
            "Not included (add these in Wokwi yourself):",
            *[f"- {item}" for item in left_out],
        ]
    return "\n".join(lines) + "\n"


def zip_files(files: dict[str, str]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, body in files.items():
            archive.writestr(name, body)
    return buffer.getvalue()
