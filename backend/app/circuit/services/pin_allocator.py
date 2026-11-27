"""Deterministic pin allocation. The same project always gets the same pins.

Rules, in order: shared buses go on the pins the board's Arduino core uses; ordinary signals take
general GPIOs; pins with side effects are used only when nothing else is left; reserved pins are
never used. A model can ask for specific wires, but those still pass the circuit validator.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal

from app.circuit.board_profiles import PROFILES, BoardProfile
from app.schemas.project_spec import BOARD_INSTANCE_ID, Connection, PinRef, ProjectSpec, SignalType
from app.services.hardware.compatibility import PartFacts, PinFact, with_value

_LABELS = {
    "omron-b3f-1000": "BUTTON",
    "tdk-ps1240-buzzer": "BUZZER",
    "kingbright-wp7113srd-d": "LED",
    "mauser-017-0210-led-5mm-red": "LED",
    "adafruit-tft-18-358": "TFT",
    "adafruit-oled-128x64-326": "OLED",
    "aosong-am2302-dht22": "DHT",
    "hc-sr04": "SONAR",
    "seeed-grove-4-digit-display": "DISPLAY",
    "generic-resistor": "RESISTOR",
    "generic-adjustable-supply": "SUPPLY",
}
_PWM_PREFERRED = {"tdk-ps1240-buzzer", "kingbright-wp7113srd-d", "mauser-017-0210-led-5mm-red"}
_READS_FROM_PART = {("hc-sr04", "Echo")}
# Words skipped when naming a board after its catalogue name ("Arduino Uno R3" is UNO).
_BOARD_WORDS = {"arduino", "espressif", "raspberry", "adafruit", "seeed", "sparkfun", "the"}
_NEVER_DIGITAL = {"flash_reserved", "input_only", "reset", "reference"}

COLOR_5V = "#d62828"
COLOR_3V3 = "#d62828"
COLOR_GROUND = "#1c1f22"
_BUS_COLOR = "#fcbf49"
_SIGNAL_COLORS = ("#f77f00", "#22c55e", "#38bdf8")


@dataclass
class Allocation:
    connections: list[Connection]
    problems: list[str]


def _clean(text: str) -> str:
    return re.sub(r"_+", "_", re.sub(r"[^A-Z0-9_]", "", text.upper().replace(" ", "_"))).strip("_")


def unit_labels(spec: ProjectSpec, facts: Mapping[str, PartFacts]) -> dict[tuple[str, int], str]:
    """Stable, readable names: BUTTON_1, BUZZER. Firmware constants are built from these."""

    def base(slug: str) -> str:
        return _LABELS.get(slug) or _clean(slug.split("-")[0]) or "PART"

    totals: dict[str, int] = {}
    for component in spec.components:
        if component.slug in facts:
            totals[base(component.slug)] = totals.get(base(component.slug), 0) + component.quantity
    seen: dict[str, int] = {}
    labels: dict[tuple[str, int], str] = {}
    for component in spec.components:
        name = base(component.slug)
        for unit in range(component.quantity):
            seen[name] = seen.get(name, 0) + 1
            labels[(component.instance_id, unit)] = (
                f"{name}_{seen[name]}" if totals.get(name, 0) > 1 else name
            )
    return labels


def board_labels(spec: ProjectSpec, facts: Mapping[str, PartFacts]) -> dict[str, str]:
    """Names for the boards, used for signals that go to another board: UNO, ESP32, ESP32_2.

    The person's label for a board wins over its catalogue name.
    """

    def base(board_id: str) -> str:
        extra = spec.extra_board(board_id)
        if extra is not None and extra.label:
            return _clean(extra.label) or "BOARD"
        slug = spec.board_slug(board_id) or ""
        fact = facts.get(slug)
        name = fact.name if fact is not None else slug
        words = [w for w in re.split(r"[\s-]+", name) if w and w.lower() not in _BOARD_WORDS]
        return _clean(words[0] if words else slug.split("-")[0]) or "BOARD"

    ids = spec.board_ids()
    bases = {board_id: base(board_id) for board_id in ids}
    totals: dict[str, int] = {}
    for name in bases.values():
        totals[name] = totals.get(name, 0) + 1
    seen: dict[str, int] = {}
    labels: dict[str, str] = {}
    for board_id in ids:
        name = bases[board_id]
        seen[name] = seen.get(name, 0) + 1
        labels[board_id] = f"{name}_{seen[name]}" if totals[name] > 1 else name
    return labels


def signal_name(label: str, pin: str) -> str:
    cleaned = _clean(pin)
    prefix = label.split("_")[0] + "_"
    return f"{label}_{cleaned.removeprefix(prefix)}"


def signal_type_of(kind: str | None) -> SignalType:
    kind = kind or ""
    if kind == "ground":
        return "ground"
    if kind.startswith("power"):
        return "power"
    if kind.startswith("i2c"):
        return "i2c"
    if kind.startswith("spi"):
        return "spi"
    return "analog" if kind == "analog" else "digital"


def _rail_pin(board: PartFacts, part: PartFacts) -> tuple[PinFact, Decimal] | None:
    rails = [
        (p, Decimal(5) if p.kind == "power_5v" else Decimal("3.3"))
        for p in board.pins
        if p.kind in ("power_5v", "power_3v3")
    ]
    logic = board.low("logic_voltage")
    bounds = part.bounds("vcc")
    usable = [r for r in rails if bounds is None or bounds[0] <= r[1] <= bounds[1]]
    usable.sort(key=lambda r: (r[1] != logic, r[1]))
    return usable[0] if usable else None


def _supply_pin(board: PartFacts, part: PartFacts) -> PinFact | None:
    """The board pin a supply output (a battery, a boost module) goes to.

    A 5 V supply goes to the board's 5 V pin; any other goes to its voltage input (VIN). The
    circuit validator then checks the voltage against what that pin accepts.
    """
    vout = part.bounds("vout")
    if vout is not None and vout[0] >= Decimal("4.5") and vout[1] <= Decimal("5.5"):
        rail = next((p for p in board.pins if p.kind == "power_5v"), None)
        if rail is not None:
            return rail
    return next((p for p in board.pins if p.kind == "power_in"), None)


def _chains(
    spec: ProjectSpec, facts: Mapping[str, PartFacts], done: set[tuple[str, int, str]]
) -> list[Connection]:
    """Wires from a supply output (a battery) to a part that takes its power from it (a boost
    module), which are part-to-part wires. Both ends are marked done."""
    result: list[Connection] = []
    taken: set[tuple[str, int]] = set()
    for component in spec.components:
        part = with_value(facts[component.slug], component.value)
        accepts = part.bounds("supply_in")
        pin = next((p for p in part.pins if p.kind == "power" and not p.optional), None)
        if accepts is None or pin is None:
            continue
        for unit in range(component.quantity):
            if (component.instance_id, unit, pin.name) in done:
                continue
            for other in spec.components:
                if other.instance_id == component.instance_id:
                    continue
                source = with_value(facts[other.slug], other.value)
                out = next((p for p in source.pins if p.kind == "power_out"), None)
                vout = source.bounds("vout")
                if out is None or vout is None or vout[1] < accepts[0] or vout[0] > accepts[1]:
                    continue
                free = next(
                    (
                        u
                        for u in range(other.quantity)
                        if (other.instance_id, u) not in taken
                        and (other.instance_id, u, out.name) not in done
                    ),
                    None,
                )
                if free is None:
                    continue
                taken.add((other.instance_id, free))
                done.update(
                    {(component.instance_id, unit, pin.name), (other.instance_id, free, out.name)}
                )
                result.append(
                    Connection(
                        source=PinRef(instance_id=component.instance_id, unit=unit, pin=pin.name),
                        target=PinRef(instance_id=other.instance_id, unit=free, pin=out.name),
                        net="VBAT",
                        signal="VBAT",
                        signal_type="power",
                        wire_color=COLOR_5V,
                        voltage=float(vout[1]),
                    )
                )
                break
    return result


def _series(
    spec: ProjectSpec, facts: Mapping[str, PartFacts], done: set[tuple[str, int, str]]
) -> tuple[list[Connection], dict[tuple[str, int], tuple[str, int, str]]]:
    """A resistor in series with each LED: the resistor's far terminal goes to the LED's anode.

    Returns those wires and, for each resistor unit used, the LED (instance, unit, pin) it
    serves, so the resistor's other terminal can take the GPIO the LED would have had.
    """
    resistors = [
        (c, u)
        for c in spec.components
        if facts[c.slug].has("resistance")
        for u in range(c.quantity)
    ]
    wires: list[Connection] = []
    paired: dict[tuple[str, int], tuple[str, int, str]] = {}
    for component in spec.components:
        led = facts[component.slug]
        anode = next((p for p in led.pins if p.kind == "digital" and p.name == "Anode"), None)
        if anode is None or led.low("forward_voltage") is None:
            continue
        for unit in range(component.quantity):
            if (component.instance_id, unit, anode.name) in done:
                continue
            free = next(((c, u) for c, u in resistors if (c.instance_id, u) not in paired), None)
            if free is None:
                return wires, paired
            resistor, r_unit = free
            pins = [p.name for p in facts[resistor.slug].pins if p.kind == "passive"]
            if len(pins) != 2:
                continue
            paired[(resistor.instance_id, r_unit)] = (component.instance_id, unit, anode.name)
            done.update(
                {
                    (component.instance_id, unit, anode.name),
                    (resistor.instance_id, r_unit, pins[1]),
                }
            )
            wires.append(
                Connection(
                    source=PinRef(instance_id=resistor.instance_id, unit=r_unit, pin=pins[1]),
                    target=PinRef(instance_id=component.instance_id, unit=unit, pin=anode.name),
                    net="LED_SERIES",
                    signal="LED_SERIES",
                    signal_type="digital",
                    wire_color="#fcbf49",
                )
            )
    return wires, paired


def _logic_accepts(part: PartFacts, logic: Decimal | None) -> bool:
    levels = part.bounds("logic_levels")
    return logic is None or (levels is not None and levels[0] <= logic <= levels[1])


def _constraints(
    slug: str, part: PartFacts, pin: PinFact, board: PartFacts, rail: Decimal | None
) -> list[str]:
    logic = board.low("logic_voltage")
    notes: list[str] = []
    forward = part.low("forward_voltage")
    current = part.low("current")
    if pin.name == "Anode" and forward is not None and current is not None and logic is not None:
        ohms = int((logic - forward) / current * 1000)
        notes.append(f"Needs a series resistor of at least {ohms} ohms. Add it by hand.")
    if slug == "omron-b3f-1000" and pin.kind == "digital":
        notes.append("Use INPUT_PULLUP. The pin reads LOW while pressed.")
    if (
        rail is not None
        and logic is not None
        and rail > logic
        and pin.kind == "digital"
        and (slug, pin.name) in _READS_FROM_PART
        and not _logic_accepts(part, logic)
    ):
        notes.append(
            f"Outputs up to {rail} V but the board uses {logic} V logic. Use a level shifter."
        )
    return notes


class _Pool:
    """Board pins not yet in use, in order of preference."""

    def __init__(self, board: PartFacts, profile: BoardProfile, used: set[str]) -> None:
        self.used = used
        self.board = board
        self.profile = profile

    def _digital(self) -> list[str]:
        bus = self.profile.bus_pins
        plain = [
            p.name
            for p in self.board.pins
            if p.kind in ("digital", "analog", *_BUS_KINDS)
            and p.name not in bus
            and p.name not in self.profile.avoid
        ]
        spare_bus = [p.name for p in self.board.pins if p.name in bus]
        last = [
            p.name
            for p in self.board.pins
            if p.name in self.profile.avoid and p.kind not in _NEVER_DIGITAL and p.name not in bus
        ]
        preferred = [name for name in self.profile.preferred if name in plain]
        rest = [name for name in plain if name not in preferred]
        return [*preferred, *rest, *spare_bus, *last]

    def take(self, kind: str | None, slug: str) -> str | None:
        if kind == "analog":
            allowed = self.profile.analog
            names = [
                p.name
                for p in self.board.pins
                if (p.name in allowed if allowed is not None else p.kind == "analog")
            ]
        else:
            names = self._digital()
            if slug in _PWM_PREFERRED and self.profile.pwm is not None:
                names.sort(key=lambda n: n not in self.profile.pwm)  # type: ignore[operator]
        for name in names:
            if name not in self.used:
                self.used.add(name)
                return name
        return None


_BUS_KINDS = ("i2c_sda", "i2c_scl", "spi_ss", "spi_mosi", "spi_miso", "spi_sck")


def allocate(
    spec: ProjectSpec, facts: Mapping[str, PartFacts], keep: Sequence[Connection] = ()
) -> Allocation:
    """Connect every required pin not already covered by `keep`."""
    if spec.board is None or spec.board.slug not in facts:
        return Allocation([], ["Choose a board first."])
    board = facts[spec.board.slug]
    profile = PROFILES.get(board.slug)
    if profile is None or not board.pins:
        return Allocation([], [f"No pin data is recorded for {board.name}."])

    kinds = {p.name: p.kind for p in board.pins}
    done: set[tuple[str, int, str]] = set()
    used: set[str] = set()
    for connection in keep:
        for end in (connection.source, connection.target):
            done.add((end.instance_id, end.unit, end.pin))
            if end.instance_id == BOARD_INSTANCE_ID and kinds.get(end.pin) not in (
                "ground",
                "power_5v",
                "power_3v3",
            ):
                used.add(end.pin)
    pool = _Pool(board, profile, used)
    labels = unit_labels(spec, facts)
    logic = board.low("logic_voltage")
    logic_value = float(logic) if logic is not None else None
    ground = next((p for p in board.pins if p.kind == "ground" and p.name == "GND"), None)
    result: list[Connection] = _chains(spec, facts, done)
    series, paired = _series(spec, facts, done)
    result.extend(series)
    problems: list[str] = []
    color_index = 0

    def wire(
        instance: str,
        unit: int,
        pin: PinFact,
        board_pin: str,
        signal: str,
        color: str,
        voltage: float | None,
        constraints: list[str],
    ) -> None:
        result.append(
            Connection(
                source=PinRef(instance_id=instance, unit=unit, pin=pin.name),
                target=PinRef(instance_id=BOARD_INSTANCE_ID, pin=board_pin),
                net=signal,
                signal=signal,
                signal_type=signal_type_of(pin.kind),
                wire_color=color,
                voltage=voltage,
                constraints=constraints,
            )
        )

    for component in spec.components:
        part = with_value(facts[component.slug], component.value)
        rail_choice = _rail_pin(board, part)
        rail_value = rail_choice[1] if rail_choice else None
        for unit in range(component.quantity):
            label = labels[(component.instance_id, unit)]
            for pin in part.pins:
                if pin.optional or (component.instance_id, unit, pin.name) in done:
                    continue
                notes = _constraints(component.slug, part, pin, board, rail_value)
                if pin.kind == "ground":
                    if ground is None:
                        problems.append(f"{board.name} has no recorded ground pin.")
                        continue
                    wire(
                        component.instance_id,
                        unit,
                        pin,
                        ground.name,
                        "GND",
                        COLOR_GROUND,
                        0.0,
                        notes,
                    )
                elif pin.kind == "passive":
                    served = paired.get((component.instance_id, unit))
                    if served is None or pin.name != next(
                        p.name for p in part.pins if p.kind == "passive"
                    ):
                        continue  # a resistor with nothing to serve is wired by hand
                    led_label = labels[(served[0], served[1])]
                    led_slug = next(c.slug for c in spec.components if c.instance_id == served[0])
                    chosen = pool.take("digital", led_slug)
                    if chosen is None:
                        problems.append(f"No free pin is left for {part.name}.")
                        continue
                    wire(
                        component.instance_id,
                        unit,
                        pin,
                        chosen,
                        signal_name(led_label, served[2]),
                        _SIGNAL_COLORS[color_index % len(_SIGNAL_COLORS)],
                        logic_value,
                        [],
                    )
                    color_index += 1
                elif pin.kind == "power_out":
                    supply = _supply_pin(board, part)
                    if supply is None:
                        problems.append(f"{board.name} has no pin that takes a supply.")
                        continue
                    wire(
                        component.instance_id,
                        unit,
                        pin,
                        supply.name,
                        "VIN" if supply.kind == "power_in" else "VCC_5V",
                        COLOR_5V,
                        None,
                        notes,
                    )
                elif pin.kind == "power":
                    if rail_choice is None:
                        problems.append(f"No rail on {board.name} can supply {part.name}.")
                        continue
                    rail_pin, volts = rail_choice
                    is_five = volts == Decimal(5)
                    wire(
                        component.instance_id,
                        unit,
                        pin,
                        rail_pin.name,
                        "VCC_5V" if is_five else "VCC_3V3",
                        COLOR_5V if is_five else COLOR_3V3,
                        float(volts),
                        notes,
                    )
                elif pin.kind and pin.kind.startswith(("i2c_", "spi_")):
                    bus_pin = {**profile.i2c, **profile.spi}.get(pin.kind)
                    if bus_pin is None:
                        problems.append(f"{board.name} has no {pin.kind} pin for {part.name}.")
                        continue
                    used.add(bus_pin)
                    wire(
                        component.instance_id,
                        unit,
                        pin,
                        bus_pin,
                        signal_name(label, pin.name),
                        _BUS_COLOR,
                        logic_value,
                        notes,
                    )
                else:
                    chosen = pool.take(pin.kind, component.slug)
                    if chosen is None:
                        problems.append(f"No free pin is left for {part.name} {pin.name}.")
                        continue
                    wire(
                        component.instance_id,
                        unit,
                        pin,
                        chosen,
                        signal_name(label, pin.name),
                        _SIGNAL_COLORS[color_index % len(_SIGNAL_COLORS)],
                        logic_value,
                        notes,
                    )
                    color_index += 1
    return Allocation(result, problems)
