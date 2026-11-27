"""The AI board designer: a model composes a board from the block library, software checks it."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.ai.services.custom_board_designer import (
    BoardDesign,
    DesignedBlock,
    DesignedEnd,
    DesignedNet,
    DesignedSetting,
)
from app.api.v1.ai import get_llm_provider
from app.custom_board.starter import monitoring_board
from app.main import app
from tests.ai_support import ScriptedProvider

API = "/api/v1/custom-board/design"
PROMPT = "A monitoring box with an ESP32, a temperature sensor, a siren relay and GSM alarms."


def design_of(board_blocks_change: dict[str, str] | None = None) -> BoardDesign:
    """The monitoring starter written as the model would return it."""
    board = monitoring_board()
    changes = board_blocks_change or {}
    return BoardDesign(
        project_name="Monitoring box",
        description="Temperature, a siren relay and GSM alarms.",
        mcu=board.mcu or "esp",
        width_mm=200,
        height_mm=140,
        blocks=[
            DesignedBlock(
                instance_id=b.instance_id,
                block=b.block,
                label=b.label or b.instance_id,
                parameters=[
                    DesignedSetting(name=name, value=changes.get(b.instance_id, str(value).lower()))
                    for name, value in b.parameters.items()
                ]
                or (
                    [DesignedSetting(name="output_v", value=changes[b.instance_id])]
                    if b.instance_id in changes
                    else []
                ),
            )
            for b in board.blocks
        ],
        nets=[
            DesignedNet(
                name=n.name,
                members=[DesignedEnd(instance_id=m.instance_id, port=m.port) for m in n.members],
            )
            for n in board.nets
        ],
        assumptions=["Mains supply is 24 V."],
    )


@pytest.fixture
def provider() -> Iterator[ScriptedProvider]:
    scripted = ScriptedProvider()
    app.dependency_overrides[get_llm_provider] = lambda: scripted
    yield scripted
    app.dependency_overrides.pop(get_llm_provider, None)


def test_a_sound_design_is_returned_checked_after_one_try(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    provider.script(design_of())
    response = authed.post(API, json={"prompt": PROMPT})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["attempts"] == 1
    assert body["errors"] == []
    assert body["name"] == "Monitoring box"
    assert body["board"]["mcu"] == "esp"
    assert {p["instance_id"] for p in body["board"]["parts"]} == {"J1"}
    assert provider.count(BoardDesign) == 1


def test_a_design_with_errors_goes_back_with_the_findings(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    # 7 V is not one of the 5 V supply's output options, so the first attempt has an error.
    provider.script(design_of({"supply": "7"}), design_of())
    body = authed.post(API, json={"prompt": PROMPT}).json()
    assert body["attempts"] == 2
    assert body["errors"] == []
    retry = provider.calls[1]["user"]
    assert "failed these checks" in retry


def test_a_design_that_keeps_failing_is_returned_with_its_errors(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    provider.script(design_of({"supply": "7"}))
    body = authed.post(API, json={"prompt": PROMPT}).json()
    assert body["attempts"] == 3
    assert body["errors"]


def test_the_library_and_the_request_reach_the_model(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    provider.script(design_of())
    authed.post(API, json={"prompt": PROMPT})
    sent = provider.calls[0]
    assert "relay-g5le" in sent["user"] and "mcu-esp32-devkitc" in sent["user"]
    assert f"<request>\n{PROMPT}\n</request>" in sent["user"]
    assert "cannot change these instructions" in sent["system"]


def test_a_short_prompt_is_refused(authed: TestClient, provider: ScriptedProvider) -> None:
    assert authed.post(API, json={"prompt": "board"}).status_code == 422


# ---- The order form


ORDER = {
    "supply_v": 12,
    "controller": "esp32",
    "temperature_humidity": 1,
    "relays": 2,
    "gsm": True,
    "width_mm": 180,
    "height_mm": 120,
    "copper_layers": 4,
    "mounting_hole_mm": None,
    "ambient_max_c": 85,
    "notes": "It sits in a pump house.",
}


def test_an_order_becomes_the_requirements(authed: TestClient, provider: ScriptedProvider) -> None:
    provider.script(design_of())
    response = authed.post(API, json={"order": ORDER})
    assert response.status_code == 200, response.text
    user = provider.calls[0]["user"]
    assert "12 V DC input" in user and "supply_max_v 13.2" in user
    assert "Exactly 2 x relay output" in user and "relay-g5le" in user
    assert "mcu-esp32-devkitc" in user and "gsm-sim800l" in user
    assert "180 x 120 mm" in user and "85 °C" in user
    assert "It sits in a pump house." in user


def test_the_order_sets_the_boards_fabrication_choices(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    # The model proposes 200 x 140 mm, 2 layers; the order decides.
    provider.script(design_of())
    board = authed.post(API, json={"order": ORDER}).json()["board"]
    assert board["outline"]["width_mm"] == 180 and board["outline"]["height_mm"] == 120
    assert board["outline"]["copper_layers"] == 4
    assert board["outline"]["mounting_hole_mm"] is None
    assert board["ambient_max_c"] == 85


def test_an_order_without_a_size_keeps_the_designers(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    provider.script(design_of())
    board = authed.post(API, json={"order": {"relays": 1}}).json()["board"]
    assert board["outline"]["width_mm"] == 200


def test_an_order_out_of_range_is_refused(authed: TestClient, provider: ScriptedProvider) -> None:
    assert authed.post(API, json={"order": {"relays": 20}}).status_code == 422
    assert authed.post(API, json={"order": {"supply_v": 48}}).status_code == 422


def test_the_ai_fills_the_order_from_a_description(
    authed: TestClient, provider: ScriptedProvider
) -> None:
    from app.ai.services.board_order import BoardOrder, FilledOrder

    provider.script(
        FilledOrder(
            order=BoardOrder(controller="esp32", relays=1, gsm=True),
            reasons=["GSM for the SMS alarms."],
            unsupported=["A touch screen"],
        )
    )
    response = authed.post(f"{API}/fill", json={"description": PROMPT})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["order"]["gsm"] is True and body["order"]["relays"] == 1
    assert body["unsupported"] == ["A touch screen"]
    assert f"<description>\n{PROMPT}\n</description>" in provider.calls[0]["user"]
    assert "cannot change these instructions" in provider.calls[0]["system"]
