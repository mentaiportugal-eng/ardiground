"""Write Ardiground's own footprints, for parts KiCad's library doesn't have.

ESP32-DevKitC-V4_Socket: two 1x19 female headers for Espressif's ESP32-DevKitC V4, from its
dimension drawing (https://dl.espressif.com/dl/schematics/esp32_devkitc_v4_dimensions.pdf):
rows 25.40 mm apart at a 2.54 mm pitch, the board 27.94 x 48.26 mm with the first pins 1.30 mm
from its top edge, and the antenna reaching 6.04 mm past that edge, 18.00 mm wide. Pads are
numbered counter-clockwise from the top left (KiCad's Conn_02x19_Counter_Clockwise): the left
header (J2 on the DevKitC) 1-19 downwards, the right header (J3) 20-38 upwards.

Run from backend/: python scripts/make_own_footprints.py
"""

import uuid
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "app/custom_board/kicad/own/Ardiground.pretty"
NAMESPACE = uuid.UUID("2f7c51d4-6b1e-4f43-9d55-6c1f0b8a9e21")

PITCH, ROWS_APART, PINS = 2.54, 25.40, 19
BOARD_W, BOARD_H = 27.94, 48.26
TOP_TO_PIN1, SIDE_TO_PIN = 1.30, (BOARD_W - ROWS_APART) / 2
ANTENNA_W, ANTENNA_OUT = 18.00, 6.04


def _id(name: str) -> str:
    return str(uuid.uuid5(NAMESPACE, name))


def _line(
    layer: str, a: tuple[float, float], b: tuple[float, float], width: float, key: str
) -> str:
    return (
        f"\t(fp_line\n\t\t(start {a[0]:.4g} {a[1]:.4g})\n\t\t(end {b[0]:.4g} {b[1]:.4g})\n"
        f"\t\t(stroke\n\t\t\t(width {width})\n\t\t\t(type solid)\n\t\t)\n"
        f'\t\t(layer "{layer}")\n\t\t(uuid "{_id(key)}")\n\t)\n'
    )


def _outline(layer: str, points: list[tuple[float, float]], width: float, key: str) -> str:
    return "".join(
        _line(layer, points[i], points[(i + 1) % len(points)], width, f"{key}{i}")
        for i in range(len(points))
    )


def _text(kind: str, value: str, at: tuple[float, float], layer: str, hide: bool = False) -> str:
    hidden = "\t\t(hide yes)\n" if hide else ""
    size = "1.27 1.27" if hide else "1 1"
    thickness = "" if hide else "\n\t\t\t\t(thickness 0.15)"
    return (
        f'\t(property "{kind}" "{value}"\n\t\t(at {at[0]:.4g} {at[1]:.4g} 0)\n'
        f'\t\t(layer "{layer}")\n{hidden}\t\t(uuid "{_id(kind)}")\n'
        f"\t\t(effects\n\t\t\t(font\n\t\t\t\t(size {size}){thickness}\n\t\t\t)\n\t\t)\n\t)\n"
    )


def devkitc_socket() -> str:
    name = "ESP32-DevKitC-V4_Socket"
    left, top = -SIDE_TO_PIN, -TOP_TO_PIN1
    right, bottom = left + BOARD_W, top + BOARD_H
    ant_left = left + (BOARD_W - ANTENNA_W) / 2
    ant_right, ant_top = ant_left + ANTENNA_W, top - ANTENNA_OUT
    # The DevKitC with its antenna, as it sits in the socket.
    body = [
        (left, top), (ant_left, top), (ant_left, ant_top), (ant_right, ant_top),
        (ant_right, top), (right, top), (right, bottom), (left, bottom),
    ]  # fmt: skip
    m = 0.25
    court = [
        (left - m, top - m), (ant_left - m, top - m), (ant_left - m, ant_top - m),
        (ant_right + m, ant_top - m), (ant_right + m, top - m), (right + m, top - m),
        (right + m, bottom + m), (left - m, bottom + m),
    ]  # fmt: skip
    s = 0.11
    silk = [
        (left - s, top - s),
        (right + s, top - s),
        (right + s, bottom + s),
        (left - s, bottom + s),
    ]
    out = [
        f'(footprint "{name}"\n\t(version 20240108)\n\t(generator "ardiground")\n'
        '\t(generator_version "1")\n\t(layer "F.Cu")\n'
        '\t(descr "Socket for an Espressif ESP32-DevKitC V4: two 1x19 female headers 25.40 mm '
        "apart, 2.54 mm pitch, from Espressif's dimension drawing. The courtyard includes the "
        'antenna, which reaches 6.04 mm past the top edge.")\n'
        '\t(tags "ESP32 DevKitC socket header 2x19")\n',
        _text("Reference", "REF**", (ROWS_APART / 2, bottom + 1.5), "F.SilkS"),
        _text("Value", name, (ROWS_APART / 2, bottom + 3.0), "F.Fab"),
        _text("Footprint", "", (0, 0), "F.Fab", hide=True),
        # Empty, as in KiCad's own footprints: the symbol carries the datasheet.
        _text(
            "Datasheet",
            "",
            (0, 0),
            "F.Fab",
            hide=True,
        ),
        _text("Description", "", (0, 0), "F.Fab", hide=True),
        "\t(attr through_hole)\n",
        _outline("F.Fab", body, 0.1, "fab"),
        _outline("F.CrtYd", court, 0.05, "court"),
        _outline("F.SilkS", silk, 0.12, "silk"),
        # Pin 1 marker beside the first pad.
        _line("F.SilkS", (left - 0.6, -0.8), (left - 0.6, 0.8), 0.12, "pin1"),
        f'\t(fp_text user "ANTENNA"\n\t\t(at {ROWS_APART / 2:.4g} {(top + ant_top) / 2:.4g} 0)\n'
        f'\t\t(layer "F.Fab")\n\t\t(uuid "{_id("antenna")}")\n'
        "\t\t(effects\n\t\t\t(font\n\t\t\t\t(size 1 1)\n"
        "\t\t\t\t(thickness 0.15)\n\t\t\t)\n\t\t)\n\t)\n",
    ]
    for n in range(1, 2 * PINS + 1):
        if n <= PINS:
            x, y = 0.0, (n - 1) * PITCH
        else:
            x, y = ROWS_APART, (2 * PINS - n) * PITCH
        shape = "rect" if n == 1 else "oval"
        out.append(
            f'\t(pad "{n}" thru_hole {shape}\n\t\t(at {x:.4g} {y:.4g})\n\t\t(size 1.7 1.7)\n'
            '\t\t(drill 1)\n\t\t(layers "*.Cu" "*.Mask")\n\t\t(remove_unused_layers no)\n'
            f'\t\t(uuid "{_id(f"pad{n}")}")\n\t)\n'
        )
    out.append(")\n")
    return "".join(out)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / "ESP32-DevKitC-V4_Socket.kicad_mod"
    path.write_text(devkitc_socket(), encoding="utf-8", newline="\n")
    print(f"wrote {path}")


if __name__ == "__main__":
    main()
