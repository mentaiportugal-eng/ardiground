"""Expands a custom board into the flat list of parts and nets that KiCad files describe.

Each block's parts get board-wide reference designators (C1, C2, … across all blocks). A
block's internal net takes the name of the board net its port is on; nets that stay inside a
block are named `<instance>_<net>`.
"""

import re
from dataclasses import dataclass, field

from app.custom_board.kicad.parts import (
    LOOSE_FOOTPRINTS,
    LOOSE_SYMBOLS,
    has_footprint,
    has_symbol,
    symbol,
)
from app.custom_board.kicad.sexpr import child, children
from app.custom_board.library import library
from app.schemas.project_spec import CustomBoard

BOARD_GROUP = "board"


class ExportError(ValueError):
    """The board can't be exported; the message says why."""


@dataclass
class Component:
    # Stable across renumbering: "<instance>/<block ref>", or a loose part's instance_id.
    key: str
    ref: str
    symbol: str
    footprint: str
    value: str
    mpn: str | None
    group: str
    group_label: str
    local_ref: str
    # Symbol pin number to net name, for connected pins only.
    pins: dict[str, str]
    cite: str | None = None
    note: str | None = None


@dataclass
class Netlist:
    components: list[Component] = field(default_factory=list)
    groups: dict[str, str] = field(default_factory=dict)  # group id -> label
    layout_notes: dict[str, list[str]] = field(default_factory=dict)
    # Nets that carry supply current (the Power net class: wider tracks), and ground.
    power_nets: set[str] = field(default_factory=set)
    ground_nets: set[str] = field(default_factory=set)

    def nets(self) -> list[str]:
        names = {net for c in self.components for net in c.pins.values()}
        return sorted(names, key=lambda n: (n != "GND", n))


def symbol_fields(c: Component) -> dict[str, str]:
    """The fields the schematic adds to a symbol beyond KiCad's own. The PCB copies them
    onto the footprint, as KiCad's schematic parity check expects."""
    fields = {"Ardiground": f"{c.group_label} {c.local_ref}"}
    if c.mpn:
        fields["MPN"] = c.mpn
    if c.cite:
        fields["Source"] = c.cite
    return fields


def pin_names(lib_id: str) -> dict[str, str]:
    """Each pin number's name in the symbol."""
    names = {}
    for unit in children(symbol(lib_id), "symbol"):
        for pin in children(unit, "pin"):
            number, name = child(pin, "number"), child(pin, "name")
            if number is not None:
                names[str(number[1])] = str(name[1]) if name is not None else ""
    return names


def unconnected_net(ref: str, number: str, name: str) -> str:
    """The net KiCad gives a pin nothing connects to, which the PCB pad must carry too."""
    if name in ("", "~") or name == number:
        return f"unconnected-({ref}-Pad{number})"
    return f"unconnected-({ref}-{name.replace('/', '{slash}')}-Pad{number})"


def symbol_pins(lib_id: str) -> set[str]:
    return {
        str(n[1])
        for unit in children(symbol(lib_id), "symbol")
        for pin in children(unit, "pin")
        if (n := child(pin, "number"))
    }


def default_prefix(lib_id: str) -> str:
    for prop in children(symbol(lib_id), "property"):
        if prop[1] == "Reference":
            return str(prop[2])
    return "X"


class _Designators:
    def __init__(self) -> None:
        self.counts: dict[str, int] = {}

    def next(self, prefix: str) -> str:
        self.counts[prefix] = self.counts.get(prefix, 0) + 1
        return f"{prefix}{self.counts[prefix]}"


