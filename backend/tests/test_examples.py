from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.circuit.services.circuit_validator import validate_circuit
from app.firmware.services.firmware_validator import validate_firmware
from app.project.examples import EXAMPLES, build_example_spec, slugs_of
from app.services.hardware.compatibility import load_catalogue_facts

API = "/api/v1/projects"


def test_every_example_is_wired_and_its_code_matches(db: Session) -> None:
    for example in EXAMPLES:
        facts = load_catalogue_facts(db, slugs_of(example))
        spec, problems = build_example_spec(example, facts)
        assert problems == [], example.id
        assert spec.connections, example.id
        report = validate_firmware(spec, facts)
        assert report.status == "valid", (example.id, report.checks)
        # The examples' wiring stays inside every part's electrical limits.
        circuit = validate_circuit(spec, facts)
        errors = [c.message for c in circuit.checks if c.severity == "error"]
        assert errors == [], (example.id, errors)


def test_examples_can_be_listed_and_filtered(client: TestClient) -> None:
    everything = client.get(f"{API}/examples").json()
    assert len(everything) == len(EXAMPLES)
    assert all(e["board_name"] == "Arduino UNO R3" and e["parts"] for e in everything)
    with_sonar = client.get(f"{API}/examples", params={"uses": "hc-sr04"}).json()
    assert [e["id"] for e in with_sonar] == ["parking-sensor"]


def test_opening_an_example_makes_a_private_copy(authed: TestClient) -> None:
    project = authed.post(f"{API}/from-example/doorbell").json()
    assert project["name"] == "Doorbell with a light"
    assert project["visibility"] == "private"
    assert project["is_owner"] is True
    assert project["spec"]["board"]["slug"] == "arduino-uno-r3"
    assert {f["path"] for f in project["spec"]["firmware"]["files"]} == {
        "main.ino",
        "ardiground_pins.h",
    }
    second = authed.post(f"{API}/from-example/doorbell").json()
    assert second["id"] != project["id"]


def test_an_unknown_example_is_not_found(authed: TestClient) -> None:
    assert authed.post(f"{API}/from-example/nope").status_code == 404


def test_opening_needs_a_signed_in_user(client: TestClient) -> None:
    assert client.post(f"{API}/from-example/blink").status_code == 401
