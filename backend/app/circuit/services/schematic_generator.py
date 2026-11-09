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
    signal_name,
    signal_type_of,
    unit_labels,
)
from app.schemas.project_spec import BOARD_INSTANCE_ID, Connection, PinRef, ProjectSpec, SignalType
from app.services.hardware.compatibility import PartFacts

_POWER_VOLTS = {"power_5v": 5.0, "power_3v3": 3.3}


def _ends(connection: Connection) -> tuple[PinRef | None, PinRef | None]:
    both = (connection.source, connection.target)
    board = next((e for e in both if e.instance_id == BOARD_INSTANCE_ID), None)
    part = next((e for e in both if e.instance_id != BOARD_INSTANCE_ID), None)
    return board, part


def pin_assignments(spec: ProjectSpec, facts: Mapping[str, PartFacts]) -> list[PinAssignment]:
    """Signals only, in wiring order. Power and ground are not firmware concerns."""
    if spec.board is None or spec.board.slug not in facts:
        return []
    board = facts[spec.board.slug]
    kinds = {p.name: p.kind for p in board.pins}
    logic = board.low("logic_voltage")
    labels = unit_labels(spec, facts)
    slugs = {c.instance_id: c.slug for c in spec.components}
    assignments: dict[str, PinAssignment] = {}
    for connection in spec.connections:
        board_end, part_end = _ends(connection)
        if board_end is None or part_end is None or part_end.instance_id not in slugs:
            continue
        part_pin = next(
            (p for p in facts[slugs[part_end.instance_id]].pins if p.name == part_end.pin), None
        )
        board_kind = kinds.get(board_end.pin)
        if part_pin is None or board_kind is None:
            continue
        if part_pin.kind == "ground" or (part_pin.kind == "power" and board_kind in _POWER_VOLTS):
            continue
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
            arduino_pin=arduino_pin(board.slug, board_end.pin),
            signal_type=signal_type_of(part_pin.kind),
            voltage=float(logic) if logic is not None else None,
        )
    return list(assignments.values())


def build_nets(spec: ProjectSpec, facts: Mapping[str, PartFacts]) -> list[Net]:
    if spec.board is None or spec.board.slug not in facts:
        return []
    kinds = {p.name: p.kind for p in facts[spec.board.slug].pins}
    named = {a.board_pin: a for a in pin_assignments(spec, facts)}
    nets: dict[str, Net] = {}
    for connection in spec.connections:
        board_end, part_end = _ends(connection)
        if board_end is None or part_end is None:
            continue
        kind = kinds.get(board_end.pin)
        signal_type: SignalType
        voltage: float | None
        if kind == "ground":
            name, signal_type, voltage, color = "GND", "ground", 0.0, COLOR_GROUND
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
                members=[NetMember(instance_id=BOARD_INSTANCE_ID, unit=0, pin=board_end.pin)],
            ),
        )
        board_member = NetMember(instance_id=BOARD_INSTANCE_ID, unit=0, pin=board_end.pin)
        if board_member not in net.members:
            net.members.append(board_member)
        net.members.append(
            NetMember(instance_id=part_end.instance_id, unit=part_end.unit, pin=part_end.pin)
        )
    return list(nets.values())
