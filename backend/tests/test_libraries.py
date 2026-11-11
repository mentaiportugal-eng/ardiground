"""Libraries people add from the Arduino Library Manager."""

import json
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

from app.core.config import Settings, get_settings
from app.firmware.services import arduino_compiler, library_catalogue
from app.firmware.services.arduino_compiler import build_libraries, compile_firmware, source_hash
from app.firmware.services.dependency_resolver import check_includes
from app.schemas.project_spec import Firmware, LibraryDependency, SourceFile

SERVO = LibraryDependency(name="Servo", version="1.3.0", added=True, includes=["Servo.h"])
BLINK = [SourceFile(path="blink.ino", content="void setup(){}\nvoid loop(){}\n")]


# ---- The project spec


def test_an_added_library_needs_an_exact_version() -> None:
    with pytest.raises(ValidationError):
        LibraryDependency(name="Servo", added=True)
    with pytest.raises(ValidationError):
        LibraryDependency(name="Servo", version="latest", added=True)
    with pytest.raises(ValidationError):
        LibraryDependency(name="../etc", version="1.0.0", added=True)
    # Provided libraries are still listed by name only.
    assert LibraryDependency(name="DHT sensor library").version is None


def test_a_project_adds_each_library_once_and_not_too_many() -> None:
    with pytest.raises(ValidationError):
        Firmware(libraries=[SERVO, SERVO])
    too_many = [LibraryDependency(name=f"Lib{i}", version="1.0.0", added=True) for i in range(16)]
    with pytest.raises(ValidationError):
        Firmware(libraries=too_many)


# ---- Builds


def test_added_libraries_change_the_build_but_old_builds_stay_valid() -> None:
    plain = source_hash("arduino-uno-r3", BLINK)
    assert source_hash("arduino-uno-r3", BLINK, []) == plain
    # Provided libraries are always there, so they don't change what a build is.
    provided = LibraryDependency(name="Adafruit SSD1306", version="2.5.17", added=True)
    assert source_hash("arduino-uno-r3", BLINK, [provided]) == plain
    assert build_libraries([provided]) == []
    assert source_hash("arduino-uno-r3", BLINK, [SERVO]) != plain


def test_the_compile_service_is_told_the_libraries(monkeypatch: pytest.MonkeyPatch) -> None:
    sent: dict[str, Any] = {}

    def handle(request: httpx.Request) -> httpx.Response:
        sent.update(json.loads(request.content))
        return httpx.Response(200, json={"status": "passed", "message": "ok"})

    real = arduino_compiler.compile_remotely
    monkeypatch.setattr(
        arduino_compiler,
        "compile_remotely",
        lambda *args, **kwargs: real(*args, **kwargs, transport=httpx.MockTransport(handle)),
    )
    settings = get_settings().model_copy(
        update={"compiler_url": "https://compiler.example", "compiler_token": SecretStr("t")}
    )
    result = compile_firmware(settings, "arduino-uno-r3", BLINK, [SERVO])
    assert result.status == "passed"
    assert sent["libraries"] == [{"name": "Servo", "version": "1.3.0"}]


