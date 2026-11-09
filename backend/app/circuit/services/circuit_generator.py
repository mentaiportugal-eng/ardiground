"""Turns selected hardware into a complete wired circuit. No language model is involved."""

from collections.abc import Mapping

from app.circuit.services.pin_allocator import Allocation, allocate
from app.circuit.services.wire_router import place_units
from app.schemas.project_spec import ProjectSpec
from app.services.hardware.compatibility import PartFacts


def generate_circuit(
    spec: ProjectSpec, facts: Mapping[str, PartFacts]
) -> tuple[ProjectSpec, list[str]]:
    """Rewire the whole project from scratch."""
    allocation = allocate(spec, facts)
    return _with_layout(spec, facts, allocation, replace=True), allocation.problems


def complete_wiring(
    spec: ProjectSpec, facts: Mapping[str, PartFacts]
) -> tuple[ProjectSpec, list[str]]:
    """Wire only what isn't connected yet. Existing wires and part positions stay put."""
    allocation = allocate(spec, facts, keep=spec.connections)
    updated = spec.model_copy(update={"connections": [*spec.connections, *allocation.connections]})
    placed = place_units(updated, facts)
    positions = {**placed, **spec.circuit_layout.positions}
    layout = spec.circuit_layout.model_copy(update={"positions": positions})
    return updated.model_copy(update={"circuit_layout": layout}), allocation.problems


def _with_layout(
    spec: ProjectSpec, facts: Mapping[str, PartFacts], allocation: Allocation, *, replace: bool
) -> ProjectSpec:
    updated = spec.model_copy(update={"connections": allocation.connections})
    layout = spec.circuit_layout.model_copy(update={"positions": place_units(updated, facts)})
    return updated.model_copy(update={"circuit_layout": layout}) if replace else updated
