"""The block library for custom boards, and the checks for a board's design."""

from typing import Annotated, Literal, Self

from fastapi import APIRouter, Query, Response, UploadFile, status
from pydantic import BaseModel, Field, model_validator

from app.ai.providers.base import AIError
from app.ai.services.board_order import (
    BoardOrder,
    FilledOrder,
    apply_order,
    fill_order,
    order_brief,
)
from app.ai.services.custom_board_designer import BoardNotDesignable, design_board
from app.ai.services.metering import AIQuotaExceeded, MeteredLLM
from app.api.deps import AppSettings, CurrentUser, DbSession
from app.api.v1.ai import Provider
from app.core.errors import AppError
from app.custom_board.checks import BoardCheck, check_board, safety_of
from app.custom_board.dxf import DxfError, outline_from_dxf
from app.custom_board.kicad import parts as kicad_parts
from app.custom_board.kicad.export import export_kicad
from app.custom_board.kicad.fabricate import FabricationError, fabricate, route_board
from app.custom_board.kicad.layout import BoardView, board_view
from app.custom_board.kicad.netlist import ExportError
from app.custom_board.kicad.routed import RoutedView, routed_view
from app.custom_board.kicad.schematic_view import SchematicView, schematic_view
from app.custom_board.library import BlockDef, library
from app.custom_board.modules import (
    ModuleError,
    add_module,
    circuit_findings,
    equivalent_slug,
    modules,
    next_instance_id,
    remove_module,
)
from app.custom_board.monitor_firmware import NotMonitorable, monitoring_firmware
from app.custom_board.starter import STARTERS
from app.schemas.project_spec import BoardOutline, CustomBoard, LibraryDependency, SourceFile
from app.services import trials
from app.services.hardware.compatibility import load_catalogue_facts

router = APIRouter(prefix="/custom-board", tags=["custom-board"])


@router.get("/blocks", response_model=list[BlockDef])
def blocks(_: CurrentUser) -> list[BlockDef]:
    """Every block, with its parts, ports, settings and the sources they come from."""
    return list(library().values())


class LibrarySymbol(BaseModel):
    lib_id: str
    description: str
    keywords: str
    footprint: str  # the library's default, often empty
    footprint_filters: str
    pins: int
    units: int
    reference: str
    datasheet: str


class LibraryFootprint(BaseModel):
    lib_id: str
    description: str
    pads: int
    mounting: str


class LibraryPin(BaseModel):
    number: str
    name: str
    kind: str
    unit: int


SearchText = Annotated[str, Query(max_length=120)]


@router.get("/library/symbols", response_model=list[LibrarySymbol])
def search_symbols(_: CurrentUser, q: SearchText = "") -> list[LibrarySymbol]:
    """Parts in KiCad's library, best matches first."""
    return [LibrarySymbol(**vars(e)) for e in kicad_parts.search_symbols(q)]


@router.get("/library/footprints", response_model=list[LibraryFootprint])
def search_footprints(
    _: CurrentUser,
    q: SearchText = "",
    filters: Annotated[str, Query(max_length=500)] = "",
    pads: Annotated[int | None, Query(ge=1, le=2000)] = None,
) -> list[LibraryFootprint]:
    """Footprints, narrowed by a symbol's footprint filters and pin count when given."""
    found = kicad_parts.search_footprints(q, filters, pads)
    return [
        LibraryFootprint(
            lib_id=f.lib_id, description=f.description, pads=f.pads, mounting=f.mounting
        )
        for f in found
    ]


@router.get("/library/pins", response_model=list[LibraryPin])
def symbol_pins(_: CurrentUser, symbol: Annotated[str, Query(max_length=200)]) -> list[LibraryPin]:
    """A part's pins, to connect them. Fetches the symbol the first time it's asked for."""
    if not kicad_parts.has_symbol(symbol):
        raise AppError(
            status.HTTP_404_NOT_FOUND, "not_found", f"{symbol} isn't in KiCad's library."
        )
    try:
        return [LibraryPin(**vars(p)) for p in kicad_parts.symbol_pin_list(symbol)]
    except kicad_parts.PartUnavailable as exc:
        raise AppError(
            status.HTTP_503_SERVICE_UNAVAILABLE, "library_unavailable", str(exc)
        ) from exc


MAX_DXF_BYTES = 5 * 1024 * 1024


@router.post("/outline/dxf", response_model=BoardOutline)
async def outline_dxf(file: UploadFile, _: CurrentUser) -> BoardOutline:
    """A board outline read from a DXF drawing: its largest closed shape, in millimetres."""
    data = await file.read(MAX_DXF_BYTES + 1)
    if len(data) > MAX_DXF_BYTES:
        raise AppError(status.HTTP_413_CONTENT_TOO_LARGE, "too_large", "The drawing is over 5 MB.")
    try:
        return outline_from_dxf(data.decode("utf-8", errors="replace"))
    except DxfError as exc:
        raise AppError(status.HTTP_422_UNPROCESSABLE_CONTENT, "bad_drawing", str(exc)) from exc


