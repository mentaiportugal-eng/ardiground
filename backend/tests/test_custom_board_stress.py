"""What fails first: parts against their datasheet maximums and ECSS-Q-ST-30-11C derating."""

import pytest

from app.custom_board.checks import BoardCheck
from app.custom_board.stress import rated_voltage
from tests.test_custom_board_checks import Board, board, end, net, run


def stress(result: BoardCheck, part: str, kind: str):  # noqa: ANN201
    return next(s for s in result.stresses if s.part == part and s.kind == kind)


def with_capacitor(value: str) -> Board:
    """A ceramic capacitor from KiCad's library across the protected 24 V rail."""
    document = board()
    document["parts"].append(
        {
            "instance_id": "C9",
            "symbol": "Device:C",
            "footprint": "Capacitor_SMD:C_1206_3216Metric",
            "value": value,
        }
    )
    net(document, "+24V").append(end("C9", "1"))
    net(document, "GND").append(end("C9", "2"))
    return document


def test_the_rated_voltage_is_read_from_the_value() -> None:
    assert rated_voltage("22µF 25V X7R") == 25
    assert rated_voltage("100nF 6.3 V") == 6.3
    assert rated_voltage("1µF X7R") is None


def test_every_stress_cites_the_standard_and_the_datasheet() -> None:
    result = run(board())
    assert result.ok
    assert result.stresses
    for s in result.stresses:
        assert s.rule.startswith("ECSS-Q-ST-30-11C Rev 1, ")
        assert s.source
    # The most loaded first, after anything to confirm.
    passed = [s.load for s in result.stresses if s.status == "pass"]
    assert passed == sorted(passed, reverse=True)


def test_the_regulator_says_how_much_current_keeps_it_cool() -> None:
    # TLV755P: 231.1 °C/W, (5 - 3.3) V across it, derated to 110 °C (150 °C less 40).
    junction = stress(run(board()), "ldo U1", "linear_junction")
    assert junction.status == "unknown"  # the header's load isn't known
    assert junction.derated_limit == 110
    assert "127 mA" in junction.message
    hot = board()
    hot["ambient_max_c"] = 85
    assert "64 mA" in stress(run(hot), "ldo U1", "linear_junction").message


def test_supply_voltages_against_the_maximums() -> None:
    result = run(board())
    # 28.8 V on the buck converter's 70 V input: 46 % of the derated 63 V.
    buck = stress(result, "buck U1", "input_voltage")
    assert buck.status == "pass" and buck.derated_limit == pytest.approx(63)
    assert buck.load == pytest.approx(28.8 / 63, abs=1e-3)
    # The polarity diode sees the whole supply when it's connected backwards.
    assert stress(result, "power D1", "reverse_voltage").value == 28.8
    assert stress(result, "power D2", "standoff_voltage").limit == 33
    assert stress(result, "Controller U1", "input_voltage").status == "pass"


def test_a_capacitor_rated_too_low_fails_and_one_near_its_rating_warns() -> None:
    broken = run(with_capacitor("100nF 25V X7R"))
    assert not broken.ok
    assert "overstressed" in {f.code for f in broken.findings if f.severity == "error"}
    near = run(with_capacitor("100nF 35V X7R"))  # 28.8 V is above 60 % of 35 V
    assert near.ok
    assert stress(near, "C9", "capacitor_voltage").status == "warning"
    assert "derating" in {f.code for f in near.findings if f.severity == "warning"}
    roomy = run(with_capacitor("100nF 100V X7R"))
    assert stress(roomy, "C9", "capacitor_voltage").status == "pass"


def test_unknowns_are_never_passed() -> None:
    result = run(board())
    # No rating in the value: says what to choose.
    vcc = stress(result, "ldo C1", "capacitor_voltage")
    assert vcc.status == "unknown" and "8.33 V or more" in vcc.message
    # The bootstrap capacitor's voltage comes from the datasheet's limit.
    assert stress(result, "buck C4", "capacitor_voltage").value == 5.5
    # Above 85 °C the standard lowers the ceramic ratio further: nothing is passed.
    hot = board()
    hot["ambient_max_c"] = 100
    assert all(s.status != "pass" for s in run(hot).stresses if s.kind == "capacitor_voltage")
