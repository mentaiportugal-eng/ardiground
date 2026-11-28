"""Canonical project specification: the single document every module reads and updates.

Later phases add circuit, simulation and enclosure sections as new schema versions, with a
migration registered in MIGRATIONS. `shared/project-schemas/` holds the exported JSON Schema.
"""

import re
from collections.abc import Callable
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.custom_board.polygon import area, is_simple

CURRENT_SCHEMA_VERSION = 1
BOARD_INSTANCE_ID = "board"
# Boards a project can have besides its main board, each running its own code.
MAX_EXTRA_BOARDS = 3

Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]{0,79}$")]
InstanceId = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z][a-zA-Z0-9_-]{0,39}$")]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
PartLabel = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
_SAFE_PATH = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]*(/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$")


class SpecModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Requirements(SpecModel):
    summary: str = Field(default="", max_length=4000)
    original_prompt: str | None = Field(default=None, max_length=4000)
    functional: list[ShortText] = Field(default_factory=list, max_length=100)
    constraints: list[ShortText] = Field(default_factory=list, max_length=100)


class BoardSelection(SpecModel):
    slug: Slug
    rationale: str | None = Field(default=None, max_length=1000)


class ComponentInstance(SpecModel):
    instance_id: InstanceId
    slug: Slug
    quantity: int = Field(default=1, ge=1, le=1000)
    purpose: str | None = Field(default=None, max_length=500)
    # The person's own name for this part in this project ("Status LED"). It never replaces
    # the catalogue part's name, which `slug` still points at.
    label: PartLabel | None = None
    # The value the person sets on a part that has one: ohms for a generic resistor, volts for
    # an adjustable power source. The catalogue says which spec it sets and its allowed range
    # (the part's `settable` spec). Absent means the part's default.
    value: float | None = Field(default=None, ge=0, le=1_000_000_000)


class PinRef(SpecModel):
    instance_id: InstanceId
    pin: ShortText
    # Selects one physical unit of a component with quantity above 1. Zero-based.
    unit: int = Field(default=0, ge=0, le=999)


SignalType = Literal["power", "ground", "i2c", "spi", "uart", "digital", "analog"]


class Connection(SpecModel):
    source: PinRef
    target: PinRef
    net: str | None = Field(default=None, max_length=64)
    signal: str | None = Field(default=None, max_length=64)
    signal_type: SignalType | None = None
    wire_color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    voltage: float | None = Field(default=None, ge=0, le=60)
    constraints: list[ShortText] = Field(default_factory=list, max_length=10)


class SourceFile(SpecModel):
    path: str = Field(min_length=1, max_length=255)
    content: str = Field(default="", max_length=200_000)

    @model_validator(mode="after")
    def path_is_relative_and_safe(self) -> Self:
        if not _SAFE_PATH.match(self.path) or ".." in self.path:
            raise ValueError("path must be a relative path without parent traversal")
        return self


# Libraries a project may add from the Arduino Library Manager, on top of the ones provided.
MAX_ADDED_LIBRARIES = 15
# A library's name and version as the Arduino Library Manager writes them.
LIBRARY_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.+-]{0,79}$")
LIBRARY_VERSION = re.compile(r"^\d{1,6}(\.\d{1,6}){0,3}(-[0-9A-Za-z.-]{1,20})?$")
IncludeName = Annotated[
    str, StringConstraints(strip_whitespace=True, pattern=r"^[A-Za-z0-9_][A-Za-z0-9_./-]{0,99}$")
]


class LibraryDependency(SpecModel):
    """A library the code needs.

    Libraries Ardiground provides are listed by name only. Ones the person added from the
    Arduino Library Manager have `added` set, an exact version, and the headers they provide.
    """

    name: ShortText
    version: str | None = Field(default=None, max_length=40)
    added: bool = False
    includes: list[IncludeName] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def _added_needs_exact_version(self) -> Self:
        if self.added:
            if not LIBRARY_NAME.fullmatch(self.name):
                raise ValueError(f"{self.name!r} isn't a library name.")
            if not self.version or not LIBRARY_VERSION.fullmatch(self.version):
                raise ValueError(f"{self.name} needs an exact version, such as 1.2.3.")
        return self