@router.get("/starter", response_model=CustomBoard)
def starter(
    _: CurrentUser, kind: Literal["industrial", "monitoring", "maxbox"] = "industrial"
) -> CustomBoard:
    """A working board to start from: an industrial controller (ATmega328P, 24 V), a
    monitoring and alarm controller (ESP32, battery backup, sensors, relays, GSM), or MAXBOX
    (Afrizona's ESP32 monitoring box, from its documentation)."""
    return STARTERS[kind]()


@router.post("/layout", response_model=BoardView)
def layout(board: CustomBoard, _: CurrentUser) -> BoardView:
    """The board as the builder draws it: every part's place, pads and silkscreen."""
    try:
        return board_view(board)
    except (ExportError, ValueError) as exc:
        raise AppError(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "board_not_drawable", str(exc)
        ) from exc


@router.post("/schematic", response_model=SchematicView)
def schematic(board: CustomBoard, _: CurrentUser) -> SchematicView:
    """The circuit as a schematic: every symbol's drawing and pins, laid out as in KiCad."""
    try:
        return schematic_view(board)
    except (ExportError, ValueError) as exc:
        raise AppError(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "board_not_drawable", str(exc)
        ) from exc


class MonitoringCode(BaseModel):
    files: list[SourceFile]
    libraries: list[LibraryDependency]
    notes: list[str]


@router.post("/monitoring-code", response_model=MonitoringCode)
def monitoring_code(board: CustomBoard, _: CurrentUser) -> MonitoringCode:
    """ESP32 code made from the board: sensors, alarms, relays, MQTT, SMS and USB readings."""
    try:
        made = monitoring_firmware(board)
    except NotMonitorable as exc:
        raise AppError(status.HTTP_422_UNPROCESSABLE_CONTENT, "not_monitorable", str(exc)) from exc
    except (ExportError, ValueError) as exc:
        raise AppError(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "board_not_drawable", str(exc)
        ) from exc
    return MonitoringCode(files=made.files, libraries=made.libraries, notes=made.notes)


@router.post("/check", response_model=BoardCheck)
def check(db: DbSession, _: CurrentUser, board: CustomBoard) -> BoardCheck:
    """The board's checks, with the electrical checks of the library parts plugged into it: their
    supply and current on the rails, and their signal levels against the controller."""
    result = check_board(board)
    stand_in = equivalent_slug(board)
    wanted = {m.module for m in modules(board) if m.module}
    if stand_in is None or not wanted:
        return result
    facts = load_catalogue_facts(db, {stand_in, *wanted})
    extra = circuit_findings(board, facts)
    errors = any(f.severity == "error" for f in extra)
    findings = [*result.findings, *extra]
    return result.model_copy(
        update={
            "findings": findings,
            "ok": result.ok and not errors,
            "safety": safety_of(findings),
        }
    )


@router.post(
    "/kicad",
    response_class=Response,
    responses={200: {"content": {"application/zip": {}}}, 422: {"description": "Board errors"}},
)
def kicad(board: CustomBoard, db: DbSession, user: CurrentUser, draft: bool = False) -> Response:
    """The board as a KiCad project ZIP. Refused while the checks report errors, unless
    `draft` is set: then it comes with a DRAFT-ERRORS.txt listing them."""
    trials.allow_download(db, user, "kicad", "KiCad project")
    try:
        data = export_kicad(board, draft)
    except ExportError as exc:
        raise AppError(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "board_not_exportable", str(exc)
        ) from exc
    return Response(
        data,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="board-kicad.zip"'},
    )


@router.post("/route", response_model=RoutedView)
def route(board: CustomBoard, settings: AppSettings, _: CurrentUser) -> RoutedView:
    """Routes the board (about a minute; the same design is routed once) and returns its
    tracks, vias and ground plane, with KiCad's check of the result."""
    try:
        return routed_view(route_board(board, settings))
    except FabricationError as exc:
        raise AppError(status.HTTP_422_UNPROCESSABLE_CONTENT, "board_not_routed", str(exc)) from exc


@router.post(
    "/fabricate",
    response_class=Response,
    responses={200: {"content": {"application/zip": {}}}, 422: {"description": "Not possible"}},
)
def fabricate_board(
    board: CustomBoard, db: DbSession, settings: AppSettings, user: CurrentUser
) -> Response:
    """Routes the board and returns the factory files (Gerbers, drill, pick-and-place, BOM)
    with the routed KiCad project. Takes about a minute."""
    trials.allow_download(db, user, "fabrication", "Factory files")
    try:
        made = fabricate(board, settings)
    except FabricationError as exc:
        raise AppError(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "board_not_fabricated", str(exc)
        ) from exc
    return Response(
        made.zip,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="board-fabrication.zip"'},
    )


