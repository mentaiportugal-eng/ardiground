"""Derives nets and pin assignments from wiring. Hand-drawn wires get the same treatment as
generated ones, so every view and the firmware header read one consistent model.
"""

from collections.abc import Mapping

from app.circuit.board_profiles import arduino_pin
from app.circuit.schemas.connection import Net, NetMember
from app.circuit.schemas.pin_assignment import PinAssignment
from app.circuit.services.pin_allocator import (
    COLOR_3V3,
    COLOR_5V,
    COLOR_GROUND,
    board_labels,
    signal_name,
    signal_type_of,
    unit_labels,
)
from app.custom_board.firmware import pin_assignments as custom_pin_assignments
from app.schemas.project_spec import BOARD_INSTANCE_ID, Connection, PinRef, ProjectSpec, SignalType
from app.services.hardware.compatibility import PartFacts

_POWER_VOLTS = {"power_5v": 5.0, "power_3v3": 3.3}


_NOT_SIGNALS = {"ground", "power_5v", "power_3v3", "power_in"}


def _ends(
    connection: Connection, board_id: str = BOARD_INSTANCE_ID
) -> tuple[PinRef | None, PinRef | None]:
    """The end on `board_id`, and the other end."""
    both = (connection.source, connection.target)
    board = next((e for e in both if e.instance_id == board_id), None)
    part = next((e for e in both if e.instance_id != board_id), None)
    return board, part


def _beyond_resistor(
    spec: ProjectSpec,
    facts: Mapping[str, PartFacts],
    slugs: Mapping[str, str],
    end: PinRef,
) -> PinRef | None:
    """For a resistor's terminal, the part pin on its other terminal: the LED it is in series
    with. A signal that reaches the LED through a resistor is still that LED's signal."""
    part = facts.get(slugs.get(end.instance_id, ""))
    if part is None or not part.has("resistance"):
        return None
    other = next((p.name for p in part.pins if p.name != end.pin), None)
    for connection in spec.connections:
        for here, there in (
            (connection.source, connection.target),
            (connection.target, connection.source),
        ):
            if (
                here.instance_id == end.instance_id
                and here.unit == end.unit
                and here.pin == other
                and there.instance_id in slugs
                and not spec.is_board(there.instance_id)
            ):
                return there
    return None


def pin_assignments(
    spec: ProjectSpec, facts: Mapping[str, PartFacts], board_id: str = BOARD_INSTANCE_ID
) -> list[PinAssignment]:
    """One board's signals, in wiring order. Power and ground are not firmware concerns.

    A wire to another board is a signal too, named after that board and its pin (ESP32_RX).
    """
    if spec.custom_board is not None:
        return custom_pin_assignments(spec.custom_board) if board_id == BOARD_INSTANCE_ID else []
    slug = spec.board_slug(board_id)
    if slug is None or slug not in facts:
        return []
    board = facts[slug]
    kinds = {p.name: p.kind for p in board.pins}
    logic = board.low("logic_voltage")
    labels = unit_labels(spec, facts)
    peers = board_labels(spec, facts)
    slugs = {c.instance_id: c.slug for c in spec.components}
    for peer in spec.boards:
        slugs[peer.instance_id] = peer.slug
    if board_id != BOARD_INSTANCE_ID and spec.board is not None:
        slugs[BOARD_INSTANCE_ID] = spec.board.slug
    assignments: dict[str, PinAssignment] = {}
    for connection in spec.connections:
        board_end, part_end = _ends(connection, board_id)
        if board_end is None or part_end is None or part_end.instance_id not in slugs:
            continue
        if slugs[part_end.instance_id] not in facts:
            continue
        beyond = _beyond_resistor(spec, facts, slugs, part_end)
        if beyond is not None and slugs.get(beyond.instance_id) in facts:
            part_end = beyond
        part_pin = next(
            (p for p in facts[slugs[part_end.instance_id]].pins if p.name == part_end.pin), None
        )
        board_kind = kinds.get(board_end.pin)
        if part_pin is None or board_kind is None:
            continue
        if part_pin.kind in ("ground", "power_out") or (
            part_pin.kind == "power" and board_kind in _POWER_VOLTS
        ):
            continue
        if spec.is_board(part_end.instance_id):
            if board_kind in _NOT_SIGNALS or part_pin.kind in _NOT_SIGNALS:
                continue
            label = peers.get(part_end.instance_id)
        else:
            label = labels.get((part_end.instance_id, part_end.unit))
        if label is None:
            continue
        name = signal_name(label, part_end.pin)
        assignments[name] = PinAssignment(
            signal=name,
            instance_id=part_end.instance_id,
            unit=part_end.unit,
            part_pin=part_end.pin,
            board_pin=board_end.pin,
            arduino_pin=arduino_pin(slug, board_end.pin),
            signal_type=signal_type_of(part_pin.kind),
            voltage=float(logic) if logic is not None else None,
        )
    return list(assignments.values())


def build_nets(
    spec: ProjectSpec, facts: Mapping[str, PartFacts], board_id: str = BOARD_INSTANCE_ID
) -> list[Net]:
    """One board's nets: each of its pins with what is wired to it."""
    slug = spec.board_slug(board_id)
    if slug is None or slug not in facts:
        return []
    kinds = {p.name: p.kind for p in facts[slug].pins}
    named = {a.board_pin: a for a in pin_assignments(spec, facts, board_id)}
    nets: dict[str, Net] = {}
    for connection in spec.connections:
        board_end, part_end = _ends(connection, board_id)
        if board_end is None or part_end is None:
            continue
        kind = kinds.get(board_end.pin)
        signal_type: SignalType
        voltage: float | None
        if kind == "ground":
            name, signal_type, voltage, color = "GND", "ground", 0.0, COLOR_GROUND
        elif kind == "power_in":
            name, signal_type, voltage, color = "VIN", "power", None, COLOR_5V
        elif kind in _POWER_VOLTS:
            voltage = _POWER_VOLTS[kind]
            name = "VCC_5V" if voltage == 5.0 else "VCC_3V3"
            signal_type = "power"
            color = COLOR_5V if voltage == 5.0 else COLOR_3V3
        elif board_end.pin in named:
            assignment = named[board_end.pin]
            shared = assignment.signal_type in ("i2c", "spi")
            name = board_end.pin if shared else assignment.signal
            signal_type = assignment.signal_type
            voltage = assignment.voltage
            color = connection.wire_color or "#a85a00"
        else:
            name, signal_type, voltage, color = board_end.pin, "digital", None, "#a85a00"
        net = nets.setdefault(
            name,
            Net(
                name=name,
                signal_type=signal_type,
                voltage=voltage,
                color=color,
                members=[NetMember(instance_id=board_id, unit=0, pin=board_end.pin)],
            ),
        )
        board_member = NetMember(instance_id=board_id, unit=0, pin=board_end.pin)
        if board_member not in net.members:
            net.members.append(board_member)
        net.members.append(
            NetMember(instance_id=part_end.instance_id, unit=part_end.unit, pin=part_end.pin)
        )
    return list(nets.values())
