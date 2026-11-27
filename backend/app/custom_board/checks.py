"""Deterministic checks for a custom board, against the block library's cited limits.

They decide whether blocks are wired consistently: every block and setting exists, required
ports are connected, supplies aren't shorted together or to ground, every powered input gets
a voltage it accepts, and no supply is asked for more current than it is rated for. A check
whose figures the sources don't give is `unknown`, never a pass.
"""

from dataclasses import dataclass, field
from typing import Literal

from pydantic import BaseModel

from app.custom_board.library import BlockDef, PortDef, library
from app.custom_board.stress import Stress, part_stresses
from app.safety.verdict import SafetyReport, build_report
from app.schemas.project_spec import BoardPart, CustomBoard, ParameterValue

Severity = Literal["error", "warning", "unknown", "pass"]
End = tuple[str, str]  # (instance_id, port)


class Finding(BaseModel):
    severity: Severity
    code: str
    message: str
    instance_id: str | None = None
    net: str | None = None


class Rail(BaseModel):
    """A supply net: its source, its voltage range and the current asked of it."""

    net: str
    source: str
    voltage_min: float
    voltage_max: float
    demand_a: float
    limit_a: float | None
    # Loads whose current the sources don't give, so the total is a lower bound.
    unquantified: list[str]
    status: Severity


class BoardCheck(BaseModel):
    ok: bool
    findings: list[Finding]
    rails: list[Rail]
    # Every rated part's stress, the part closest to failing first (app/custom_board/stress.py).
    stresses: list[Stress] = []
    # Would building this damage real hardware? Filled from the findings above.
    safety: SafetyReport | None = None
    ambient_max_c: float = 60.0


Range = tuple[float, float]
Amps = tuple[float, list[str]]


@dataclass
class _Board:
    board: CustomBoard
    blocks: dict[str, tuple[BlockDef, dict[str, ParameterValue]]] = field(default_factory=dict)
    labels: dict[str, str] = field(default_factory=dict)
    net_of: dict[End, str] = field(default_factory=dict)
    members: dict[str, list[End]] = field(default_factory=dict)
    findings: list[Finding] = field(default_factory=list)
    _ranges: dict[End, Range | None] = field(default_factory=dict)
    _demands: dict[End, Amps] = field(default_factory=dict)
    # Library parts plugged into headers, by instance id.
    modules: dict[str, BoardPart] = field(default_factory=dict)

    def add(self, severity: Severity, code: str, message: str, **where: str | None) -> None:
        self.findings.append(Finding(severity=severity, code=code, message=message, **where))

    def name(self, end: End) -> str:
        return f"{self.labels.get(end[0], end[0])} {end[1]}"

    def port(self, end: End) -> PortDef | None:
        entry = self.blocks.get(end[0])
        return entry[0].port(end[1]) if entry else None

    def value(self, instance_id: str, parameter: str) -> float:
        value = self.blocks[instance_id][1][parameter]
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise TypeError(f"setting {parameter} of {instance_id} isn't a number")
        return float(value)

    def sources_on(self, net: str) -> list[End]:
        return [
            end
            for end in self.members.get(net, [])
            if (port := self.port(end)) and port.kind in ("power_out", "supply_in")
        ]

    # ---- Voltages

    def output_range(self, end: End) -> Range | None:
        """The voltage a power_out or supply_in port provides, or None when unpowered."""
        if end in self._ranges:
            return self._ranges[end]
        self._ranges[end] = None  # breaks loops: a converter powering itself is unpowered
        port = self.port(end)
        result: Range | None = None
        if port is None:
            pass
        elif port.kind == "supply_in" and port.v_min_param and port.v_max_param:
            result = (self.value(end[0], port.v_min_param), self.value(end[0], port.v_max_param))
        elif port.voltage is not None:
            result = (port.voltage, port.voltage)
        elif port.voltage_param is not None:
            volts = self.value(end[0], port.voltage_param)
            result = (volts, volts)
        elif port.voltage_from is not None:
            upstream = self.input_range((end[0], port.voltage_from))
            if upstream is not None:
                result = (max(0.0, upstream[0] - port.drop_max_v), upstream[1])
                if port.backup_min_v is not None:
                    result = (min(result[0], port.backup_min_v), result[1])
        self._ranges[end] = result
        return result

    def input_range(self, end: End) -> Range | None:
        port = self.port(end)
        if port is not None and port.kind == "supply_in":
            return self.output_range(end)
        net = self.net_of.get(end)
        sources = self.sources_on(net) if net else []
        return self.output_range(sources[0]) if len(sources) == 1 else None

    # ---- Currents

    def demand(self, source: End) -> Amps:
        """Current drawn from a power_out: the known part, and loads the sources don't give."""
        if source in self._demands:
            return self._demands[source]
        self._demands[source] = (0.0, [f"{self.name(source)} feeds itself"])
        known, unknown = 0.0, list[str]()
        net = self.net_of.get(source)
        loose = {p.instance_id for p in self.board.parts}
        for end in self.members.get(net, []) if net else []:
            if end[0] in loose:
                module = self.modules.get(end[0])
                if module is not None:
                    # A library part plugged into a header: the supply pin draws its current.
                    if end[1] in module.module_power_pins:
                        if module.module_current_ma is None:
                            unknown.append(f"{module.value}: its current isn't recorded")
                        else:
                            known += module.module_current_ma / 1000
                    continue
                # A part outside the blocks (a header, a terminal) passes on or draws a
                # current nothing here records.
                unknown.append(f"{end[0]} pin {end[1]}: its current isn't recorded")
                continue
            port = self.port(end)
            if port is None or port.kind != "power_in":
                continue
            amps, missing = self.draw(end, port)
            known += amps
            unknown += missing
        self._demands[source] = (known, unknown)
        return known, unknown

    def draw(self, end: End, port: PortDef) -> Amps:
        if port.draw_a is not None and port.draw_through is None:
            return port.draw_a, []
        known, unknown = port.draw_a or 0.0, list[str]()
        if port.draw_through is not None:
            passed, unknown = self.demand((end[0], port.draw_through))
            known += passed
        if port.draw_unknown is not None:
            unknown = [*unknown, f"{self.name(end)}: {port.draw_unknown}"]
        if port.draw_a is None and port.draw_through is None and port.draw_unknown is None:
            unknown = [f"{self.name(end)}: no current is recorded"]
        return known, unknown


