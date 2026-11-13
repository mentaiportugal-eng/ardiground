"""Writes the board's PCB as a KiCad 8 file: outline, mounting holes and placed footprints.

Nothing is routed. Each pad carries its net, so KiCad shows the connections still to make,
and each footprint links to its schematic symbol so "Update PCB from Schematic" keeps working.
Footprints start in one group per block, packed in rows from the board's top-left corner;
the person arranges them.
"""

import json
import math
from collections.abc import Mapping
from dataclasses import dataclass

from app.custom_board.kicad import BOARD_VERSION, GENERATOR, GENERATOR_VERSION
from app.custom_board.kicad.netlist import Netlist, symbol_fields, unconnected_nets
from app.custom_board.kicad.parts import MOUNTING_HOLES, footprint
from app.custom_board.kicad.schematic import stable_uuid
from app.custom_board.kicad.sexpr import Expr, Sym, children, dump, head, num, real
from app.custom_board.outline import box_inside, hole_positions, outline_polygon
from app.custom_board.polygon import point_inside
from app.schemas.project_spec import BoardOutline, PartPlacement

ORIGIN = (100.0, 100.0)
EDGE: list[Expr] = [Sym("stroke"), [Sym("width"), num(0.05)], [Sym("type"), Sym("default")]]
LAYERS_2 = [(0, "F.Cu", "signal", None), (31, "B.Cu", "signal", None)]
LAYERS_INNER = [(1, "In1.Cu", "signal", None), (2, "In2.Cu", "signal", None)]
LAYERS_USER = [
    (32, "B.Adhes", "user", "B.Adhesive"),
    (33, "F.Adhes", "user", "F.Adhesive"),
    (34, "B.Paste", "user", None),
    (35, "F.Paste", "user", None),
    (36, "B.SilkS", "user", "B.Silkscreen"),
    (37, "F.SilkS", "user", "F.Silkscreen"),
    (38, "B.Mask", "user", None),
    (39, "F.Mask", "user", None),
    (40, "Dwgs.User", "user", "User.Drawings"),
    (41, "Cmts.User", "user", "User.Comments"),
    (42, "Eco1.User", "user", "User.Eco1"),
    (43, "Eco2.User", "user", "User.Eco2"),
    (44, "Edge.Cuts", "user", None),
    (45, "Margin", "user", None),
    (46, "B.CrtYd", "user", "B.Courtyard"),
    (47, "F.CrtYd", "user", "F.Courtyard"),
    (48, "B.Fab", "user", None),
    (49, "F.Fab", "user", None),
]
GAP = 1.5  # mm between footprints in a group
GROUP_GAP = 6.0


def _points(expr: Expr, out: list[tuple[float, float]], courtyard_only: bool) -> None:
    if not isinstance(expr, list):
        return
    if courtyard_only and head(expr) in ("fp_line", "fp_rect", "fp_circle", "fp_poly", "fp_arc"):
        layer = next((e for e in expr if head(e) == "layer"), None)
        if not isinstance(layer, list) or layer[1] != "F.CrtYd":
            return
    if head(expr) == "fp_circle":
        center = next(e for e in expr if head(e) == "center")
        end = next(e for e in expr if head(e) == "end")
        cx, cy = real(center[1]), real(center[2])
        radius = math.dist((cx, cy), (real(end[1]), real(end[2])))
        out += [(cx - radius, cy - radius), (cx + radius, cy + radius)]
        return
    if head(expr) in ("start", "end", "xy", "center", "mid") and len(expr) >= 3:
        out.append((real(expr[1]), real(expr[2])))
    for e in expr:
        _points(e, out, courtyard_only)


def bounds(lib_id: str) -> tuple[float, float, float, float]:
    """The footprint's courtyard (left, top, right, bottom) around its origin."""
    fp = footprint(lib_id)
    points: list[tuple[float, float]] = []
    for item in fp:
        _points(item, points, courtyard_only=True)
    if not points:
        for pad in children(fp, "pad"):
            at = next(e for e in pad if head(e) == "at")
            points.append((real(at[1]), real(at[2])))
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    return min(xs), min(ys), max(xs), max(ys)


