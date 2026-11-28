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
    value_problem,
    with_value,
)

_RAIL_TOLERANCE = Decimal("0.5")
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


def _fmt_range(bounds: tuple[Decimal, Decimal]) -> str:
    low, high = bounds
    return f"{_fmt(low)} V" if low == high else f"{_fmt(low)} to {_fmt(high)} V"


def _range_fit(source: tuple[Decimal, Decimal], accepts: tuple[Decimal, Decimal]) -> str:
    """How a supply's voltage range sits in the range its load accepts."""
    if source[1] < accepts[0]:
        return "below"
    if source[0] > accepts[1]:
        return "above"
    if source[0] < accepts[0]:
        return "sags"
    if source[1] > accepts[1]:
        return "over"
    return "fits"


def _report_fit(
    index: int,
    fit: str,
    source: _End,
    supplied: tuple[Decimal, Decimal],
    target_label: str,
    accepts: tuple[Decimal, Decimal],
    report: _Report,
) -> None:
    """The finding for a supply (a battery, a converter) wired to something that accepts a range."""
    rng = supplied
    slugs = [source.part.slug]
    name = source.part.name
    if fit == "fits":
        report.add(
            "voltage",
            "ok",
            f"{name} ({_fmt_range(rng)}) stays within what {target_label} accepts "
            f"({_fmt_range(accepts)}).",
            slugs,
            index,
        )
    elif fit == "sags":
        report.add(
            "voltage",
            "warning",
            f"{name} starts at {_fmt(rng[1])} V but falls to {_fmt(rng[0])} V as it is used, "
            f"below the {_fmt(accepts[0])} V that {target_label} needs. It will stop working "
            "before the battery is flat.",
            slugs,
            index,
            "supply_sags",
        )
    else:
        report.add(
            "voltage",
            "error",
            f"{name} gives {_fmt_range(rng)}, outside the {_fmt_range(accepts)} that "
            f"{target_label} accepts.",
            slugs,
            index,
            "supply_over" if fit in ("above", "over") else "supply_under",
        )


def _check_source(index: int, board: _End, part: _End, report: _Report) -> None:
    """A supply's output (a battery, a converter) wired to a board pin: it drives that pin."""
    slugs = [part.part.slug]
    supplied = part.part.bounds("vout")
    if board.kind == "ground":
        report.add(
            "pins",
            "error",
            f"{part.label} is a supply output, so wiring it to {board.pin} shorts it.",
            slugs,
            index,
        )
    elif board.kind == "power_in":
        accepts = board.part.bounds("vin")
        if supplied is None or accepts is None:
            report.add(
                "voltage",
                "unknown",
                f"{part.label} would power the board through {board.pin}: check the voltage "
                "the board accepts there.",
                slugs,
                index,
            )
        else:
            _report_fit(
                index,
                _range_fit(supplied, accepts),
                part,
                supplied,
                f"{board.part.name}'s {board.pin}",
                accepts,
                report,
            )
    elif board.kind in _RAILS:
        rail = _RAILS[board.kind]
        if supplied is None:
            report.add(
                "voltage",
                "unknown",
                f"The output voltage of {part.part.name} isn't recorded, so it can't be checked "
                f"against {board.pin}.",
                slugs,
                index,
            )
        elif supplied[0] >= rail - _RAIL_TOLERANCE and supplied[1] <= rail + _RAIL_TOLERANCE:
            report.add(
                "voltage",
                "ok",
                f"{part.label} feeds {board.pin} ({_fmt(rail)} V) directly, which bypasses the "
                "board's own regulator. Don't power the board from USB at the same time.",
                slugs,
                index,
            )
        else:
            report.add(
                "voltage",
                "error",
                f"{part.part.name} gives {_fmt_range(supplied)}, but {board.pin} is a "
                f"{_fmt(rail)} V pin.",
                slugs,
                index,
                "supply_over" if supplied[0] > rail else "supply_under",
            )
    else:
        report.add(
            "pins",
            "error",
            f"{part.label} is a supply output; wiring it to {board.pin} would drive that pin "
            "with it.",
            slugs,
            index,
        )