def _volts(r: Range) -> str:
    return f"{r[0]:g} V" if r[0] == r[1] else f"{r[0]:g}–{r[1]:g} V"


def safety_of(findings: list[Finding]) -> SafetyReport:
    """The safe-to-build verdict for a board's findings."""
    return build_report((f.severity, f.code, f.message, f.instance_id or f.net) for f in findings)


def _check_modules(b: _Board) -> None:
    """Each library part's supply pins against the voltage of the net they sit on."""
    for part in b.modules.values():
        if len(part.module_supply_v) != 2:
            if part.module_power_pins:
                b.add(
                    "unknown",
                    "module_supply",
                    f"{part.value}: the supply it accepts isn't recorded, so its voltage can't "
                    "be checked.",
                    instance_id=part.instance_id,
                )
            continue
        low, high = part.module_supply_v
        for pin in part.module_power_pins:
            net = b.net_of.get((part.instance_id, pin))
            sources = [s for s in b.sources_on(net) if net] if net else []
            sources = [s for s in sources if (p := b.port(s)) and p.kind == "power_out"]
            volts = b.output_range(sources[0]) if len(sources) == 1 else None
            if net is None or volts is None:
                b.add(
                    "unknown",
                    "module_supply",
                    f"{part.value} ({part.instance_id}): nothing known powers pin {pin}, so its "
                    "supply can't be checked.",
                    instance_id=part.instance_id,
                    net=net,
                )
            elif volts[1] < low or volts[0] > high:
                b.add(
                    "error",
                    "module_supply_over" if volts[0] > high else "module_supply_under",
                    f"{part.value} accepts {_volts((low, high))}, but {net} gives {_volts(volts)}.",
                    instance_id=part.instance_id,
                    net=net,
                )
            elif volts[0] < low or volts[1] > high:
                b.add(
                    "warning",
                    "module_supply",
                    f"{part.value} accepts {_volts((low, high))}, and {net} can give "
                    f"{_volts(volts)}.",
                    instance_id=part.instance_id,
                    net=net,
                )
            else:
                b.add(
                    "pass",
                    "module_supply",
                    f"{part.value} accepts the {_volts(volts)} of {net}.",
                    instance_id=part.instance_id,
                    net=net,
                )


