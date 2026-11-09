"""Draw one board's top texture: solder mask, plated holes and redrawn printed labels.

Usage: python make_board_textures.py <slug> <geometry.json> <output.png>
"""
import json
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from boards import BOARDS  # noqa: E402

PX = 26
SS = 2
BOLD = 'C:/Windows/Fonts/consolab.ttf'
SILK = (236, 240, 242)
DRILL = (10, 28, 40)


class Page:
    def __init__(self, width, height, grid):
        self.W, self.H = width, height
        self.sx, self.sy = width / grid[0], height / grid[1]
        self.size = (round(width * PX) * SS, round(height * PX) * SS)
        self.silk = Image.new('L', self.size, 0)
        self.pen = ImageDraw.Draw(self.silk)

    def px(self, x, y):
        return (x * PX * SS, y * PX * SS)

    def at(self, x, y):
        """Photo-grid millimetres to real millimetres."""
        return (x * self.sx, y * self.sy)

    def text(self, text, cx, cy, height, rot=0, knockout=False, fit=None):
        size = max(8, round(height * 1.5 * PX * SS))
        face = ImageFont.truetype(BOLD, size)
        box = face.getbbox(text)
        tile = Image.new('L', (box[2] + 10, box[3] + 10), 0)
        ImageDraw.Draw(tile).text((5 - box[0], 5), text, font=face, fill=255)
        tile = tile.crop(tile.getbbox())
        if fit:
            tile = tile.resize((round(fit * PX * SS), tile.height), Image.LANCZOS)
        if rot:
            tile = tile.rotate(rot, expand=True, resample=Image.BICUBIC)
        x, y = self.px(cx, cy)
        self.silk.paste(0 if knockout else 255, (round(x - tile.width / 2), round(y - tile.height / 2)), tile)

    def box(self, x0, y0, x1, y1, fill=255):
        self.pen.rectangle([*self.px(x0, y0), *self.px(x1, y1)], fill=fill)

    def ring(self, x, y, r_out, r_in=0, fill=255):
        cx, cy = self.px(x, y)
        ro, ri = r_out * PX * SS, r_in * PX * SS
        self.pen.ellipse([cx - ro, cy - ro, cx + ro, cy + ro], fill=fill)
        if r_in:
            self.pen.ellipse([cx - ri, cy - ri, cx + ri, cy + ri], fill=0)

    def line(self, a, b, width=0.25):
        self.pen.line([self.px(*a), self.px(*b)], fill=255, width=round(width * PX * SS))

    def logo_upright(self, cx, cy, r):
        """The rings stacked vertically, as printed on the Nano boards."""
        gap = r * 1.1
        for y in (cy - gap, cy + gap):
            self.ring(cx, y, r, r * 0.64)
        arm, t = r * 0.34, r * 0.1
        self.box(cx - t, cy + gap - arm, cx + t, cy + gap + arm)
        self.box(cx - t, cy - gap - arm, cx + t, cy - gap + arm)
        self.box(cx - arm, cy - gap - t, cx + arm, cy - gap + t)


def icon(page, kind, cx, cy):
    r = 2.0
    if kind == 'sun':
        page.ring(cx, cy, r * 0.62, r * 0.42)
        for i in range(8):
            a = i * math.pi / 4
            page.line((cx + math.cos(a) * r * 0.95, cy + math.sin(a) * r * 0.95), (cx + math.cos(a) * r * 1.5, cy + math.sin(a) * r * 1.5), 0.22)
    elif kind == 'dots':
        page.ring(cx, cy, r * 1.05, r * 0.9)
        for dx, dy in ((-0.7, 0), (0.7, 0), (0, -0.7), (0, 0.7)):
            page.ring(cx + dx, cy + dy, 0.33)
    elif kind == 'vibro':
        page.pen.rectangle([*page.px(cx - 1.6, cy - 1.0), *page.px(cx + 1.6, cy + 1.0)], outline=255, width=round(0.22 * PX * SS))
        for dy in (-1.8, -2.5, 1.8, 2.5):
            half = 1.3 if abs(dy) < 2 else 0.8
            page.line((cx - half, cy + dy), (cx + half, cy + dy), 0.22)
    elif kind == 'led':
        page.line((cx - 1.3, cy - 1.5), (cx - 1.3, cy + 1.5), 0.24)
        page.pen.arc([*page.px(cx - 1.9, cy - 1.5), *page.px(cx + 1.5, cy + 1.5)], -90, 90, fill=255, width=round(0.24 * PX * SS))
        page.line((cx - 1.3, cy - 1.5), (cx - 0.2, cy - 1.5), 0.24)
        page.line((cx - 1.3, cy + 1.5), (cx - 0.2, cy + 1.5), 0.24)
        for dy in (-0.7, 0.7):
            page.line((cx - 2.5, cy + dy), (cx - 1.3, cy + dy), 0.24)
    elif kind == 'speaker':
        page.pen.polygon([page.px(cx - 1.5, cy - 0.5), page.px(cx + 1.5, cy - 0.5), page.px(cx + 0.8, cy - 2), page.px(cx - 0.8, cy - 2)], outline=255, width=round(0.2 * PX * SS))
        for k in (0.8, 1.5):
            page.pen.arc([*page.px(cx - k, cy + 0.2 - k * 0.5), *page.px(cx + k, cy + 0.2 + k)], 25, 155, fill=255, width=round(0.2 * PX * SS))
    elif kind == 'dial':
        page.ring(cx - 0.3, cy + 0.3, r * 0.8, r * 0.62)
        page.line((cx - 0.3, cy + 0.3), (cx + 0.5, cy - 0.5), 0.24)
        for a in (200, 240, 280, 320, 360):
            t = math.radians(a)
            page.ring(cx - 0.3 + math.cos(t) * 2.6, cy + 0.3 + math.sin(t) * 2.6, 0.16)
    elif kind == 'wave':
        points = [(-2, 2), (-2, -2.3), (-0.7, -2.3), (-0.7, 2), (0.6, 2), (0.6, -2.3), (1.9, -2.3), (1.9, 1.6)]
        page.pen.line([page.px(cx + x, cy + y) for x, y in points], fill=255, width=round(0.26 * PX * SS))
        page.line((cx + 1.2, cy + 2.6), (cx + 2.7, cy + 2.6), 0.26)
        page.line((cx + 1.95, cy + 1.85), (cx + 1.95, cy + 3.35), 0.26)


