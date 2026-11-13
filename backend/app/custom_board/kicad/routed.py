"""A routed board as the builder draws it: tracks, vias and the ground plane's fill, read from
the routed KiCad file, in millimetres from the board's top-left corner (as layout.py)."""

from pydantic import BaseModel

from app.custom_board.kicad.fabricate import Routed
from app.custom_board.kicad.pcb import ORIGIN
from app.custom_board.kicad.sexpr import Expr, child, children, head, parse, real

Point = tuple[float, float]


class TrackView(BaseModel):
    layer: str
    width: float
    x1: float
    y1: float
    x2: float
    y2: float
    net: str | None = None


class ViaView(BaseModel):
    x: float
    y: float
    size: float
    drill: float
    net: str | None = None


class ZoneView(BaseModel):
    """One filled area of a copper pour, as KiCad filled it."""

    layer: str
    net: str | None = None
    points: list[Point]


class RoutedView(BaseModel):
    # Identifies the design that was routed; a changed board has another.
    key: str
    tracks: list[TrackView]
    vias: list[ViaView]
    zones: list[ZoneView]
    unrouted: int
    errors: list[str]
    warnings: list[str]
    # Every connection routed and no rule broken: ready for factory files.
    ok: bool


def _xy(expr: list[Expr] | None) -> Point:
    if expr is None:
        return (0.0, 0.0)
    return (round(real(expr[1]) - ORIGIN[0], 4), round(real(expr[2]) - ORIGIN[1], 4))


def _net(item: list[Expr]) -> str | None:
    """KiCad 10 names the net, `(net "GND")`; older files number it first."""
    net = child(item, "net")
    if net is None:
        return None
    names = [e for e in net[1:] if isinstance(e, str) and not e.replace(".", "").isdigit()]
    return str(names[-1]) if names else None


def _text(expr: list[Expr] | None) -> str:
    return str(expr[1]) if expr is not None and len(expr) > 1 else ""


def routed_view(routed: Routed) -> RoutedView:
    board = parse(routed.pcb.read_text(encoding="utf-8"))
    tracks: list[TrackView] = []
    for item in board:
        if not isinstance(item, list) or head(item) not in ("segment", "arc"):
            continue
        width = real(w[1]) if (w := child(item, "width")) is not None else 0.25
        layer, net = _text(child(item, "layer")), _net(item)
        # An arc is drawn as two straight pieces through its middle; close enough to look at.
        names = ["start", "end"] if head(item) == "segment" else ["start", "mid", "end"]
        points = [_xy(child(item, n)) for n in names]
        for a, b in zip(points, points[1:], strict=False):
            tracks.append(
                TrackView(layer=layer, width=width, x1=a[0], y1=a[1], x2=b[0], y2=b[1], net=net)
            )
    vias = []
    for item in children(board, "via"):
        x, y = _xy(child(item, "at"))
        size = real(s[1]) if (s := child(item, "size")) is not None else 0.6
        drill = real(d[1]) if (d := child(item, "drill")) is not None else 0.3
        vias.append(ViaView(x=x, y=y, size=size, drill=drill, net=_net(item)))
    zones = []
    for zone in children(board, "zone"):
        net = _net(zone) or _text(child(zone, "net_name")) or None
        for filled in children(zone, "filled_polygon"):
            pts = child(filled, "pts")
            points = [_xy(xy) for xy in children(pts, "xy")] if pts is not None else []
            if len(points) >= 3:
                zones.append(ZoneView(layer=_text(child(filled, "layer")), net=net, points=points))
    return RoutedView(
        key=routed.key,
        tracks=tracks,
        vias=vias,
        zones=zones,
        unrouted=routed.unrouted,
        errors=routed.errors,
        warnings=routed.warnings,
        ok=not routed.unrouted and not routed.errors,
    )
