"""Combines every check into one verdict. Compatible means all of it passed on recorded sizes."""

from collections.abc import Mapping

from app.model_3d.schemas.model import ModelCheck, ModelResolution, ModelStatus
from app.model_3d.services.collision_validator import check_collisions
from app.model_3d.services.parametric_engine import Layout, clearance_of, resolve_layout
from app.schemas.project_spec import EnclosureConfig, ProjectSpec
from app.services.hardware.compatibility import PartFacts

MIN_PRINTABLE_WALL = 1.2


def _structural(config: EnclosureConfig, layout: Layout) -> list[ModelCheck]:
    checks: list[ModelCheck] = []
    for name, value in (
        ("Wall", config.wall_mm),
        ("Base", config.base_mm),
        ("Lid", config.lid_mm),
    ):
        if value < MIN_PRINTABLE_WALL:
            checks.append(
                ModelCheck(
                    code="thin_wall",
                    severity="warning",
                    message=f"{name} is only {value} mm thick, which is fragile when printed.",
                )
            )
    if layout.required is not None:
        short = [
            (label, need)
            for label, have, need in zip(
                ("width", "depth", "height"),
                (layout.width, layout.depth, layout.height),
                layout.required,
                strict=True,
            )
            if have < need - 0.01
        ]
        for label, need in short:
            checks.append(
                ModelCheck(
                    code="too_small",
                    severity="warning",
                    message=f"Too small for the parts: {label} needs at least {need:.1f} mm.",
                )
            )
    radius_limit = min(layout.width, layout.depth) / 2
    if layout.corner_radius >= radius_limit:
        checks.append(
            ModelCheck(
                code="corner_too_large",
                severity="warning",
                message="The corner radius is larger than half the case.",
            )
        )
    if not layout.placements:
        checks.append(
            ModelCheck(
                code="no_parts", severity="unknown", message="This project has no parts to fit yet."
            )
        )
    return checks


def _dimension_notes(layout: Layout) -> list[ModelCheck]:
    notes: list[ModelCheck] = []
    for p in layout.placements:
        if p.dims_source == "estimated":
            notes.append(
                ModelCheck(
                    code="size_estimated",
                    severity="unknown",
                    target=p.key,
                    message=f"{p.name}: no usable outline is recorded, so its size is an estimate.",
                )
            )
        elif not p.height_known:
            notes.append(
                ModelCheck(
                    code="height_estimated",
                    severity="unknown",
                    target=p.key,
                    message=f"{p.name}: no height is recorded, so an estimate is used.",
                )
            )
    return notes


def resolve_model(
    config: EnclosureConfig, spec: ProjectSpec, facts: Mapping[str, PartFacts]
) -> ModelResolution:
    _ = clearance_of(config)
    layout = resolve_layout(config, spec, facts)
    checks = [
        *_dimension_notes(layout),
        *_structural(config, layout),
        *check_collisions(config, layout),
    ]
    severities = {c.severity for c in checks}
    status: ModelStatus = "compatible"
    if severities & {"error", "warning"}:
        status = "issues"
    elif "unknown" in severities:
        status = "unconfirmed"
    required = layout.required or (None, None, None)
    return ModelResolution(
        width=layout.width,
        depth=layout.depth,
        height=layout.height,
        required_width=required[0],
        required_depth=required[1],
        required_height=required[2],
        corner_radius=layout.corner_radius,
        placements=layout.placements,
        checks=checks,
        status=status,
    )
