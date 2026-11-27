"""Parts from the components library on an industrial board, and testing the board with them.

A library part (an HC-SR04, a button, a buzzer, a display) joins a custom board as a plug-in
module: a pin header on the PCB, one pin for each of the part's pins in the catalogue's order.
Its ground goes to the board's GND net, its supply to the board's +5V or +3V3 net, and each
signal to a free pin of the controller, on a net of its own. The nets, the firmware's pin
names and the KiCad export then include it like any other part.

To test the board, the same wiring is read the other way: each module becomes a part of a
development-board circuit on the controller's equivalent board (an ATmega328P is an UNO, an
ESP32-DevKitC is an ESP32 DevKit), so the circuit checks and the simulator, which work on parts
wired to a board's pins, run on the custom board's design.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass, field

from app.circuit.board_profiles import arduino_pin
from app.circuit.services.circuit_validator import validate_circuit
from app.circuit.services.pin_allocator import allocate, unit_labels
from app.custom_board.checks import Finding
from app.custom_board.firmware import mcu_block
from app.schemas.project_spec import (
    BOARD_INSTANCE_ID,
    BoardNet,
    BoardNetMember,
    BoardPart,
    ComponentInstance,
    Connection,
    CustomBoard,
    PinRef,
    ProjectSpec,
)
from app.services.hardware.compatibility import PartFacts

# The development board that stands in for each controller when the board is tested.
EQUIVALENT_BOARD = {
    "mcu-atmega328p": "arduino-uno-r3",
    "mcu-esp32-devkitc": "esp32-devkitc-v4-wroom-32e",
}
RAILS = {"power_5v": "+5V", "power_3v3": "+3V3"}
GROUND = "GND"
_NET_NAME = re.compile(r"[^A-Za-z0-9_+./~-]")


class ModuleError(ValueError):
    """The part can't be added to this board: say why."""


@dataclass
class ModuleAdded:
    board: CustomBoard
    notes: list[str] = field(default_factory=list)


def equivalent_slug(board: CustomBoard | None) -> str | None:
    """The development board that stands in for this board's controller, if there is one."""
    if board is None:
        return None
    block = mcu_block(board)
    return EQUIVALENT_BOARD.get(block.slug) if block is not None else None


def modules(board: CustomBoard) -> list[BoardPart]:
    return [p for p in board.parts if p.module]


def _numbers(board: CustomBoard) -> dict[str, str]:
    """The Arduino pin number of each of the controller's ports."""
    block = mcu_block(board)
    return dict(block.mcu.arduino_pins) if block is not None and block.mcu is not None else {}


def _dev_pin_of_number(facts: Mapping[str, PartFacts], slug: str) -> dict[str, str]:
    """The development board's pin name for each Arduino pin number."""
    found: dict[str, str] = {}
    for pin in facts[slug].pins:
        number = arduino_pin(slug, pin.name)
        if number is not None and number not in found:
            found[number] = pin.name
    return found


def _rail_pin(facts: Mapping[str, PartFacts], slug: str, kind: str) -> str | None:
    return next((p.name for p in facts[slug].pins if p.kind == kind), None)


def virtual_connections(board: CustomBoard, facts: Mapping[str, PartFacts]) -> list[Connection]:
    """The modules' wiring as connections to the equivalent development board's pins."""
    slug = equivalent_slug(board)
    if slug is None or slug not in facts:
        return []
    numbers = _numbers(board)
    pins_by_number = _dev_pin_of_number(facts, slug)
    rail_pins = {name: _rail_pin(facts, slug, kind) for kind, name in RAILS.items()}
    ground = _rail_pin(facts, slug, "ground")
    nets = {m: n for n in board.nets for m in ((x.instance_id, x.port) for x in n.members)}
    out: list[Connection] = []
    for part in modules(board):
        for index, pin_name in enumerate(part.module_pins, start=1):
            net = nets.get((part.instance_id, str(index)))
            if net is None:
                continue
            target: str | None = None
            if net.name == GROUND:
                target = ground
            elif net.name in rail_pins:
                target = rail_pins[net.name]
            else:
                for member in net.members:
                    if member.instance_id == board.mcu and member.port in numbers:
                        target = pins_by_number.get(numbers[member.port])
            if target is None:
                continue
            out.append(
                Connection(
                    source=PinRef(instance_id=part.instance_id, pin=pin_name),
                    target=PinRef(instance_id=BOARD_INSTANCE_ID, pin=target),
                    net=net.name,
                )
            )
    return out


