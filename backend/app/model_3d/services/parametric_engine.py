"""Works out sizes and where each part sits. Deterministic, and shared by every check.

Coordinates are millimetres: X is width, Y is up from the case floor, Z is depth with front at +Z.
"""

from collections.abc import Mapping
from dataclasses import dataclass

from app.circuit.footprints import footprint_for
from app.model_3d.schemas.component_layout import (
    BoardMechanical,
    CaseFace,
    Connector,
    DimensionSource,
    PlacedComponent,
)
from app.schemas.project_spec import (
    BOARD_INSTANCE_ID,
    ComponentOverride,
    EnclosureConfig,
    ProjectSpec,
)
from app.services.hardware.compatibility import PartFacts

CORNER_RADIUS = {
    "minimal": 1.5,
    "rounded": 7.0,
    "compact": 3.0,
    "industrial": 0.6,
    "custom": 4.0,
    "vehicle": 5.0,
}
STANDOFF_MM = 6.0
GAP_MM = 3.0
PCB_MM = 1.6
ESTIMATED_HEIGHT_MM = 12.0
FALLBACK_SIZE = (80.0, 60.0, 30.0)
DRAWING_SCALE = 5.5
# Sizes recorded for something other than the part's outline.
NOT_THE_OUTLINE = {"esp32-devkitc-v4-wroom-32e"}
# The connector each board's documents name. Its exact position and size are not recorded.
BOARD_CONNECTORS = {
    "esp32-devkitc-v4-wroom-32e": ("Micro-USB", 8.0, 3.0),
    "arduino-uno-r3": ("USB-B", 12.0, 11.0),
    "arduino-mega-2560-r3": ("USB-B", 12.0, 11.0),
    "arduino-nano": ("Mini-USB", 8.0, 4.0),
    "raspberry-pi-pico": ("Micro-USB", 8.0, 3.0),
}
_LID_CATEGORIES = {"display", "input"}


@dataclass
class _Part:
    key: str
    instance_id: str
    unit: int
    facts: PartFacts
    length: float
    width: float
    height: float
    source: DimensionSource
    height_known: bool
    mount: str
    override: ComponentOverride | None


@dataclass
class Layout:
    width: float
    depth: float
    height: float
    required: tuple[float, float, float] | None
    corner_radius: float
    placements: list[PlacedComponent]


def clearance_of(config: EnclosureConfig) -> float:
    return config.clearance_mm / 2 if config.style == "compact" else config.clearance_mm


def _dimensions(
    facts: PartFacts, override: ComponentOverride | None
) -> tuple[float, float, float, DimensionSource, bool]:
    length, width, height = facts.dimensions_mm
    usable = length is not None and width is not None and facts.slug not in NOT_THE_OUTLINE
    source: DimensionSource
    if override and override.length_mm and override.width_mm:
        l_mm, w_mm, source = override.length_mm, override.width_mm, "user"
    elif usable:
        assert length is not None and width is not None  # noqa: S101
        l_mm, w_mm, source = float(length), float(width), "recorded"
    else:
        print_ = footprint_for(facts.slug, facts.category, [p.name for p in facts.pins])
        l_mm, w_mm, source = (
            print_.width / DRAWING_SCALE,
            print_.height / DRAWING_SCALE,
            "estimated",
        )
        if facts.category == "board":
            l_mm, w_mm = max(l_mm, w_mm), min(l_mm, w_mm)
    if override and override.height_mm:
        return l_mm, w_mm, override.height_mm, source, True
    if height is not None and usable:
        return l_mm, w_mm, float(height), source, True
    return l_mm, w_mm, ESTIMATED_HEIGHT_MM, source, False


def _parts(
    config: EnclosureConfig, spec: ProjectSpec, facts: Mapping[str, PartFacts]
) -> list[_Part]:
    overrides = {o.key: o for o in config.overrides}
    parts: list[_Part] = []

    def add(instance: str, unit: int, slug: str) -> None:
        part = facts.get(slug)
        if part is None:
            return
        key = f"{instance}:{unit}"
        override = overrides.get(key)
        length, width, height, source, known = _dimensions(part, override)
        mount = (override.mount if override else None) or (
            "lid" if part.category in _LID_CATEGORIES else "floor"
        )
        parts.append(
            _Part(key, instance, unit, part, length, width, height, source, known, mount, override)
        )

    if spec.board:
        add(BOARD_INSTANCE_ID, 0, spec.board.slug)
    # Every other board sits in the case too.
    for extra in spec.boards:
        add(extra.instance_id, 0, extra.slug)
    for component in spec.components:
        for unit in range(component.quantity):
            add(component.instance_id, unit, component.slug)
    return parts


def _shelf(
    parts: list[_Part], target: float
) -> tuple[float, float, dict[str, tuple[float, float]]]:
    """Rows of parts, widest first. Returns the used size and each part's corner offset."""
    ordered = sorted(parts, key=lambda p: -p.length)
    used_w = used_d = row_w = row_d = 0.0
    spots: dict[str, tuple[float, float]] = {}
    for part in ordered:
        if row_w > 0 and row_w + GAP_MM + part.length > target:
            used_w = max(used_w, row_w)
            used_d += row_d + GAP_MM
            row_w = row_d = 0.0
        x = row_w + (GAP_MM if row_w else 0.0)
        spots[part.key] = (x, used_d)
        row_w = x + part.length
        row_d = max(row_d, part.width)
    return max(used_w, row_w), used_d + row_d, spots


