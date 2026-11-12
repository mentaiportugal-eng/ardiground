"""Builds a project's sketch for the Playground's Arduino-API simulator (WebAssembly).

For boards the built-in chip emulator can't run, such as the ESP32, the Playground runs the
sketch against Ardiground's own Arduino API instead (compiler/arduino-api). The build happens
on the compile service (COMPILER_URL) in production, or with a local zig (ZIG_PATH) in
development, using the same code (compiler/wasm_build.py).
"""

import importlib.util
import logging
import shutil
from pathlib import Path
from types import ModuleType
from typing import Any

import httpx
from pydantic import BaseModel

from app.circuit.board_profiles import PROFILES
from app.core.config import Settings
from app.firmware.services.firmware_validator import main_file
from app.schemas.project_spec import SourceFile

logger = logging.getLogger(__name__)

_REPO = Path(__file__).resolve().parents[4]
_cache: dict[str, ModuleType | None] = {}


class SimulatorBuild(BaseModel):
    status: str
    message: str
    output: str = ""
    wasm: str | None = None
    """The program as base64 WebAssembly, when it built."""


def family_of(board_slug: str) -> str | None:
    profile = PROFILES.get(board_slug)
    if profile is None:
        return None
    fqbn = profile.fqbn
    if fqbn.startswith("esp32:"):
        return "esp32"
    if fqbn.startswith("esp8266:"):
        return "esp8266"
    if fqbn.startswith("arduino:avr:"):
        return "avr"
    if "rp2040" in fqbn:
        return "rp2040"
    return None


def _local_zig(settings: Settings) -> str | None:
    if not settings.zig_path:
        return None
    return shutil.which(settings.zig_path)


def _builder() -> ModuleType | None:
    """compiler/wasm_build.py, the same build the compile service runs."""
    if "module" not in _cache:
        path = _REPO / "compiler" / "wasm_build.py"
        spec = importlib.util.spec_from_file_location("ardiground_wasm_build", path)
        loaded: ModuleType | None = None
        if spec and spec.loader and path.is_file():
            loaded = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(loaded)
        _cache["module"] = loaded
    return _cache["module"]


def _local_libraries(settings: Settings) -> list[Path]:
    """The pinned libraries installed with the local toolchain (scripts/setup_toolchain.py)."""
    if not settings.arduino_cli_path:
        return []
    found = shutil.which(settings.arduino_cli_path)
    return [Path(found).resolve().parent / "user" / "libraries"] if found else []


def simulator_reason(settings: Settings) -> str | None:
    """Why the Arduino-API simulator can't build here, or None if it can."""
    if settings.compiler_url:
        return None
    if _local_zig(settings) is None or _builder() is None:
        return "The simulator's builder isn't set up on this server. Set ZIG_PATH."
    return None


def build_for_simulator(
    settings: Settings, board_slug: str, files: list[SourceFile]
) -> SimulatorBuild:
    family = family_of(board_slug)
    if family is None:
        return SimulatorBuild(status="unavailable", message="This board can't be simulated yet.")
    main = main_file(files)
    if main is None:
        return SimulatorBuild(status="failed", message="There is no .ino sketch file.")
    body: dict[str, Any] = {
        "family": family,
        "main": main.path,
        "files": [{"path": f.path, "content": f.content} for f in files],
    }
    if settings.compiler_url:
        return _remote(settings, body)
    zig = _local_zig(settings)
    builder = _builder()
    if zig is None or builder is None:
        return SimulatorBuild(status="unavailable", message=simulator_reason(settings) or "")
    cache = Path(zig).resolve().parent.parent / "zig-cache"
    result = builder.build(
        zig, body["files"], body["main"], family, cache=cache, libraries=_local_libraries(settings)
    )
    return SimulatorBuild.model_validate(result)


def _remote(settings: Settings, body: dict[str, Any]) -> SimulatorBuild:
    url = f"{(settings.compiler_url or '').rstrip('/')}/simulate"
    try:
        with httpx.Client(timeout=280) as client:
            response = client.post(
                url,
                json=body,
                headers={"Authorization": f"Bearer {settings.compiler_token.get_secret_value()}"},
            )
    except httpx.HTTPError as exc:
        logger.warning("simulator build unreachable: %s", type(exc).__name__)
        return SimulatorBuild(
            status="unavailable", message="The compile service can't be reached right now."
        )
    if response.status_code == 404:
        return SimulatorBuild(
            status="unavailable",
            message="The compile service doesn't have the simulator yet. Redeploy it.",
        )
    if response.status_code != 200:
        logger.warning("simulator build answered %s", response.status_code)
        return SimulatorBuild(
            status="unavailable", message="The compile service can't build for the simulator now."
        )
    try:
        return SimulatorBuild.model_validate(response.json())
    except ValueError:
        return SimulatorBuild(
            status="unavailable",
            message="The compile service sent an answer this server can't read.",
        )
