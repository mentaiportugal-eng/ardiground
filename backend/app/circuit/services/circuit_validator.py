"""Deterministic validation of a project's wiring. No language model is involved.

Works only from catalogue pin kinds and voltages. When the catalogue cannot settle a question the
check says `unknown` instead of passing it.
"""

from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from app.circuit.board_profiles import PROFILES, BoardProfile
from app.circuit.schemas.circuit import (
    CheckGroup,
    CircuitCheck,
    CircuitReport,
    CircuitStatus,
    PowerSummary,
)
from app.circuit.services.electrical_rules import Wire, check_electrical
from app.circuit.services.schematic_generator import build_nets, pin_assignments
from app.schemas.project_spec import BOARD_INSTANCE_ID, ProjectSpec
from app.services.hardware.compatibility import (
    PartFacts,
    SelectedPart,
    Severity,
    validate_selection,
)

_RAILS = {"power_5v": Decimal(5), "power_3v3": Decimal("3.3")}
_SHARED_KINDS = {"ground", "power_5v", "power_3v3", "power_in"}
_BUS_PREFIXES = ("i2c_", "spi_")
_SIGNAL_BOARD_KINDS = {
    "digital",
    "analog",
    "i2c_sda",
    "i2c_scl",
    "spi_ss",
    "spi_mosi",
    "spi_miso",
    "spi_sck",
}
_NOT_FOR_SIGNALS = _SHARED_KINDS | {"reset", "reference"}
_SELECTION_GROUPS: dict[str, CheckGroup] = {
    "logic_level": "voltage",
    "series_resistor": "voltage",
    "power_budget": "power",
}
_NEEDS_PERSON = {"logic_level", "series_resistor"}


@dataclass(frozen=True)
class _End:
    instance_id: str
    unit: int
    pin: str
    kind: str | None
    part: PartFacts
    optional: bool = False
    adc: bool | None = None

    @property
    def label(self) -> str:
        return f"{self.part.name} {self.pin}"


class _Report:
    def __init__(self) -> None:
        self.checks: list[CircuitCheck] = []

    def add(
        self,
        group: CheckGroup,
        severity: Severity,
        message: str,
        slugs: list[str] | None = None,
        connection: int | None = None,
        code: str = "",
    ) -> None:
        self.checks.append(
            CircuitCheck(
                group=group,
                severity=severity,
                message=message,
                slugs=slugs or [],
                connection=connection,
                code=code or group,
                needs_confirmation=code in _NEEDS_PERSON,
            )
        )

    def has(self, group: CheckGroup) -> bool:
        return any(check.group == group for check in self.checks)


def _fmt(value: Decimal) -> str:
    return f"{value.normalize():f}"


def _check_supply(index: int, board: _End, part: _End, report: _Report) -> None:
    if board.kind == "power_in":
        report.add(
            "voltage",
            "warning",
            f"{board.pin} is a power input to the board, so it may not supply {part.part.name}.",
            [part.part.slug],
            index,
        )
        return
    rail = _RAILS.get(board.kind or "")
    if rail is None:
        report.add(
            "pins",
            "error",
            f"{part.label} needs power, but {board.pin} is not a power pin.",
            [part.part.slug],
            index,
        )
        return
    bounds = part.part.bounds("vcc")
    if bounds is None:
        report.add(
            "voltage",
            "unknown",
            f"The supply range of {part.part.name} isn't recorded, so {_fmt(rail)} V is unsure.",
            [part.part.slug],
            index,
        )
    elif bounds[0] <= rail <= bounds[1]:
        report.add(
            "voltage",
            "ok",
            f"{part.part.name} accepts the {_fmt(rail)} V supply.",
            [part.part.slug],
            index,
        )
    else:
        report.add(
            "voltage",
            "error",
            f"{part.part.name} needs {_fmt(bounds[0])} to {_fmt(bounds[1])} V, but {board.pin} "
            f"supplies {_fmt(rail)} V.",
            [part.part.slug],
            index,
        )


def _check_bus(
    index: int, board: _End, part: _End, profile: BoardProfile | None, report: _Report
) -> None:
    role = (part.kind or "").replace("_", " ").upper()
    expected = {**profile.i2c, **profile.spi}.get(part.kind or "") if profile else None
    if board.kind == part.kind or board.pin == expected:
        report.add("pins", "ok", f"{part.label} is on the {role} pin.", [part.part.slug], index)
    elif expected:
        report.add(
            "pins",
            "warning",
            f"{part.label} is a {role} signal, but this board's Arduino core uses {expected} "
            f"for it, not {board.pin}.",
            [part.part.slug],
            index,
        )
    else:
        report.add(
            "pins",
            "unknown",
            f"The board has no documented {role} pin, so {board.pin} must be confirmed in code.",
            [part.part.slug],
            index,
        )