class Firmware(SpecModel):
    files: list[SourceFile] = Field(default_factory=list, max_length=100)
    libraries: list[LibraryDependency] = Field(default_factory=list, max_length=100)
    setup_instructions: list[ShortText] = Field(default_factory=list, max_length=40)

    @model_validator(mode="after")
    def _added_libraries_limited(self) -> Self:
        added = [lib for lib in self.libraries if lib.added]
        if len(added) > MAX_ADDED_LIBRARIES:
            raise ValueError(f"A project can add at most {MAX_ADDED_LIBRARIES} libraries.")
        if len({lib.name.casefold() for lib in added}) != len(added):
            raise ValueError("Each library can be added once.")
        return self

    def added_libraries(self) -> list[LibraryDependency]:
        return [lib for lib in self.libraries if lib.added]


class ExtraBoard(SpecModel):
    """A board besides the main one. It has its own code, and wires reach it by `instance_id`."""

    instance_id: InstanceId
    slug: Slug
    label: PartLabel | None = None
    rationale: str | None = Field(default=None, max_length=1000)
    firmware: Firmware = Field(default_factory=Firmware)


class CanvasPosition(SpecModel):
    x: float = Field(ge=-20_000, le=20_000)
    y: float = Field(ge=-20_000, le=20_000)
    rotation: Literal[0, 90, 180, 270] = 0


class CircuitLayout(SpecModel):
    """Where parts sit on the circuit canvas, keyed by `instance_id:unit`. Purely visual."""

    positions: dict[str, CanvasPosition] = Field(default_factory=dict, max_length=2000)
    show_breadboard: bool = False


HexColor = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
Millimetres = Annotated[float, Field(gt=0, le=1000)]


class EnclosureColors(SpecModel):
    case: HexColor = "#eae2b7"
    button: HexColor = "#f77f00"
    display_frame: HexColor = "#003049"
    accent: HexColor = "#fcbf49"


class EnclosureCutout(SpecModel):
    label: ShortText
    face: Literal["top", "front", "back", "left", "right"]
    offset_u_mm: float = Field(ge=-1000, le=1000)
    offset_v_mm: float = Field(ge=-1000, le=1000)
    width_mm: Millimetres
    height_mm: Millimetres


Vec3 = tuple[float, float, float]
Face = Literal["front", "back", "left", "right"]


class FacePick(SpecModel):
    point: Vec3
    normal: Vec3


class EdgePick(SpecModel):
    a: Vec3
    b: Vec3
    n1: Vec3
    n2: Vec3


class ModelFeature(SpecModel):
    """One step in rebuilding the solid. The ordered list is the editable design history."""

    id: InstanceId
    name: ShortText
    kind: Literal["primitive", "opening", "extrude", "inset", "chamfer", "fillet"]
    body: Literal["case", "lid", "free"] = "case"
    operation: Literal["add", "subtract"] = "add"
    shape: Literal["box", "cylinder", "rounded_box", "standoff", "bracket", "prism"] = "box"
    position: Vec3 = (0.0, 0.0, 0.0)
    rotation: Vec3 = (0.0, 0.0, 0.0)
    size: Vec3 = (10.0, 10.0, 10.0)
    sides: int = Field(default=6, ge=3, le=64)
    color: HexColor | None = None
    material: str = Field(default="PLA", max_length=40)
    group: str | None = Field(default=None, max_length=40)
    suppressed: bool = False
    opening_kind: Literal["generic", "connector", "display", "button", "vent"] | None = None
    component: str | None = Field(default=None, max_length=60)
    face: FacePick | None = None
    edge: EdgePick | None = None
    distance: float = Field(default=0.0, ge=-500, le=500)
    inset: float = Field(default=0.0, ge=0, le=200)

    @model_validator(mode="after")
    def sane_geometry(self) -> Self:
        if any(abs(v) > 2000 for v in self.position) or any(not 0 < v <= 1000 for v in self.size):
            raise ValueError("feature position or size is out of range")
        if self.kind in ("extrude", "inset") and self.face is None:
            raise ValueError(f"a {self.kind} feature needs a face")
        if self.kind in ("chamfer", "fillet") and (self.edge is None or self.distance <= 0):
            raise ValueError(f"a {self.kind} feature needs an edge and a positive distance")
        return self


