"""A board with check errors downloads as a draft listing them, never as a clean export."""

import io
import zipfile

import pytest

from app.custom_board.kicad.export import export_kicad
from app.custom_board.kicad.netlist import ExportError
from app.custom_board.starter import maxbox_board


def _names(data: bytes) -> list[str]:
    return zipfile.ZipFile(io.BytesIO(data)).namelist()


def _too_little_supply():
    board = maxbox_board()
    board.blocks[0].parameters = {"supply_min_v": 5.0, "supply_max_v": 6.0}
    return board


def test_clean_board_has_no_draft_note() -> None:
    assert not any(n.endswith("DRAFT-ERRORS.txt") for n in _names(export_kicad(maxbox_board())))


def test_board_with_errors_is_refused_unless_draft() -> None:
    board = _too_little_supply()
    with pytest.raises(ExportError):
        export_kicad(board)
    data = export_kicad(board, draft=True)
    note = zipfile.ZipFile(io.BytesIO(data)).read("board/DRAFT-ERRORS.txt").decode()
    assert note.startswith("DRAFT")
    assert any(n.endswith(".kicad_pcb") for n in _names(data))
