"""Reads a board outline from a DXF drawing, such as an enclosure maker's outline of the space
for a board.

Plain-text (ASCII) DXF. The outline is the largest closed shape found among: closed polylines
(LWPOLYLINE, POLYLINE, with curved segments), LINE and ARC entities that join end to end, and
CIRCLE. Units come from the drawing's $INSUNITS (millimetres when unset). Curves become short
straight pieces, 10 degrees each.
"""

import math
from collections.abc import Iterator

from app.custom_board.polygon import Point, area
from app.schemas.project_spec import BoardOutline

MAX_POINTS = 500
_UNITS = {1: 25.4, 2: 304.8, 4: 1.0, 5: 10.0, 6: 1000.0}  # $INSUNITS code -> mm


class DxfError(ValueError):
    """The drawing has no outline that can be used; the message says why."""


def _pairs(text: str) -> Iterator[tuple[int, str]]:
    lines = text.splitlines()
    for i in range(0, len(lines) - 1, 2):
        try:
            yield int(lines[i].strip()), lines[i + 1].strip()
        except ValueError as exc:
            raise DxfError("This isn't a plain-text DXF file.") from exc


def _arc(cx: float, cy: float, r: float, start: float, end: float) -> list[Point]:
    """Counter-clockwise from start to end, in degrees, as DXF draws arcs."""
    sweep = (end - start) % 360 or 360
    steps = max(2, math.ceil(sweep / 10))
    return [
        (
            cx + r * math.cos(math.radians(start + sweep * i / steps)),
            cy + r * math.sin(math.radians(start + sweep * i / steps)),
        )
        for i in range(steps + 1)
    ]


def _bulge(a: Point, b: Point, bulge: float) -> list[Point]:
    """The points of a polyline segment from a to b with a bulge (tan of a quarter of its arc)."""
    if abs(bulge) < 1e-9:
        return [a]
    angle = 4 * math.atan(bulge)
    chord = math.dist(a, b)
    r = chord / (2 * math.sin(abs(angle) / 2))
    mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    d = math.sqrt(max(r * r - (chord / 2) ** 2, 0.0)) * (
        1 if (bulge > 0) == (abs(angle) < math.pi) else -1
    )
    nx, ny = -(b[1] - a[1]) / chord, (b[0] - a[0]) / chord
    cx, cy = mx + nx * d, my + ny * d
    start = math.degrees(math.atan2(a[1] - cy, a[0] - cx))
    end = math.degrees(math.atan2(b[1] - cy, b[0] - cx))
    pts = _arc(cx, cy, r, start, end) if bulge > 0 else list(reversed(_arc(cx, cy, r, end, start)))
    return pts[:-1]


def _entities(text: str) -> tuple[float, list[dict[str, list[str]]]]:
    scale = 1.0
    entities: list[dict[str, list[str]]] = []
    current: dict[str, list[str]] | None = None
    section = header_var = None
    for code, value in _pairs(text):
        if code == 0:
            if current is not None:
                entities.append(current)
            current = (
                {"type": [value]}
                if section == "ENTITIES" and value not in ("SECTION", "ENDSEC")
                else None
            )
            if value == "ENDSEC":
                section = None
            continue
        if code == 2 and section is None:
            section = value
            continue
        if section == "HEADER":
            if code == 9:
                header_var = value
            elif header_var == "$INSUNITS" and code == 70:
                scale = _UNITS.get(int(value), 1.0)
        elif current is not None:
            current.setdefault(str(code), []).append(value)
    if current is not None:
        entities.append(current)
    return scale, entities


def _floats(entity: dict[str, list[str]], code: int) -> list[float]:
    return [float(v) for v in entity.get(str(code), [])]


