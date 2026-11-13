"""Writes the board's schematic as one KiCad 8 sheet.

Symbols are grouped by block, one column per block. Pins connect through net labels placed
on their ends, so no wires need routing; unused pins get a no-connect flag. Nets that power
an input pin without any output pin on them (a rail made by an inductor, or ground from a
connector) get a PWR_FLAG, as KiCad's electrical rules check expects.
"""

import re
import uuid
from dataclasses import dataclass

from app.custom_board.kicad import GENERATOR, GENERATOR_VERSION, SCHEMATIC_VERSION
from app.custom_board.kicad.netlist import Component, Netlist, symbol_fields
from app.custom_board.kicad.parts import symbol
from app.custom_board.kicad.sexpr import Expr, Sym, child, children, dump, head, num, real

GRID = 2.54
NAMESPACE = uuid.UUID("6f0c1d55-5a3e-4c5e-9b8e-0a7d1f2c3b4a")
TEXT: list[Expr] = [Sym("effects"), [Sym("font"), [Sym("size"), num(1.27), num(1.27)]]]
HIDDEN: list[Expr] = [*TEXT, [Sym("hide"), Sym("yes")]]


def stable_uuid(*parts: str) -> str:
    """The same board always gets the same identifiers, so exports compare cleanly."""
    return str(uuid.uuid5(NAMESPACE, "/".join(parts)))


@dataclass(frozen=True)
class Pin:
    number: str
    x: float  # symbol coordinates, y up
    y: float
    angle: int  # direction from the pin's end towards the body
    kind: str
    unit: int = 0  # 0: drawn on every unit


def _drawings(lib_id: str) -> list[tuple[int, list[Expr]]]:
    """Each drawing of body style 1 with its unit (0 for every unit). Body style 2, KiCad's
    alternative "De Morgan" drawing, is left out."""
    base = str(symbol(lib_id)[1])
    found = []
    for unit in children(symbol(lib_id), "symbol"):
        match = re.fullmatch(re.escape(base) + r"_(\d+)_(\d+)", str(unit[1]))
        if match and match.group(2) in ("0", "1"):
            found.append((int(match.group(1)), unit))
    return found


def units_of(lib_id: str) -> list[int]:
    """The symbol's units: [1] for most parts, [1, 2, 3] for a dual op-amp with its power."""
    return sorted({u for u, _ in _drawings(lib_id) if u > 0}) or [1]


def pins_of(lib_id: str, unit: int | None = None) -> list[Pin]:
    """The pins, or one unit's: its own and, on unit 1, those shared by every unit."""
    found = []
    for number_of_unit, drawing in _drawings(lib_id):
        if unit is not None and number_of_unit != unit and not (number_of_unit == 0 and unit == 1):
            continue
        for pin in children(drawing, "pin"):
            at, number = child(pin, "at"), child(pin, "number")
            if at is None or number is None:
                continue
            found.append(
                Pin(
                    str(number[1]),
                    real(at[1]),
                    real(at[2]),
                    int(real(at[3])),
                    str(pin[1]),
                    number_of_unit,
                )
            )
    return found


def extent(lib_id: str, unit: int | None = None) -> tuple[float, float, float, float]:
    """(left, top, right, bottom) in sheet direction, from pins and drawn points."""
    xs, ys = [0.0], [0.0]
    for p in pins_of(lib_id, unit):
        xs.append(p.x)
        ys.append(p.y)

    def walk(expr: Expr) -> None:
        if isinstance(expr, list):
            if head(expr) in ("start", "end", "xy", "center", "mid") and len(expr) >= 3:
                xs.append(real(expr[1]))
                ys.append(real(expr[2]))
            for e in expr:
                walk(e)

    for number_of_unit, drawing in _drawings(lib_id):
        if unit is not None and number_of_unit not in (0, unit):
            continue
        for item in drawing:
            if head(item) != "pin":
                walk(item)
    return min(xs), -max(ys), max(xs), -min(ys)


def _snap(value: float) -> float:
    return round(value / GRID) * GRID