def _fresh_uuids(expr: Expr, key: str, counter: list[int]) -> Expr:
    """Library uuids repeat in every copy of a footprint, so each copy gets its own."""
    if not isinstance(expr, list):
        return expr
    if head(expr) == "uuid":
        counter[0] += 1
        return [Sym("uuid"), stable_uuid("fp", key, str(counter[0]))]
    return [_fresh_uuids(e, key, counter) for e in expr]


def _turned(item: list[Expr], rotation: int) -> list[Expr]:
    """KiCad stores pad and text angles on the board, not relative to the footprint, so a
    turned footprint turns them too."""
    turned: list[Expr] = []
    for e in item:
        if isinstance(e, list) and head(e) == "at" and len(e) >= 3:
            angle = real(e[3]) if len(e) > 3 and not isinstance(e[3], list) else 0.0
            e = [e[0], e[1], e[2], num((angle + rotation) % 360), *e[4:]]
        turned.append(e)
    return turned


def rotate(px: float, py: float, rotation: int) -> tuple[float, float]:
    """A footprint point turned as KiCad turns it: counter-clockwise on screen, y down."""
    a = math.radians(rotation)
    return px * math.cos(a) + py * math.sin(a), -px * math.sin(a) + py * math.cos(a)


def turned_bounds(lib_id: str, rotation: int) -> tuple[float, float, float, float]:
    left, top, right, bottom = bounds(lib_id)
    corners = [rotate(x, y, rotation) for x in (left, right) for y in (top, bottom)]
    xs, ys = [c[0] for c in corners], [c[1] for c in corners]
    return min(xs), min(ys), max(xs), max(ys)


@dataclass(frozen=True)
class Placed:
    """A part's origin from the board's top-left corner, in mm, and its turn."""

    x: float
    y: float
    rotation: int
    chosen: bool  # placed by the person, not automatically


Box = tuple[float, float, float, float]


def _overlap(a: Box, b: Box) -> bool:
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def place_parts(
    netlist: Netlist, outline: BoardOutline, stored: Mapping[str, PartPlacement]
) -> dict[str, Placed]:
    """Every part's place: the person's where given, otherwise packed in rows from the
    top-left, block by block, clear of placed parts and mounting holes."""
    placed: dict[str, Placed] = {}
    taken: list[Box] = []
    hole = mounting_hole(outline)
    if hole is not None:
        hl, ht, hr, hb = bounds(hole)
        taken += [(x + hl, y + ht, x + hr, y + hb) for x, y in hole_positions(outline)]
    for c in netlist.components:
        chosen = stored.get(c.key)
        if chosen is None:
            continue
        left, top, right, bottom = turned_bounds(c.footprint, chosen.rotation)
        placed[c.ref] = Placed(chosen.x_mm, chosen.y_mm, chosen.rotation, True)
        taken.append(
            (chosen.x_mm + left, chosen.y_mm + top, chosen.x_mm + right, chosen.y_mm + bottom)
        )
    margin = 3.0  # room for tracks between the edge and the first parts
    shape = outline_polygon(outline)
    x, y, row = margin, margin, 0.0
    for group in netlist.groups:
        for c in netlist.components:
            if c.group != group or c.ref in placed:
                continue
            left, top, right, bottom = bounds(c.footprint)
            width, height = right - left, bottom - top
            for _ in range(20000):
                if x + width > outline.width_mm - margin and x > margin:
                    x, y, row = margin, y + row + GAP, 0.0
                    if y > outline.height_mm:  # no room left: place it below the board
                        break
                box = (x, y, x + width, y + height)
                clash = next((t for t in taken if _overlap(box, t)), None)
                if clash is not None:
                    x = clash[2] + GAP
                elif not box_inside(box, shape, margin=1.0):
                    x += 1.0  # outside a round or shaped board here: try further along
                else:
                    break
            placed[c.ref] = Placed(x - left, y - top, 0, False)
            taken.append((x, y, x + width, y + height))
            x += width + GAP
            row = max(row, height)
        x += GROUP_GAP
    return placed


