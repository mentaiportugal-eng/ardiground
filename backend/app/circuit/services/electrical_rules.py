"""Electrical limits checked on the actual wiring: what each wire does to the parts at its ends.

The selection checks (services/hardware/compatibility.py) ask whether parts *can* work together.
These ask whether the circuit *as wired* stays inside each part's datasheet limits:

- signal_level: a signal wire between parts running at different voltages. A 5 V part's
  output into a 3.3 V pin, or a 5 V pin into a part rated below 5 V, exceeds a rating.
- pin_current: a part powered straight from a GPIO pin (an LED, a buzzer) against the board's
  per-pin current limit.
- analog_pin: an analog output on a board pin with no ADC.
- rail_short: one part pin wired to two different rails, or to a rail and ground.
- rail_current: the current drawn from a rail against that rail's limit, when recorded.

Like the rest of the validator, a check is `unknown` when the catalogue lacks the value; it never
assumes a pass. Values come only from catalogue specifications, which cite their sources.
"""

from collections import defaultdict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from decimal import Decimal

from app.services.hardware.compatibility import PartFacts

RAILS = {"power_5v": Decimal(5), "power_3v3": Decimal("3.3")}
SIGNAL_PART_KINDS_PREFIX = ("digital", "analog", "i2c_", "spi_")
# How far above the logic level a signal may go before it counts as over-voltage. Datasheets
# give a maximum input of VDD + 0.3 V for both ATmega and ESP32-class parts.
_MARGIN = Decimal("0.3")
# Rail limits, when the catalogue records them, use these specification keys (in mA).
_RAIL_LIMIT_KEYS = {"power_5v": "rail_5v_current", "power_3v3": "rail_3v3_current"}

Add = Callable[..., None]


@dataclass(frozen=True)
class Wire:
    """One wire between the board and a part pin."""

    index: int
    board_pin: str
    board_kind: str | None
    board_adc: bool | None
    instance_id: str
    unit: int
    part_pin: str
    part_kind: str | None
    part_optional: bool
    part: PartFacts


def _fmt(value: Decimal) -> str:
    return f"{value.normalize():f}"


def _is_signal(kind: str | None) -> bool:
    return bool(kind) and kind.startswith(SIGNAL_PART_KINDS_PREFIX)  # type: ignore[union-attr]


def check_electrical(board: PartFacts, wires: Sequence[Wire], add: Add) -> None:
    """Runs every rule over the board-to-part wires. `add(group, severity, message, slugs,
    connection, code)` records a finding."""
    supply = _supplies(wires)
    _check_shorts(wires, add)
    _check_signal_levels(board, wires, supply, add)
    _check_pin_current(board, wires, add)
    _check_analog(board, wires, add)
    _check_rail_current(board, wires, add)


def _supplies(wires: Sequence[Wire]) -> dict[tuple[str, int], Decimal]:
    """The rail voltage each part unit is actually powered from, as wired."""
    supply: dict[tuple[str, int], Decimal] = {}
    for wire in wires:
        rail = RAILS.get(wire.board_kind or "")
        if wire.part_kind == "power" and not wire.part_optional and rail is not None:
            supply[(wire.instance_id, wire.unit)] = rail
    return supply


def _check_shorts(wires: Sequence[Wire], add: Add) -> None:
    joined: dict[tuple[str, int, str], list[Wire]] = defaultdict(list)
    for wire in wires:
        if wire.board_kind in RAILS or wire.board_kind == "ground":
            joined[(wire.instance_id, wire.unit, wire.part_pin)].append(wire)
    for members in joined.values():
        kinds = {m.board_kind for m in members}
        if len(kinds) < 2:
            continue
        names = " and ".join(sorted({m.board_pin for m in members}))
        what = (
            "a short circuit between the rails"
            if "ground" not in kinds
            else "a short circuit to ground"
        )
        for member in members:
            add(
                "power",
                "error",
                f"{member.part.name} {member.part_pin} joins {names}: {what}.",
                [member.part.slug],
                member.index,
                "rail_short",
            )


def _check_signal_levels(
    board: PartFacts, wires: Sequence[Wire], supply: dict[tuple[str, int], Decimal], add: Add
) -> None:
    logic = board.low("logic_voltage")
    for wire in wires:
        if (
            not _is_signal(wire.part_kind)
            or wire.board_kind in RAILS
            or wire.board_kind == "ground"
        ):
            continue
        part = wire.part
        label = f"{part.name} {wire.part_pin}"
        levels = part.bounds("logic_levels")
        if logic is None:
            add(
                "voltage",
                "unknown",
                f"{board.name}'s logic level isn't recorded, so the level on {wire.board_pin} "
                "can't be checked.",
                [part.slug],
                wire.index,
                "signal_level",
            )
            continue
        if levels is not None and levels[0] <= logic <= levels[1]:
            continue  # the part's interface is rated for this logic level
        powered = supply.get((wire.instance_id, wire.unit))
        if powered is not None and powered > logic + _MARGIN:
            add(
                "voltage",
                "error",
                f"{part.name} runs from {_fmt(powered)} V here, so {label} can put "
                f"{_fmt(powered)} V on {wire.board_pin}, above {board.name}'s {_fmt(logic)} V "
                f"logic. That can damage the pin. Power {part.name} from {_fmt(logic)} V if its "
                "datasheet allows, or add a level shifter.",
                [part.slug],
                wire.index,
                "signal_level",
            )
            continue
        rated = part.bounds("vcc")
        if rated is not None and logic > rated[1] + _MARGIN:
            add(
                "voltage",
                "error",
                f"{board.name} drives {wire.board_pin} at {_fmt(logic)} V, above the "
                f"{_fmt(rated[1])} V {part.name} is rated for. Add a level shifter.",
                [part.slug],
                wire.index,
                "signal_level",
            )


