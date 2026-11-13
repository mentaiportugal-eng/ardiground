"""Plain polygon geometry, with no dependencies, so the spec can validate outlines with it.

Millimetres, y down (screen). "Clockwise" means clockwise as seen on screen.
"""

from collections.abc import Sequence

Point = tuple[float, float]


def point_inside(p: Point, polygon: Sequence[Point]) -> bool:
    """Ray casting; points exactly on an edge may go either way."""
    x, y = p
    inside = False
    n = len(polygon)
    for i in range(n):
        x1, y1 = polygon[i]
        x2, y2 = polygon[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def _cross(o: Point, a: Point, b: Point) -> float:
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def segments_cross(a: Point, b: Point, c: Point, d: Point) -> bool:
    """Whether segments ab and cd properly cross (touching ends don't count)."""
    d1, d2 = _cross(c, d, a), _cross(c, d, b)
    d3, d4 = _cross(a, b, c), _cross(a, b, d)
    return (d1 > 0) != (d2 > 0) and (d3 > 0) != (d4 > 0) and 0 not in (d1, d2, d3, d4)


def is_simple(polygon: Sequence[Point]) -> bool:
    """No two edges cross: a single outline, not a figure eight."""
    n = len(polygon)
    edges = [(polygon[i], polygon[(i + 1) % n]) for i in range(n)]
    for i in range(n):
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue  # neighbours through the closing edge
            if segments_cross(*edges[i], *edges[j]):
                return False
    return True


def area(polygon: Sequence[Point]) -> float:
    """Signed area: positive when clockwise on screen (y down)."""
    n = len(polygon)
    return (
        sum(
            polygon[i][0] * polygon[(i + 1) % n][1] - polygon[(i + 1) % n][0] * polygon[i][1]
            for i in range(n)
        )
        / 2
    )
