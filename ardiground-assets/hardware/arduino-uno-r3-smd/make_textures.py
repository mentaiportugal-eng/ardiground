"""Draw the PCB textures for the Arduino Uno R3 SMD model.

Copper, pads, vias and hidden pin labels come from Arduino's official Rev3 board file.
Text that is visible in the reference photo is placed from the photo, and reproduced only
where it can actually be read. Colours are sampled from the photo.

Run with any Python that has Pillow:  python make_textures.py
"""
import math
import os
import xml.etree.ElementTree as ET

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
BRD = os.path.join(HERE, "source", "arduino_Uno_Rev3-02-TH.brd")
OUT = os.path.join(HERE, "textures")

LENGTH, WIDTH = 68.58, 53.34
PX = 30  # pixels per mm
SS = 2  # supersampling
W, H = round(LENGTH * PX), round(WIDTH * PX)

MASK = (6, 85, 138)
TRACE = (20, 118, 184)
VIA_RING = (12, 98, 156)
DRILL = (9, 42, 66)
TIN = (205, 199, 182)
GOLD = (188, 160, 96)
SILK = (232, 233, 235, 255)
BOTTOM_MASK = (6, 80, 130)

BOLD = "C:/Windows/Fonts/arialbd.ttf"
THIN = "C:/Windows/Fonts/arial.ttf"

# The through-hole ATmega does not exist on the SMD board, so its pads and tracks are left out.
DIP_ZONE = (28.0, 11.0, 64.5, 21.8)
SKIP_ELEMENTS = {"ZU4", "U$1", "FD1", "FD2", "FD3"}


def px(x, y):
    return (x * PX * SS, (WIDTH - y) * PX * SS)


def in_dip(x, y):
    return DIP_ZONE[0] <= x <= DIP_ZONE[2] and DIP_ZONE[1] <= y <= DIP_ZONE[3]


def rot_of(attr):
    attr = attr or "R0"
    return attr.startswith("M"), float(attr.lstrip("MSR") or 0)


def place(ex, ey, angle, mirror, x, y):
    if mirror:
        x = -x
    a = math.radians(angle)
    return ex + x * math.cos(a) - y * math.sin(a), ey + x * math.sin(a) + y * math.cos(a)


def canvas(colour):
    return Image.new("RGB", (W * SS, H * SS), colour)


def line(draw, a, b, width, colour):
    w = max(1, round(width * PX * SS))
    draw.line([px(*a), px(*b)], fill=colour, width=w)
    r = w / 2
    for x, y in (px(*a), px(*b)):
        draw.ellipse([x - r, y - r, x + r, y + r], fill=colour)


def disc(draw, x, y, r, colour):
    cx, cy = px(x, y)
    rp = r * PX * SS
    draw.ellipse([cx - rp, cy - rp, cx + rp, cy + rp], fill=colour)


def copper(board, layer_wire, want_top):
    """Tracks, vias and component pads for one side of the board."""
    img = canvas(MASK if want_top else BOTTOM_MASK)
    draw = ImageDraw.Draw(img)
    for signal in board.find("signals"):
        for wire in signal.findall("wire"):
            if wire.get("layer") != layer_wire:
                continue
            a = float(wire.get("x1")), float(wire.get("y1"))
            b = float(wire.get("x2")), float(wire.get("y2"))
            if want_top and (in_dip(*a) or in_dip(*b)):
                continue
            line(draw, a, b, float(wire.get("width")), TRACE)
    libraries = {lib.get("name"): lib for lib in board.find("libraries")}
    for element in board.find("elements"):
        name = element.get("name")
        if name in SKIP_ELEMENTS:
            continue
        mirror, angle = rot_of(element.get("rot"))
        ex, ey = float(element.get("x")), float(element.get("y"))
        package = next(
            p for p in libraries[element.get("library")].find("packages")
            if p.get("name") == element.get("package")
        )
        for pad in package.findall("pad"):
            x, y = place(ex, ey, angle, mirror, float(pad.get("x")), float(pad.get("y")))
            drill = float(pad.get("drill"))
            disc(draw, x, y, drill * 0.85, TIN)
            disc(draw, x, y, drill / 2, DRILL)
        if mirror != (not want_top):
            continue
        for smd in package.findall("smd"):
            x, y = place(ex, ey, angle, mirror, float(smd.get("x")), float(smd.get("y")))
            dx, dy = float(smd.get("dx")) / 2, float(smd.get("dy")) / 2
            a = math.radians(angle)
            corners = [
                (x + u * math.cos(a) - v * math.sin(a), y + u * math.sin(a) + v * math.cos(a))
                for u, v in ((-dx, -dy), (dx, -dy), (dx, dy), (-dx, dy))
            ]
            draw.polygon([px(*c) for c in corners], fill=TIN)
    for signal in board.find("signals"):
        for via in signal.findall("via"):
            x, y = float(via.get("x")), float(via.get("y"))
            if want_top and in_dip(x, y):
                continue
            disc(draw, x, y, 0.42, VIA_RING)
            disc(draw, x, y, 0.2, DRILL)
    return img