def draw(slug, geometry, output):
    board = BOARDS[slug]
    W, H = geometry['width_mm'], geometry['height_mm']
    page = Page(W, H, board['grid'])
    base = Image.new('RGB', page.size, board['mask'])
    paint = ImageDraw.Draw(base)
    for item in board['items']:
        if item[0] == 'zone':
            paint.polygon([page.px(*page.at(*p)) for p in item[1]], fill=item[2])
    holes = list(geometry.get('holes', [])) + [list(page.at(x, y)) + [r] for item in board['items'] if item[0] == 'hole_mark' for x, y, r in [item[1:]]]
    pads = geometry.get('pads', [])
    for hole in holes:
        x, y, r = hole
        cx, cy = page.px(x, y)
        ring = (r * 1.7 if r > 1 else r * 1.75) * PX * SS
        paint.ellipse([cx - ring, cy - ring, cx + ring, cy + ring], fill=board['ring'])
        drill = r * PX * SS
        paint.ellipse([cx - drill, cy - drill, cx + drill, cy + drill], fill=DRILL)
    for x, y, w, h, kind in pads:
        cx, cy = page.px(x, y)
        hw, hh = w / 2 * PX * SS, h / 2 * PX * SS
        paint.rectangle([cx - hw, cy - hh, cx + hw, cy + hh], fill=board['ring'] if kind == 'gold' else (205, 203, 190))
    small = [h for h in holes if h[2] <= 1]
    right = sorted((h for h in small if h[0] > W - 4), key=lambda h: h[1])
    pitch_x = [3.81 * W / 43.18 + i * 2.54 * W / 43.18 for i in range(15)]
    for item in board['items']:
        kind = item[0]
        if kind == 'text':
            text, x, y, height, rot = item[1:6]
            page.text(text, *page.at(x, y), height, rot, fit=item[6] if len(item) > 6 else None)
        elif kind == 'plate':
            _, x0, y0, x1, y1, text, height, rot, second = item
            a, b = page.at(x0, y0), page.at(x1, y1)
            mid = page.at((x0 + x1) / 2, (y0 + y1) / 2)
            if second:
                # Two plates side by side: one outlined, one filled with knocked-out text.
                split = (a[0] + b[0]) / 2
                page.pen.rectangle([*page.px(a[0], a[1]), *page.px(split, b[1])], outline=255, width=round(0.2 * PX * SS))
                page.box(split, a[1], b[0], b[1])
                page.text(second, (a[0] + split) / 2, mid[1], height, rot)
                page.text(text, (split + b[0]) / 2, mid[1], height, rot, knockout=True)
            else:
                page.box(a[0], a[1], b[0], b[1])
                page.text(text, mid[0], mid[1], height, rot, knockout=True)
        elif kind == 'logo_v':
            _, x, y, r = item
            page.logo_upright(*page.at(x, y), r)
        elif kind == 'pad_text':
            _, index, y, text = item
            page.text(text, pitch_x[index], page.at(0, y)[1], 0.8, fit=min(2.25, 0.62 * len(text)))
        elif kind == 'pad_plate':
            _, index, y = item
            cx = pitch_x[index]
            edge = 0.4 if y < 9 else H - 0.4
            near = page.at(0, y)[1]
            page.box(cx - 1.1, min(edge, near - 0.6), cx + 1.1, max(edge, near + 0.6))
        elif kind == 'corner':
            page.pen.polygon([page.px(0, H - 2.5), page.px(0, H), page.px(3.0, H)], fill=255)
        elif kind == 'icon':
            _, name, x, y = item
            icon(page, name, *page.at(x, y))
        elif kind == 'pin_labels':
            _, names, rows = item
            for name, row in zip(names, rows):
                target = page.at(0, row)[1]
                hole = min(right, key=lambda h: abs(h[1] - target), default=None)
                near = hole and abs(hole[1] - target) < 1.3
                hx = hole[0] if near else W - 1.5
                y = hole[1] if near else target
                x = hx - 3.0
                if name == 'GND':
                    page.box(x - 1.75, y - 0.82, hx - 1.1, y + 0.82)
                    page.text(name, x, y, 1.15, knockout=True)
                else:
                    page.text(name, x, y, 1.15)
    glow = Image.new('RGB', page.size, SILK)
    base.paste(glow, mask=page.silk)
    base.resize((page.size[0] // SS, page.size[1] // SS), Image.LANCZOS).save(output, optimize=True)


if __name__ == '__main__':
    draw(sys.argv[1], json.load(open(sys.argv[2], encoding='utf-8')), sys.argv[3])
