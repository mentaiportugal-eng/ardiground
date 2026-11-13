"""The block library and the checks for custom boards (docs/CUSTOM_BOARDS.md, milestone 3)."""

import copy
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.custom_board.checks import BoardCheck, check_board
from app.custom_board.library import library
from app.schemas.project_spec import CustomBoard

Board = dict[str, Any]


def end(instance_id: str, port: str) -> dict[str, str]:
    return {"instance_id": instance_id, "port": port}


def board() -> Board:
    """24 V in, protected, a buck converter to 5 V for the ATmega328P, and 3.3 V out on a header."""
    return {
        "mcu": "mcu",
        "blocks": [
            {"instance_id": "power", "block": "power-input-24v"},
            {"instance_id": "buck", "block": "buck-lmr36510", "parameters": {"output_v": 5.0}},
            {"instance_id": "ldo", "block": "ldo-tlv75533"},
            {"instance_id": "mcu", "block": "mcu-atmega328p", "label": "Controller"},
        ],
        "parts": [
            {
                "instance_id": "J1",
                "symbol": "Connector:Screw_Terminal_01x02",
                "footprint": "TerminalBlock:TerminalBlock_bornier-2_P5.08mm",
                "value": "24 V in",
            },
            {
                "instance_id": "J2",
                "symbol": "Connector_Generic:Conn_01x02",
                "footprint": "Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical",
                "value": "3.3 V out",
            },
        ],
        "nets": [
            {"name": "VIN", "members": [end("J1", "1"), end("power", "VIN")]},
            {"name": "+24V", "members": [end("power", "VOUT"), end("buck", "VIN")]},
            {"name": "+5V", "members": [end("buck", "VOUT"), end("ldo", "VIN"), end("mcu", "VCC")]},
            {"name": "+3V3", "members": [end("ldo", "VOUT"), end("J2", "1")]},
            {
                "name": "GND",
                "members": [
                    end("J1", "2"),
                    end("J2", "2"),
                    end("power", "GND"),
                    end("buck", "GND"),
                    end("ldo", "GND"),
                    end("mcu", "GND"),
                ],
            },
        ],
    }


def run(document: Board) -> BoardCheck:
    return check_board(CustomBoard.model_validate(document))


def codes(result: BoardCheck, severity: str = "error") -> set[str]:
    return {f.code for f in result.findings if f.severity == severity}


def net(document: Board, name: str) -> list[dict[str, str]]:
    found: list[dict[str, str]] = next(n for n in document["nets"] if n["name"] == name)["members"]
    return found


# ---- The library


def test_every_block_loads_and_cites_its_sources() -> None:
    blocks = library()
    assert set(blocks) == {
        "power-input-24v",
        "buck-lmr36510",
        "ldo-tlv75533",
        "mcu-atmega328p",
        "mcu-esp32-devkitc",
        "relay-g5le",
        "input-dht22",
        "input-hcsr04",
        "input-contact",
        "input-mq2",
        "input-sct013",
        "indicator-led",
        "expander-mcp23017",
        "i2c-header",
        "buck-lmr36520",
        "gsm-sim800l",
        "ethernet-enc28j60",
        "battery-backup-12v",
    }
    for block in blocks.values():
        assert all(str(s.url).startswith("https://") for s in block.sources)
        assert all(part.cite.where for part in block.parts)
    assert blocks["mcu-atmega328p"].mcu is not None


def test_a_setting_selects_the_parts_from_the_source_table() -> None:
    buck = library()["buck-lmr36510"]
    five = {p.ref: p.value for p in buck.parts_for({"output_v": 5.0})}
    three = {p.ref: p.value for p in buck.parts_for({"output_v": 3.3})}
    assert five["R2"] == "24.9k 1%" and three["R2"] == "43.2k 1%"
    assert "C7" not in five and "C7" in three


# ---- A correct board


def test_a_correct_board_has_no_errors() -> None:
    result = run(board())
    assert result.ok, [f.message for f in result.findings if f.severity == "error"]
    rails = {r.net: r for r in result.rails}
    assert (rails["+5V"].voltage_min, rails["+5V"].voltage_max) == (5.0, 5.0)
    # The protected rail is the supply less the diode's 0.79 V at most.
    assert rails["+24V"].voltage_min == pytest.approx(20.4 - 0.79)
    assert rails["+24V"].voltage_max == 28.8
    # The header passes 3.3 V on to whatever is plugged in, whose current isn't known.
    assert rails["+3V3"].status == "unknown"
    assert any("J2" in item for item in rails["+3V3"].unquantified)
    # The MCU's 200 mA worst case is known; the regulator's ground current isn't.
    assert rails["+5V"].demand_a == pytest.approx(0.2)
    assert rails["+5V"].status == "unknown"
    # A buck converter's input current depends on its efficiency, given only as curves.
    assert rails["+24V"].status == "unknown"
    assert any("efficiency" in item for item in rails["+24V"].unquantified)


def test_parts_left_to_choose_are_reported_not_passed() -> None:
    result = run(board())
    choices = [f.message for f in result.findings if f.code == "choose_part"]
    assert any("L1" in m and "2.4 A" in m for m in choices)
    assert any("Y1" in m and "16 MHz" in m for m in choices)
    assert all(f.severity == "unknown" for f in result.findings if f.code == "choose_part")


# ---- Wrong boards fail for the right reason