def test_a_library_that_wont_install_fails_the_build(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    class Failed:
        returncode = 1
        stdout = ""
        stderr = "Error installing Servo: library not found"

    monkeypatch.setattr(arduino_compiler, "_binary", lambda _: tmp_path / "arduino-cli")
    monkeypatch.setattr(arduino_compiler, "_core_missing", lambda *_: False)
    monkeypatch.setattr(arduino_compiler.subprocess, "run", lambda *a, **k: Failed())
    settings = Settings(arduino_cli_path="x")  # type: ignore[call-arg]
    result = compile_firmware(settings, "arduino-uno-r3", BLINK, [SERVO])
    assert result.status == "failed"
    assert "Servo 1.3.0 couldn't be installed" in result.message


# ---- Checks


def test_headers_from_added_libraries_are_known() -> None:
    def codes(headers: list[str], added: list[LibraryDependency]) -> set[str]:
        return {
            code for code, _, _ in check_includes(headers, set(), set(), "arduino-uno-r3", added)
        }

    assert "unknown_library" in codes(["Servo.h"], [])
    assert "unknown_library" not in codes(["Servo.h"], [SERVO])
    # A library the catalogue lists no headers for still covers a header named after it.
    bare = LibraryDependency(name="Adafruit NeoPixel", version="1.12.0", added=True)
    assert "unknown_library" not in codes(["Adafruit_NeoPixel.h"], [bare])
    assert "unknown_library" in codes(["Other.h"], [bare])


# ---- The catalogue


def release(name: str, version: str, **extra: object) -> dict[str, object]:
    return {"name": name, "version": version, "author": "A", "sentence": f"{name} driver", **extra}


INDEX = {
    "libraries": [
        release("Servo", "1.2.2", providesIncludes=["Servo.h"]),
        release("Servo", "1.10.0", providesIncludes=["Servo.h", "../evil.h"]),
        release("Servo", "1.3.0"),
        release("Servo", "2.0.0-beta"),
        release("ServoEasing", "3.0.0", dependencies=[{"name": "Servo"}]),
        release("Adafruit SoftServo", "1.0.0"),
        release("bad/name", "1.0.0"),
        release("Other", "not a version"),
    ]
}


def catalogue_code() -> Any:
    code = library_catalogue._catalogue_code()
    assert code is not None
    return code


def test_the_catalogue_keeps_one_entry_per_library() -> None:
    catalogue = catalogue_code().build(INDEX)
    assert set(catalogue) == {"Servo", "ServoEasing", "Adafruit SoftServo"}
    servo = catalogue["Servo"]
    # Versions in order (1.10.0 is newer than 1.3.0); the newest proper release is offered.
    assert servo["versions"] == ["2.0.0-beta", "1.10.0", "1.3.0", "1.2.2"]
    assert servo["version"] == "1.10.0"
    assert servo["includes"]["1.10.0"] == ["Servo.h"]
    assert catalogue_code().includes_of(catalogue, "Servo", "1.2.2") == ["Servo.h"]


def test_search_puts_exact_names_first() -> None:
    code = catalogue_code()
    found = code.search(code.build(INDEX), "servo", {"Adafruit SoftServo"})
    assert [lib["name"] for lib in found] == ["Servo", "ServoEasing", "Adafruit SoftServo"]
    assert found[2]["provided"] is True
    assert code.search(code.build(INDEX), "s", set()) == []


def test_search_says_when_there_is_no_catalogue(
    authed: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("app.api.v1.libraries.catalogue_reason", lambda _: "No catalogue here.")
    body = authed.get("/api/v1/libraries/search", params={"q": "servo"}).json()
    assert body == {"available": False, "reason": "No catalogue here.", "libraries": []}


def test_resolving_an_unknown_library_is_a_404(
    authed: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def missing(*_: object) -> None:
        raise library_catalogue.LibraryNotFound("Nope 1.0.0 isn't in the Arduino Library Manager.")

    monkeypatch.setattr("app.api.v1.libraries.resolve_library", missing)
    response = authed.get("/api/v1/libraries/resolve", params={"name": "Nope", "version": "1.0.0"})
    assert response.status_code == 404


def test_the_desktop_job_lists_added_libraries(authed: TestClient) -> None:
    project = authed.post("/api/v1/projects/from-example/blink").json()
    spec = project["spec"]
    spec["firmware"]["libraries"].append(SERVO.model_dump())
    updated = authed.patch(
        f"/api/v1/projects/{project['id']}",
        json={"expected_revision": project["revision"], "spec": spec},
    )
    assert updated.status_code == 200, updated.text
    job = authed.post(f"/api/v1/projects/{project['id']}/firmware/compile-job").json()["job"]
    assert job["libraries"] == [{"name": "Servo", "version": "1.3.0"}]