def _check_parts(index: int, first: _End, second: _End, report: _Report) -> bool:
    """A wire between two parts that carries power: a battery to a charger or boost module."""
    slugs = [first.part.slug, second.part.slug]
    kinds = {first.kind, second.kind}
    if kinds & {"motor", "motor_out"}:
        _check_motor_wire(index, first, second, report)
        return True
    if kinds == {"ground"}:
        report.add("ground", "ok", f"{first.label} and {second.label} share ground.", slugs, index)
        return True
    sources = [e for e in (first, second) if e.kind == "power_out"]
    loads = [e for e in (first, second) if e.kind == "power"]
    if len(sources) == 1 and len(loads) == 1:
        source, load = sources[0], loads[0]
        supplied = source.part.bounds("vout")
        accepts = load.part.bounds("supply_in") or load.part.bounds("vcc")
        if supplied is None or accepts is None:
            report.add(
                "voltage",
                "unknown",
                f"The voltage range of {source.part.name} or what {load.part.name} accepts "
                "isn't recorded, so the wire between them can't be checked.",
                slugs,
                index,
            )
        else:
            _report_fit(
                index, _range_fit(supplied, accepts), source, supplied, load.label, accepts, report
            )
        return True
    if "passive" in kinds:
        return True
    if kinds == {"power_out", "ground"}:
        report.add(
            "pins",
            "error",
            f"{first.label} to {second.label} wires a supply output to ground: a short circuit.",
            slugs,
            index,
        )
        return True
    return False


def _check_motor_wire(index: int, first: _End, second: _End, report: _Report) -> None:
    """A motor lead belongs on a motor driver output, and the driver must carry the motor's stall
    current: a motor draws it every time it starts or is held still."""
    slugs = [first.part.slug, second.part.slug]
    motor = next((e for e in (first, second) if e.kind == "motor"), None)
    driver = next((e for e in (first, second) if e.kind == "motor_out"), None)
    if motor is None or driver is None:
        # Only called with a motor or driver pin on one end.
        lone = motor or driver or first
        other = second if lone is first else first
        report.add(
            "pins",
            "error",
            f"{lone.label} is a motor connection; it goes between a motor and a motor driver "
            f"output, not to {other.label}.",
            slugs,
            index,
        )
        return
    # Each motor has two leads on the driver: weigh its current once, on the first lead.
    first_lead = next((p.name for p in motor.part.pins if p.kind == "motor"), motor.pin)
    if motor.pin != first_lead:
        report.add("pins", "ok", f"{motor.label} goes to {driver.label}.", slugs, index)
        return
    stall = motor.part.bounds("stall_current")
    limit = driver.part.low("output_current")
    if stall is None or limit is None:
        report.add(
            "power",
            "unknown",
            f"The stall current of {motor.part.name} or what {driver.part.name} delivers isn't "
            "recorded, so the motor's load on the driver can't be checked.",
            slugs,
            index,
        )
        return
    if stall[0] > limit:
        report.add(
            "power",
            "warning",
            f"{motor.part.name} draws about {_fmt(stall[0])} to {_fmt(stall[1])} A when it starts "
            f"or stalls, more than the {_fmt(limit)} A {driver.part.name} gives each motor. The "
            "driver limits the current, so the motor starts with less torque.",
            slugs,
            index,
        )
        return
    report.add(
        "power",
        "ok",
        f"{driver.part.name} can give {motor.part.name} its {_fmt(stall[1])} A stall current.",
        slugs,
        index,
    )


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
    if part_kind in ("motor", "motor_out"):
        report.add(
            "pins",
            "error",
            f"{part.label} can't go to {board.pin}: a board pin can't drive a motor's current. "
            "Wire the motor to a motor driver, and the driver's inputs to the board.",
            [part.part.slug],
            index,
        )
        return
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
        _check_source(index, board, part, report)
        return
    if part_kind == "passive":
        # A resistor's terminal may go to a signal, a rail or ground: what it does there is
        # read from its value (the series-resistor check), not from the pin it touches.
        report.add("pins", "ok", f"{part.label} connects to {board.pin}.", [part.part.slug], index)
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