def _change(change: Callable[[Board], None]) -> Board:
    document = copy.deepcopy(board())
    change(document)
    return document


def _mcu_on_3v3(b: Board) -> None:
    net(b, "+5V").remove(end("mcu", "VCC"))
    net(b, "+3V3").append(end("mcu", "VCC"))


def _six_mcus(b: Board) -> None:
    for i in range(5):
        b["blocks"].append({"instance_id": f"m{i}", "block": "mcu-atmega328p"})
        net(b, "+5V").append(end(f"m{i}", "VCC"))
        net(b, "GND").append(end(f"m{i}", "GND"))


def _drop_net(b: Board, name: str) -> None:
    b["nets"] = [n for n in b["nets"] if n["name"] != name]


def _buck_from_3v3(b: Board) -> None:
    _drop_net(b, "+24V")
    net(b, "+3V3").append(end("buck", "VIN"))


def _two_bucks(b: Board) -> None:
    b["blocks"].append({"instance_id": "buck2", "block": "buck-lmr36510"})
    net(b, "+24V").append(end("buck2", "VIN"))
    net(b, "+5V").append(end("buck2", "VOUT"))
    net(b, "GND").append(end("buck2", "GND"))


def _ldo_to_ground(b: Board) -> None:
    _drop_net(b, "+3V3")
    net(b, "GND").append(end("ldo", "VOUT"))


def _unfed_buck(b: Board) -> None:
    _drop_net(b, "+24V")
    b["nets"].append({"name": "FLOAT", "members": [end("buck", "VIN"), end("J2", "3")]})


@pytest.mark.parametrize(
    ("change", "code", "words"),
    [
        (_mcu_on_3v3, "voltage_low", "4.5–5.5 V"),
        (_six_mcus, "rail_current", "1.2 A or more"),
        (_buck_from_3v3, "voltage_low", "4.2–65 V"),
        (_buck_from_3v3, "below_output", "5 V output"),
        (_two_bucks, "outputs_joined", "two supplies"),
        (_unfed_buck, "no_supply", "Nothing supplies"),
        (_ldo_to_ground, "ground_short", "short circuit"),
        (lambda b: net(b, "GND").remove(end("mcu", "GND")), "not_connected", "must be connected"),
        (
            lambda b: b["blocks"][0].setdefault("parameters", {}).update(supply_max_v=40),
            "bad_parameter",
            "33",
        ),
        (lambda b: b["blocks"][1]["parameters"].update(output_v=12.0), "bad_parameter", "5, 3.3"),
        (lambda b: b["blocks"][1]["parameters"].update(speed=1.0), "bad_parameter", "speed"),
        (lambda b: b["blocks"][2].update(block="ldo-nope"), "unknown_block", "ldo-nope"),
        (lambda b: net(b, "+3V3").append(end("mcu", "PB9")), "unknown_port", "PB9"),
        (lambda b: b.update(mcu="buck"), "not_an_mcu", "microcontroller"),
    ],
)
def test_wrong_boards_fail_with_the_reason(
    change: Callable[[Board], None], code: str, words: str
) -> None:
    result = run(_change(change))
    assert not result.ok
    matching = [f.message for f in result.findings if f.code == code and f.severity == "error"]
    assert matching, [f.message for f in result.findings if f.severity == "error"]
    assert any(words in m for m in matching), matching


def test_a_low_supply_carries_through_the_diode() -> None:
    """A 5 V supply loses up to 0.79 V in the diode, which the buck converter still accepts,
    but it can't make 5 V from it."""
    result = run(
        _change(
            lambda b: (
                b["blocks"][0]
                .setdefault("parameters", {})
                .update(supply_min_v=5.0, supply_max_v=5.0)
            )
        )
    )
    assert "below_output" in codes(result)


# ---- The API


def test_the_api_lists_blocks_and_checks_boards(authed: TestClient) -> None:
    blocks = authed.get("/api/v1/custom-board/blocks")
    assert blocks.status_code == 200, blocks.text
    assert {b["slug"] for b in blocks.json()} == set(library())
    checked = authed.post("/api/v1/custom-board/check", json=board())
    assert checked.status_code == 200, checked.text
    assert checked.json()["ok"] is True
    broken = authed.post("/api/v1/custom-board/check", json=_change(_mcu_on_3v3))
    assert broken.json()["ok"] is False


def test_the_api_needs_a_signed_in_person(client: TestClient) -> None:
    assert client.get("/api/v1/custom-board/blocks").status_code == 401


def test_the_starter_board_has_no_errors_and_exports(authed: TestClient) -> None:
    starter = authed.get("/api/v1/custom-board/starter")
    assert starter.status_code == 200, starter.text
    assert run(starter.json()).ok
    exported = authed.post("/api/v1/custom-board/kicad", json=starter.json())
    assert exported.status_code == 200, exported.text


def test_library_parts_are_reported_as_unchecked() -> None:
    document = board()
    document["parts"].append(
        {
            "instance_id": "R7",
            "symbol": "Device:R",
            "footprint": "Resistor_SMD:R_0603_1608Metric",
            "value": "1k",
        }
    )
    result = run(document)
    found = [f for f in result.findings if f.code == "unchecked_parts"]
    assert len(found) == 1 and found[0].severity == "unknown"
    assert "R7" in found[0].message and "J1" not in found[0].message