def _check_pair(
    index: int, board: _End, part: _End, profile: BoardProfile | None, report: _Report
) -> None:
    part_kind = part.kind or ""
    if part_kind == "ground":
        if board.kind == "ground":
            report.add("ground", "ok", f"{part.label} goes to ground.", [part.part.slug], index)
        else:
            report.add(
                "ground",
                "error",
                f"{part.label} must go to a ground pin, not {board.pin}.",
                [part.part.slug],
                index,
            )
        return
    if part_kind == "power":
        if board.kind in _SIGNAL_BOARD_KINDS and _is_optional_power(part):
            report.add(
                "pins", "ok", f"{part.label} is driven by {board.pin}.", [part.part.slug], index
            )
        else:
            _check_supply(index, board, part, report)
        return
    if board.kind in _NOT_FOR_SIGNALS:
        role = (board.kind or "").replace("_", " ")
        report.add(
            "pins",
            "error",
            f"{part.label} is a signal, but {board.pin} is a {role} pin.",
            [part.part.slug],
            index,
        )
        return
    if board.kind == "flash_reserved":
        report.add(
            "gpio",
            "warning",
            f"{board.pin} is used internally for flash memory; the board guide says to avoid it.",
            [part.part.slug],
            index,
        )
        return
    if board.kind == "input_only":
        report.add(
            "gpio",
            "warning",
            f"{board.pin} is an input pin, so it cannot drive {part.label}.",
            [part.part.slug],
            index,
        )
        return
    if part_kind.startswith(_BUS_PREFIXES):
        _check_bus(index, board, part, profile, report)
        return
    if profile and board.pin in profile.avoid:
        report.add(
            "gpio", "warning", f"{board.pin}: {profile.avoid[board.pin]}", [part.part.slug], index
        )
        return
    report.add("pins", "ok", f"{part.label} connects to {board.pin}.", [part.part.slug], index)


def _is_optional_power(end: _End) -> bool:
    return any(pin.name == end.pin and pin.optional for pin in end.part.pins)


def _check_conflicts(
    uses: dict[str, list[tuple[int, _End]]], board: PartFacts, report: _Report
) -> None:
    kinds = {pin.name: pin.kind for pin in board.pins}
    conflict = False
    for pin, members in uses.items():
        if len(members) < 2 or kinds.get(pin) in _SHARED_KINDS:
            continue
        roles = {member.kind for _, member in members}
        if len(roles) == 1 and (next(iter(roles)) or "").startswith(_BUS_PREFIXES):
            continue
        conflict = True
        for index, member in members:
            report.add(
                "gpio",
                "error",
                f"{pin} is used by more than one signal, including {member.label}.",
                [member.part.slug],
                index,
            )
    if not conflict:
        report.add("gpio", "ok", "No two signals share a board pin.")


def _check_completeness(
    spec: ProjectSpec,
    facts: Mapping[str, PartFacts],
    connected: set[tuple[str, int, str]],
    report: _Report,
) -> None:
    missing_ground = False
    missing_other = False
    for component in spec.components:
        part = facts[component.slug]
        if not part.pins:
            report.add(
                "missing",
                "unknown",
                f"Pin data for {part.name} is not recorded, so its wiring can't be checked.",
                [part.slug],
            )
        for unit in range(component.quantity):
            suffix = f" #{unit + 1}" if component.quantity > 1 else ""
            for pin in part.pins:
                if pin.optional or (component.instance_id, unit, pin.name) in connected:
                    continue
                is_ground = pin.kind == "ground"
                missing_ground |= is_ground
                missing_other |= not is_ground
                report.add(
                    "ground" if is_ground else "missing",
                    "warning",
                    f"{part.name}{suffix}: {pin.name} is not connected.",
                    [part.slug],
                )
    if not missing_ground and spec.components:
        report.add("ground", "ok", "Every part has its ground connection.")
    if not missing_other and spec.components:
        report.add("missing", "ok", "Every required pin is connected.")


