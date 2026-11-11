"""Builds sent to the compile service (compiler/), with the service faked at the HTTP layer."""

import json

import httpx
import pytest
from pydantic import SecretStr

from app.core.config import Settings, get_settings
from app.firmware.services import arduino_compiler
from app.firmware.services.arduino_compiler import compile_firmware, toolchain_reason
from app.firmware.services.remote_compiler import compile_remotely
from app.schemas.project_spec import SourceFile

BLINK = [SourceFile(path="blink.ino", content="void setup(){}\nvoid loop(){}\n")]


def remote_settings(**changes: object) -> Settings:
    values: dict[str, object] = {
        "compiler_url": "https://compiler.example/",
        "compiler_token": SecretStr("token-123"),
        "arduino_cli_path": None,
        **changes,
    }
    return get_settings().model_copy(update=values)


def answer(status: int, body: object) -> httpx.MockTransport:
    def handle(request: httpx.Request) -> httpx.Response:
        handle.request = request  # type: ignore[attr-defined]
        return httpx.Response(status, json=body)

    return httpx.MockTransport(handle)


def test_the_service_is_used_and_told_the_board(monkeypatch: pytest.MonkeyPatch) -> None:
    transport = answer(
        200,
        {
            "status": "passed",
            "message": "Compiled successfully.",
            "size": "924 bytes",
            "hex": "OjA=",
        },
    )
    real = arduino_compiler.compile_remotely
    monkeypatch.setattr(
        arduino_compiler,
        "compile_remotely",
        lambda *args, **kwargs: real(*args, **kwargs, transport=transport),
    )
    result = compile_firmware(remote_settings(), "arduino-uno-r3", BLINK)
    assert result.status == "passed" and result.hex == "OjA=" and result.fqbn == "arduino:avr:uno"
    sent = transport.handler.request  # type: ignore[attr-defined]
    assert str(sent.url) == "https://compiler.example/compile"
    assert sent.headers["authorization"] == "Bearer token-123"
    assert json.loads(sent.content) == {
        "fqbn": "arduino:avr:uno",
        "main": "blink.ino",
        "files": [{"path": "blink.ino", "content": "void setup(){}\nvoid loop(){}\n"}],
        "libraries": [],
    }


def test_compile_errors_come_back_as_failed() -> None:
    transport = answer(
        200, {"status": "failed", "message": "The code didn't compile.", "output": "error: x"}
    )
    result = compile_remotely(remote_settings(), "arduino:avr:uno", BLINK[0], BLINK, "h", transport)
    assert result.status == "failed" and result.output == "error: x"


@pytest.mark.parametrize(
    ("transport", "says"),
    [
        (answer(401, {"detail": "no"}), "COMPILER_TOKEN"),
        (answer(500, {}), "can't compile right now"),
        (answer(200, {"unexpected": True}), "can't read"),
    ],
)
def test_service_problems_are_unavailable_not_failed(
    transport: httpx.MockTransport, says: str
) -> None:
    result = compile_remotely(remote_settings(), "arduino:avr:uno", BLINK[0], BLINK, "h", transport)
    assert result.status == "unavailable" and says in result.message


def test_unreachable_service_is_unavailable() -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    result = compile_remotely(
        remote_settings(), "arduino:avr:uno", BLINK[0], BLINK, "h", httpx.MockTransport(refuse)
    )
    assert result.status == "unavailable" and "can't be reached" in result.message


def test_production_compiles_through_the_service_without_a_local_toolchain() -> None:
    settings = remote_settings(environment="production", compile_sandboxed=False)
    assert toolchain_reason(settings) is None
    assert "COMPILER_TOKEN" in (
        toolchain_reason(remote_settings(compiler_token=SecretStr(""))) or ""
    )


def test_forbidden_includes_never_leave_this_server() -> None:
    def fail(request: httpx.Request) -> httpx.Response:
        raise AssertionError("the service should not be called")

    files = [
        SourceFile(path="a.ino", content='#include "/etc/passwd"\nvoid setup(){}\nvoid loop(){}\n')
    ]
    result = compile_firmware(remote_settings(), "arduino-uno-r3", files)
    assert result.status == "failed" and "isn't allowed" in result.message