def expand(board: CustomBoard) -> Netlist:
    blocks = library()
    netlist = Netlist()
    designators = _Designators()
    board_net = {(m.instance_id, m.port): n.name for n in board.nets for m in n.members}
    board_names = {n.name for n in board.nets}

    for instance in board.blocks:
        definition = blocks.get(instance.block)
        if definition is None:
            raise ExportError(f"There is no block '{instance.block}'.")
        label = instance.label or instance.instance_id
        netlist.groups[instance.instance_id] = label
        netlist.layout_notes[instance.instance_id] = list(definition.layout_notes)
        values, problems = definition.parameter_values(instance.parameters)
        if problems:
            raise ExportError(f"{label}: {problems[0]}.")
        # Each internal net becomes a board net through its port, or stays local.
        names: dict[str, str] = {}
        for port in definition.ports:
            joined = board_net.get((instance.instance_id, port.name))
            if joined is None:
                continue
            if names.get(port.net, joined) != joined:
                raise ExportError(
                    f"{label} joins {names[port.net]} and {joined}: they are one net inside "
                    "the block."
                )
            names[port.net] = joined
            if port.kind in ("power_in", "power_out", "supply_in", "ground"):
                netlist.power_nets.add(joined)
            if port.kind == "ground":
                netlist.ground_nets.add(joined)
        sources = {s.key: s for s in definition.sources}
        if definition.category in ("power", "protection"):
            # Inside a converter or input stage, every net carries the supply current.
            for part in definition.parts_for(values):
                netlist.power_nets.update(
                    names.get(n) or f"{instance.instance_id}_{n}" for n in part.pins.values()
                )
        for part in definition.parts_for(values):
            pins: dict[str, str] = {}
            for number, internal in part.pins.items():
                name = names.get(internal) or f"{instance.instance_id}_{internal}"
                if name not in names.values() and name in board_names:
                    raise ExportError(f"Net {name} clashes with a net inside {label}.")
                pins[number] = name
            prefix = re.match(r"[A-Z]+", part.ref)
            source = sources[part.cite.source]
            netlist.components.append(
                Component(
                    key=f"{instance.instance_id}/{part.ref}",
                    ref=designators.next(prefix.group(0) if prefix else "X"),
                    symbol=part.symbol,
                    footprint=part.footprint,
                    value=part.value,
                    mpn=part.mpn,
                    group=instance.instance_id,
                    group_label=label,
                    local_ref=part.ref,
                    pins=pins,
                    cite=f"{source.publisher} {source.document}, {part.cite.where}",
                    note=part.note,
                )
            )

    netlist.groups[BOARD_GROUP] = "Connectors"
    for loose in board.parts:
        if loose.symbol not in LOOSE_SYMBOLS or not has_symbol(loose.symbol):
            raise ExportError(f"{loose.instance_id}: the symbol {loose.symbol} isn't available.")
        if loose.footprint not in LOOSE_FOOTPRINTS or not has_footprint(loose.footprint):
            raise ExportError(
                f"{loose.instance_id}: the footprint {loose.footprint} isn't available."
            )
        valid = symbol_pins(loose.symbol)
        pins = {}
        for (instance_id, pin_name), name in board_net.items():
            if instance_id != loose.instance_id:
                continue
            if pin_name not in valid:
                raise ExportError(f"{loose.instance_id} has no pin {pin_name}.")
            pins[pin_name] = name
        netlist.components.append(
            Component(
                key=loose.instance_id,
                ref=designators.next(default_prefix(loose.symbol)),
                symbol=loose.symbol,
                footprint=loose.footprint,
                value=loose.value,
                mpn=loose.mpn,
                group=BOARD_GROUP,
                group_label="Connectors",
                local_ref=loose.instance_id,
                pins=pins,
                note=loose.purpose,
            )
        )
    # A net that reaches one pin only (an unused microcontroller pin, an open power-good
    # flag) connects nothing: leave the pin unconnected, so it gets a no-connect flag.
    reach: dict[str, int] = {}
    for c in netlist.components:
        for net in c.pins.values():
            reach[net] = reach.get(net, 0) + 1
    for c in netlist.components:
        c.pins = {pin: net for pin, net in c.pins.items() if reach[net] > 1}
    used = set(netlist.nets())
    netlist.power_nets &= used
    netlist.ground_nets &= used
    return netlist
