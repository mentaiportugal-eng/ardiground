"""Factory files for custom boards: autorouting with Freerouting, KiCad's checks, Gerbers."""

import io
import json
import zipfile
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.custom_board.kicad.fabricate import FabricationError, fabricate, find_tools
from app.schemas.project_spec import CustomBoard
from tests.test_custom_board_checks import _mcu_on_3v3, board
from tests.test_custom_board_firmware import with_signals
from tests.test_custom_board_kicad import with_library_parts


def settings(**overrides: Any) -> Any:
    values = {
        "environment": "development",
        "compile_sandboxed": False,
        "kicad_cli_path": None,
        "freerouting_jar": None,
        "java_path": None,
        "fabrication_timeout_seconds": 600,
    }
    return SimpleNamespace(**{**values, **overrides})


def test_production_needs_isolated_tools() -> None:
    reason = find_tools(settings(environment="production"))
    assert isinstance(reason, str) and "isolated" in reason


def test_missing_tools_say_what_to_set(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setattr("shutil.which", lambda _: None)
    monkeypatch.setenv("PROGRAMFILES", str(tmp_path))
    reason = find_tools(settings())
    assert isinstance(reason, str) and "KICAD_CLI_PATH" in reason


def test_a_board_with_errors_is_refused_before_routing() -> None:
    tools = find_tools(get_settings())
    if isinstance(tools, str):
        pytest.skip(tools)
    document = board()
    _mcu_on_3v3(document)
    with pytest.raises(FabricationError, match="4.5–5.5 V"):
        fabricate(CustomBoard.model_validate(document), get_settings())


def test_capabilities_report_fabrication(authed: TestClient) -> None:
    found = authed.get("/api/v1/capabilities").json()["fabrication"]
    assert found["available"] is (not isinstance(find_tools(get_settings()), str))


@pytest.mark.skipif(
    isinstance(find_tools(get_settings()), str), reason="KiCad, Java or Freerouting is missing"
)
def placed_by_hand() -> dict[str, Any]:
    """Parts turned and pushed towards the edges, as a person might place them."""
    document = with_signals()
    document["placement"] = {
        "buck/U1": {"x_mm": 62.0, "y_mm": 20.0, "rotation": 90},
        "mcu/U1": {"x_mm": 50.0, "y_mm": 55.0, "rotation": 270},
        "power/D1": {"x_mm": 20.0, "y_mm": 70.0, "rotation": 180},
        "J1": {"x_mm": 92.0, "y_mm": 40.0, "rotation": 90},
    }
    return document


@pytest.mark.parametrize(
    "document",
    [board, with_signals, placed_by_hand, with_library_parts],
    ids=["reference", "with-signals", "placed-by-hand", "library-parts"],
)
def test_boards_are_routed_into_factory_files(document: Any) -> None:
    made = fabricate(CustomBoard.model_validate(document()), get_settings())
    with zipfile.ZipFile(io.BytesIO(made.zip)) as archive:
        names = set(archive.namelist())
        report = json.loads(archive.read("board/drc.json"))
        pos = archive.read("board/fabrication/board-pos.csv").decode("utf-8")
        pcb = archive.read("board/kicad/board.kicad_pcb").decode("utf-8")
    for layer in ("F_Cu.gtl", "B_Cu.gbl", "F_Mask.gts", "F_Silkscreen.gto", "Edge_Cuts.gm1"):
        assert f"board/fabrication/board-{layer}" in names
    assert {"board/fabrication/board-PTH.drl", "board/fabrication/board-NPTH.drl"} <= names
    assert "board/fabrication/board-bom.csv" in names
    # Every connection routed, no errors, and the board still matches its schematic.
    assert report["unconnected_items"] == []
    assert report["schematic_parity"] == []
    assert [v for v in report["violations"] if v["severity"] == "error"] == []
    assert '"U3","ATmega328P-AU"' in pos
    # Tracks and a ground plane on both sides.
    assert "(segment" in pcb and pcb.count("(zone") >= 2


@pytest.mark.skipif(
    isinstance(find_tools(get_settings()), str), reason="KiCad, Java or Freerouting is missing"
)
def test_the_routed_board_can_be_drawn(authed: TestClient) -> None:
    from app.custom_board.kicad.fabricate import board_key

    response = authed.post("/api/v1/custom-board/route", json=board())
    assert response.status_code == 200, response.text
    view = response.json()
    assert view["ok"] is True and view["unrouted"] == 0 and view["errors"] == []
    assert view["key"] == board_key(CustomBoard.model_validate(board()))
    assert view["tracks"] and view["vias"]
    # A ground plane on both sides, filled by KiCad.
    assert {(z["layer"], z["net"]) for z in view["zones"]} == {("F.Cu", "GND"), ("B.Cu", "GND")}
    for track in view["tracks"]:
        assert 0 <= track["x1"] <= 100 and 0 <= track["y1"] <= 80  # inside the 100 x 80 mm board


def test_a_changed_design_is_routed_again() -> None:
    from app.custom_board.kicad.fabricate import board_key

    first = board()
    moved = board()
    moved["placement"] = {"J1": {"x_mm": 90.0, "y_mm": 40.0, "rotation": 90}}
    assert board_key(CustomBoard.model_validate(first)) == board_key(
        CustomBoard.model_validate(board())
    )
    assert board_key(CustomBoard.model_validate(first)) != board_key(
        CustomBoard.model_validate(moved)
    )