class ComponentOverride(SpecModel):
    """A person's change to one part inside the case. Unset fields keep the automatic layout."""

    key: str = Field(max_length=60)
    x: float | None = Field(default=None, ge=-1000, le=1000)
    z: float | None = Field(default=None, ge=-1000, le=1000)
    mount: Literal["floor", "lid"] | None = None
    length_mm: Millimetres | None = None
    width_mm: Millimetres | None = None
    height_mm: Millimetres | None = None
    connector_face: Face | None = None
    opening: bool = True


class EnclosureConfig(SpecModel):
    """Parametric enclosure. Null outer sizes are derived from recorded part dimensions."""

    style: Literal["minimal", "rounded", "compact", "industrial", "custom", "vehicle"] = "rounded"
    # Only for style "vehicle": wheels on the ground (3 = two driven wheels and a caster).
    wheels: int = Field(default=4, ge=3, le=4)
    colors: EnclosureColors = Field(default_factory=EnclosureColors)
    width_mm: Millimetres | None = None
    height_mm: Millimetres | None = None
    depth_mm: Millimetres | None = None
    wall_mm: float = Field(default=2.4, ge=0.8, le=10)
    clearance_mm: float = Field(default=2.0, ge=0, le=30)
    mount_hole_mm: float = Field(default=3.0, ge=1, le=10)
    ventilation: bool = False
    cutouts: list[EnclosureCutout] = Field(default_factory=list, max_length=40)
    base_mm: float = Field(default=2.4, ge=0.8, le=20)
    lid_mm: float = Field(default=3.0, ge=0.8, le=20)
    corner_radius_mm: float | None = Field(default=None, ge=0.05, le=100)
    front_slope_deg: float = Field(default=0.0, ge=0, le=45)
    screw_length_mm: float = Field(default=8.0, gt=0, le=60)
    mount_holes: bool = True
    features: list[ModelFeature] = Field(default_factory=list, max_length=300)
    overrides: list[ComponentOverride] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def unique_feature_ids(self) -> Self:
        ids = [f.id for f in self.features]
        if len(ids) != len(set(ids)):
            raise ValueError("feature ids must be unique")
        return self


# ---- Custom boards: a PCB designed for the project (docs/CUSTOM_BOARDS.md).
# Parts come from KiCad's libraries ("Library:Name"), not from the hardware catalogue.

MAX_BLOCK_PARAMETERS = 30
KicadId = Annotated[
    str, StringConstraints(pattern=r"^[A-Za-z0-9_.+-]{1,80}:[A-Za-z0-9_.,+()-]{1,120}$")
]
# Net names as KiCad accepts them, kept to characters that survive every export format.
NetName = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_+./~-]{1,40}$")]
PortName = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_+./~#-]{1,40}$")]
ParameterName = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,39}$")]
ParameterValue = float | bool | Annotated[str, StringConstraints(max_length=100)]


class BlockInstance(SpecModel):
    """A reviewed subcircuit from the block library, such as an MCU core or a buck converter.

    `block` names the library entry. Its parts, internal nets and the values its parameters
    produce come from the library, so the spec records only the choices.
    """

    instance_id: InstanceId
    block: Slug
    label: PartLabel | None = None
    parameters: dict[ParameterName, ParameterValue] = Field(
        default_factory=dict, max_length=MAX_BLOCK_PARAMETERS
    )


