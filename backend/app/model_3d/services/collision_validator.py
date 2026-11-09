"""Checks parts against the case and each other, using their boxes. No claim beyond those boxes."""

from collections.abc import Callable
from itertools import combinations

from app.model_3d.schemas.component_layout import PlacedComponent
from app.model_3d.schemas.model import ModelCheck
from app.model_3d.services.parametric_engine import Layout
from app.schemas.project_spec import EnclosureConfig, ModelFeature

_OVERLAP = 0.05
_Add = Callable[..., None]
_MAX_PLUG_GAP = 10.0


def _box(p: PlacedComponent) -> tuple[float, float, float, float, float, float]:
    return (
        p.x - p.length / 2,
        p.x + p.length / 2,
        p.y,
        p.y + p.height,
        p.z - p.width / 2,
        p.z + p.width / 2,
    )


def _feature_box(f: ModelFeature) -> tuple[float, float, float, float, float, float]:
    x, y, z = f.position
    w, h, d = f.size
    # Rotated features use a sphere-like bound, so a rotated cutter can't be missed.
    if any(f.rotation):
        reach = (w**2 + h**2 + d**2) ** 0.5 / 2
        return x - reach, x + reach, y - reach, y + reach, z - reach, z + reach
    return x - w / 2, x + w / 2, y - h / 2, y + h / 2, z - d / 2, z + d / 2


def _overlaps(a: tuple[float, ...], b: tuple[float, ...]) -> bool:
    return all(min(a[i + 1], b[i + 1]) - max(a[i], b[i]) > _OVERLAP for i in range(0, 6, 2))


def check_collisions(config: EnclosureConfig, layout: Layout) -> list[ModelCheck]:
    checks: list[ModelCheck] = []

    def add(code: str, severity: str, message: str, target: str | None = None) -> None:
        checks.append(ModelCheck(code=code, severity=severity, message=message, target=target))

    half_w = layout.width / 2 - config.wall_mm
    half_d = layout.depth / 2 - config.wall_mm
    ceiling = layout.height - config.lid_mm
    fits = True
    for p in layout.placements:
        x0, x1, y0, y1, z0, z1 = _box(p)
        gap = min(half_w - x1, x0 + half_w, half_d - z1, z0 + half_d)
        if gap < -_OVERLAP:
            fits = False
            add(
                "component_hits_wall",
                "error",
                f"{p.name} goes through a wall by {-gap:.1f} mm.",
                p.key,
            )
        elif gap < min(config.clearance_mm, 1.0) - _OVERLAP:
            fits = False
            add("tight_clearance", "warning", f"{p.name} has only {gap:.1f} mm to the wall.", p.key)
        if p.mount == "floor" and y1 > ceiling + _OVERLAP:
            fits = False
            severity = "error" if p.height_known else "warning"
            add(
                "component_hits_lid",
                severity,
                f"{p.name} is taller than the space under the lid.",
                p.key,
            )
        if p.mount == "lid" and y0 < config.base_mm - _OVERLAP:
            fits = False
            add(
                "component_hits_base",
                "error",
                f"{p.name} doesn't fit between lid and floor.",
                p.key,
            )
    if fits and layout.placements:
        add("components_fit", "ok", "Every part fits inside the walls.")

    clashes = False
    for a, b in combinations(layout.placements, 2):
        if _overlaps(_box(a), _box(b)):
            clashes = True
            add(
                "components_overlap",
                "error",
                f"{a.name} and {b.name} occupy the same space.",
                a.key,
            )
    if not clashes and len(layout.placements) > 1:
        add("components_clear", "ok", "No two parts overlap.")

    _check_connectors(config, layout, add)
    _check_mounting(config, layout, add)
    _check_features(config, layout, add)
    return checks


def _check_connectors(config: EnclosureConfig, layout: Layout, add: _Add) -> None:
    walls = {
        "left": -layout.width / 2,
        "right": layout.width / 2,
        "back": -layout.depth / 2,
        "front": layout.depth / 2,
    }
    for p in layout.placements:
        for c in p.connectors:
            wall = walls[c.face]
            gap = abs(wall - (c.x if c.face in ("left", "right") else c.z)) - config.wall_mm
            if not p.opening:
                add(
                    "connector_blocked",
                    "warning",
                    f"{c.kind} on {p.name} has no opening in the case.",
                    p.key,
                )
            elif gap > _MAX_PLUG_GAP:
                add(
                    "connector_far",
                    "warning",
                    f"{c.kind} is {gap:.0f} mm from the {c.face} wall; a plug may not reach.",
                    p.key,
                )
            else:
                add(
                    "connector_unconfirmed",
                    "unknown",
                    f"{c.kind} opening on the {c.face} wall: the connector's exact position isn't "
                    "recorded, so check it against the real board.",
                    p.key,
                )


def _check_mounting(config: EnclosureConfig, layout: Layout, add: _Add) -> None:
    for p in layout.placements:
        if p.mechanical and p.mechanical.holes:
            add(
                "board_holes_recorded",
                "ok",
                f"{p.name}: {len(p.mechanical.holes)} mounting holes are recorded for this board.",
                p.key,
            )
    if not config.mount_holes:
        return
    inset = config.wall_mm + config.mount_hole_mm / 2 + 2
    radius = config.mount_hole_mm / 2
    for sx in (1, -1):
        for sz in (1, -1):
            x = sx * (layout.width / 2 - inset)
            z = sz * (layout.depth / 2 - inset)
            for p in layout.placements:
                if p.mount != "floor":
                    continue
                x0, x1, _, _, z0, z1 = _box(p)
                if x0 - radius < x < x1 + radius and z0 - radius < z < z1 + radius:
                    add(
                        "mount_hole_conflict",
                        "warning",
                        f"A corner mounting hole sits under {p.name}.",
                        p.key,
                    )


def _check_features(config: EnclosureConfig, layout: Layout, add: _Add) -> None:
    for feature in config.features:
        if feature.suppressed or feature.kind not in ("primitive", "opening"):
            continue
        box = _feature_box(feature)
        cuts = feature.kind == "opening" or feature.operation == "subtract"
        for p in layout.placements:
            if not _overlaps(box, _box(p)):
                continue
            if cuts:
                is_own = feature.component == p.key
                if not is_own:
                    add(
                        "cut_through_part",
                        "warning",
                        f"{feature.name} cuts into the space of {p.name}.",
                        feature.id,
                    )
            elif feature.body != "free":
                add(
                    "feature_hits_part",
                    "error",
                    f"{feature.name} collides with {p.name}.",
                    feature.id,
                )
        if feature.opening_kind == "display" and feature.component:
            target = next((p for p in layout.placements if p.key == feature.component), None)
            if target is not None:
                off = max(abs(feature.position[0] - target.x), abs(feature.position[2] - target.z))
                if off > 1.0:
                    add(
                        "display_misaligned",
                        "warning",
                        f"{feature.name} is {off:.1f} mm off the display.",
                        feature.id,
                    )