def parts_off_board(
    netlist: Netlist, outline: BoardOutline, stored: Mapping[str, PartPlacement]
) -> list[str]:
    """Parts whose centre lies off the board: automatic placement puts them below it when the
    board is full. A part only overhanging the edge (an antenna, a connector) isn't one."""
    places = place_parts(netlist, outline, stored)
    shape = outline_polygon(outline)
    off = []
    for c in netlist.components:
        at = places[c.ref]
        left, top, right, bottom = turned_bounds(c.footprint, at.rotation)
        centre = (at.x + (left + right) / 2, at.y + (top + bottom) / 2)
        if not point_inside(centre, shape):
            off.append(c.ref)
    return off


def _place(
    lib_id: str,
    ref: str,
    value: str,
    x: float,
    y: float,
    nets: dict[str, int],
    pins: dict[str, str],
    symbol_uuid: str | None,
    board_only: bool = False,
    fields: dict[str, str] | None = None,
    rotation: int = 0,
) -> list[Expr]:
    """One footprint, placed. `fields` copies the symbol's extra fields, which KiCad's
    schematic parity check expects on the footprint too."""
    original = footprint(lib_id)
    body: list[Expr] = []
    for item in original[2:]:
        name = head(item)
        if name in ("version", "generator", "generator_version", "layer"):
            continue
        if name == "property" and isinstance(item, list):
            if item[1] == "Reference":
                item = [item[0], item[1], ref, *item[3:]]
                if board_only:  # a hole's reference at the board edge would clip the silkscreen
                    item = [[Sym("layer"), "F.Fab"] if head(e) == "layer" else e for e in item]
            elif item[1] == "Value":
                item = [item[0], item[1], value, *item[3:]]
            elif item[1] == "Footprint":
                item = [item[0], item[1], lib_id, *item[3:]]
        elif name == "pad" and isinstance(item, list):
            net = pins.get(str(item[1]))
            if net is not None:
                item = [*item, [Sym("net"), num(nets[net]), net]]
        elif name == "attr" and isinstance(item, list) and board_only:
            item = [*item, Sym("board_only")]
        if rotation and name in ("pad", "property", "fp_text") and isinstance(item, list):
            item = _turned(item, rotation)
        body.append(item)
    extra: list[Expr] = [
        [
            Sym("property"),
            name,
            text,
            [Sym("at"), num(0), num(0), num(0)],
            [Sym("layer"), "F.Fab"],
            [Sym("hide"), Sym("yes")],
            [Sym("uuid"), stable_uuid("field", ref, name)],
            [
                Sym("effects"),
                [Sym("font"), [Sym("size"), num(1), num(1)], [Sym("thickness"), num(0.15)]],
            ],
        ]
        for name, text in (fields or {}).items()
    ]
    link: list[Expr] = []
    if symbol_uuid is not None:
        link = [
            [Sym("path"), f"/{symbol_uuid}"],
            [Sym("sheetname"), "Root"],
            [Sym("sheetfile"), "board.kicad_sch"],
        ]
    placed: list[Expr] = [
        Sym("footprint"),
        lib_id,
        [Sym("layer"), "F.Cu"],
        [Sym("uuid"), stable_uuid("footprint", ref)],
        [Sym("at"), num(x), num(y), *([num(rotation)] if rotation else [])],
        *link,
        *extra,
        *body,
    ]
    fresh = _fresh_uuids(placed[4:], ref, [0])
    return [*placed[:4], *(fresh if isinstance(fresh, list) else [])]