def _embedded(lib_id: str) -> list[Expr]:
    """The library symbol as a schematic embeds it: named by its library id, with every
    pin visible. Hidden power pins would otherwise join a global net named after the pin."""
    original = symbol(lib_id)

    def unhide(expr: Expr) -> Expr:
        if not isinstance(expr, list):
            return expr
        if head(expr) == "pin":
            return [e for e in expr if not (head(e) == "hide" or e == Sym("hide"))]
        return [unhide(e) for e in expr]

    return [Sym("symbol"), lib_id, *[unhide(e) for e in original[2:]]]


def _label(net: str, x: float, y: float, pin_angle: int, key: str) -> list[Expr]:
    # Text runs away from the symbol body.
    angle = {0: 180, 180: 0, 90: 270, 270: 90}.get(pin_angle % 360, 0)
    justify = "right" if angle in (180, 270) else "left"
    # Global labels keep the design's net names; local ones would be prefixed with the
    # sheet ("/GND"), and the PCB, which uses the plain names, would no longer match.
    return [
        Sym("global_label"),
        net,
        [Sym("shape"), Sym("passive")],
        [Sym("at"), num(x), num(y), num(angle)],
        [Sym("fields_autoplaced"), Sym("yes")],
        [*TEXT, [Sym("justify"), Sym(justify)]],
        [Sym("uuid"), stable_uuid("label", key)],
        [
            Sym("property"),
            "Intersheetrefs",
            "${INTERSHEET_REFS}",
            [Sym("at"), num(x), num(y), num(0)],
            HIDDEN,
        ],
    ]


def _property(name: str, value: str, x: float, y: float, hidden: bool) -> list[Expr]:
    return [
        Sym("property"),
        name,
        value,
        [Sym("at"), num(x), num(y), num(0)],
        HIDDEN if hidden else TEXT,
    ]


@dataclass
class Placed:
    component: Component
    x: float
    y: float
    uuid: str
    unit: int = 1


def layout(netlist: Netlist) -> list[Placed]:
    """Columns of symbols, one per block, left to right; each unit of a part placed in turn."""
    placed: list[Placed] = []
    column_x = 30.48
    for group in netlist.groups:
        members = [c for c in netlist.components if c.group == group]
        if not members:
            continue
        widest = 0.0
        y = 40.64
        for component in members:
            for unit in units_of(component.symbol):
                left, top, right, bottom = extent(component.symbol, unit)
                x = _snap(column_x - left + 15.24)
                y = _snap(y - top)
                # Unit 1 keeps the plain id: the PCB footprint links to it.
                key = component.ref if unit == 1 else f"{component.ref}:{unit}"
                placed.append(Placed(component, x, y, stable_uuid("symbol", key), unit))
                y += bottom + 12.7
                widest = max(widest, right - left)
        column_x = _snap(column_x + widest + 60.96)
    return placed


def pin_point(placed: Placed, pin: Pin) -> tuple[float, float]:
    return round(placed.x + pin.x, 4), round(placed.y - pin.y, 4)