def virtual_spec(spec: ProjectSpec, facts: Mapping[str, PartFacts]) -> ProjectSpec | None:
    """The project as a development-board circuit for testing, or None when the board has no
    stand-in (or no modules). The custom board stays in it, so pin names come from its nets."""
    board = spec.custom_board
    slug = equivalent_slug(board)
    if board is None or slug is None or not modules(board):
        return None
    from app.schemas.project_spec import BoardSelection  # noqa: PLC0415

    # model_copy skips the spec's own validation, which refuses a custom board beside a board,
    # parts and wires: this copy is only read, never saved.
    return spec.model_copy(
        update={
            "board": BoardSelection(slug=slug),
            "components": [
                ComponentInstance(instance_id=m.instance_id, slug=m.module or "")
                for m in modules(board)
            ],
            "connections": virtual_connections(board, facts),
        }
    )


def _clean(name: str) -> str:
    return _NET_NAME.sub("_", name)[:40] or "NET"


def add_module(
    board: CustomBoard,
    slug: str,
    instance_id: str,
    facts: Mapping[str, PartFacts],
) -> ModuleAdded:
    """The board with the library part `slug` plugged in as `instance_id`. The modules already
    on the board keep their controller pins."""
    stand_in = equivalent_slug(board)
    if stand_in is None or stand_in not in facts:
        raise ModuleError(
            "Library parts can be added to boards with an ATmega328P or an ESP32-DevKitC "
            "controller."
        )
    part = facts.get(slug)
    if part is None or not part.pins:
        raise ModuleError("That part has no pin data, so it can't be wired to the board.")
    if part.category == "board":
        raise ModuleError("A development board can't be plugged into a board.")
    if any(p.instance_id == instance_id for p in board.parts) or any(
        b.instance_id == instance_id for b in board.blocks
    ):
        raise ModuleError(f"The board already has a part called {instance_id}.")
    ways = len(part.pins)
    if not 2 <= ways <= 40:
        raise ModuleError("A module needs between 2 and 40 pins.")

    # Pins already taken: by other modules (kept as they are) and by the board's own blocks.
    numbers = _numbers(board)
    port_of = {number: port for port, number in numbers.items()}
    pins_by_number = _dev_pin_of_number(facts, stand_in)
    components = [
        *(
            ComponentInstance(instance_id=m.instance_id, slug=m.module or "")
            for m in modules(board)
        ),
        ComponentInstance(instance_id=instance_id, slug=slug, quantity=1),
    ]
    virtual = ProjectSpec.model_validate(
        {
            "board": {"slug": stand_in},
            "components": [c.model_dump(mode="json") for c in components],
            "connections": [],
        }
    )
    keep = virtual_connections(board, facts)
    # Controller pins the board's own blocks use are taken too.
    for net in board.nets:
        for member in net.members:
            if member.instance_id == board.mcu and member.port in numbers:
                dev = pins_by_number.get(numbers[member.port])
                if dev is not None and not any(c.target.pin == dev for c in keep):
                    keep.append(
                        Connection(
                            source=PinRef(instance_id="taken", pin=member.port),
                            target=PinRef(instance_id=BOARD_INSTANCE_ID, pin=dev),
                        )
                    )
    allocation = allocate(virtual, facts, keep=keep)
    labels = unit_labels(virtual, facts)
    label = labels[(instance_id, 0)]
    notes = list(allocation.problems)

    by_pin = {p.name: i for i, p in enumerate(part.pins, start=1)}
    member = BoardNetMember
    nets = [n.model_copy(deep=True) for n in board.nets]
    names = {n.name for n in nets}

    def join(net_name: str, extra: list[BoardNetMember]) -> None:
        found = next((n for n in nets if n.name == net_name), None)
        if found is None:
            nets.append(BoardNet(name=net_name, members=extra))
        else:
            found.members.extend(extra)

    for wire in allocation.connections:
        if wire.source.instance_id != instance_id:
            continue
        number = str(by_pin[wire.source.pin])
        target = wire.target.pin
        kind = next((p.kind for p in facts[stand_in].pins if p.name == target), None)
        here = member(instance_id=instance_id, port=number)
        if kind == "ground":
            join(GROUND, [here])
        elif kind in RAILS:
            rail = RAILS[kind]
            if rail not in names:
                notes.append(f"The board has no {rail} net, so {wire.source.pin} is not powered.")
            else:
                join(rail, [here])
        else:
            arduino = arduino_pin(stand_in, target)
            port = port_of.get(arduino) if arduino is not None else None
            if port is None or board.mcu is None:
                notes.append(f"{wire.source.pin} has no controller pin on this board.")
                continue
            base = _clean(wire.signal or f"{label}_{wire.source.pin}".upper())
            net_name, n = base, 2
            while net_name in names:
                net_name, n = f"{base}_{n}", n + 1
            names.add(net_name)
            nets.append(
                BoardNet(
                    name=net_name,
                    members=[member(instance_id=board.mcu, port=port), here],
                )
            )
    supply = part.bounds("vcc")
    current = part.low("current")
    header = BoardPart(
        instance_id=instance_id,
        symbol=f"Connector_Generic:Conn_01x{ways:02d}",
        footprint=f"Connector_PinSocket_2.54mm:PinSocket_1x{ways:02d}_P2.54mm_Vertical",
        value=part.name[:60],
        purpose=(
            f"Plug in {part.name}. Pins, in order: "
            + ", ".join(f"{i} {p.name}" for i, p in enumerate(part.pins, start=1))
        )[:500],
        module=slug,
        module_pins=[p.name for p in part.pins],
        module_supply_v=[float(supply[0]), float(supply[1])] if supply is not None else [],
        module_current_ma=float(current) if current is not None else None,
        module_power_pins=[
            str(i) for i, p in enumerate(part.pins, start=1) if p.kind == "power" and not p.optional
        ],
    )
    added = board.model_copy(update={"parts": [*board.parts, header], "nets": nets})
    return ModuleAdded(board=added, notes=notes)


