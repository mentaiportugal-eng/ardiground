"""The block library for custom boards, and the checks for a board's design."""

from typing import Annotated

from fastapi import APIRouter, Query, Response, status
from pydantic import BaseModel

from app.api.deps import AppSettings, CurrentUser
from app.core.errors import AppError
from app.custom_board.checks import BoardCheck, check_board
from app.custom_board.kicad import parts as kicad_parts
from app.custom_board.kicad.export import export_kicad
from app.custom_board.kicad.fabricate import FabricationError, fabricate, route_board
from app.custom_board.kicad.layout import BoardView, board_view
from app.custom_board.kicad.netlist import ExportError
from app.custom_board.kicad.routed import RoutedView, routed_view
from app.custom_board.library import BlockDef, library
from app.custom_board.starter import starter_board
from app.schemas.project_spec import CustomBoard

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


@router.get("/starter", response_model=CustomBoard)
def starter(_: CurrentUser) -> CustomBoard:
    """A working board to start a custom-board project from."""
    return starter_board()


@router.post("/layout", response_model=BoardView)
def layout(board: CustomBoard, _: CurrentUser) -> BoardView:
    """The board as the builder draws it: every part's place, pads and silkscreen."""
    try:
        return board_view(board)
    except (ExportError, ValueError) as exc:
        raise AppError(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "board_not_drawable", str(exc)
        ) from exc


@router.post("/check", response_model=BoardCheck)
def check(board: CustomBoard, _: CurrentUser) -> BoardCheck:
    return check_board(board)


@router.post(
    "/kicad",
    response_class=Response,
    responses={200: {"content": {"application/zip": {}}}, 422: {"description": "Board errors"}},
)
def kicad(board: CustomBoard, _: CurrentUser) -> Response:
    """The board as a KiCad project ZIP. Refused while the checks report errors."""
    try:
        data = export_kicad(board)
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
def fabricate_board(board: CustomBoard, settings: AppSettings, _: CurrentUser) -> Response:
    """Routes the board and returns the factory files (Gerbers, drill, pick-and-place, BOM)
    with the routed KiCad project. Takes about a minute."""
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