def _series_resistors(
    spec: ProjectSpec,
    facts: Mapping[str, PartFacts],
    boards: Mapping[str, PartFacts],
    report: _Report,
) -> None:
    """A resistor between a board pin and an LED sets the LED's current: (V - Vf) / R."""
    peers: dict[tuple[str, int, str], list[tuple[str, int, str]]] = defaultdict(list)
    for connection in spec.connections:
        first = (connection.source.instance_id, connection.source.unit, connection.source.pin)
        second = (connection.target.instance_id, connection.target.unit, connection.target.pin)
        peers[first].append(second)
        peers[second].append(first)
    components = {c.instance_id: c for c in spec.components}
    for component in spec.components:
        resistor = with_value(facts[component.slug], component.value)
        ohms = resistor.low("resistance")
        pins = [p.name for p in resistor.pins if p.kind == "passive"]
        if ohms is None or len(pins) != 2 or ohms <= 0:
            continue
        for unit in range(component.quantity):
            for near, far in ((pins[0], pins[1]), (pins[1], pins[0])):
                gpio = next(
                    (
                        p
                        for p in peers[(component.instance_id, unit, near)]
                        if p[0] in boards and spec.is_board(p[0])
                    ),
                    None,
                )
                led = next(
                    (
                        p
                        for p in peers[(component.instance_id, unit, far)]
                        if p[0] in components
                        and p[0] != component.instance_id
                        and facts[components[p[0]].slug].low("forward_voltage") is not None
                    ),
                    None,
                )
                if gpio is None or led is None:
                    continue
                _report_led_current(
                    boards[gpio[0]],
                    facts[components[led[0]].slug],
                    resistor,
                    ohms,
                    report,
                )


def _report_led_current(
    board: PartFacts, led: PartFacts, resistor: PartFacts, ohms: Decimal, report: _Report
) -> None:
    slugs = [led.slug, resistor.slug]
    logic = board.low("logic_voltage")
    forward = led.low("forward_voltage")
    maximum = led.low("forward_current_max")
    if logic is None or forward is None:
        report.add(
            "gpio",
            "unknown",
            f"The logic level of {board.name} or the forward voltage of {led.name} isn't "
            "recorded, so the resistor can't be checked.",
            slugs,
            code="led_current",
        )
        return
    if logic <= forward:
        report.add(
            "gpio",
            "warning",
            f"{board.name} puts out {_fmt(logic)} V, which is not above the {_fmt(forward)} V "
            f"{led.name} needs, so it will not light.",
            slugs,
            code="led_current",
        )
        return
    milliamps = (logic - forward) / ohms * 1000
    shown = f"{milliamps:.1f}".rstrip("0").rstrip(".")
    if maximum is not None and milliamps > maximum:
        safe = int(((logic - forward) / maximum * 1000).to_integral_value(rounding="ROUND_CEILING"))
        report.add(
            "gpio",
            "error",
            f"{led.name} would get about {shown} mA through {_fmt(ohms)} ohms, above its "
            f"{_fmt(maximum)} mA maximum. Use at least {safe} ohms.",
            slugs,
            code="led_current",
        )
        return
    pin_limit = board.low("ioh")
    if pin_limit is not None and milliamps > pin_limit:
        report.add(
            "gpio",
            "warning",
            f"{led.name} would draw about {shown} mA through {_fmt(ohms)} ohms, more than "
            f"{board.name}'s {_fmt(pin_limit)} mA per pin.",
            slugs,
            code="led_current",
        )
        return
    if milliamps < 1:
        report.add(
            "gpio",
            "warning",
            f"{led.name} gets only about {shown} mA through {_fmt(ohms)} ohms, so it will be "
            "very dim.",
            slugs,
            code="led_current",
        )
        return
    limit = f" (maximum {_fmt(maximum)} mA)" if maximum is not None else ""
    report.add(
        "gpio",
        "ok",
        f"{led.name} gets about {shown} mA through {_fmt(ohms)} ohms{limit}.",
        slugs,
        code="led_current",
    )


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
            part = with_value(facts[component.slug], component.value)
            quantity = component.quantity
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
            if _check_parts(index, first, second, report):
                continue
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
    _series_resistors(spec, facts, boards, report)
    for component in spec.components:
        problem = value_problem(facts[component.slug], component.value)
        if problem:
            report.add("pins", "error", problem, [component.slug], code="value_range")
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
            board, [SelectedPart(with_value(facts[c.slug], c.value), c.quantity) for c in chosen]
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