def fiducials(img):
    """Gold fiducials. FD1 and FD3 are in the official layout; FD2 is placed from the photo."""
    draw = ImageDraw.Draw(img)
    for x, y in ((6.35, 49.911), (3.73, 3.41), (50.2, 20.9)):
        disc(draw, x, y, 1.45, GOLD)
        disc(draw, x, y, 0.5, MASK)


class Silk:
    def __init__(self):
        self.image = Image.new("L", (W * SS, H * SS), 0)
        self.draw = ImageDraw.Draw(self.image)

    def text(self, text, x, y, height, rot=0, font=BOLD, fit_width=None):
        """Draw text with its baseline start at (x, y) in board mm. height is the cap height."""
        size = round(height * 1.38 * PX * SS)
        face = ImageFont.truetype(font, size)
        box = face.getbbox(text)
        tile = Image.new("L", (box[2] + 8, box[3] + 8), 0)
        ImageDraw.Draw(tile).text((4 - box[0], 4), text, font=face, fill=255)
        tile = tile.crop(tile.getbbox())
        if fit_width:
            tile = tile.resize((round(fit_width * PX * SS), tile.height), Image.LANCZOS)
        if rot:
            tile = tile.rotate(rot, expand=True, resample=Image.BICUBIC)
        cx, cy = px(x, y)
        if rot == 90:
            self.image.paste(255, (round(cx - tile.width), round(cy - tile.height)), tile)
        else:
            self.image.paste(255, (round(cx), round(cy - tile.height)), tile)

    def line(self, a, b, width=0.25):
        self.draw.line([px(*a), px(*b)], fill=255, width=round(width * PX * SS))

    def ring(self, x, y, r_out, r_in):
        cx, cy = px(x, y)
        ro, ri = r_out * PX * SS, r_in * PX * SS
        self.draw.ellipse([cx - ro, cy - ro, cx + ro, cy + ro], fill=255)
        self.draw.ellipse([cx - ri, cy - ri, cx + ri, cy + ri], fill=0)

    def box(self, x0, y0, x1, y1):
        self.draw.rectangle([*px(x0, y1), *px(x1, y0)], fill=255)

    def stadium(self, cx, cy, width, height, thickness):
        a = px(cx - width / 2, cy + height / 2)
        b = px(cx + width / 2, cy - height / 2)
        self.draw.rounded_rectangle([*a, *b], radius=height / 2 * PX * SS, outline=255,
                                    width=round(thickness * PX * SS))


def package_outlines(silk, board):
    """Printed component outlines (layer tPlace) from the official board file."""
    skip = SKIP_ELEMENTS | {"IOL", "IOH", "AD", "POWER", "X1", "X2", "Y1", "PC1", "PC2", "RESET"}
    libraries = {lib.get("name"): lib for lib in board.find("libraries")}
    for element in board.find("elements"):
        if element.get("name") in skip:
            continue
        mirror, angle = rot_of(element.get("rot"))
        if mirror:
            continue
        ex, ey = float(element.get("x")), float(element.get("y"))
        package = next(
            p for p in libraries[element.get("library")].find("packages")
            if p.get("name") == element.get("package")
        )
        for wire in package.findall("wire"):
            if wire.get("layer") != "21":
                continue
            a = place(ex, ey, angle, False, float(wire.get("x1")), float(wire.get("y1")))
            b = place(ex, ey, angle, False, float(wire.get("x2")), float(wire.get("y2")))
            silk.line(a, b, max(float(wire.get("width")), 0.15))


