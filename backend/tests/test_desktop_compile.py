"""The desktop app compiles locally: the server hands out the job and records the build."""

from fastapi.testclient import TestClient

HEX = ":00000001FF"


def blink(client: TestClient) -> str:
    response = client.post("/api/v1/projects/from-example/blink")
    assert response.status_code in (200, 201), response.text
    return str(response.json()["id"])


def job_for(client: TestClient, project_id: str) -> dict[str, object]:
    body = client.post(f"/api/v1/projects/{project_id}/firmware/compile-job").json()
    assert body["build"] is None
    return dict(body["job"])


def test_job_carries_the_board_and_checked_code(authed: TestClient) -> None:
    job = job_for(authed, blink(authed))
    assert job["fqbn"] == "arduino:avr:uno"
    assert str(job["main"]).endswith(".ino")
    assert job["files"] and len(str(job["source_hash"])) == 64


def test_recorded_build_reaches_the_playground(authed: TestClient) -> None:
    project_id = blink(authed)
    job = job_for(authed, project_id)
    recorded = authed.post(
        f"/api/v1/projects/{project_id}/firmware/builds",
        json={
            "source_hash": job["source_hash"],
            "status": "passed",
            "message": "Compiled successfully.",
            "size": "Sketch uses 924 bytes",
            "hex": HEX,
        },
    )
    assert recorded.status_code == 200 and recorded.json()["hex"] == HEX
    latest = authed.get(f"/api/v1/projects/{project_id}/firmware/build").json()
    assert latest["status"] == "passed" and latest["hex"] == HEX


def test_a_build_of_older_code_is_refused(authed: TestClient) -> None:
    project_id = blink(authed)
    response = authed.post(
        f"/api/v1/projects/{project_id}/firmware/builds",
        json={"source_hash": "0" * 64, "status": "passed", "message": "ok"},
    )
    assert response.status_code == 409 and response.json()["error"]["code"] == "stale_build"


def test_only_the_owner_gets_jobs_or_records_builds(
    authed: TestClient, other_user: TestClient
) -> None:
    project_id = blink(authed)
    job = job_for(authed, project_id)
    assert other_user.post(f"/api/v1/projects/{project_id}/firmware/compile-job").status_code in (
        403,
        404,
    )
    response = other_user.post(
        f"/api/v1/projects/{project_id}/firmware/builds",
        json={"source_hash": job["source_hash"], "status": "passed", "message": "ok"},
    )
    assert response.status_code in (403, 404)


def test_unavailable_is_not_something_the_desktop_can_record(authed: TestClient) -> None:
    project_id = blink(authed)
    job = job_for(authed, project_id)
    response = authed.post(
        f"/api/v1/projects/{project_id}/firmware/builds",
        json={"source_hash": job["source_hash"], "status": "unavailable", "message": "x"},
    )
    assert response.status_code == 422