def _outline(outline: BoardOutline) -> list[Expr]:
    ox, oy = ORIGIN
    if outline.shape == "circle":
        r = outline.width_mm / 2
        return [
            [
                Sym("gr_circle"),
                [Sym("center"), num(ox + r), num(oy + r)],
                [Sym("end"), num(ox + 2 * r), num(oy + r)],
                EDGE,
                [Sym("fill"), Sym("none")],
                [Sym("layer"), "Edge.Cuts"],
                [Sym("uuid"), stable_uuid("edge", "circle")],
            ]
        ]
    if outline.shape == "polygon":
        vertices: list[Expr] = [[Sym("xy"), num(ox + x), num(oy + y)] for x, y in outline.points]
        return [
            [
                Sym("gr_poly"),
                [Sym("pts"), *vertices],
                EDGE,
                [Sym("fill"), Sym("none")],
                [Sym("layer"), "Edge.Cuts"],
                [Sym("uuid"), stable_uuid("edge", "polygon")],
            ]
        ]
    w, h, r = outline.width_mm, outline.height_mm, outline.corner_radius_mm
    items: list[Expr] = []

    def line(a: tuple[float, float], b: tuple[float, float]) -> None:
        items.append(
            [
                Sym("gr_line"),
                [Sym("start"), num(a[0]), num(a[1])],
                [Sym("end"), num(b[0]), num(b[1])],
                EDGE,
                [Sym("layer"), "Edge.Cuts"],
                [Sym("uuid"), stable_uuid("edge", str(len(items)))],
            ]
        )

    line((ox + r, oy), (ox + w - r, oy))
    line((ox + w, oy + r), (ox + w, oy + h - r))
    line((ox + w - r, oy + h), (ox + r, oy + h))
    line((ox, oy + h - r), (ox, oy + r))
    if r > 0:
        d = r * (1 - math.cos(math.pi / 4))
        corners = [
            ((ox, oy + r), (ox + d, oy + d), (ox + r, oy)),
            ((ox + w - r, oy), (ox + w - d, oy + d), (ox + w, oy + r)),
            ((ox + w, oy + h - r), (ox + w - d, oy + h - d), (ox + w - r, oy + h)),
            ((ox + r, oy + h), (ox + d, oy + h - d), (ox, oy + h - r)),
        ]
        for start, mid, end in corners:
            items.append(
                [
                    Sym("gr_arc"),
                    [Sym("start"), num(start[0]), num(start[1])],
                    [Sym("mid"), num(mid[0]), num(mid[1])],
                    [Sym("end"), num(end[0]), num(end[1])],
                    EDGE,
                    [Sym("layer"), "Edge.Cuts"],
                    [Sym("uuid"), stable_uuid("edge", str(len(items)))],
                ]
            )
    return items


def mounting_hole(outline: BoardOutline) -> str | None:
    if outline.mounting_hole_mm is None:
        return None
    for diameter, lib_id in MOUNTING_HOLES.items():
        if math.isclose(diameter, outline.mounting_hole_mm, abs_tol=0.01):
            return lib_id
    sizes = ", ".join(f"{d:g}" for d in MOUNTING_HOLES)
    raise ValueError(f"Mounting holes can be {sizes} mm across.")