class BoardPart(SpecModel):
    """One part placed on the board outside any block, such as a connector or an indicator."""

    instance_id: InstanceId
    symbol: KicadId
    footprint: KicadId
    value: ShortText
    # Manufacturer part number, when one specific product is meant.
    mpn: str | None = Field(default=None, max_length=80)
    purpose: str | None = Field(default=None, max_length=500)
    # A part from the components library plugged into this header (its catalogue slug), with
    # the part's pin names in header order: pin 1 of the header is the first name.
    module: Slug | None = None
    module_pins: list[ShortText] = Field(default_factory=list, max_length=40)
    # What the electrical checks need of the module, as the catalogue gave it when the part was
    # plugged in: the supply it accepts (low, high), the current it draws, and which header
    # pins take that supply.
    module_supply_v: list[float] = Field(default_factory=list, max_length=2)
    module_current_ma: float | None = Field(default=None, ge=0, le=100_000)
    module_power_pins: list[str] = Field(default_factory=list, max_length=40)


class BoardNetMember(SpecModel):
    """A block's port, or a part's pin by its number in the KiCad symbol."""

    instance_id: InstanceId
    port: PortName


class BoardNet(SpecModel):
    name: NetName
    members: list[BoardNetMember] = Field(min_length=2, max_length=200)


class BoardOutline(SpecModel):
    """The board's shape. A rectangle (with rounded corners), a circle (width is the
    diameter), or a polygon: any outline, its points in mm from the top-left corner of the
    box width x height that holds it."""

    shape: Literal["rectangle", "circle", "polygon"] = "rectangle"
    width_mm: Millimetres = 100.0
    height_mm: Millimetres = 80.0
    corner_radius_mm: float = Field(default=1.0, ge=0, le=50)  # rectangles only
    points: list[tuple[float, float]] = Field(default_factory=list, max_length=500)
    # Diameter of a hole near each corner; None leaves the corners free.
    mounting_hole_mm: float | None = Field(default=3.2, ge=1, le=10)
    copper_layers: Literal[2, 4] = 2

    @model_validator(mode="after")
    def _fits(self) -> Self:
        if self.shape == "rectangle":
            if self.corner_radius_mm * 2 >= min(self.width_mm, self.height_mm):
                raise ValueError("the corner radius is too large for the board")
        elif self.shape == "circle":
            if abs(self.width_mm - self.height_mm) > 0.01:
                raise ValueError("a round board's width and height are both its diameter")
        else:
            self._check_polygon()
        if self.shape != "polygon" and self.points:
            raise ValueError("only a polygon outline has points")
        return self

    def _check_polygon(self) -> None:
        pts = self.points
        if len(pts) < 3:
            raise ValueError("an outline needs at least 3 points")
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        if (
            min(xs) < -0.01
            or min(ys) < -0.01
            or max(xs) > self.width_mm + 0.01
            or max(ys) > self.height_mm + 0.01
        ):
            raise ValueError("the outline's points must lie within its width and height")
        if abs(area(pts)) < 1.0:
            raise ValueError("the outline encloses no area")
        if not is_simple(pts):
            raise ValueError("the outline crosses itself")


# A part's place on the board: a block part by "<instance>/<ref>" (buck/C1), a loose part by
# its instance_id. Kept stable when designators are renumbered.
PlacementKey = Annotated[
    str, StringConstraints(pattern=r"^[a-zA-Z][a-zA-Z0-9_-]{0,39}(/[A-Z]{1,3}[0-9]{1,3})?$")
]


class PartPlacement(SpecModel):
    """Where the person put a part: its origin from the board's top-left corner, in mm."""

    x_mm: float = Field(ge=-500, le=1500)
    y_mm: float = Field(ge=-500, le=1500)
    rotation: Literal[0, 90, 180, 270] = 0


# A symbol's place on the schematic: a part's placement key, with ":<unit>" for the second
# and later units of a part drawn in several (U4:2).
SchematicKey = Annotated[
    str,
    StringConstraints(
        pattern=r"^[a-zA-Z][a-zA-Z0-9_-]{0,39}(/[A-Z]{1,3}[0-9]{1,3})?(:[0-9]{1,2})?$"
    ),
]


