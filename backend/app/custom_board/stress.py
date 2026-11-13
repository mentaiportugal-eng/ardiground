"""What fails first: every rated part's stress against its datasheet maximum and a derated limit.

The datasheet maximum comes from the block library (`PartDef.ratings`, cited). The derated
limit, the level at which a part can run for a long life, follows ECSS-Q-ST-30-11C Rev 1, the
European space standard for derating: a published, numeric rule set. It is stricter than many
industrial practices, so a part above it isn't broken; it is the part most likely to age first.

A stress the sources don't give is `unknown`, never a pass. Above the maximum is an error;
between the derated limit and the maximum, a warning.
"""

import re
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel

from app.custom_board.library import PartDef, Rating, RatingKind

if TYPE_CHECKING:
    from app.custom_board.checks import End, Range, _Board

StressStatus = Literal["error", "warning", "unknown", "pass"]
StressKind = RatingKind | Literal["capacitor_voltage"]

STANDARD = "ECSS-Q-ST-30-11C Rev 1"
# ECSS-Q-ST-30-11C Rev 1 load ratios.
RULES: dict[str, tuple[float, str]] = {
    "input_voltage": (
        0.9,
        "Tables 6-19 and 6-21: supply or input voltage at most 90 % of the maximum rating",
    ),
    "output_current": (0.8, "Tables 6-19 and 6-21: output current at most 80 %"),
    "reverse_voltage": (0.75, "Table 6-13: diode reverse voltage at most 75 %"),
    "capacitor_voltage": (0.6, "Table 6-1: ceramic capacitor voltage at most 60 %, up to 85 °C"),
}
JUNCTION_RULE = "Table 6-21: junction at most 110 °C or the maximum less 40 °C, whichever is lower"
STANDOFF_RULE = "The TVS diode's working voltage is a limit in itself; Table 6-14 derates its power"
CERAMIC_TOP_C = 85.0  # Table 6-1 lowers the ratio above this case temperature
CAPACITOR_SYMBOLS = ("Device:C", "Device:C_Small")
_RATED = re.compile(r"(\d+(?:\.\d+)?)\s*V\b")

QUANTITY = {
    "input_voltage": ("Input voltage", "V"),
    "output_current": ("Output current", "A"),
    "linear_junction": ("Junction temperature", "°C"),
    "reverse_voltage": ("Reverse voltage", "V"),
    "standoff_voltage": ("Voltage on the TVS diode", "V"),
    "capacitor_voltage": ("Capacitor voltage", "V"),
}


class Stress(BaseModel):
    instance_id: str
    ref: str
    part: str  # "5 V supply U1"
    kind: StressKind
    quantity: str
    unit: str
    value: float | None
    at_least: bool  # part of the load isn't known: the value is a lower bound
    derated_limit: float | None
    limit: float | None  # above this: an error
    load: float | None  # value / derated limit; 1.0 is at the derated limit
    status: StressStatus
    message: str
    rule: str
    source: str


def _lower(text: str) -> str:
    return text[:1].lower() + text[1:]


def rated_voltage(value: str) -> float | None:
    """A capacitor's rated voltage from its value, as in "22µF 25V X7R"."""
    match = _RATED.search(value)
    return float(match.group(1)) if match else None