def next_instance_id(board: CustomBoard) -> str:
    """M1, M2…: the first id no block or part of the board has."""
    taken = {b.instance_id for b in board.blocks} | {p.instance_id for p in board.parts}
    n = 1
    while f"M{n}" in taken:
        n += 1
    return f"M{n}"


def remove_module(board: CustomBoard, instance_id: str) -> CustomBoard:
    """The board without a module: its header, and its pin in every net (a net left with one
    member goes too, which frees the controller pin)."""
    nets = []
    for net in board.nets:
        members = [m for m in net.members if m.instance_id != instance_id]
        if len(members) >= 2:
            nets.append(net.model_copy(update={"members": members}))
    return board.model_copy(
        update={"parts": [p for p in board.parts if p.instance_id != instance_id], "nets": nets}
    )


# What the development-board circuit check says that the board's own checks don't: the signal
# levels between a module and the controller, pin limits and pin roles. The supply and current
# of a module are checked on the board itself (checks.py), so those findings aren't repeated.
_CIRCUIT_CODES_SKIPPED = {
    "supply",
    "supply_mismatch",
    "supply_over",
    "supply_under",
    "rail_current",
    "power_budget",
}


def circuit_findings(board: CustomBoard, facts: Mapping[str, PartFacts]) -> list[Finding]:
    """The circuit checks of the modules wired to the controller, as board findings."""
    spec = ProjectSpec(custom_board=board)
    virtual = virtual_spec(spec, facts)
    if virtual is None:
        return []
    by_slug = {m.module: m.instance_id for m in modules(board) if m.module}
    found: list[Finding] = []
    for check in validate_circuit(virtual, facts).checks:
        if check.severity == "ok" or check.code in _CIRCUIT_CODES_SKIPPED:
            continue
        if check.group in ("missing", "ground"):
            continue
        found.append(
            Finding(
                severity=check.severity,
                code=f"module_{check.code}",
                message=check.message,
                instance_id=next((by_slug[s] for s in check.slugs if s in by_slug), None),
            )
        )
    return found
