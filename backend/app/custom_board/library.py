"""The block library: reviewed subcircuits, each reproduced from a cited datasheet circuit.

A block is data in `blocks/<slug>.json`. Every part and every limit cites the document and
the table, figure or section it comes from. Where the source leaves a choice (a crystal or an
inductor with given ratings), the part says so in `to_choose` and the checks report it as
unknown until a person picks a product.
"""

import json
from functools import cache
from pathlib import Path
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, model_validator

from app.schemas.project_spec import (
    KicadId,
    ParameterName,
    ParameterValue,
    PortName,
    Slug,
)

BLOCKS = Path(__file__).with_name("blocks")
PartRef = str


class LibraryModel(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Source(LibraryModel):
    key: str = Field(pattern=r"^[a-z0-9-]{1,40}$")
    title: str
    publisher: str
    document: str
    revision: str
    url: HttpUrl


class Cite(LibraryModel):
    source: str
    where: str


def _show(value: ParameterValue) -> str:
    if isinstance(value, float):
        return f"{value:g}"
    return str(value)


class Option(LibraryModel):
    value: ParameterValue
    label: str


class ParameterDef(LibraryModel):
    """A choice the person makes. Either one of `options`, or a number within the limits."""

    name: ParameterName
    label: str
    unit: str | None = None
    default: ParameterValue
    options: list[Option] = Field(default_factory=list)
    minimum: float | None = None
    maximum: float | None = None
    cite: Cite | None = None
    note: str | None = None

    @model_validator(mode="after")
    def _one_kind(self) -> Self:
        if bool(self.options) == (self.minimum is not None or self.maximum is not None):
            raise ValueError(f"{self.name}: give either options or a minimum and maximum")
        problem = self.problem(self.default)
        if problem:
            raise ValueError(f"{self.name}: the default {problem}")
        return self

    def problem(self, value: ParameterValue) -> str | None:
        """Why `value` isn't allowed, or None."""
        if self.options:
            if all(value != o.value or type(value) is not type(o.value) for o in self.options):
                choices = ", ".join(_show(o.value) for o in self.options)
                return f"must be one of {choices}"
            return None
        if isinstance(value, bool) or not isinstance(value, int | float):
            return "must be a number"
        if self.minimum is not None and value < self.minimum:
            return f"must be at least {self.minimum:g}"
        if self.maximum is not None and value > self.maximum:
            return f"must be at most {self.maximum:g}"
        return None


class PartDef(LibraryModel):
    ref: PartRef = Field(pattern=r"^[A-Z]{1,3}[0-9]{1,3}$")
    symbol: KicadId
    footprint: KicadId
    value: str
    mpn: str | None = None
    # Symbol pin number to the block's internal net. Pins left out are not connected.
    pins: dict[str, str]
    # The part is on the board only when every parameter here has this value.
    when: dict[ParameterName, ParameterValue] = Field(default_factory=dict)
    cite: Cite
    note: str | None = None
    # What the product must meet, when the source leaves the exact product open.
    to_choose: str | None = None


PortKind = Literal["supply_in", "power_in", "power_out", "ground", "digital_io", "analog_in"]


class PortDef(LibraryModel):
    """A connection to the rest of the board, attached to one internal net."""

    name: PortName
    kind: PortKind
    net: str
    description: str
    required: bool = False
    cite: Cite | None = None
    # supply_in: the voltage comes from the person's supply, given as parameters.
    v_min_param: ParameterName | None = None
    v_max_param: ParameterName | None = None
    # power_in: the voltage the block accepts.
    v_min: float | None = None
    v_max: float | None = None
    # power_in: the input must be above the voltage of this power_out (a step-down converter).
    above_output: PortName | None = None
    # power_in / supply_in: current drawn. A fixed worst case, or whatever this power_out
    # supplies flows through, plus a part the source doesn't quantify.
    draw_a: float | None = None
    draw_through: PortName | None = None
    draw_unknown: str | None = None
    # power_out: the voltage, fixed, from a parameter, or passed through from an input
    # less at most `drop_max_v`.
    voltage: float | None = None
    voltage_param: ParameterName | None = None
    voltage_from: PortName | None = None
    drop_max_v: float = 0.0
    # power_out: the most current it may supply, fixed or from a parameter.
    i_max_a: float | None = None
    i_max_param: ParameterName | None = None


class McuInfo(LibraryModel):
    """How code is built for the block's microcontroller."""

    fqbn: str
    clock_hz: int
    # Each pin port to the value Arduino code uses for it under that core ("13", "A0").
    arduino_pins: dict[PortName, str]
    cite: Cite


class BlockDef(LibraryModel):
    slug: Slug
    name: str
    summary: str
    category: Literal["mcu", "power", "protection"]
    sources: list[Source] = Field(min_length=1)
    parameters: list[ParameterDef] = Field(default_factory=list)
    parts: list[PartDef] = Field(min_length=1)
    ports: list[PortDef] = Field(min_length=1)
    layout_notes: list[str] = Field(default_factory=list)
    mcu: McuInfo | None = None

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        sources = {s.key for s in self.sources}
        params = {p.name: p for p in self.parameters}
        ports = {p.name: p for p in self.ports}
        nets = {net for part in self.parts for net in part.pins.values()}
        if len(ports) != len(self.ports) or len(params) != len(self.parameters):
            raise ValueError(f"{self.slug}: port and parameter names must be unique")
        if (self.category == "mcu") != (self.mcu is not None):
            raise ValueError(f"{self.slug}: an mcu block, and only one, describes its build")
        if self.mcu is not None:
            io = {p.name for p in self.ports if p.kind in ("digital_io", "analog_in")}
            if set(self.mcu.arduino_pins) != io:
                raise ValueError(f"{self.slug}: every pin port needs exactly one Arduino pin")
            if self.mcu.cite.source not in sources:
                raise ValueError(f"{self.slug}: unknown source '{self.mcu.cite.source}'")
        cites: list[Cite | None] = [p.cite for p in self.parts]
        cites += [p.cite for p in self.ports] + [p.cite for p in self.parameters]
        for cite in cites:
            if cite is not None and cite.source not in sources:
                raise ValueError(f"{self.slug}: unknown source '{cite.source}'")
        for part in self.parts:
            for name, value in part.when.items():
                if name not in params or params[name].problem(value):
                    raise ValueError(f"{self.slug}: {part.ref} depends on an invalid choice")
        for port in self.ports:
            if port.net not in nets:
                raise ValueError(f"{self.slug}: port {port.name} is on no part's net")
            refs = [port.above_output, port.draw_through, port.voltage_from]
            for ref in refs:
                if ref is not None and ref not in ports:
                    raise ValueError(f"{self.slug}: port {port.name} refers to unknown {ref}")
            for needed in (
                port.v_min_param,
                port.v_max_param,
                port.voltage_param,
                port.i_max_param,
            ):
                if needed is not None and needed not in params:
                    raise ValueError(f"{self.slug}: port {port.name} needs parameter {needed}")
        return self

    def port(self, name: str) -> PortDef | None:
        return next((p for p in self.ports if p.name == name), None)

    def parameter_values(
        self, chosen: dict[str, ParameterValue]
    ) -> tuple[dict[str, ParameterValue], list[str]]:
        """The chosen values with defaults filled in, and what's wrong with the choices."""
        problems = [
            f"has no setting '{name}'"
            for name in chosen
            if name not in {p.name for p in self.parameters}
        ]
        values: dict[str, ParameterValue] = {}
        for parameter in self.parameters:
            value = chosen.get(parameter.name, parameter.default)
            problem = parameter.problem(value)
            if problem:
                problems.append(f"{parameter.label} {problem}")
                value = parameter.default
            values[parameter.name] = value
        return values, problems

    def parts_for(self, values: dict[str, ParameterValue]) -> list[PartDef]:
        return [p for p in self.parts if all(values.get(k) == v for k, v in p.when.items())]


@cache
def library() -> dict[str, BlockDef]:
    blocks = {}
    for path in sorted(BLOCKS.glob("*.json")):
        block = BlockDef.model_validate(json.loads(path.read_text(encoding="utf-8")))
        if block.slug != path.stem:
            raise ValueError(f"{path.name} holds block '{block.slug}'")
        blocks[block.slug] = block
    return blocks
