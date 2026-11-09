"""Draw the PCB textures for the Arduino Uno Rev3 (A000066) model.

Copper, pads and vias come from Arduino's official Rev3 board file. Printed text is placed
from the store's top-down photos, reproduced only where it can be read. Colours are sampled
from those photos, which are not stored here.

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

MASK = (2, 138, 134)
TRACE = (12, 164, 156)
VIA_RING = (8, 150, 146)
DRILL = (4, 62, 60)
TIN = (205, 203, 190)
GOLD = (176, 150, 92)

BOLD = "C:/Windows/Fonts/consolab.ttf"
HEAVY = "C:/Windows/Fonts/arialbd.ttf"

SKIP_ELEMENTS = {"U$1", "FD1", "FD2", "FD3"}
# The store photos are near-orthographic at this scale.
PHOTO_SCALE = 7.52


def top(u, v):
    """A pixel in the front photo, as board millimetres."""
    return (u - 92) / PHOTO_SCALE, (441 - v) / PHOTO_SCALE


def under(u, v):
    """A pixel in the back photo, as millimetres on a canvas seen from below."""
    return (u - 37) / PHOTO_SCALE, (441 - v) / PHOTO_SCALE


def px(x, y):
    return (x * PX * SS, (WIDTH - y) * PX * SS)


def rot_of(attr):
    attr = attr or "R0"
    return attr.startswith("M"), float(attr.lstrip("MSR") or 0)


def place(ex, ey, angle, mirror, x, y):
    if mirror:
        x = -x
    a = math.radians(angle)
    return ex + x * math.cos(a) - y * math.sin(a), ey + x * math.sin(a) + y * math.cos(a)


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
    img = Image.new("RGB", (W * SS, H * SS), MASK)
    draw = ImageDraw.Draw(img)
    for signal in board.find("signals"):
        for wire in signal.findall("wire"):
            if wire.get("layer") == layer_wire:
                a = float(wire.get("x1")), float(wire.get("y1"))
                b = float(wire.get("x2")), float(wire.get("y2"))
                line(draw, a, b, float(wire.get("width")), TRACE)
    libraries = {lib.get("name"): lib for lib in board.find("libraries")}
    for element in board.find("elements"):
        if element.get("name") in SKIP_ELEMENTS:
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
            disc(draw, x, y, 0.42, VIA_RING)
            disc(draw, x, y, 0.2, DRILL)
    return img


def fiducials(img):
    """Positions from the official board file."""
    draw = ImageDraw.Draw(img)
    for x, y in ((6.35, 49.911), (3.73, 3.41), (53.84, 16.741)):
        disc(draw, x, y, 1.45, GOLD)
        disc(draw, x, y, 0.5, MASK)


class Silk:
    def __init__(self):
        self.image = Image.new("L", (W * SS, H * SS), 0)
        self.draw = ImageDraw.Draw(self.image)

    def text(self, text, x, y, height, rot=0, font=BOLD, fit_width=None, knockout=False):
        """Baseline start at (x, y) in mm; with rot=90, x is the text's right edge."""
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
        where = (round(cx - tile.width), round(cy - tile.height)) if rot == 90 else (round(cx), round(cy - tile.height))
        self.image.paste(0 if knockout else 255, where, tile)

    def line(self, a, b, width=0.25):
        self.draw.line([px(*a), px(*b)], fill=255, width=round(width * PX * SS))

    def ring(self, x, y, r_out, r_in):
        cx, cy = px(x, y)
        ro, ri = r_out * PX * SS, r_in * PX * SS
        self.draw.ellipse([cx - ro, cy - ro, cx + ro, cy + ro], fill=255)
        self.draw.ellipse([cx - ri, cy - ri, cx + ri, cy + ri], fill=0)

    def box(self, x0, y0, x1, y1):
        self.draw.rectangle([*px(x0, y1), *px(x1, y0)], fill=255)

    def outline(self, x0, y0, x1, y1, width=0.2):
        for a, b in (((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))):
            self.line(a, b, width)

    def dotted(self, x0, y0, x1, y1, r=0.13, pitch=0.62):
        for a, b in (((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))):
            steps = max(1, round(math.dist(a, b) / pitch))
            for i in range(steps):
                t = i / steps
                cx, cy = px(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
                rp = r * PX * SS
                self.draw.ellipse([cx - rp, cy - rp, cx + rp, cy + rp], fill=255)

    def logo(self, x_left, x_right, y, r_out, r_in):
        self.ring(x_left, y, r_out, r_in)
        self.ring(x_right, y, r_out, r_in)
        half, thick = r_in * 0.62, r_in * 0.17
        self.box(x_left - half, y - thick, x_left + half, y + thick)
        self.box(x_right - half, y - thick, x_right + half, y + thick)
        self.box(x_right - thick, y - half, x_right + thick, y + half)


def silkscreen_top():
    silk = Silk()
    (lx, ly), (rx, _) = top(363, 152), top(407, 152)
    silk.logo(lx, rx, ly, 3.45, 2.25)
    silk.text("\u00ae", *top(428, 137), 0.9, font=HEAVY)
    silk.text("ARDUINO", *top(340, 197), 2.1, fit_width=12.1)

    # UNO R3 plate: a filled left half with knocked-out text, then an outlined right half.
    x0, y0 = top(333, 238)
    x1, y1 = top(435, 215)
    xm, _ = top(392, 215)
    silk.outline(x0, y0, x1, y1, 0.22)
    silk.box(x0, y0, xm, y1)
    silk.text("UNO", x0 + 1.25, y0 + 0.75, 1.65, knockout=True, fit_width=5.4)
    silk.text("R3", xm + 0.95, y0 + 0.75, 1.65, fit_width=3.4)

    # DIGITAL plate and the rule that runs to the end of the header.
    x0, y0 = top(314, 116)
    x1, y1 = top(435, 101)
    silk.box(x0, y0, x1, y1)
    silk.text("DIGITAL - PWM~", x0 + 0.5, y0 + 0.5, 1.05, knockout=True, fit_width=15.1)
    silk.line(top(300, 116), top(578, 116), 0.3)

    pins = [
        (28.956, "13"), (31.496, "12"), (34.036, "~11"), (36.576, "~10"), (39.116, "~9"), (41.656, "8"),
        (45.72, "7"), (48.26, "~6"), (50.8, "~5"), (53.34, "4"), (55.88, "~3"), (58.42, "2"),
    ]
    for x, label in pins:
        # The tilde makes these labels longer, so they are printed smaller to clear the header.
        silk.text(label, x + 0.85, 46.2, 1.3 if label.startswith("~") else 1.7, rot=90)
    silk.text("TX\u21921", 60.96 + 0.6, 44.6, 1.15, rot=90)
    silk.text("RX\u21900", 63.5 + 0.6, 44.6, 1.15, rot=90)
    x, y = top(275, 104)
    silk.text("AREF", x, y, 1.35, rot=90)
    silk.box(*top(282, 99), *top(299, 63))
    x, y = top(295, 97)
    silk.text("GND", x, y, 1.35, rot=90, knockout=True)
    x, y = top(98, 82)
    silk.text("RESET", x, y, 1.05, rot=90)

    silk.text("L", *top(278, 127), 1.15)
    silk.text("TX", *top(271, 170), 1.2)
    silk.text("RX", *top(271, 187), 1.2)
    silk.text("ON", *top(550, 170), 1.2)
    silk.text("ICSP", *top(578, 200), 0.95, fit_width=3.2)
    silk.text("ARDUINO.CC", *top(469, 263), 0.95, fit_width=7.9)
    x, y = top(217, 150)
    silk.text("JP2", x, y, 1.0, rot=90)
    silk.dotted(*top(218, 150), *top(258, 112))
    silk.dotted(*top(292, 243), *top(315, 227))

    # POWER and ANALOG IN plates, under one rule.
    silk.line(top(350, 372), top(578, 372), 0.25)
    silk.box(*top(402, 384), *top(447, 373))
    x, y = top(402, 384)
    silk.text("POWER", x + 0.45, y + 0.35, 0.95, knockout=True, fit_width=5.1)
    silk.box(*top(465, 384), *top(542, 373))
    x, y = top(465, 384)
    silk.text("ANALOG IN", x + 0.45, y + 0.35, 0.95, knockout=True, fit_width=9.3)

    for x, label in ((30.48, "IOREF"), (33.02, "RESET"), (35.56, "3.3V"), (38.1, "5V"), (45.72, "Vin")):
        silk.text(label, x + 0.55, 4.4, 1.05, rot=90)
    silk.box(*top(390, 417), *top(427, 393))
    x, y = top(390, 417)
    silk.text("GND", x + 1.2, y + 0.75, 1.1, knockout=True)
    for x, label in ((50.8, "A0"), (53.34, "A1"), (55.88, "A2"), (58.42, "A3"), (60.96, "A4"), (63.5, "A5")):
        silk.text(label, x + 0.8, 4.4, 1.6, rot=90)
    return silk


def silkscreen_under():
    silk = Silk()
    (lx, ly), (rx, _) = under(143, 130), under(209, 130)
    silk.logo(lx, rx, ly, 4.8, 3.3)
    silk.text("\u00ae", *under(237, 102), 1.1, font=HEAVY)
    silk.text("ARDUINO", *under(110, 192), 2.5, fit_width=17.6)
    x0, y0 = under(101, 255)
    x1, y1 = under(250, 214)
    xm, _ = under(188, 214)
    silk.outline(x0, y0, x1, y1, 0.22)
    silk.box(x0, y0, xm, y1)
    silk.text("UNO", x0 + 1.9, y0 + 1.5, 2.5, knockout=True, fit_width=8.0)
    silk.text("R3", xm + 1.6, y0 + 1.5, 2.5, fit_width=4.6)
    x0, y0 = under(101, 342)
    x1, y1 = under(463, 300)
    silk.outline(x0, y0, x1, y1, 0.22)
    for u in (174, 215, 260):
        x, _ = under(u, 300)
        silk.line((x, y0), (x, y1), 0.22)
    silk.text("RoHS", *under(110, 327), 1.3, fit_width=6.4)
    silk.text("CE", *under(185, 327), 1.6, fit_width=3.2)
    silk.text("FC", *under(225, 327), 1.6, fit_width=3.2)
    silk.text("OPEN SOURCE IS LOVE", *under(270, 326), 1.05, fit_width=24.2)
    silk.text("DESIGNED AND ASSEMBLED IN ITALY", *under(102, 382), 1.05, fit_width=39.2)
    silk.text("ARDUINO.CC", *under(102, 398), 1.05, fit_width=12.0)
    return silk


def save_silk(silk, name):
    mask = silk.image.resize((W, H), Image.LANCZOS)
    rgba = Image.merge("RGBA", (*Image.new("RGB", mask.size, (236, 240, 238)).split(), mask))
    rgba.save(os.path.join(OUT, name), optimize=True)


def capacitor_top():
    """The can's printed top. A band on the -x side; text reads along +x."""
    size = 512
    img = Image.new("RGB", (size, size), (236, 236, 232))
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 0, 118, size], fill=(150, 150, 146))
    face = ImageFont.truetype(BOLD, 92)
    for y, label in ((135, "71134"), (260, "47"), (385, "25V")):
        draw.text((size / 2 + 40, y), label, font=face, fill=(38, 38, 38), anchor="mm")
    img.save(os.path.join(OUT, "capacitor_top_47uF.png"), optimize=True)


def chip_marking():
    img = Image.new("RGB", (640, 160), (43, 43, 41))
    draw = ImageDraw.Draw(img)
    draw.text((320, 80), "ATMEGA328P  U", font=ImageFont.truetype(BOLD, 62), fill=(150, 148, 142), anchor="mm")
    img.save(os.path.join(OUT, "ic_marking_atmega328p.png"), optimize=True)


def main():
    os.makedirs(OUT, exist_ok=True)
    board = ET.parse(BRD).getroot().find("drawing/board")
    front = copper(board, "1", True)
    fiducials(front)
    front.resize((W, H), Image.LANCZOS).save(os.path.join(OUT, "pcb_top_basecolor.png"), optimize=True)
    copper(board, "16", False).resize((W, H), Image.LANCZOS).save(os.path.join(OUT, "pcb_bottom_basecolor.png"), optimize=True)
    save_silk(silkscreen_top(), "pcb_silkscreen.png")
    save_silk(silkscreen_under(), "pcb_silkscreen_bottom.png")
    capacitor_top()
    chip_marking()
    for name in sorted(os.listdir(OUT)):
        print(name, os.path.getsize(os.path.join(OUT, name)))


if __name__ == "__main__":
    main()