def write_pcb(
    netlist: Netlist,
    outline: BoardOutline,
    symbols: dict[str, str],
    placement: Mapping[str, PartPlacement] | None = None,
) -> str:
    # Pads on no net carry the name KiCad derives for an unconnected pin, so the PCB
    # matches the schematic exactly.
    pads: dict[str, dict[str, str]] = {}
    for c in netlist.components:
        pads[c.ref] = {
            number: c.pins.get(number) or unconnected
            for number, unconnected in unconnected_nets(c.ref, c.symbol).items()
        }
    unconnected = sorted({n for p in pads.values() for n in p.values()} - set(netlist.nets()))
    nets = {name: i for i, name in enumerate([*netlist.nets(), *unconnected], start=1)}
    layers = LAYERS_2[:1] + (LAYERS_INNER if outline.copper_layers == 4 else []) + LAYERS_2[1:]
    ox, oy = ORIGIN
    items: list[Expr] = _outline(outline)

    hole = mounting_hole(outline)
    if hole is not None:
        for i, (x, y) in enumerate(hole_positions(outline), start=1):
            items.append(
                _place(hole, f"H{i}", "Mounting hole", ox + x, oy + y, nets, {}, None, True)
            )

    where = place_parts(netlist, outline, placement or {})
    groups: list[Expr] = []
    notes: list[str] = []
    for group, label in netlist.groups.items():
        members = [c for c in netlist.components if c.group == group]
        if not members:
            continue
        ids = []
        for c in members:
            spot = where[c.ref]
            items.append(
                _place(
                    c.footprint,
                    c.ref,
                    c.value,
                    ox + spot.x,
                    oy + spot.y,
                    nets,
                    pads[c.ref],
                    symbols.get(c.ref),
                    fields=symbol_fields(c),
                    rotation=spot.rotation,
                )
            )
            ids.append(stable_uuid("footprint", c.ref))
        groups.append(
            [
                Sym("group"),
                label,
                [Sym("uuid"), stable_uuid("group", group)],
                [Sym("members"), *ids],
            ]
        )
        notes += [f"{label}: {note}" for note in netlist.layout_notes.get(group, [])]

    if notes:
        items.append(
            [
                Sym("gr_text"),
                "Layout notes from the block sources:\n" + "\n".join(notes),
                [Sym("at"), num(ox + outline.width_mm + 10), num(oy), num(0)],
                [Sym("layer"), "Cmts.User"],
                [Sym("uuid"), stable_uuid("notes")],
                [
                    Sym("effects"),
                    [Sym("font"), [Sym("size"), num(1), num(1)], [Sym("thickness"), num(0.15)]],
                    [Sym("justify"), Sym("left"), Sym("top")],
                ],
            ]
        )

    layer_rows: list[Expr] = [
        [num(n), name, Sym(kind), *([user] if user else [])]
        for n, name, kind, user in layers + LAYERS_USER
    ]
    net_rows: list[Expr] = [[Sym("net"), num(i), name] for name, i in nets.items()]
    document: list[Expr] = [
        Sym("kicad_pcb"),
        [Sym("version"), Sym(BOARD_VERSION)],
        [Sym("generator"), GENERATOR],
        [Sym("generator_version"), GENERATOR_VERSION],
        [Sym("general"), [Sym("thickness"), num(1.6)], [Sym("legacy_teardrops"), Sym("no")]],
        [Sym("paper"), "A3"],
        [Sym("layers"), *layer_rows],
        [Sym("setup"), [Sym("pad_to_mask_clearance"), num(0)]],
        [Sym("net"), num(0), ""],
        *net_rows,
        *items,
        *groups,
    ]
    return dump(document) + "\n"


# Design rules. 0.15 mm tracks and 0.2 mm clearance are within what common PCB makers
# produce as standard; supply nets get 0.5 mm tracks and larger vias.
MIN_TRACK_MM = 0.15
CLEARANCE_MM = 0.2
EDGE_CLEARANCE_MM = 0.5  # copper to board edge, KiCad's default and common makers' minimum
POWER_TRACK_MM = 0.5  # supply nets' tracks, the widest
NET_CLASSES = [
    {
        "name": "Default",
        "clearance": CLEARANCE_MM,
        "track_width": 0.25,
        "via_diameter": 0.6,
        "via_drill": 0.3,
        "priority": 2147483647,
    },
    {
        "name": "Power",
        "clearance": CLEARANCE_MM,
        "track_width": POWER_TRACK_MM,
        "via_diameter": 0.8,
        "via_drill": 0.4,
        "priority": 0,
    },
]


def write_project(name: str, netlist: Netlist | None = None) -> str:
    """The project file: design rules, and supply nets in the Power class. KiCad fills in
    everything left out with its defaults."""
    power = sorted(netlist.power_nets) if netlist else []
    project = {
        "meta": {"filename": f"{name}.kicad_pro", "version": 1},
        "board": {
            "design_settings": {
                "rules": {
                    "min_track_width": MIN_TRACK_MM,
                    "min_clearance": CLEARANCE_MM,
                    "min_copper_edge_clearance": EDGE_CLEARANCE_MM,
                }
            }
        },
        "net_settings": {
            "meta": {"version": 3},
            "classes": NET_CLASSES,
            "netclass_patterns": [{"netclass": "Power", "pattern": net} for net in power],
        },
    }
    return json.dumps(project, indent=2) + "\n"