def silkscreen(board):
    silk = Silk()
    package_outlines(silk, board)

    # Visible in the photo, positions measured on the rectified photo.
    silk.ring(35.05, 39.0, 2.95, 1.75)
    silk.ring(41.2, 39.0, 2.95, 1.75)
    silk.box(34.0, 38.7, 36.1, 39.3)  # the logo's minus
    silk.box(40.15, 38.7, 42.25, 39.3)  # the logo's plus
    silk.box(40.9, 37.95, 41.5, 40.05)
    silk.text("ARDUINO", 32.7, 33.6, 2.05, fit_width=11.6)
    silk.stadium(51.0, 39.0, 11.9, 5.7, 0.2)
    silk.text("UNO", 47.6, 37.5, 3.0, font=THIN, fit_width=6.8)
    silk.text("SMD EDITION", 46.8, 34.5, 0.85, fit_width=8.7)
    silk.text("DIGITAL (PWM~)", 45.0, 43.6, 1.15, fit_width=14.8)
    silk.line((29.7, 42.9), (65.0, 42.9), 0.3)
    silk.text("ON", 60.5, 36.2, 1.2)
    silk.text("L", 24.9, 41.6, 1.2)
    silk.text("TX", 23.7, 35.9, 1.2)
    silk.text("RX", 23.7, 33.6, 1.2)
    silk.text("WWW.ARDUINO.CC", 50.0, 13.0, 0.9, fit_width=11.5)
    silk.text("MADE IN ITALY", 50.0, 11.7, 0.9, fit_width=10.6)
    silk.text("POWER", 41.4, 8.2, 1.0)
    silk.line((35.0, 9.5), (46.9, 9.5), 0.3)
    silk.line((50.0, 9.6), (64.7, 9.6), 0.3)

    # Pin labels above the digital header, centred on the official pin positions.
    digital = [
        (23.876, "AREF"), (26.416, "GND"), (28.956, "13"), (31.496, "12"), (34.036, "~11"),
        (36.576, "~10"), (39.116, "~9"), (41.656, "8"), (45.72, "7"), (48.26, "~6"),
        (50.8, "~5"), (53.34, "4"), (55.88, "~3"), (58.42, "2"), (60.96, "TX\u21921"),
        (63.5, "RX\u21900"),
    ]
    for x, label in digital:
        # Long labels are printed smaller so they stay clear of the header.
        silk.text(label, x + 0.75, 45.7, 1.05 if len(label) > 3 else 1.4, rot=90)

    # Hidden behind the headers in the photo, so taken from the official board file.
    silk.text("ANALOG IN", 50.546, 6.096, 1.15)
    for x, label in ((49.989, "A0"), (52.529, "A1"), (55.069, "A2"), (57.609, "A3"),
                     (60.149, "A4"), (62.689, "A5"), (44.323, "VIN"), (40.013, "GND"),
                     (36.957, "5V")):
        silk.text(label, x, 4.33, 1.0)
    for x, label in ((31.115, "IOREF"), (33.274, "RESET"), (36.068, "3V3")):
        silk.text(label, x, 4.445, 1.0, rot=90)
    return silk


def save_scaled(image, path):
    image.resize((W, H), Image.LANCZOS).save(path, optimize=True)


def capacitor_top():
    """The 47 uF can's printed top: a black polarity band, and only the text that can be read."""
    size = 512
    img = Image.new("RGB", (size, size), (179, 176, 169))
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 390, size, size], fill=(36, 34, 31))
    draw.text((size / 2, 120), "47", font=ImageFont.truetype(BOLD, 112), fill=(30, 30, 30), anchor="mm")
    draw.text((size / 2, 270), "16V", font=ImageFont.truetype(BOLD, 112), fill=(30, 30, 30), anchor="mm")
    img.save(os.path.join(OUT, "capacitor_top_47uF.png"), optimize=True)


def main():
    os.makedirs(OUT, exist_ok=True)
    board = ET.parse(BRD).getroot().find("drawing/board")
    top = copper(board, "1", True)
    fiducials(top)
    save_scaled(top, os.path.join(OUT, "pcb_top_basecolor.png"))
    save_scaled(copper(board, "16", False), os.path.join(OUT, "pcb_bottom_basecolor.png"))
    silk = silkscreen(board).image.resize((W, H), Image.LANCZOS)
    rgba = Image.merge("RGBA", (*Image.new("RGB", silk.size, SILK[:3]).split(), silk))
    rgba.save(os.path.join(OUT, "pcb_silkscreen.png"), optimize=True)
    capacitor_top()
    for name in sorted(os.listdir(OUT)):
        print(name, os.path.getsize(os.path.join(OUT, name)))


if __name__ == "__main__":
    main()
