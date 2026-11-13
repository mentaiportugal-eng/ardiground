"""Board outline geometry: the shape as a polygon, and the tests placement and routing need.

Millimetres from the board's top-left corner, y down. A rectangle's rounded corners and a
circle become polygons with enough points that the difference is far below a track's width.
"""

import math
from collections.abc import Sequence

from app.custom_board.polygon import Point, area, point_inside, segments_cross
from app.schemas.project_spec import BoardOutline

Box = tuple[float, float, float, float]  # left, top, right, bottom
ARC_STEPS = 8  # segments per quarter circle
CIRCLE_STEPS = 72


def outline_polygon(outline: BoardOutline) -> list[Point]:
    """The outline as a closed polygon (first point not repeated), clockwise on screen."""
    w, h = outline.width_mm, outline.height_mm
    if outline.shape == "circle":
        r = w / 2
        return [
            (
                r + r * math.cos(2 * math.pi * i / CIRCLE_STEPS),
                r + r * math.sin(2 * math.pi * i / CIRCLE_STEPS),
            )
            for i in range(CIRCLE_STEPS)
        ]
    if outline.shape == "polygon":
        return [(float(x), float(y)) for x, y in outline.points]
    r = outline.corner_radius_mm
    if r <= 0:
        return [(0.0, 0.0), (w, 0.0), (w, h), (0.0, h)]
    points: list[Point] = []
    # Corner centres, each with the angle its quarter starts at (screen: y down).
    for cx, cy, start in ((w - r, r, 270), (w - r, h - r, 0), (r, h - r, 90), (r, r, 180)):
        for step in range(ARC_STEPS + 1):
            a = math.radians(start + 90 * step / ARC_STEPS)
            points.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return points


def box_inside(box: Box, polygon: Sequence[Point], margin: float = 0.0) -> bool:
    """Whether a rectangle (grown by `margin`) lies wholly inside the polygon."""
    left, top, right, bottom = box[0] - margin, box[1] - margin, box[2] + margin, box[3] + margin
    corners = [(left, top), (right, top), (right, bottom), (left, bottom)]
    if not all(point_inside(c, polygon) for c in corners):
        return False
    sides = list(zip(corners, corners[1:] + corners[:1], strict=False))
    n = len(polygon)
    for i in range(n):
        a, b = polygon[i], polygon[(i + 1) % n]
        if any(segments_cross(a, b, c, d) for c, d in sides):
            return False
        # A notch's corner poking into the box also means it isn't inside.
        if left < a[0] < right and top < a[1] < bottom:
            return False
    return True


def inset(polygon: Sequence[Point], distance: float) -> list[Point]:
    """The polygon moved inwards by `distance`: each edge shifted, corners mitred (and clipped
    at very sharp corners). Good for the small insets routing needs."""
    pts = list(polygon) if area(polygon) > 0 else list(reversed(polygon))
    n = len(pts)
    lines = []
    for i in range(n):
        (x1, y1), (x2, y2) = pts[i], pts[(i + 1) % n]
        length = math.hypot(x2 - x1, y2 - y1) or 1.0
        # Clockwise on screen: the inside is to the right of each edge, at (-dy, dx).
        nx, ny = -(y2 - y1) / length, (x2 - x1) / length
        lines.append(((x1 + nx * distance, y1 + ny * distance), (x2 - x1, y2 - y1)))
    out: list[Point] = []
    for i in range(n):
        (p, r), (q, s) = lines[i - 1], lines[i]
        denom = r[0] * s[1] - r[1] * s[0]
        corner = pts[i]
        if abs(denom) < 1e-9:
            out.append(q)
            continue
        t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / denom
        x, y = p[0] + t * r[0], p[1] + t * r[1]
        if math.hypot(x - corner[0], y - corner[1]) > 4 * distance:  # very sharp: clip
            out.append(q)
        else:
            out.append((x, y))
    return out


def hole_positions(outline: BoardOutline) -> list[Point]:
    """Mounting hole centres: in the corners of a rectangle, at four diagonal points of a circle,
    and at up to four of a polygon's outer corners, each kept clear of the edge."""
    if outline.mounting_hole_mm is None:
        return []
    inset_by = max(4.0, outline.mounting_hole_mm)
    w, h = outline.width_mm, outline.height_mm
    if outline.shape == "rectangle":
        inset_by = max(inset_by, outline.corner_radius_mm)
        return [
            (inset_by, inset_by),
            (w - inset_by, inset_by),
            (w - inset_by, h - inset_by),
            (inset_by, h - inset_by),
        ]
    if outline.shape == "circle":
        r = w / 2
        d = (r - inset_by) / math.sqrt(2)
        return [(r - d, r - d), (r + d, r - d), (r + d, r + d), (r - d, r + d)]
    polygon = outline_polygon(outline)
    inner = inset(polygon, inset_by)
    radius = outline.mounting_hole_mm / 2 + 1.0
    usable = [
        p for p in inner
        if box_inside((p[0] - radius, p[1] - radius, p[0] + radius, p[1] + radius), polygon)
    ]  # fmt: skip
    # The board's four outermost usable corners, one per direction.
    picked: list[Point] = []
    for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        if usable:
            best = max(usable, key=lambda p: sx * p[0] + sy * p[1])
            if all(math.dist(best, q) > 4 * radius for q in picked):
                picked.append(best)
    return picked
