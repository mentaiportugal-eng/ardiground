"""Deterministic hardware compatibility validation. No language model is involved.

A check reports `unknown` when the catalogue lacks the data to decide; it never assumes a pass.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from app.models import Component

Severity = Literal["ok", "unknown", "warning", "error"]
OverallStatus = Literal["compatible", "compatible_with_notes", "incompatible"]

_RANK: dict[Severity, int] = {"ok": 0, "unknown": 1, "warning": 2, "error": 3}
SIGNAL_KINDS = {"digital", "analog"}
CAPABILITY_SPECS: dict[str, tuple[str, ...]] = {
    "wifi": ("wifi",),
    "bluetooth": ("bluetooth",),
    "i2c": ("i2c",),
    "spi": ("spi",),
    "pwm": ("pwm", "pwm_available"),
    "adc": ("adc", "analog_in"),
}


class CompatibilityCheck(BaseModel):
    code: str
    severity: Severity
    message: str
    slugs: list[str] = []


class CompatibilityReport(BaseModel):
    status: OverallStatus
    checks: list[CompatibilityCheck]
    gpio_used: int | None = None
    gpio_available: int | None = None

    def errors(self) -> list[CompatibilityCheck]:
        return [c for c in self.checks if c.severity == "error"]

    def status_of(self, slug: str) -> Severity:
        related = [c.severity for c in self.checks if slug in c.slugs]
        return max(related, key=_RANK.__getitem__, default="ok")


@dataclass(frozen=True)
class SpecFact:
    value: str
    low: Decimal | None
    high: Decimal | None


@dataclass(frozen=True)
class PinFact:
    name: str
    kind: str | None
    optional: bool = False
    # Board pins: whether the pin can read analog values (has an ADC channel). None: not recorded.
    adc: bool | None = None


@dataclass(frozen=True)
class PartFacts:
    slug: str
    name: str
    category: str
    buildable: bool = True
    simulation_support: str = "not_evaluated"
    dimensions_mm: tuple[Decimal | None, Decimal | None, Decimal | None] = (None, None, None)
    specs: dict[str, SpecFact] = field(default_factory=dict)
    pins: tuple[PinFact, ...] = ()
    mechanical: dict[str, Any] | None = None
    model_url: str | None = None

    def low(self, *keys: str) -> Decimal | None:
        for key in keys:
            fact = self.specs.get(key)
            if fact is not None and fact.low is not None:
                return fact.low
        return None

    def bounds(self, key: str) -> tuple[Decimal, Decimal] | None:
        fact = self.specs.get(key)
        if fact is None or fact.low is None or fact.high is None:
            return None
        return fact.low, fact.high

    def has(self, *keys: str) -> bool:
        return any(key in self.specs for key in keys)

    def settable(self) -> tuple[str, Decimal, Decimal, Decimal] | None:
        """For a part whose value the person sets: the spec it sets, its range, its default."""
        fact = self.specs.get("settable")
        default = self.specs.get("default_value")
        if fact is None or fact.low is None or fact.high is None or default is None:
            return None
        if default.low is None:
            return None
        return fact.value, fact.low, fact.high, default.low


@dataclass(frozen=True)
class SelectedPart:
    facts: PartFacts
    quantity: int


def with_value(part: PartFacts, value: float | None) -> PartFacts:
    """The part as this project sets it: its settable spec (a resistance, a source's voltage)
    takes the person's value, or the default, as a single fixed number."""
    settable = part.settable()
    if settable is None:
        return part
    key, _, _, default = settable
    chosen = default if value is None else Decimal(str(value))
    text = f"{chosen.normalize():f}"
    return replace(part, specs={**part.specs, key: SpecFact(text, chosen, chosen)})


def value_problem(part: PartFacts, value: float | None) -> str | None:
    """Why a value the person set is outside what the part allows, or None."""
    settable = part.settable()
    if settable is None or value is None:
        return None
    _, low, high, _ = settable
    chosen = Decimal(str(value))
    if low <= chosen <= high:
        return None
    return (
        f"{part.name} can be set from {low.normalize():f} to {high.normalize():f}, "
        f"not {chosen.normalize():f}."
    )


def facts_from_component(component: Component) -> PartFacts:
    return PartFacts(
        slug=component.slug,
        name=component.name,
        category=component.category,
        buildable=component.buildable,
        simulation_support=component.simulation_support,
        dimensions_mm=(component.length_mm, component.width_mm, component.height_mm),
        specs={
            s.key: SpecFact(s.value, s.numeric_min, s.numeric_max) for s in component.specifications
        },
        pins=tuple(PinFact(p.name, p.kind, p.optional, p.adc) for p in component.pins),
        mechanical=component.mechanical,
        model_url=component.model_url,
    )


def load_catalogue_facts(db: Session, slugs: Iterable[str] | None = None) -> dict[str, PartFacts]:
    statement = select(Component).options(
        selectinload(Component.specifications), selectinload(Component.pins)
    )
    if slugs is not None:
        statement = statement.where(Component.slug.in_(set(slugs)))
    else:
        # Without a list, only parts someone can actually wire up, however large the catalogue.
        statement = statement.where(
            or_(Component.engineering_ready.is_(True), Component.contributor == "ardiground-seed")
        )
    return {c.slug: facts_from_component(c) for c in db.scalars(statement)}


def load_project_facts(db: Session, spec: Any) -> dict[str, PartFacts]:
    """The wireable catalogue, plus whatever else this project already uses."""
    used = {c.slug for c in spec.components}
    if spec.board is not None:
        used.add(spec.board.slug)
    used |= {b.slug for b in getattr(spec, "boards", [])}
    # A custom board is tested as the development board its controller stands in for.
    from app.custom_board.modules import equivalent_slug  # noqa: PLC0415

    stand_in = equivalent_slug(getattr(spec, "custom_board", None))
    if stand_in is not None:
        used.add(stand_in)
    return {**load_catalogue_facts(db), **load_catalogue_facts(db, used)}


def boards_meeting(boards: Iterable[PartFacts], capabilities: Sequence[str]) -> list[PartFacts]:
    """Deterministic shortlist: boards recording every required capability."""
    return [
        board
        for board in boards
        if board.category == "board"
        and all(board.has(*CAPABILITY_SPECS[capability]) for capability in capabilities)
    ]


def _fmt(value: Decimal) -> str:
    return f"{value.normalize():f}"


class _Checks:
    def __init__(self) -> None:
        self.items: list[CompatibilityCheck] = []

    def add(self, code: str, severity: Severity, message: str, slugs: Sequence[str] = ()) -> None:
        self.items.append(
            CompatibilityCheck(code=code, severity=severity, message=message, slugs=list(slugs))
        )


def _required(part: PartFacts) -> list[PinFact]:
    return [pin for pin in part.pins if not pin.optional]


def _uses(part: PartFacts, prefix: str) -> bool:
    return any((pin.kind or "").startswith(prefix) for pin in _required(part))


def _check_identity(board: PartFacts, parts: Sequence[SelectedPart], checks: _Checks) -> None:
    if board.category != "board":
        checks.add(
            "not_a_board", "error", f"{board.name} is not a development board.", [board.slug]
        )
    for part in parts:
        if part.facts.category == "board":
            checks.add(
                "second_board",
                "error",
                f"{part.facts.name} is a board and cannot be added as a component.",
                [part.facts.slug],
            )
        if not part.facts.buildable:
            checks.add(
                "not_buildable",
                "error",
                f"{part.facts.name} is a bare chip that cannot be wired up directly. "
                "Choose a display module instead.",
                [part.facts.slug],
            )


def _check_capabilities(
    board: PartFacts,
    parts: Sequence[SelectedPart],
    capabilities: Sequence[str],
    checks: _Checks,
) -> None:
    needed = set(capabilities)
    needed.update(cap for cap in ("i2c", "spi") if any(_uses(p.facts, cap) for p in parts))
    for capability in sorted(needed):
        if board.has(*CAPABILITY_SPECS[capability]):
            checks.add("capability", "ok", f"{board.name} provides {capability.upper()}.")
        else:
            users = [p.facts.slug for p in parts if _uses(p.facts, capability)]
            checks.add(
                "capability_missing",
                "error",
                f"The catalogue records no {capability.upper()} on {board.name}.",
                [board.slug, *users],
            )


def _check_gpio(
    board: PartFacts, parts: Sequence[SelectedPart], checks: _Checks
) -> tuple[int, int | None]:
    used = 0
    for part in parts:
        used += part.quantity * sum(1 for p in _required(part.facts) if p.kind in SIGNAL_KINDS)
        if not part.facts.pins:
            checks.add(
                "pins_unknown",
                "unknown",
                f"Pin data for {part.facts.name} is not recorded, so its pin use isn't counted.",
                [part.facts.slug],
            )
    bus_pins: set[str] = set()
    for part in parts:
        bus_pins.update(
            pin.kind
            for pin in _required(part.facts)
            if pin.kind and pin.kind.startswith(("i2c_", "spi_"))
        )
    used += len(bus_pins)
    available = board.low("digital_io", "gpio")
    if available is None:
        checks.add("gpio_unknown", "unknown", f"{board.name} has no recorded GPIO count.")
        return used, None
    available_count = int(available)
    if used > available_count:
        checks.add(
            "gpio_exceeded",
            "error",
            f"This selection needs {used} signal pins, but {board.name} has {available_count}.",
            [board.slug],
        )
    else:
        checks.add("gpio", "ok", f"Uses {used} of {available_count} signal pins.")
    return used, available_count


def _check_i2c_addresses(parts: Sequence[SelectedPart], checks: _Checks) -> None:
    groups: dict[tuple[Decimal, Decimal], list[SelectedPart]] = {}
    for part in parts:
        bounds = part.facts.bounds("i2c_address")
        if bounds is not None:
            groups.setdefault(bounds, []).append(part)
    for (low, high), members in groups.items():
        slots = int(high - low) + 1
        count = sum(member.quantity for member in members)
        if count > slots:
            checks.add(
                "i2c_address_conflict",
                "error",
                f"{count} devices share {slots} available I2C address(es).",
                [member.facts.slug for member in members],
            )


def _rails(board: PartFacts) -> list[Decimal]:
    return sorted(value for key in ("rail_3v3", "rail_5v") if (value := board.low(key)) is not None)


def _check_power_and_levels(
    board: PartFacts, parts: Sequence[SelectedPart], checks: _Checks
) -> None:
    logic = board.low("logic_voltage")
    rails = _rails(board)
    has_resistor = any(p.facts.has("resistance") for p in parts)
    for selected in parts:
        part = selected.facts
        supply = part.bounds("vcc")
        if supply is not None:
            usable = [rail for rail in rails if supply[0] <= rail <= supply[1]]
            if not usable:
                checks.add(
                    "supply_mismatch",
                    "error",
                    f"{part.name} needs {_fmt(supply[0])} to {_fmt(supply[1])} V, which none of "
                    f"the recorded rails on {board.name} provide.",
                    [part.slug],
                )
                continue
            rail = logic if logic in usable else usable[0]
            if logic is None:
                checks.add(
                    "logic_unknown",
                    "unknown",
                    f"{board.name} has no recorded logic level, so {part.name} can't be checked.",
                    [part.slug],
                )
            elif rail > logic and not _logic_accepts(part, logic):
                checks.add(
                    "logic_level",
                    "warning",
                    f"{part.name} runs from {_fmt(rail)} V but {board.name} uses {_fmt(logic)} V "
                    "logic. Confirm signal levels; a level shifter may be needed.",
                    [part.slug],
                )
            else:
                checks.add(
                    "supply",
                    "ok",
                    f"{part.name} can run from the {_fmt(rail)} V rail.",
                    [part.slug],
                )
        rating = part.bounds("rating_voltage")
        if rating is not None and logic is not None:
            if rating[0] <= logic <= rating[1]:
                checks.add(
                    "rating", "ok", f"{part.name} is rated for {_fmt(logic)} V.", [part.slug]
                )
            else:
                checks.add(
                    "rating_mismatch",
                    "error",
                    f"{part.name} is rated for {_fmt(rating[0])} to {_fmt(rating[1])} V, "
                    f"but {board.name} uses {_fmt(logic)} V logic.",
                    [part.slug],
                )
        _check_led(board, part, logic, checks, has_resistor)


def _logic_accepts(part: PartFacts, logic: Decimal) -> bool:
    levels = part.bounds("logic_levels")
    return levels is not None and levels[0] <= logic <= levels[1]


def _check_led(
    board: PartFacts,
    part: PartFacts,
    logic: Decimal | None,
    checks: _Checks,
    has_resistor: bool,
) -> None:
    if has_resistor:
        return  # the circuit check reads the resistor's value against the LED's current
    forward = part.low("forward_voltage")
    current = part.low("current")
    if forward is None or current is None:
        return
    if logic is None:
        hint = ""
    else:
        ohms = int((logic - forward) / current * 1000)
        hint = f" At {_fmt(current)} mA and {_fmt(logic)} V logic that is at least {ohms} ohms."
    checks.add(
        "series_resistor",
        "warning",
        f"{part.name} needs a series resistor.{hint}",
        [part.slug],
    )
    pin_limit = board.low("ioh")
    if pin_limit is None:
        checks.add(
            "pin_current_unknown",
            "unknown",
            f"The per-pin current limit of {board.name} is not recorded.",
            [part.slug],
        )


def _check_totals(board: PartFacts, parts: Sequence[SelectedPart], checks: _Checks) -> None:
    known = Decimal(0)
    unknown: list[str] = []
    for part in parts:
        current = part.facts.low("current")
        if current is not None:
            known += current * part.quantity
        elif part.facts.category not in ("input", "passive") and part.facts.low("vout") is None:
            unknown.append(part.facts.slug)
    detail = f"Recorded components draw about {_fmt(known)} mA."
    if unknown:
        names = ", ".join(p.facts.name for p in parts if p.facts.slug in unknown)
        detail += f" Current draw isn't recorded for: {names}."
    checks.add(
        "power_budget",
        "unknown",
        f"{detail} The output limit of {board.name}'s power rails is not recorded, "
        "so the total can't be confirmed.",
        unknown,
    )
    not_evaluated = [
        p.facts.slug
        for p in [SelectedPart(board, 1), *parts]
        if p.facts.simulation_support == "not_evaluated"
    ]
    if not_evaluated:
        checks.add("simulation", "unknown", "Simulator support has not been evaluated yet.")


def validate_selection(
    board: PartFacts,
    parts: Sequence[SelectedPart],
    required_capabilities: Sequence[str] = (),
) -> CompatibilityReport:
    checks = _Checks()
    _check_identity(board, parts, checks)
    _check_capabilities(board, parts, required_capabilities, checks)
    gpio_used, gpio_available = _check_gpio(board, parts, checks)
    _check_i2c_addresses(parts, checks)
    _check_power_and_levels(board, parts, checks)
    _check_totals(board, parts, checks)

    severities = {check.severity for check in checks.items}
    status: OverallStatus = "compatible"
    if "error" in severities:
        status = "incompatible"
    elif severities & {"warning", "unknown"}:
        status = "compatible_with_notes"
    return CompatibilityReport(
        status=status, checks=checks.items, gpio_used=gpio_used, gpio_available=gpio_available
    )