def _check_pin_current(board: PartFacts, wires: Sequence[Wire], add: Add) -> None:
    """Parts with no supply pin of their own take their power from the GPIO they're on."""
    limit = board.low("ioh")
    by_pin: dict[str, list[Wire]] = defaultdict(list)
    for wire in wires:
        part = wire.part
        has_supply = any(p.kind == "power" and not p.optional for p in part.pins)
        powered_from_gpio = (wire.part_kind == "power" and wire.part_optional) or (
            not has_supply and _is_signal(wire.part_kind)
        )
        if powered_from_gpio and wire.board_kind not in RAILS and part.low("current") is not None:
            by_pin[wire.board_pin].append(wire)
    for pin, members in by_pin.items():
        total = sum((m.part.low("current") or Decimal(0) for m in members), Decimal(0))
        slugs = sorted({m.part.slug for m in members})
        names = ", ".join(sorted({m.part.name for m in members}))
        first = members[0].index
        if limit is None:
            add(
                "gpio",
                "unknown",
                f"{names} draws {_fmt(total)} mA from {pin}, and {board.name}'s per-pin current "
                "limit isn't recorded, so it can't be confirmed.",
                slugs,
                first,
                "pin_current",
            )
        elif total > limit:
            add(
                "gpio",
                "error",
                f"{names} draws {_fmt(total)} mA from {pin}, more than the {_fmt(limit)} mA a "
                f"{board.name} pin can supply. Drive it through a transistor.",
                slugs,
                first,
                "pin_current",
            )
        else:
            add(
                "gpio",
                "ok",
                f"{names} draws {_fmt(total)} mA from {pin}, within its {_fmt(limit)} mA limit.",
                slugs,
                first,
                "pin_current",
            )


def _check_analog(board: PartFacts, wires: Sequence[Wire], add: Add) -> None:
    for wire in wires:
        if wire.part_kind != "analog":
            continue
        label = f"{wire.part.name} {wire.part_pin}"
        if wire.board_kind == "analog" or wire.board_adc:
            add(
                "pins",
                "ok",
                f"{label} is on an analog input.",
                [wire.part.slug],
                wire.index,
                "analog_pin",
            )
        elif wire.board_adc is False or wire.board_kind not in (None, "digital"):
            add(
                "pins",
                "error",
                f"{label} is an analog signal, but {wire.board_pin} has no analog input (ADC). "
                "Use an analog pin.",
                [wire.part.slug],
                wire.index,
                "analog_pin",
            )
        else:
            add(
                "pins",
                "unknown",
                f"Whether {wire.board_pin} can read analog values isn't recorded.",
                [wire.part.slug],
                wire.index,
                "analog_pin",
            )


def _check_rail_current(board: PartFacts, wires: Sequence[Wire], add: Add) -> None:
    drawn: dict[str, Decimal] = defaultdict(Decimal)
    users: dict[str, set[str]] = defaultdict(set)
    seen: set[tuple[str, int, str]] = set()
    for wire in wires:
        current = wire.part.low("current")
        key = (wire.instance_id, wire.unit, wire.board_kind or "")
        if (
            wire.board_kind in RAILS
            and wire.part_kind == "power"
            and current is not None
            and key not in seen
        ):
            seen.add(key)
            drawn[wire.board_kind] += current
            users[wire.board_kind].add(wire.part.slug)
    for kind, total in drawn.items():
        limit = board.low(_RAIL_LIMIT_KEYS[kind])
        if limit is None:
            continue  # the power budget check already says the rail limits aren't recorded
        rail = f"{_fmt(RAILS[kind])} V rail"
        if total > limit:
            add(
                "power",
                "error",
                f"Parts on {board.name}'s {rail} draw about {_fmt(total)} mA, more than its "
                f"{_fmt(limit)} mA. Power some of them separately.",
                sorted(users[kind]),
                None,
                "rail_current",
            )
        else:
            add(
                "power",
                "ok",
                f"Parts on the {rail} draw about {_fmt(total)} mA of its {_fmt(limit)} mA.",
                sorted(users[kind]),
                None,
                "rail_current",
            )
