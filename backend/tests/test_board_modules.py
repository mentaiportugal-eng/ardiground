"""Parts from the components library on an industrial board, and testing the board with them."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.custom_board.checks import check_board
from app.custom_board.firmware import pin_assignments
from app.custom_board.modules import (
    add_module,
    equivalent_slug,
    next_instance_id,
    remove_module,
    virtual_connections,
    virtual_spec,
)
from app.custom_board.starter import monitoring_board, starter_board
from app.project.services.project_consistency_validator import validate_project
from app.schemas.project_spec import ProjectSpec
from app.services.hardware.compatibility import PartFacts, load_catalogue_facts

SONAR = "hc-sr04"
BUTTON = "omron-b3f-1000"
BUZZER = "tdk-ps1240-buzzer"
API = "/api/v1/custom-board"


@pytest.fixture
def facts(db: Session) -> dict[str, PartFacts]:
    return load_catalogue_facts(db)


def plug(board, slug, facts):  # type: ignore[no-untyped-def]
    return add_module(board, slug, next_instance_id(board), facts)


def net(board, name):  # type: ignore[no-untyped-def]
    return next(n for n in board.nets if n.name == name)


def test_a_controller_stands_in_for_a_development_board() -> None:
    assert equivalent_slug(starter_board()) == "arduino-uno-r3"
    assert equivalent_slug(monitoring_board()) == "esp32-devkitc-v4-wroom-32e"


def test_a_sensor_gets_a_header_its_rails_and_its_own_controller_pins(
    facts: dict[str, PartFacts],
) -> None:
    added = plug(starter_board(), SONAR, facts)
    assert added.notes == []
    board = added.board
    header = next(p for p in board.parts if p.module == SONAR)
    assert header.module_pins == ["Vcc", "Trig", "Echo", "GND"]
    assert header.symbol == "Connector_Generic:Conn_01x04"
    members = lambda name: {(m.instance_id, m.port) for m in net(board, name).members}  # noqa: E731
    assert (header.instance_id, "1") in members("+5V")
    assert (header.instance_id, "4") in members("GND")
    trig = net(board, "SONAR_TRIG")
    assert (header.instance_id, "2") in {(m.instance_id, m.port) for m in trig.members}
    assert any(m.instance_id == "mcu" for m in trig.members)
    assert not [f for f in check_board(board).findings if f.severity == "error"]


def test_each_module_gets_pins_of_its_own(facts: dict[str, PartFacts]) -> None:
    board = plug(starter_board(), SONAR, facts).board
    board = plug(board, BUTTON, facts).board
    board = plug(board, BUZZER, facts).board
    ports = [
        (m.instance_id, m.port)
        for n in board.nets
        for m in n.members
        if m.instance_id == board.mcu and m.port.startswith(("P", "A"))
    ]
    assert len(ports) == len(set(ports))
    assert not [f for f in check_board(board).findings if f.severity == "error"]


def test_the_firmware_sees_the_module_and_its_pin(facts: dict[str, PartFacts]) -> None:
    board = plug(starter_board(), SONAR, facts).board
    by_signal = {a.signal: a for a in pin_assignments(board)}
    trig = by_signal["SONAR_TRIG_PIN"]
    assert (trig.instance_id, trig.part_pin) == ("M1", "Trig")
    assert trig.arduino_pin is not None


def test_the_board_is_tested_as_the_development_board_its_controller_stands_in_for(
    facts: dict[str, PartFacts],
) -> None:
    board = plug(starter_board(), SONAR, facts).board
    spec = ProjectSpec.model_validate(
        {
            "custom_board": board.model_dump(mode="json"),
        }
    )
    virtual = virtual_spec(spec, facts)
    assert virtual is not None and virtual.board is not None
    assert virtual.board.slug == "arduino-uno-r3"
    wires = {(c.source.pin, c.target.pin) for c in virtual_connections(board, facts)}
    assert ("GND", "GND") in wires and ("Vcc", "+5V") in wires
    result = validate_project(spec, facts, None, None)
    assert result.circuit.status != "no_board"
    assert any("accepts the 5 V supply" in c.message for c in result.circuit.checks)


def test_a_board_without_modules_is_not_tested_as_a_dev_board(
    facts: dict[str, PartFacts],
) -> None:
    spec = ProjectSpec.model_validate({"custom_board": starter_board().model_dump(mode="json")})
    assert virtual_spec(spec, facts) is None


def test_taking_a_module_off_frees_its_pins(facts: dict[str, PartFacts]) -> None:
    start = starter_board()
    board = remove_module(plug(start, SONAR, facts).board, "M1")
    assert [p.instance_id for p in board.parts] == [p.instance_id for p in start.parts]
    assert {n.name for n in board.nets} == {n.name for n in start.nets}
    assert all(m.instance_id != "M1" for n in board.nets for m in n.members)


def test_an_esp32_board_takes_modules_on_free_pins(facts: dict[str, PartFacts]) -> None:
    start = monitoring_board()
    board = plug(start, SONAR, facts).board
    used = [m.port for n in start.nets for m in n.members if m.instance_id == "esp"]
    added = [
        m.port
        for n in board.nets
        if n.name.startswith("SONAR")
        for m in n.members
        if m.instance_id == "esp"
    ]
    assert added and not set(added) & set(used)


def test_a_board_without_a_known_controller_refuses_a_module(facts: dict[str, PartFacts]) -> None:
    board = starter_board().model_copy(update={"mcu": None})
    from app.custom_board.modules import ModuleError

    with pytest.raises(ModuleError):
        plug(board, SONAR, facts)


def test_the_api_plugs_a_module_in_and_takes_it_out(authed: TestClient) -> None:
    board = starter_board().model_dump(mode="json")
    response = authed.post(f"{API}/modules", json={"board": board, "slug": SONAR})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["instance_id"] == "M1" and body["notes"] == []
    gone = authed.post(f"{API}/modules/remove", json={"board": body["board"], "instance_id": "M1"})
    assert gone.status_code == 200
    assert not [p for p in gone.json()["parts"] if p.get("module")]
    missing = authed.post(f"{API}/modules/remove", json={"board": board, "instance_id": "M9"})
    assert missing.status_code == 404


def test_the_simulator_runs_an_atmega328p_board(authed: TestClient) -> None:
    caps = authed.get("/api/v1/capabilities").json()["simulation"]
    assert "mcu-atmega328p" in caps["boards"]


def findings(board, severity=None):  # type: ignore[no-untyped-def]
    return [f for f in check_board(board).findings if severity in (None, f.severity)]


def test_a_module_on_a_rail_it_accepts_passes_its_supply_check(
    facts: dict[str, PartFacts],
) -> None:
    board = plug(starter_board(), SONAR, facts).board
    passes = [f.message for f in findings(board, "pass") if f.code == "module_supply"]
    assert any("HC-SR04" in m and "5 V" in m for m in passes)


def test_a_module_adds_its_current_to_the_rail_it_sits_on(facts: dict[str, PartFacts]) -> None:
    start = check_board(starter_board())
    board = plug(starter_board(), SONAR, facts).board
    now = check_board(board)
    rail = lambda result: next(r for r in result.rails if r.net == "+5V")  # noqa: E731
    assert rail(now).demand_a == pytest.approx(rail(start).demand_a + 0.015)


def test_a_module_on_a_rail_that_cannot_power_it_is_an_error(facts: dict[str, PartFacts]) -> None:
    board = plug(starter_board(), SONAR, facts).board
    # Move the sensor's supply pin from the 5 V net to the 3.3 V net.
    nets = []
    for n in board.nets:
        members = [m for m in n.members if not (m.instance_id == "M1" and m.port == "1")]
        if n.name == "+3V3":
            members.append(next(m for m in net(board, "+5V").members if m.instance_id == "M1"))
        nets.append(n.model_copy(update={"members": members}))
    wrong = board.model_copy(update={"nets": nets})
    errors = [f.message for f in findings(wrong, "error") if f.code == "module_supply_under"]
    assert any("accepts 5 V" in m and "+3V3 gives 3.3 V" in m for m in errors)


def test_a_5v_echo_into_a_3v3_controller_is_reported(
    authed: TestClient, facts: dict[str, PartFacts]
) -> None:
    board = plug(monitoring_board(), SONAR, facts).board
    result = authed.post(f"{API}/check", json=board.model_dump(mode="json")).json()
    levels = [f for f in result["findings"] if f["code"].startswith("module_")]
    assert levels
    assert all(f["instance_id"] == "M1" for f in levels if f["instance_id"])


def test_the_check_endpoint_without_modules_is_the_plain_board_check(
    authed: TestClient,
) -> None:
    board = starter_board().model_dump(mode="json")
    result = authed.post(f"{API}/check", json=board).json()
    assert result["ok"] is True
    assert not [f for f in result["findings"] if f["code"].startswith("module_")]