def check_board(board: CustomBoard) -> BoardCheck:
    b = _Board(board)
    blocks = library()
    for instance in board.blocks:
        b.labels[instance.instance_id] = instance.label or instance.instance_id
        definition = blocks.get(instance.block)
        if definition is None:
            b.add(
                "error",
                "unknown_block",
                f"There is no block '{instance.block}'.",
                instance_id=instance.instance_id,
            )
            continue
        values, problems = definition.parameter_values(instance.parameters)
        for problem in problems:
            b.add(
                "error",
                "bad_parameter",
                f"{b.labels[instance.instance_id]}: {problem}.",
                instance_id=instance.instance_id,
            )
        b.blocks[instance.instance_id] = (definition, values)
        label = b.labels[instance.instance_id]
        for part in definition.parts_for(values):
            if part.to_choose:
                b.add(
                    "unknown",
                    "choose_part",
                    f"{label} {part.ref}: choose a product. {part.to_choose}",
                    instance_id=instance.instance_id,
                )

    mcu = b.blocks.get(board.mcu) if board.mcu is not None else None
    if board.mcu is not None and mcu is not None and mcu[0].mcu is None:
        b.add(
            "error",
            "not_an_mcu",
            f"{b.labels[board.mcu]} isn't a microcontroller block.",
            instance_id=board.mcu,
        )

    for board_net in board.nets:
        for member in board_net.members:
            end = (member.instance_id, member.port)
            if member.instance_id in b.blocks and b.port(end) is None:
                b.add(
                    "error",
                    "unknown_port",
                    f"{b.labels[member.instance_id]} has no port '{member.port}'.",
                    instance_id=member.instance_id,
                    net=board_net.name,
                )
                continue
            b.net_of[end] = board_net.name
            b.members.setdefault(board_net.name, []).append(end)

    b.modules = {p.instance_id: p for p in board.parts if p.module}
    _check_modules(b)

    for instance_id, (definition, _) in b.blocks.items():
        for port_def in definition.ports:
            if port_def.required and (instance_id, port_def.name) not in b.net_of:
                b.add(
                    "error",
                    "not_connected",
                    f"{b.name((instance_id, port_def.name))} must be connected.",
                    instance_id=instance_id,
                )

    for net, ends in b.members.items():
        kinds = {end: port.kind for end in ends if (port := b.port(end))}
        sources = b.sources_on(net)
        powered = [e for e, k in kinds.items() if k in ("power_in", "power_out", "supply_in")]
        if "ground" in kinds.values() and powered:
            b.add(
                "error",
                "ground_short",
                f"Net {net} joins ground with {b.name(powered[0])}, a short circuit.",
                net=net,
            )
        elif len(sources) > 1:
            b.add(
                "error",
                "outputs_joined",
                f"Net {net} joins {b.name(sources[0])} and {b.name(sources[1])}; "
                "two supplies must not drive one net.",
                net=net,
            )

    for end in b.net_of:
        port = b.port(end)
        if port is None or port.kind != "power_in":
            continue
        supplied = b.input_range(end)
        if supplied is None:
            # With a source that is itself unpowered or doubled, that is reported upstream.
            if not b.sources_on(b.net_of[end]):
                b.add("error", "no_supply", f"Nothing supplies {b.name(end)}.", instance_id=end[0])
            continue
        accepted = f"accepts {port.v_min:g}–{port.v_max:g} V" if port.v_min is not None else ""
        if port.v_min is not None and supplied[0] < port.v_min:
            b.add(
                "error",
                "voltage_low",
                f"{b.name(end)} gets {_volts(supplied)} but {accepted}.",
                instance_id=end[0],
            )
        elif port.v_max is not None and supplied[1] > port.v_max:
            b.add(
                "error",
                "voltage_high",
                f"{b.name(end)} gets {_volts(supplied)} but {accepted}.",
                instance_id=end[0],
            )
        if port.above_output is not None:
            output = b.output_range((end[0], port.above_output))
            if output is not None and supplied[0] <= output[1]:
                b.add(
                    "error",
                    "below_output",
                    f"{b.name(end)} gets as little as {supplied[0]:g} V, not above its "
                    f"{output[1]:g} V output.",
                    instance_id=end[0],
                )

    rails: list[Rail] = []
    for net in b.members:
        sources = [s for s in b.sources_on(net) if (p := b.port(s)) and p.kind == "power_out"]
        if len(sources) != 1:
            continue
        source = sources[0]
        port = b.port(source)
        volts = b.output_range(source)
        if port is None or volts is None:
            continue
        limit = port.i_max_a
        if port.i_max_param is not None:
            limit = b.value(source[0], port.i_max_param)
        demand, unknown = b.demand(source)
        status: Severity
        if limit is not None and demand > limit:
            status = "error"
            message = (
                f"{net} supplies {demand:g} A or more, "
                f"but {b.name(source)} is rated for {limit:g} A."
            )
        elif limit is None or unknown:
            status = "unknown"
            missing = "; ".join(unknown) if unknown else "no rating is recorded"
            message = f"{net}: {demand:g} A known, but not all of its load is: {missing}."
        else:
            status = "pass"
            message = f"{net} supplies {demand:g} A of its {limit:g} A."
        b.add(status, "rail_current", message, net=net)
        rails.append(
            Rail(
                net=net,
                source=b.name(source),
                voltage_min=volts[0],
                voltage_max=volts[1],
                demand_a=demand,
                limit_a=limit,
                unquantified=unknown,
                status=status,
            )
        )

    # Parts from KiCad's library carry no datasheet limits here, so nothing about them is
    # checked. Connectors have nothing to check.
    unchecked = [
        p.instance_id for p in board.parts if not p.symbol.startswith("Connector") and not p.module
    ]
    if unchecked:
        b.add(
            "unknown",
            "unchecked_parts",
            (
                f"{unchecked[0]} comes from KiCad's library, outside any block, so its voltages, "
                "currents and value aren't checked. Check it against its datasheet."
            )
            if len(unchecked) == 1
            else (
                f"{', '.join(unchecked)} come from KiCad's library, outside any block, so their "
                "voltages, currents and values aren't checked. Check them against their datasheets."
            ),
        )

    stresses = part_stresses(b, board.ambient_max_c)
    for stress in stresses:
        if stress.status == "error":
            b.add("error", "overstressed", stress.message, instance_id=stress.instance_id)
        elif stress.status == "warning":
            b.add("warning", "derating", stress.message, instance_id=stress.instance_id)

    ok = not any(f.severity == "error" for f in b.findings)
    return BoardCheck(
        ok=ok,
        safety=safety_of(b.findings),
        findings=b.findings,
        rails=rails,
        stresses=stresses,
        ambient_max_c=board.ambient_max_c,
    )