def _floor_target(parts: list[_Part]) -> float:
    return (
        max(p.length for p in parts)
        if len(parts) == 1
        else max(max(p.length for p in parts), sum(p.length * p.width for p in parts) ** 0.5 * 1.15)
    )


def _connector(
    part: _Part, x: float, y_top: float, z: float, face: CaseFace, inner: tuple[float, float]
) -> Connector:
    kind, width, height = BOARD_CONNECTORS[part.facts.slug]
    offsets: dict[CaseFace, tuple[float, float]] = {
        "left": (x - part.length / 2, z),
        "right": (x + part.length / 2, z),
        "back": (x, z - part.width / 2),
        "front": (x, z + part.width / 2),
    }
    cx, cz = offsets[face]
    return Connector(
        kind=kind, face=face, x=cx, y=y_top + height / 2, z=cz, width=width, height=height
    )


def resolve_layout(
    config: EnclosureConfig, spec: ProjectSpec, facts: Mapping[str, PartFacts]
) -> Layout:
    parts = _parts(config, spec, facts)
    floor = [p for p in parts if p.mount == "floor"]
    lid = [p for p in parts if p.mount == "lid"]
    clearance = clearance_of(config)
    wall = config.wall_mm
    margin = 2 * (wall + clearance)
    required: tuple[float, float, float] | None = None
    floor_w = floor_d = 0.0
    spots: dict[str, tuple[float, float]] = {}
    if floor:
        floor_w, floor_d, spots = _shelf(floor, _floor_target(floor))
    displays = [p for p in lid if p.facts.category == "display"]
    controls = [p for p in lid if p.facts.category != "display"]
    display_w = sum(p.length for p in displays) + GAP_MM * max(len(displays) - 1, 0)
    display_d = max((p.width for p in displays), default=0.0)
    control_w = max((p.length for p in controls), default=0.0)
    control_d = sum(max(p.width, 12.0) for p in controls)
    lid_w = display_w + (control_w + 12.0 if controls else 0.0)
    lid_d = max(display_d, control_d)
    if parts:
        tallest_floor = max((p.height for p in floor), default=0.0)
        under_lid = max((p.height for p in lid), default=0.0)
        required = (
            max(floor_w, lid_w) + margin,
            max(floor_d, lid_d) + margin,
            config.base_mm + STANDOFF_MM + tallest_floor + clearance + under_lid + config.lid_mm,
        )
    width = config.width_mm or (required[0] if required else FALLBACK_SIZE[0])
    depth = config.depth_mm or (required[1] if required else FALLBACK_SIZE[1])
    height = config.height_mm or (required[2] if required else FALLBACK_SIZE[2])
    # Keep parts where they are when the case changes: the layout is anchored to its own centre.
    left = -floor_w / 2
    back = -floor_d / 2
    placed: list[PlacedComponent] = []
    inner = (width / 2 - wall, depth / 2 - wall)
    for part in floor:
        ox, oz = spots[part.key]
        x = left + ox + part.length / 2
        z = back + oz + part.width / 2
        if part.override and part.override.x is not None:
            x = part.override.x
        if part.override and part.override.z is not None:
            z = part.override.z
        y = config.base_mm + (STANDOFF_MM if part.facts.category == "board" else 0.0)
        connectors = []
        if part.facts.slug in BOARD_CONNECTORS:
            face: CaseFace = (part.override.connector_face if part.override else None) or "left"
            connectors.append(_connector(part, x, y + PCB_MM, z, face, inner))
        placed.append(_placement(part, x, y, z, "floor", connectors))
    y_under = height - config.lid_mm
    cursor = -lid_w / 2
    for part in displays:
        x = cursor + part.length / 2
        cursor += part.length + GAP_MM
        placed.append(_lid_placement(part, x, 0.0, y_under))
    start = -control_d / 2
    column = lid_w / 2 - control_w / 2 - 2
    for part in controls:
        step = max(part.width, 12.0)
        placed.append(_lid_placement(part, column, start + step / 2, y_under))
        start += step
    style_radius = CORNER_RADIUS.get(config.style, 4.0)
    radius = config.corner_radius_mm if config.corner_radius_mm is not None else style_radius
    return Layout(width, depth, height, required, radius, placed)


def _placement(
    part: _Part, x: float, y: float, z: float, mount: str, connectors: list[Connector]
) -> PlacedComponent:
    return PlacedComponent(
        key=part.key,
        instance_id=part.instance_id,
        unit=part.unit,
        slug=part.facts.slug,
        name=part.facts.name,
        category=part.facts.category,
        mount=mount,
        x=x,
        y=y,
        z=z,
        length=part.length,
        width=part.width,
        height=part.height,
        dims_source=part.source,
        height_known=part.height_known,
        opening=part.override.opening if part.override else True,
        connectors=connectors,
        mechanical=(
            BoardMechanical.model_validate(part.facts.mechanical)
            # Only geometry confirmed against the published size may be drawn as the real board.
            if part.facts.mechanical
            and part.facts.mechanical.get("outline_matches_manufacturer_size")
            and part.source == "recorded"
            else None
        ),
        model_url=part.facts.model_url if part.source == "recorded" else None,
    )


def _lid_placement(part: _Part, x: float, z: float, y_under: float) -> PlacedComponent:
    px = part.override.x if part.override and part.override.x is not None else x
    pz = part.override.z if part.override and part.override.z is not None else z
    return _placement(part, px, y_under - part.height, pz, "lid", [])