class BoardDesignRequest(BaseModel):
    # A description, the order form, or both. The order's choices are requirements, and its
    # size, layers, holes and temperature are applied to the board as given.
    prompt: str = Field(default="", max_length=2000)
    order: BoardOrder | None = None
    feedback: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _something_to_design(self) -> Self:
        if self.order is None and len(self.prompt.strip()) < 10:
            raise ValueError("describe the board in at least 10 characters, or fill in the order")
        return self


class FillRequest(BaseModel):
    description: str = Field(min_length=10, max_length=2000)


class BoardDesignOut(BaseModel):
    """A board the model composed from the block library, with what the checks say about it."""

    board: CustomBoard
    name: str
    description: str
    assumptions: list[str]
    catalogue_gaps: list[str]
    check: BoardCheck
    # Errors the checks still find. Empty when the board passed.
    errors: list[str]
    attempts: int


@router.post("/design", response_model=BoardDesignOut)
def design(
    db: DbSession,
    user: CurrentUser,
    settings: AppSettings,
    provider: Provider,
    data: BoardDesignRequest,
) -> BoardDesignOut:
    """Designs a board from a description, out of the reviewed blocks, and checks it."""
    llm = MeteredLLM(provider, db, settings, user.id, None)
    request, order = data.prompt.strip(), data.order
    if order is not None:
        request = order_brief(order) + (f"\n\nDescription:\n{request}" if request else "")
    try:
        made = design_board(
            llm, request, data.feedback, None if order is None else lambda b: apply_order(b, order)
        )
    except AIQuotaExceeded as error:
        raise AppError(status.HTTP_429_TOO_MANY_REQUESTS, error.code, error.message) from error
    except AIError as error:
        raise AppError(status.HTTP_502_BAD_GATEWAY, error.code, error.message) from error
    except BoardNotDesignable as error:
        raise AppError(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "board_not_designed", str(error)
        ) from error
    return BoardDesignOut(
        board=made.board,
        name=made.design.project_name,
        description=made.design.description,
        assumptions=made.design.assumptions,
        catalogue_gaps=made.design.catalogue_gaps,
        check=made.check,
        errors=made.errors,
        attempts=made.attempts,
    )


@router.post("/design/fill", response_model=FilledOrder)
def fill_design_order(
    db: DbSession,
    user: CurrentUser,
    settings: AppSettings,
    provider: Provider,
    data: FillRequest,
) -> FilledOrder:
    """Fills in the board order form from a description, for the person to check."""
    llm = MeteredLLM(provider, db, settings, user.id, None)
    try:
        return fill_order(llm, data.description)
    except AIQuotaExceeded as error:
        raise AppError(status.HTTP_429_TOO_MANY_REQUESTS, error.code, error.message) from error
    except AIError as error:
        raise AppError(status.HTTP_502_BAD_GATEWAY, error.code, error.message) from error


class ModuleRequest(BaseModel):
    board: CustomBoard
    # A part from the components library, by its catalogue slug.
    slug: str = Field(min_length=1, max_length=80)


class ModuleOut(BaseModel):
    """The board with a library part plugged in, and what could not be wired."""

    board: CustomBoard
    instance_id: str
    notes: list[str]


@router.post("/modules", response_model=ModuleOut)
def plug_in_module(db: DbSession, _: CurrentUser, data: ModuleRequest) -> ModuleOut:
    """Plugs a part from the components library into the board: a pin header on the PCB, its
    ground and supply on the board's rails, its signals on free controller pins."""
    stand_in = equivalent_slug(data.board)
    slugs = {data.slug, *(m.module for m in modules(data.board) if m.module)}
    if stand_in is not None:
        slugs.add(stand_in)
    facts = load_catalogue_facts(db, slugs)
    instance_id = next_instance_id(data.board)
    try:
        added = add_module(data.board, data.slug, instance_id, facts)
    except ModuleError as exc:
        raise AppError(status.HTTP_422_UNPROCESSABLE_CONTENT, "module_not_added", str(exc)) from exc
    return ModuleOut(board=added.board, instance_id=instance_id, notes=added.notes)


class ModuleRemoval(BaseModel):
    board: CustomBoard
    instance_id: str


@router.post("/modules/remove", response_model=CustomBoard)
def unplug_module(_: CurrentUser, data: ModuleRemoval) -> CustomBoard:
    """The board without one module: its header and its pins in every net."""
    if not any(m.instance_id == data.instance_id for m in modules(data.board)):
        raise AppError(status.HTTP_404_NOT_FOUND, "not_found", "That module isn't on the board.")
    return remove_module(data.board, data.instance_id)
