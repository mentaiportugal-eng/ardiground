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
    BoardWiring,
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
    if board.kind == "undocumented":
        report.add(
            "pins",
            "unknown",
            f"Nothing documents what {board.pin} carries, so {part.label} on it can't be checked.",
            [part.part.slug],
            index,
        )
        return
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
    if part_kind == "power_out":
        # A supply's output (a converter or regulator): it drives whatever it is wired to.
        if board.kind == "ground":
            report.add(
                "pins",
                "error",
                f"{part.label} is a supply output, so wiring it to {board.pin} shorts it.",
                [part.part.slug],
                index,
            )
        elif board.kind == "power_in":
            report.add(
                "voltage",
                "unknown",
                f"{part.label} would power the board through {board.pin}: check the voltage "
                "the board accepts there.",
                [part.part.slug],
                index,
            )
        else:
            report.add(
                "pins",
                "error",
                f"{part.label} is a supply output; wiring it to {board.pin} would drive that pin "
                "with it.",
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


def _check_boards(index: int, first: _End, second: _End, report: _Report) -> None:
    """A wire between two boards: ground to ground, a supply to a supply, a signal to a signal."""
    slugs = [first.part.slug, second.part.slug]
    kinds = {first.kind, second.kind}
    pair = f"{first.label} to {second.label}"
    if "ground" in kinds:
        if kinds == {"ground"}:
            report.add(
                "ground", "ok", f"{first.label} and {second.label} share ground.", slugs, index
            )
        else:
            report.add(
                "ground", "error", f"{pair} joins ground to a pin that isn't ground.", slugs, index
            )
        return
    supplies = {k for k in kinds if k in _SHARED_KINDS}
    if supplies:
        if len(supplies) < len(kinds):
            report.add("pins", "error", f"{pair} joins a supply pin to a signal pin.", slugs, index)
            return
        rails = {_RAILS[k] for k in kinds if k in _RAILS}
        if len(rails) > 1:
            report.add("voltage", "error", f"{pair} joins a 5 V and a 3.3 V supply.", slugs, index)
        elif "power_in" in kinds and rails:
            report.add(
                "voltage",
                "unknown",
                f"{pair} powers one board from the other: check that its input accepts "
                f"{_fmt(next(iter(rails)))} V.",
                slugs,
                index,
            )
        else:
            report.add(
                "voltage",
                "warning",
                f"{first.label} and {second.label} are both supply pins. Usually one board "
                "powers the other; check both boards' power instructions before joining them.",
                slugs,
                index,
            )
        return
    reserved = next((end for end in (first, second) if end.kind in _NOT_FOR_SIGNALS), None)
    if reserved is not None:
        role = (reserved.kind or "").replace("_", " ")
        report.add(
            "pins",
            "error",
            f"{reserved.label} is a {role} pin, so it can't carry a signal between boards.",
            slugs,
            index,
        )
        return
    first_level = first.part.low("logic_voltage")
    second_level = second.part.low("logic_voltage")
    if first_level is None or second_level is None:
        report.add(
            "voltage",
            "unknown",
            f"The logic level of {first.part.name} or {second.part.name} isn't recorded, so "
            f"{pair} can't be checked.",
            slugs,
            index,
            "signal_level",
        )
    elif first_level != second_level:
        high, low = (first, second) if first_level > second_level else (second, first)
        top, bottom = max(first_level, second_level), min(first_level, second_level)
        report.add(
            "voltage",
            "error",
            f"{high.part.name} uses {_fmt(top)} V logic and {low.part.name} {_fmt(bottom)} V, "
            f"so {high.label} would put {_fmt(top)} V on {low.label}. Add a level shifter "
            "between them.",
            slugs,
            index,
            "signal_level",
        )
    else:
        report.add("pins", "ok", f"{first.label} connects to {second.label}.", slugs, index)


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
    # Every board by instance_id, the main one first. A board missing from the catalogue is
    # left out, and wires to it are reported.
    boards: dict[str, PartFacts] = {}
    for board_id in spec.board_ids():
        slug = spec.board_slug(board_id)
        if slug is not None and slug in facts:
            boards[board_id] = facts[slug]
    instances = {component.instance_id: component for component in spec.components}
    report = _Report()
    for board in boards.values():
        if not board.pins:
            report.add(
                "pins", "unknown", f"Header pins of {board.name} are not recorded.", [board.slug]
            )
    uses: dict[str, dict[str, list[tuple[int, _End]]]] = {b: defaultdict(list) for b in boards}
    wires: dict[str, list[Wire]] = {b: [] for b in boards}
    # Parts wired to each board, for that board's selection checks.
    wired_to: dict[str, set[str]] = {b: set() for b in boards}
    connected: set[tuple[str, int, str]] = set()

    def resolve(index: int, instance_id: str, unit: int, pin_name: str) -> _End | None:
        if spec.is_board(instance_id):
            if instance_id not in boards:
                report.add(
                    "pins", "unknown", "A board in this project isn't in the catalogue.", [], index
                )
                return None
            part, quantity = boards[instance_id], 1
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
        first = resolve(
            index, connection.source.instance_id, connection.source.unit, connection.source.pin
        )
        second = resolve(
            index, connection.target.instance_id, connection.target.unit, connection.target.pin
        )
        if first is None or second is None:
            continue
        connected.update((end.instance_id, end.unit, end.pin) for end in (first, second))
        on_board = [end for end in (first, second) if end.instance_id in boards]
        if len(on_board) == 2:
            if first.instance_id == second.instance_id:
                report.add(
                    "pins",
                    "error",
                    "A wire connects the board to itself.",
                    [first.part.slug],
                    index,
                )
                continue
            # Each board's pin is taken, as if the other board were a part on it.
            uses[first.instance_id][first.pin].append((index, second))
            uses[second.instance_id][second.pin].append((index, first))
            _check_boards(index, first, second, report)
            continue
        if not on_board:
            report.add(
                "pins",
                "unknown",
                f"{first.label} to {second.label} doesn't reach the board, so it isn't checked.",
                [first.part.slug, second.part.slug],
                index,
            )
            continue
        board_end = on_board[0]
        part_end = second if board_end is first else first
        board_id = board_end.instance_id
        wired_to[board_id].add(part_end.instance_id)
        uses[board_id][board_end.pin].append((index, part_end))
        _check_pair(index, board_end, part_end, PROFILES.get(board_end.part.slug), report)
        wires[board_id].append(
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

    for board_id, board in boards.items():
        _check_conflicts(uses[board_id], board, report)
    _check_completeness(spec, facts, connected, report)
    for board_id, board in boards.items():
        check_electrical(
            board,
            wires[board_id],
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
    for check in _selection_checks(spec, facts, boards, wired_to):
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
    extra = [
        BoardWiring(
            instance_id=board_id,
            pin_assignments=pin_assignments(spec, facts, board_id),
            nets=build_nets(spec, facts, board_id),
        )
        for board_id in boards
        if board_id != BOARD_INSTANCE_ID
    ]
    every = [*assignments, *(a for board in extra for a in board.pin_assignments)]
    return CircuitReport(
        status=status,
        checks=report.checks,
        connection_count=len(spec.connections),
        component_count=component_count,
        nets=nets,
        pin_assignments=assignments,
        boards=extra,
        protocols=sorted(
            {a.signal_type.upper() for a in every if a.signal_type in ("i2c", "spi", "uart")}
        ),
        power=_power(spec, facts, nets),
    )


def _selection_checks(
    spec: ProjectSpec,
    facts: Mapping[str, PartFacts],
    boards: Mapping[str, PartFacts],
    wired_to: Mapping[str, set[str]],
) -> list[Any]:
    """Whether each board suits its parts. The main board answers for every part not wired to
    another board, as it does when it is the only one."""
    elsewhere: set[str] = set()
    for board_id, parts in wired_to.items():
        if board_id != BOARD_INSTANCE_ID:
            elsewhere |= parts
    checks: list[Any] = []
    for board_id, board in boards.items():
        if board_id == BOARD_INSTANCE_ID:
            chosen = [
                c
                for c in spec.components
                if c.instance_id not in elsewhere or c.instance_id in wired_to[board_id]
            ]
        else:
            chosen = [c for c in spec.components if c.instance_id in wired_to[board_id]]
            if not chosen:
                continue
        report = validate_selection(
            board, [SelectedPart(facts[c.slug], c.quantity) for c in chosen]
        )
        checks.extend(report.checks)
    return checks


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