def validate_circuit(spec: ProjectSpec, facts: Mapping[str, PartFacts]) -> CircuitReport:
    component_count = sum(component.quantity for component in spec.components)
    if spec.board is None or spec.board.slug not in facts:
        return CircuitReport(
            status="no_board",
            checks=[
                CircuitCheck(group="pins", severity="unknown", message="Choose a board first.")
            ],
            connection_count=len(spec.connections),
            component_count=component_count,
        )
    board = facts[spec.board.slug]
    instances = {component.instance_id: component for component in spec.components}
    report = _Report()
    if not board.pins:
        report.add(
            "pins", "unknown", f"Header pins of {board.name} are not recorded.", [board.slug]
        )
    profile = PROFILES.get(board.slug)
    uses: dict[str, list[tuple[int, _End]]] = defaultdict(list)
    connected: set[tuple[str, int, str]] = set()
    wires: list[Wire] = []

    def resolve(index: int, instance_id: str, unit: int, pin_name: str) -> _End | None:
        if instance_id == BOARD_INSTANCE_ID:
            part, quantity = board, 1
        else:
            component = instances[instance_id]
            part, quantity = facts[component.slug], component.quantity
        pin = next((p for p in part.pins if p.name == pin_name), None)
        if pin is None:
            report.add(
                "pins", "error", f"{part.name} has no pin named {pin_name}.", [part.slug], index
            )
            return None
        if unit >= quantity:
            report.add("pins", "error", f"{part.name} has no unit #{unit + 1}.", [part.slug], index)
            return None
        return _End(instance_id, unit, pin_name, pin.kind, part, pin.optional, pin.adc)

    for index, connection in enumerate(spec.connections):
        ends = [
            resolve(index, end.instance_id, end.unit, end.pin)
            for end in (connection.source, connection.target)
        ]
        first, second = ends
        if first is None or second is None:
            continue
        connected.update((end.instance_id, end.unit, end.pin) for end in (first, second))
        if first.instance_id == BOARD_INSTANCE_ID and second.instance_id == BOARD_INSTANCE_ID:
            report.add("pins", "error", "A wire connects the board to itself.", [board.slug], index)
            continue
        if BOARD_INSTANCE_ID not in (first.instance_id, second.instance_id):
            report.add(
                "pins",
                "unknown",
                f"{first.label} to {second.label} doesn't reach the board, so it isn't checked.",
                [first.part.slug, second.part.slug],
                index,
            )
            continue
        board_end, part_end = (
            (first, second) if first.instance_id == BOARD_INSTANCE_ID else (second, first)
        )
        uses[board_end.pin].append((index, part_end))
        _check_pair(index, board_end, part_end, profile, report)
        wires.append(
            Wire(
                index=index,
                board_pin=board_end.pin,
                board_kind=board_end.kind,
                board_adc=board_end.adc,
                instance_id=part_end.instance_id,
                unit=part_end.unit,
                part_pin=part_end.pin,
                part_kind=part_end.kind,
                part_optional=part_end.optional,
                part=part_end.part,
            )
        )

    _check_conflicts(uses, board, report)
    _check_completeness(spec, facts, connected, report)
    check_electrical(
        board,
        wires,
        lambda group, severity, message, slugs, connection, code: report.add(
            group, severity, message, slugs, connection, code
        ),
    )
    # Parts whose wiring was found to exceed a signal level already have the precise finding;
    # the general "confirm signal levels" note would only repeat it.
    over_voltage = {
        slug
        for check in report.checks
        if check.code == "signal_level" and check.severity == "error"
        for slug in check.slugs
    }
    selection = validate_selection(
        board, [SelectedPart(facts[c.slug], c.quantity) for c in spec.components]
    )
    for check in selection.checks:
        group = _SELECTION_GROUPS.get(check.code)
        if check.code == "logic_level" and set(check.slugs) <= over_voltage:
            continue
        if group is not None:
            report.add(group, check.severity, check.message, check.slugs, code=check.code)

    severities = {check.severity for check in report.checks}
    status: CircuitStatus = "ok"
    if "error" in severities:
        status = "errors"
    elif severities & {"warning", "unknown"}:
        status = "notes"
    nets = build_nets(spec, facts)
    assignments = pin_assignments(spec, facts)
    return CircuitReport(
        status=status,
        checks=report.checks,
        connection_count=len(spec.connections),
        component_count=component_count,
        nets=nets,
        pin_assignments=assignments,
        protocols=sorted(
            {a.signal_type.upper() for a in assignments if a.signal_type in ("i2c", "spi", "uart")}
        ),
        power=_power(spec, facts, nets),
    )


def _power(spec: ProjectSpec, facts: Mapping[str, PartFacts], nets: list[Any]) -> PowerSummary:
    known = Decimal(0)
    unknown: list[str] = []
    for component in spec.components:
        part = facts[component.slug]
        current = part.low("current")
        if current is not None:
            known += current * component.quantity
        elif part.category != "input":
            unknown.append(part.name)
    return PowerSummary(
        rails=sorted(n.name for n in nets if n.signal_type == "power"),
        known_current_ma=float(known),
        unknown_parts=unknown,
    )
