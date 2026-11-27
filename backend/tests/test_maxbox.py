"""MAXBOX, the board built from Afrizona's MAXBOX documentation (AFRZ/MAXDT003-2025 v1.3)."""

from app.custom_board.checks import check_board
from app.custom_board.kicad.layout import board_view
from app.custom_board.monitor_firmware import monitoring_firmware
from app.custom_board.starter import STARTERS, maxbox_board


def test_maxbox_is_a_starter() -> None:
    assert STARTERS["maxbox"] is maxbox_board


def test_maxbox_has_what_the_documentation_lists() -> None:
    blocks = [b.block for b in maxbox_board().blocks]
    assert blocks.count("relay-g5le") == 5  # four outputs and a fan
    assert blocks.count("input-hcsr04") == 2
    assert blocks.count("input-sct013") == 2
    assert blocks.count("indicator-led") == 3
    assert blocks.count("input-contact") == 9  # eight customizable inputs and the flood input
    for needed in (
        "mcu-esp32-devkitc",
        "expander-mcp23017",
        "gsm-sim800l",
        "ethernet-enc28j60",
        "input-dht22",
        "input-mq2",
        "battery-backup-12v",
    ):
        assert needed in blocks


def test_maxbox_passes_the_board_checks() -> None:
    result = check_board(maxbox_board())
    errors = [f.message for f in result.findings if f.severity == "error"]
    assert errors == []


def test_the_expander_pins_are_each_used_once() -> None:
    nets = maxbox_board().nets
    used = [
        end.port
        for net in nets
        for end in net.members
        if end.instance_id == "expander" and end.port.startswith("GP")
    ]
    assert len(used) == len(set(used)) == 16


def test_maxbox_gets_monitoring_code() -> None:
    made = monitoring_firmware(maxbox_board())
    assert {f.path for f in made.files} >= {"main.ino", "ardiground_pins.h", "config.h"}
    names = {lib.name for lib in made.libraries}
    assert {"PubSubClient", "TinyGSM", "EthernetENC"} <= names


def test_every_part_is_placed_on_the_board() -> None:
    view = board_view(maxbox_board())
    off = [p.ref for p in view.parts if not (0 <= p.x <= view.width and 0 <= p.y <= view.height)]
    assert off == []