def _loops(entities: list[dict[str, list[str]]]) -> list[list[Point]]:
    loops: list[list[Point]] = []
    pieces: list[list[Point]] = []
    polyline: list[Point] | None = None
    bulges: list[float] = []
    closed = False
    for e in entities:
        kind = e["type"][0]
        if kind == "LWPOLYLINE":
            xs, ys, bs = _floats(e, 10), _floats(e, 20), _floats(e, 42)
            pts = list(zip(xs, ys, strict=False))
            flags = int(e.get("70", ["0"])[0])
            # Group 42 appears only for vertices that bulge; pair them in order (common case).
            bulge = bs + [0.0] * (len(pts) - len(bs)) if len(bs) == len(pts) else [0.0] * len(pts)
            path: list[Point] = []
            for i, p in enumerate(pts):
                q = pts[(i + 1) % len(pts)]
                if i == len(pts) - 1 and not flags & 1:
                    path.append(p)
                    break
                path += _bulge(p, q, bulge[i])
            (loops if flags & 1 else pieces).append(path)
        elif kind == "POLYLINE":
            polyline, bulges, closed = [], [], bool(int(e.get("70", ["0"])[0]) & 1)
        elif kind == "VERTEX" and polyline is not None:
            polyline.append((_floats(e, 10)[0], _floats(e, 20)[0]))
            bulges.append((_floats(e, 42) or [0.0])[0])
        elif kind == "SEQEND" and polyline is not None:
            path = []
            for i, p in enumerate(polyline):
                q = polyline[(i + 1) % len(polyline)]
                path += _bulge(p, q, bulges[i]) if (closed or i < len(polyline) - 1) else [p]
            (loops if closed else pieces).append(path)
            polyline = None
        elif kind == "LINE":
            pieces.append(
                [(_floats(e, 10)[0], _floats(e, 20)[0]), (_floats(e, 11)[0], _floats(e, 21)[0])]
            )
        elif kind == "ARC":
            (cx,), (cy,), (r,) = _floats(e, 10), _floats(e, 20), _floats(e, 40)
            pieces.append(_arc(cx, cy, r, _floats(e, 50)[0], _floats(e, 51)[0]))
        elif kind == "CIRCLE":
            (cx,), (cy,), (r,) = _floats(e, 10), _floats(e, 20), _floats(e, 40)
            loops.append(_arc(cx, cy, r, 0, 360)[:-1])
    loops += _join(pieces)
    return loops


def _join(pieces: list[list[Point]], tolerance: float = 0.01) -> list[list[Point]]:
    """Chains open pieces end to end into closed loops."""
    loops = []
    rest = [p for p in pieces if len(p) >= 2]
    while rest:
        chain = rest.pop(0)
        grown = True
        while grown and math.dist(chain[0], chain[-1]) > tolerance:
            grown = False
            for i, piece in enumerate(rest):
                if math.dist(chain[-1], piece[0]) <= tolerance:
                    chain += piece[1:]
                elif math.dist(chain[-1], piece[-1]) <= tolerance:
                    chain += list(reversed(piece))[1:]
                else:
                    continue
                rest.pop(i)
                grown = True
                break
        if math.dist(chain[0], chain[-1]) <= tolerance and len(chain) > 3:
            loops.append(chain[:-1])
    return loops


def outline_from_dxf(
    text: str, mounting_hole_mm: float | None = 3.2, copper_layers: int = 2
) -> BoardOutline:
    scale, entities = _entities(text)
    loops = [loop for loop in _loops(entities) if len(loop) >= 3]
    if not loops:
        raise DxfError(
            "The drawing has no closed outline: no closed polyline, circle, "
            "or lines and arcs that join up."
        )
    loop = max(loops, key=lambda lp: abs(area(lp)))
    # To millimetres, y down, from the top-left corner.
    pts = [(x * scale, y * scale) for x, y in loop]
    left, top = min(p[0] for p in pts), max(p[1] for p in pts)
    pts = [(round(x - left, 3), round(top - y, 3)) for x, y in pts]
    dedup: list[Point] = []
    for p in pts:
        if not dedup or math.dist(p, dedup[-1]) > 0.005:
            dedup.append(p)
    if len(dedup) > MAX_POINTS:
        step = math.ceil(len(dedup) / MAX_POINTS)
        dedup = dedup[::step]
    width = max(p[0] for p in dedup)
    height = max(p[1] for p in dedup)
    hole = (
        mounting_hole_mm if mounting_hole_mm and min(width, height) > 4 * mounting_hole_mm else None
    )
    try:
        return BoardOutline(
            shape="polygon",
            width_mm=width,
            height_mm=height,
            points=dedup,
            mounting_hole_mm=hole,
            copper_layers=2 if copper_layers == 2 else 4,
        )
    except ValueError as exc:
        raise DxfError(
            f"The outline in the drawing can't be used: {str(exc).splitlines()[-1]}"
        ) from exc