class _Stresses:
    def __init__(self, b: "_Board", ambient_c: float) -> None:
        self.b = b
        self.ambient_c = ambient_c
        self.found: list[Stress] = []

    def source(self, instance_id: str, rating_cite: tuple[str, str]) -> str:
        definition = self.b.blocks[instance_id][0]
        key, where = rating_cite
        for s in definition.sources:
            if s.key == key:
                return f"{s.publisher} {s.document}, {where}"
        return where

    def add(
        self,
        instance_id: str,
        ref: str,
        kind: StressKind,
        value: float | None,
        derated: float | None,
        limit: float | None,
        rule: str,
        source: str,
        *,
        at_least: bool = False,
        unknown: str | None = None,
    ) -> None:
        quantity, unit = QUANTITY[kind]
        label = self.b.labels.get(instance_id, instance_id)
        part = f"{label} {ref}" if ref else label
        load = value / derated if value is not None and derated else None
        status: StressStatus
        shown = f"{value:.3g} {unit}" if value is not None else ""
        if value is not None and limit is not None and value > limit:
            status = "error"
            message = f"{part}: {_lower(quantity)} {shown}, above its {limit:g} {unit} maximum."
        elif unknown is not None:
            status = "unknown"
            message = f"{part}: {unknown}"
        elif value is not None and derated is not None and value > derated:
            status = "warning"
            message = (
                f"{part}: {_lower(quantity)} {shown} is above {derated:.3g} {unit}, the derated "
                f"limit for a long life. It is the kind of part that fails first."
            )
        elif value is None:
            status = "unknown"
            message = f"{part}: {_lower(quantity)} isn't known."
        else:
            status = "pass"
            percent = f" ({load:.0%} of the derated limit)" if load is not None else ""
            message = f"{part}: {_lower(quantity)} {shown}{percent}."
        self.found.append(
            Stress(
                instance_id=instance_id,
                ref=ref,
                part=part,
                kind=kind,
                quantity=quantity,
                unit=unit,
                value=round(value, 4) if value is not None else None,
                at_least=at_least,
                derated_limit=round(derated, 4) if derated is not None else None,
                limit=limit,
                load=round(load, 4) if load is not None else None,
                status=status,
                message=message,
                rule=f"{STANDARD}, {rule}",
                source=source,
            )
        )

    # ---- Ratings of block parts

    def rating(self, instance_id: str, part: PartDef, r: Rating) -> None:
        b = self.b
        end: End = (instance_id, r.port)
        source = self.source(instance_id, (r.cite.source, r.cite.where))
        top = r.recommended_max if r.recommended_max is not None else r.limit
        if r.kind in ("input_voltage", "reverse_voltage", "standoff_voltage"):
            supplied = b.input_range(end)
            value = supplied[1] if supplied else None
            if r.kind == "standoff_voltage":
                derated, rule = r.limit, STANDOFF_RULE
            else:
                ratio, rule = RULES[r.kind]
                derated = ratio * r.limit
            unknown = None if supplied else "nothing supplies it yet, so its voltage isn't known."
            self.add(
                instance_id, part.ref, r.kind, value, derated, top, rule, source, unknown=unknown
            )
        elif r.kind == "output_current":
            known, missing = b.demand(end) if end in b.net_of else (0.0, [])
            ratio, rule = RULES["output_current"]
            unknown = (
                f"output current at least {known:g} A, but not all of its load is known: "
                f"{'; '.join(missing)}."
                if missing
                else None
            )
            self.add(
                instance_id,
                part.ref,
                r.kind,
                known,
                ratio * r.limit,
                top,
                rule,
                source,
                at_least=bool(missing),
                unknown=unknown,
            )
        elif r.kind == "linear_junction" and r.output_port and r.theta_ja:
            self.junction(instance_id, part, r, source, top)
        elif r.kind == "dissipation_junction" and r.theta_ja and r.dissipation_w is not None:
            tj = self.ambient_c + r.theta_ja * r.dissipation_w
            derated = min(110.0, r.limit - 40.0)
            self.add(
                instance_id, part.ref, "linear_junction", tj, derated, top, JUNCTION_RULE, source
            )

    def junction(self, instance_id: str, part: PartDef, r: Rating, source: str, top: float) -> None:
        b = self.b
        if r.output_port is None or r.theta_ja is None:
            return
        derated = min(110.0, r.limit - 40.0)
        supplied = b.input_range((instance_id, r.port))
        output = b.output_range((instance_id, r.output_port))
        if supplied is None or output is None:
            self.add(
                instance_id,
                part.ref,
                "linear_junction",
                None,
                derated,
                top,
                JUNCTION_RULE,
                source,
                unknown="its input voltage isn't known yet, so its heat isn't.",
            )
            return
        drop = max(0.0, supplied[1] - output[0])
        out_end = (instance_id, r.output_port)
        known, missing = b.demand(out_end) if out_end in b.net_of else (0.0, [])
        known += r.internal_load_a
        tj = self.ambient_c + r.theta_ja * drop * known
        unknown = None
        if missing:
            room = derated - self.ambient_c
            safe = room / (r.theta_ja * drop) if drop > 0 and room > 0 else 0.0
            unknown = (
                f"junction at least {tj:.0f} °C, but not all of its load is known. With "
                f"{self.ambient_c:g} °C around the board and {drop:.2g} V across it, it stays "
                f"within the derated {derated:g} °C up to {safe * 1000:.0f} mA in total."
            )
        self.add(
            instance_id,
            part.ref,
            "linear_junction",
            tj,
            derated,
            top,
            JUNCTION_RULE,
            source,
            at_least=bool(missing),
            unknown=unknown,
        )

    # ---- Capacitors

    def capacitor(
        self,
        instance_id: str,
        ref: str,
        value: str,
        across: "Range | None",
        source: str,
        given: str | None = None,
    ) -> None:
        ratio, rule = RULES["capacitor_voltage"]
        rated = rated_voltage(value)
        volts = abs(across[1] - across[0]) if across is not None else None
        if self.ambient_c > CERAMIC_TOP_C:
            self.add(
                instance_id,
                ref,
                "capacitor_voltage",
                volts,
                None,
                rated,
                rule,
                source,
                unknown=f"above {CERAMIC_TOP_C:g} °C the standard lowers the ceramic capacitor "
                "ratio further; check it against the capacitor's datasheet.",
            )
            return
        if volts is None:
            self.add(
                instance_id,
                ref,
                "capacitor_voltage",
                None,
                None,
                rated,
                rule,
                source,
                unknown="the voltage across it isn't known here; check its rating.",
            )
            return
        if rated is None:
            self.add(
                instance_id,
                ref,
                "capacitor_voltage",
                volts,
                None,
                None,
                rule,
                source,
                unknown=f"no voltage rating is given; it sees up to {volts:.3g} V"
                f"{given or ''}, so choose one rated {volts / ratio:.3g} V or more.",
            )
            return
        self.add(instance_id, ref, "capacitor_voltage", volts, ratio * rated, rated, rule, source)