class SchematicPlace(SpecModel):
    """Where the person put a symbol on the schematic, in mm from the sheet's top-left."""

    x_mm: float = Field(ge=-2000, le=4000)
    y_mm: float = Field(ge=-2000, le=4000)


class CustomBoard(SpecModel):
    """The board's design. The project's `firmware` runs on the block named by `mcu`."""

    outline: BoardOutline = Field(default_factory=BoardOutline)
    mcu: InstanceId | None = None
    blocks: list[BlockInstance] = Field(default_factory=list, max_length=60)
    parts: list[BoardPart] = Field(default_factory=list, max_length=300)
    nets: list[BoardNet] = Field(default_factory=list, max_length=1000)
    # Parts the person placed. Parts not listed are placed automatically.
    placement: dict[PlacementKey, PartPlacement] = Field(default_factory=dict, max_length=2000)
    # Symbols the person moved on the schematic. The others are laid out automatically.
    schematic: dict[SchematicKey, SchematicPlace] = Field(default_factory=dict, max_length=4000)
    # The hottest air around the board in use, which sets how hot its parts run. The
    # failure-risk checks work at this temperature.
    ambient_max_c: float = Field(default=60.0, ge=-40, le=125)

    @model_validator(mode="after")
    def _references_are_consistent(self) -> Self:
        block_ids = [b.instance_id for b in self.blocks]
        ids = block_ids + [p.instance_id for p in self.parts]
        if len(ids) != len(set(ids)):
            raise ValueError("each block and part needs its own instance_id")
        if BOARD_INSTANCE_ID in ids:
            raise ValueError(f"'{BOARD_INSTANCE_ID}' is reserved")
        if self.mcu is not None and self.mcu not in block_ids:
            raise ValueError(f"the microcontroller '{self.mcu}' isn't one of the board's blocks")
        names = [n.name for n in self.nets]
        if len(names) != len(set(names)):
            raise ValueError("net names must be unique")
        known, joined = set(ids), set[tuple[str, str]]()
        for net in self.nets:
            for member in net.members:
                if member.instance_id not in known:
                    raise ValueError(f"net {net.name} references unknown '{member.instance_id}'")
                end = (member.instance_id, member.port)
                if end in joined:
                    raise ValueError(f"{member.instance_id}.{member.port} is on more than one net")
                joined.add(end)
        return self


class Documentation(SpecModel):
    notes: str = Field(default="", max_length=50_000)
    assumptions: list[ShortText] = Field(default_factory=list, max_length=100)
    warnings: list[ShortText] = Field(default_factory=list, max_length=100)


