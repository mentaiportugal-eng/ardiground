"""The block library for custom boards, and the checks for a board's design."""

from fastapi import APIRouter, Response, status

from app.api.deps import AppSettings, CurrentUser
from app.core.errors import AppError
from app.custom_board.checks import BoardCheck, check_board
from app.custom_board.kicad.export import export_kicad
from app.custom_board.kicad.fabricate import FabricationError, fabricate
from app.custom_board.kicad.layout import BoardView, board_view
from app.custom_board.kicad.netlist import ExportError
from app.custom_board.library import BlockDef, library
from app.custom_board.starter import starter_board
from app.schemas.project_spec import CustomBoard

router = APIRouter(prefix="/custom-board", tags=["custom-board"])


@router.get("/blocks", response_model=list[BlockDef])
def blocks(_: CurrentUser) -> list[BlockDef]:
    """Every block, with its parts, ports, settings and the sources they come from."""
    return list(library().values())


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
