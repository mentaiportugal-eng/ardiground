"""Turns selected hardware into a complete wired circuit. No language model is involved.

Automatic wiring is for the main board. Parts wired to another board, and every wire that reaches
another board, are the person's own and stay as they are.
"""

from collections.abc import Mapping

from app.circuit.services.pin_allocator import Allocation, allocate
from app.circuit.services.wire_router import place_units
from app.schemas.project_spec import Connection, ProjectSpec
from app.services.hardware.compatibility import PartFacts


def _other_boards(spec: ProjectSpec) -> tuple[ProjectSpec, list[Connection]]:
    """The project as the main board's wiring sees it, and the wires that stay as they are."""
    extra = {b.instance_id for b in spec.boards}
    if not extra:
        return spec, []
    kept = [c for c in spec.connections if {c.source.instance_id, c.target.instance_id} & extra]
    on_extra = {e.instance_id for c in kept for e in (c.source, c.target)} - extra
    main_only = spec.model_copy(
        update={
            "boards": [],
            "components": [c for c in spec.components if c.instance_id not in on_extra],
            "connections": [c for c in spec.connections if c not in kept],
        }
    )
    return main_only, kept


def _restore(spec: ProjectSpec, wired: ProjectSpec, kept: list[Connection]) -> ProjectSpec:
    """Puts the other boards, their parts and their wires back, and keeps their places."""
    if not spec.boards:
        return wired
    positions = {**spec.circuit_layout.positions, **wired.circuit_layout.positions}
    return wired.model_copy(
        update={
            "boards": spec.boards,
            "components": spec.components,
            "connections": [*wired.connections, *kept],
            "circuit_layout": wired.circuit_layout.model_copy(update={"positions": positions}),
        }
    )


def generate_circuit(
    spec: ProjectSpec, facts: Mapping[str, PartFacts]
) -> tuple[ProjectSpec, list[str]]:
    """Rewire the main board's parts from scratch."""
    main_only, kept = _other_boards(spec)
    allocation = allocate(main_only, facts)
    wired = _with_layout(main_only, facts, allocation, replace=True)
    return _restore(spec, wired, kept), allocation.problems


def complete_wiring(
    spec: ProjectSpec, facts: Mapping[str, PartFacts]
) -> tuple[ProjectSpec, list[str]]:
    """Wire only what isn't connected yet. Existing wires and part positions stay put."""
    main_only, kept = _other_boards(spec)
    allocation = allocate(main_only, facts, keep=main_only.connections)
    updated = main_only.model_copy(
        update={"connections": [*main_only.connections, *allocation.connections]}
    )
    placed = place_units(updated, facts)
    positions = {**placed, **spec.circuit_layout.positions}
    layout = spec.circuit_layout.model_copy(update={"positions": positions})
    wired = updated.model_copy(update={"circuit_layout": layout})
    return _restore(spec, wired, kept), allocation.problems


def _with_layout(
    spec: ProjectSpec, facts: Mapping[str, PartFacts], allocation: Allocation, *, replace: bool
) -> ProjectSpec:
    updated = spec.model_copy(update={"connections": allocation.connections})
    layout = spec.circuit_layout.model_copy(update={"positions": place_units(updated, facts)})
    return updated.model_copy(update={"circuit_layout": layout}) if replace else updated