class ProjectSpec(SpecModel):
    schema_version: Literal[1] = 1
    requirements: Requirements = Field(default_factory=Requirements)
    board: BoardSelection | None = None
    # More boards, wired to the main one or to parts, each with its own code. The main board
    # keeps `board` and `firmware`, so a one-board project is unchanged.
    boards: list[ExtraBoard] = Field(default_factory=list, max_length=MAX_EXTRA_BOARDS)
    components: list[ComponentInstance] = Field(default_factory=list, max_length=500)
    connections: list[Connection] = Field(default_factory=list, max_length=2000)
    firmware: Firmware = Field(default_factory=Firmware)
    documentation: Documentation = Field(default_factory=Documentation)
    circuit_layout: CircuitLayout = Field(default_factory=CircuitLayout)
    enclosure: EnclosureConfig | None = None
    # A board designed for this project instead of a dev board with modules. Such a project
    # has no `board`, `boards`, `components` or `connections`; its wiring is `custom_board.nets`.
    custom_board: CustomBoard | None = None
    # Validation items a person has reviewed and accepted, by check key.
    confirmed_checks: list[str] = Field(default_factory=list, max_length=200)

    @model_validator(mode="after")
    def references_are_consistent(self) -> Self:
        if self.custom_board is not None and (
            self.board or self.boards or self.components or self.connections
        ):
            raise ValueError(
                "a custom board can't be combined with a dev board, modules or their wiring"
            )
        ids = [c.instance_id for c in self.components]
        if len(ids) != len(set(ids)):
            raise ValueError("component instance_id values must be unique")
        if BOARD_INSTANCE_ID in ids:
            raise ValueError(f"'{BOARD_INSTANCE_ID}' is reserved for the selected board")
        board_ids = [b.instance_id for b in self.boards]
        if self.boards and self.board is None:
            raise ValueError("choose the main board before adding more boards")
        if BOARD_INSTANCE_ID in board_ids or len(set(board_ids)) != len(board_ids):
            raise ValueError("each board needs its own instance_id")
        if set(board_ids) & set(ids):
            raise ValueError("a board and a part can't share an instance_id")
        known = set(ids) | set(board_ids)
        if self.board is not None:
            known.add(BOARD_INSTANCE_ID)
        for connection in self.connections:
            for end in (connection.source, connection.target):
                if end.instance_id not in known:
                    raise ValueError(f"connection references unknown instance '{end.instance_id}'")
        for firmware in (self.firmware, *(b.firmware for b in self.boards)):
            paths = [f.path for f in firmware.files]
            if len(paths) != len(set(paths)):
                raise ValueError("firmware file paths must be unique")
        return self

    # ---- Boards by instance_id: BOARD_INSTANCE_ID is the main board.

    def board_ids(self) -> list[str]:
        """Every board, the main one first. Empty without a main board."""
        if self.board is None:
            return []
        return [BOARD_INSTANCE_ID, *(b.instance_id for b in self.boards)]

    def is_board(self, instance_id: str) -> bool:
        return instance_id in self.board_ids()

    def extra_board(self, instance_id: str) -> ExtraBoard | None:
        return next((b for b in self.boards if b.instance_id == instance_id), None)

    def custom_mcu_block(self) -> str | None:
        """On a custom board, the block slug of the microcontroller that runs `firmware`."""
        board = self.custom_board
        if board is None or board.mcu is None:
            return None
        return next((b.block for b in board.blocks if b.instance_id == board.mcu), None)

    def board_slug(self, instance_id: str = BOARD_INSTANCE_ID) -> str | None:
        """The main board's catalogue slug, or on a custom board its microcontroller block's
        slug, which has a compile profile of its own (app/circuit/board_profiles.py)."""
        if instance_id == BOARD_INSTANCE_ID:
            return self.board.slug if self.board else self.custom_mcu_block()
        extra = self.extra_board(instance_id)
        return extra.slug if extra else None

    def firmware_of(self, instance_id: str = BOARD_INSTANCE_ID) -> Firmware | None:
        if instance_id == BOARD_INSTANCE_ID:
            return self.firmware if self.board or self.custom_mcu_block() else None
        extra = self.extra_board(instance_id)
        return extra.firmware if extra else None

    def with_firmware(self, instance_id: str, firmware: Firmware) -> "ProjectSpec":
        """A copy with one board's code replaced."""
        if instance_id == BOARD_INSTANCE_ID:
            return self.model_copy(update={"firmware": firmware})
        boards = [
            b.model_copy(update={"firmware": firmware}) if b.instance_id == instance_id else b
            for b in self.boards
        ]
        return self.model_copy(update={"boards": boards})


# Maps a schema version to the function upgrading a raw document to the next version.
MIGRATIONS: dict[int, Callable[[dict[str, Any]], dict[str, Any]]] = {}


class UnsupportedSpecVersion(ValueError):
    pass


def upgrade_spec(raw: dict[str, Any]) -> ProjectSpec:
    """Bring a stored document to the current version and validate it."""
    document = dict(raw)
    version = document.get("schema_version")
    while version != CURRENT_SCHEMA_VERSION:
        step = MIGRATIONS.get(version) if isinstance(version, int) else None
        if step is None:
            raise UnsupportedSpecVersion(f"no migration from schema_version {version!r}")
        document = step(document)
        version = document.get("schema_version")
    return ProjectSpec.model_validate(document)
