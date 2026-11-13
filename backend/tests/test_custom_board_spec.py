"""A custom board (docs/CUSTOM_BOARDS.md) is stored in the spec, saved through the API and
carried by `.ardg` files unchanged."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.schemas.project_spec import ProjectSpec

API = "/api/v1/projects"


def custom_board() -> dict[str, Any]:
    """A 24 V ATmega328P board with a screw terminal for power. Block names are placeholders
    until the block library exists; the spec only records choices."""
    return {
        "outline": {"width_mm": 80, "height_mm": 60},
        "mcu": "mcu",
        "blocks": [
            {"instance_id": "power", "block": "power-input-24v"},
            {"instance_id": "buck", "block": "buck-5v", "parameters": {"output_v": 5.0}},
            {"instance_id": "mcu", "block": "mcu-atmega328p", "label": "Controller"},
        ],
        "parts": [
            {
                "instance_id": "J1",
                "symbol": "Connector:Screw_Terminal_01x02",
                "footprint": (
                    "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2_1x02_P5.00mm_Horizontal"
                ),
                "value": "24 V in",
            }
        ],
        "nets": [
            {
                "name": "VIN",
                "members": [
                    {"instance_id": "J1", "port": "1"},
                    {"instance_id": "power", "port": "VIN"},
                ],
            },
            {
                "name": "+24V",
                "members": [
                    {"instance_id": "power", "port": "VOUT"},
                    {"instance_id": "buck", "port": "VIN"},
                ],
            },
            {
                "name": "+5V",
                "members": [
                    {"instance_id": "buck", "port": "VOUT"},
                    {"instance_id": "mcu", "port": "VCC"},
                ],
            },
            {
                "name": "GND",
                "members": [
                    {"instance_id": "J1", "port": "2"},
                    {"instance_id": "power", "port": "GND"},
                    {"instance_id": "buck", "port": "GND"},
                    {"instance_id": "mcu", "port": "GND"},
                ],
            },
        ],
    }


def test_a_custom_board_is_valid_on_its_own() -> None:
    spec = ProjectSpec.model_validate({"custom_board": custom_board()})
    assert spec.custom_board is not None
    assert [b.instance_id for b in spec.custom_board.blocks] == ["power", "buck", "mcu"]
    assert spec.custom_board.outline.copper_layers == 2


def test_projects_without_one_are_unchanged() -> None:
    assert ProjectSpec().custom_board is None
    assert "custom_board" in ProjectSpec().model_dump()


def _broken(change: Any) -> dict[str, Any]:
    board = custom_board()
    change(board)
    return board


@pytest.mark.parametrize(
    "board",
    [
        # The same instance_id twice.
        _broken(lambda b: b["parts"].append({**b["parts"][0]})),
        # A part named like the reserved main board.
        _broken(lambda b: b["blocks"].append({"instance_id": "board", "block": "x"})),
        # The microcontroller must be a block.
        _broken(lambda b: b.update(mcu="J1")),
        _broken(lambda b: b.update(mcu="missing")),
        # Net names are unique, members exist and each end is on one net only.
        _broken(lambda b: b["nets"].append({**b["nets"][0]})),
        _broken(lambda b: b["nets"][0]["members"].append({"instance_id": "nope", "port": "1"})),
        _broken(lambda b: b["nets"][1]["members"].append({"instance_id": "J1", "port": "1"})),
        # A net joins at least two ends.
        _broken(
            lambda b: b["nets"].append(
                {"name": "LONE", "members": [{"instance_id": "mcu", "port": "PB5"}]}
            )
        ),
        # KiCad identifiers are "Library:Name".
        _broken(lambda b: b["parts"][0].update(symbol="Screw_Terminal")),
        _broken(lambda b: b["parts"][0].update(footprint="../../evil:x")),
        _broken(lambda b: b["nets"][0].update(name="has space")),
        _broken(lambda b: b["blocks"][1]["parameters"].update({"Bad-Name": 1})),
        _broken(lambda b: b["outline"].update(corner_radius_mm=40)),
        _broken(lambda b: b["outline"].update(copper_layers=3)),
    ],
)
def test_inconsistent_boards_are_refused(board: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        ProjectSpec.model_validate({"custom_board": board})


@pytest.mark.parametrize(
    "extra",
    [
        {"board": {"slug": "arduino-uno-r3"}},
        {"components": [{"instance_id": "led", "slug": "led-5mm-red"}]},
    ],
)
def test_a_custom_board_is_not_mixed_with_dev_board_wiring(extra: dict[str, Any]) -> None:
    with pytest.raises(ValidationError, match="custom board"):
        ProjectSpec.model_validate({"custom_board": custom_board(), **extra})


def _saved(client: TestClient) -> dict[str, Any]:
    created = client.post(API, json={"name": "24 V controller"})
    assert created.status_code == 201, created.text
    project = created.json()
    spec = {**project["spec"], "custom_board": custom_board()}
    saved = client.patch(
        f"{API}/{project['id']}", json={"expected_revision": project["revision"], "spec": spec}
    )
    assert saved.status_code == 200, saved.text
    return saved.json()


def test_the_api_saves_and_returns_it(authed: TestClient) -> None:
    project = _saved(authed)
    fetched = authed.get(f"{API}/{project['id']}").json()
    expected = ProjectSpec.model_validate({"custom_board": custom_board()}).custom_board
    assert expected is not None
    assert fetched["spec"]["custom_board"] == expected.model_dump(mode="json")


def test_a_project_file_carries_it(authed: TestClient) -> None:
    project = _saved(authed)
    data = authed.get(f"{API}/{project['id']}/file")
    assert data.status_code == 200, data.text
    authed.patch(
        f"{API}/{project['id']}", json={"expected_revision": project["revision"], "name": "Renamed"}
    )
    opened = authed.post(
        f"{API}/open-file",
        files={"file": ("board.ardg", data.content, "application/vnd.ardiground.project+zip")},
    )
    assert opened.status_code == 201, opened.text
    copy = opened.json()
    assert copy["id"] != project["id"]
    assert copy["spec"]["custom_board"] == project["spec"]["custom_board"]