def write_schematic(netlist: Netlist, project: str) -> tuple[str, dict[str, str]]:
    """The .kicad_sch text, and each reference's symbol uuid (the board links to them)."""
    root = stable_uuid("sheet", project)
    placed = layout(netlist)
    items: list[Expr] = []
    taken: dict[tuple[float, float], str] = {}
    driven: dict[str, set[str]] = {}

    def connect(net: str, point: tuple[float, float], angle: int, key: str) -> None:
        if point in taken:
            if taken[point] != net:
                raise ValueError(f"{taken[point]} and {net} meet at {point}")
            return
        taken[point] = net
        items.append(_label(net, point[0], point[1], angle, key))

    for p in placed:
        c = p.component
        for pin in pins_of(c.symbol, p.unit):
            point = pin_point(p, pin)
            net = c.pins.get(pin.number)
            if net is None:
                if pin.kind != "no_connect" and point not in taken:
                    items.append(
                        [
                            Sym("no_connect"),
                            [Sym("at"), num(point[0]), num(point[1])],
                            [Sym("uuid"), stable_uuid("nc", c.ref, str(p.unit), pin.number)],
                        ]
                    )
                continue
            driven.setdefault(net, set()).add(pin.kind)
            connect(net, point, pin.angle, f"{c.ref}.{pin.number}")

        left, top, _, bottom = extent(c.symbol, p.unit)
        properties = [
            _property("Reference", c.ref, p.x + left, p.y + top - 2.54, False),
            _property("Value", c.value, p.x + left, p.y + bottom + 2.54, False),
            _property("Footprint", c.footprint, p.x, p.y, True),
            _property("Datasheet", "", p.x, p.y, True),
            *[_property(name, text, p.x, p.y, True) for name, text in symbol_fields(c).items()],
        ]
        pin_rows: list[Expr] = [
            [Sym("pin"), number, [Sym("uuid"), stable_uuid("pin", c.ref, number)]]
            for number in sorted({pin.number for pin in pins_of(c.symbol, p.unit)})
        ]
        items.append(
            [
                Sym("symbol"),
                [Sym("lib_id"), c.symbol],
                [Sym("at"), num(p.x), num(p.y), num(0)],
                [Sym("unit"), Sym(str(p.unit))],
                [Sym("exclude_from_sim"), Sym("no")],
                [Sym("in_bom"), Sym("yes")],
                [Sym("on_board"), Sym("yes")],
                [Sym("dnp"), Sym("no")],
                [Sym("uuid"), p.uuid],
                *properties,
                *pin_rows,
                [
                    Sym("instances"),
                    [
                        Sym("project"),
                        project,
                        [
                            Sym("path"),
                            f"/{root}",
                            [Sym("reference"), c.ref],
                            [Sym("unit"), Sym(str(p.unit))],
                        ],
                    ],
                ],
            ]
        )

    flags = [n for n, kinds in driven.items() if "power_in" in kinds and "power_out" not in kinds]
    flag_pin = pins_of("power:PWR_FLAG")[0]
    bottom = max((p.y for p in placed), default=0.0) + 40.64
    for i, net in enumerate(sorted(flags)):
        x, y = _snap(30.48 + i * 25.4), _snap(bottom)
        ref = f"#FLG{i + 1:02d}"
        items.append(
            [
                Sym("symbol"),
                [Sym("lib_id"), "power:PWR_FLAG"],
                [Sym("at"), num(x), num(y), num(0)],
                [Sym("unit"), Sym("1")],
                [Sym("exclude_from_sim"), Sym("no")],
                [Sym("in_bom"), Sym("yes")],
                [Sym("on_board"), Sym("yes")],
                [Sym("dnp"), Sym("no")],
                [Sym("uuid"), stable_uuid("flag", net)],
                _property("Reference", ref, x, y - 5.08, True),
                _property("Value", "PWR_FLAG", x, y - 3.81, False),
                _property("Footprint", "", x, y, True),
                _property("Datasheet", "~", x, y, True),
                [Sym("pin"), flag_pin.number, [Sym("uuid"), stable_uuid("flagpin", net)]],
                [
                    Sym("instances"),
                    [
                        Sym("project"),
                        project,
                        [Sym("path"), f"/{root}", [Sym("reference"), ref], [Sym("unit"), Sym("1")]],
                    ],
                ],
            ]
        )
        point = (round(x + flag_pin.x, 4), round(y - flag_pin.y, 4))
        connect(net, point, flag_pin.angle, f"flag.{net}")

    used = sorted({c.symbol for c in netlist.components} | ({"power:PWR_FLAG"} if flags else set()))
    width = max(420.0, max((p.x for p in placed), default=0) + 120)
    height = max(297.0, bottom + 40)
    document: list[Expr] = [
        Sym("kicad_sch"),
        [Sym("version"), Sym(SCHEMATIC_VERSION)],
        [Sym("generator"), GENERATOR],
        [Sym("generator_version"), GENERATOR_VERSION],
        [Sym("uuid"), root],
        [Sym("paper"), "User", num(_snap(width)), num(_snap(height))],
        [Sym("lib_symbols"), *[_embedded(lib_id) for lib_id in used]],
        *items,
        [Sym("sheet_instances"), [Sym("path"), "/", [Sym("page"), "1"]]],
    ]
    return dump(document) + "\n", {p.component.ref: p.uuid for p in placed if p.unit == 1}