def _net_range(b: "_Board", net: str | None) -> "Range | None":
    """The voltage on a board net: 0 V for ground, else its one source's range."""
    if net is None:
        return None
    ends = b.members.get(net, [])
    if any((port := b.port(e)) is not None and port.kind == "ground" for e in ends):
        return (0.0, 0.0)
    sources = b.sources_on(net)
    return b.output_range(sources[0]) if len(sources) == 1 else None


def _across(a: "Range | None", c: "Range | None") -> "Range | None":
    """The most voltage between two nets, as (0, volts)."""
    if a is None or c is None:
        return None
    return (0.0, max(abs(a[1] - c[0]), abs(c[1] - a[0])))


def part_stresses(b: "_Board", ambient_c: float) -> list[Stress]:
    s = _Stresses(b, ambient_c)
    for instance_id, (definition, values) in b.blocks.items():
        # A block's internal net reaches the board through the port on it.
        board_net = {port.net: b.net_of.get((instance_id, port.name)) for port in definition.ports}
        for part in definition.parts_for(values):
            for rating in part.ratings:
                s.rating(instance_id, part, rating)
            if part.symbol not in CAPACITOR_SYMBOLS:
                continue
            if part.across_v_max is not None and part.across_cite is not None:
                source = s.source(instance_id, (part.across_cite.source, part.across_cite.where))
                s.capacitor(instance_id, part.ref, part.value, (0.0, part.across_v_max), source)
                continue
            nets = list(part.pins.values())
            ranges = [_net_range(b, board_net.get(n)) for n in nets[:2]]
            across = _across(ranges[0], ranges[1]) if len(ranges) == 2 else None
            source = s.source(instance_id, (part.cite.source, part.cite.where))
            s.capacitor(instance_id, part.ref, part.value, across, source)
    for loose in b.board.parts:
        if loose.symbol not in CAPACITOR_SYMBOLS:
            continue
        pins = {
            m.port: n.name
            for n in b.board.nets
            for m in n.members
            if m.instance_id == loose.instance_id
        }
        ranges = [_net_range(b, pins.get(pin)) for pin in ("1", "2")]
        b.labels.setdefault(loose.instance_id, loose.instance_id)
        s.capacitor(
            loose.instance_id,
            "",
            loose.value,
            _across(ranges[0], ranges[1]),
            "the value given for the part",
        )
    order = {"error": 0, "warning": 1, "unknown": 2, "pass": 3}
    return sorted(s.found, key=lambda x: (order[x.status], -(x.load or 0)))
