"""Each board of a project compiles and is checked on its own."""

from typing import Any

from fastapi.testclient import TestClient

ESP32 = "esp32-devkitc-v4-wroom-32e"
NANO = "arduino-nano"


def with_extra_board(client: TestClient, slug: str = NANO) -> tuple[str, dict[str, Any]]:
    """The Blink example, plus a second board running a copy of its code."""
    project = client.post("/api/v1/projects/from-example/blink").json()
    spec = project["spec"]
    spec["boards"] = [
        {"instance_id": "second", "slug": slug, "firmware": {"files": spec["firmware"]["files"]}}
    ]
    saved = client.patch(
        f"/api/v1/projects/{project['id']}",
        json={"expected_revision": project["revision"], "spec": spec},
    )
    assert saved.status_code == 200, saved.text
    return project["id"], saved.json()


def test_another_board_gets_its_own_compile_job(authed: TestClient) -> None:
    project_id, _ = with_extra_board(authed)
    main = authed.post(f"/api/v1/projects/{project_id}/firmware/compile-job").json()["job"]
    second = authed.post(
        f"/api/v1/projects/{project_id}/firmware/compile-job", params={"board": "second"}
    ).json()["job"]
    assert main["fqbn"] == "arduino:avr:uno"
    assert second["fqbn"] != main["fqbn"]
    assert second["source_hash"] != main["source_hash"]


def test_an_unknown_board_is_not_found(authed: TestClient) -> None:
    project_id, _ = with_extra_board(authed)
    response = authed.post(
        f"/api/v1/projects/{project_id}/firmware/compile-job", params={"board": "nope"}
    )
    assert response.status_code == 404


def test_each_board_keeps_its_own_build(authed: TestClient) -> None:
    project_id, _ = with_extra_board(authed)
    url = f"/api/v1/projects/{project_id}/firmware"
    jobs = {
        board: authed.post(f"{url}/compile-job", params={"board": board}).json()["job"]
        for board in ("board", "second")
    }
    for board, job in jobs.items():
        recorded = authed.post(
            f"{url}/builds",
            params={"board": board},
            json={"source_hash": job["source_hash"], "status": "passed", "message": board},
        )
        assert recorded.status_code == 200, recorded.text
    # A build of one board's code doesn't count for the other.
    wrong = authed.post(
        f"{url}/builds",
        params={"board": "second"},
        json={"source_hash": jobs["board"]["source_hash"], "status": "passed", "message": "x"},
    )
    assert wrong.status_code == 409
    assert authed.get(f"{url}/build").json()["message"] == "board"
    assert authed.get(f"{url}/build", params={"board": "second"}).json()["message"] == "second"


def test_validation_reports_every_board(authed: TestClient) -> None:
    project_id, project = with_extra_board(authed)
    result = authed.post(f"/api/v1/projects/{project_id}/validate", json=project["spec"]).json()
    [second] = result["boards"]
    assert second["instance_id"] == "second"
    assert second["build"]["state"] in ("none", "unavailable")
    # The second board's problems say which board they are about.
    assert any(item.startswith(f"{second['name']}: ") for item in result["blocking"])
