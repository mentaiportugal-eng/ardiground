"""Compiles a project with Arduino CLI in a throwaway directory.

The compiler reads user-supplied source, so this is only safe on an isolated host. Production
refuses to run it unless COMPILE_SANDBOXED declares the deployment provides that isolation. The
checks below stop accidental leaks through includes; they are not a sandbox.
"""

import base64
import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from collections.abc import Sequence
from pathlib import Path, PurePosixPath

from app.circuit.board_profiles import PROFILES
from app.core.config import Settings
from app.firmware.schemas.firmware import CompileResult
from app.firmware.services.dependency_resolver import PINNED_LIBRARIES
from app.firmware.services.firmware_validator import main_file
from app.firmware.services.remote_compiler import compile_remotely
from app.schemas.project_spec import (
    LIBRARY_NAME,
    LIBRARY_VERSION,
    MAX_ADDED_LIBRARIES,
    LibraryDependency,
    SourceFile,
)

logger = logging.getLogger(__name__)

MAX_OUTPUT = 20_000
_SUFFIXES = {".ino", ".h", ".hpp", ".c", ".cpp"}
_CONCURRENT = threading.BoundedSemaphore(2)
_INSTALLING = threading.Lock()
_FORBIDDEN = re.compile(
    r'#\s*include\s*[<"]\s*(?:/|\\|[A-Za-z]:|[^>"]*\.\.)'
    r"|\.incbin|__has_include|#\s*include_next|#\s*pragma\s+GCC\s+(?:system_header|poison)"
)
_SIZE = re.compile(r"^Sketch uses .*$", re.MULTILINE)
_CORE_DIRS = {
    "arduino:avr": ("arduino", "avr"),
    "esp32:esp32": ("esp32", "esp32"),
    "arduino:mbed_rp2040": ("arduino", "mbed_rp2040"),
}


def build_libraries(libraries: Sequence[LibraryDependency]) -> list[tuple[str, str]]:
    """The added libraries a build installs, as (name, version): not the ones always there."""
    return sorted(
        (lib.name, lib.version or "")
        for lib in libraries
        if lib.added and lib.name not in PINNED_LIBRARIES
    )


def source_hash(
    board_slug: str, files: Sequence[SourceFile], libraries: Sequence[LibraryDependency] = ()
) -> str:
    """Identifies what a build is made from, so a stored build counts only while it matches.

    Projects without added libraries hash as they always have, so their builds stay current.
    """
    parts: list[object] = [board_slug, sorted((f.path, f.content) for f in files)]
    added = build_libraries(libraries)
    if added:
        parts.append(added)
    return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


def _binary(settings: Settings) -> Path | None:
    configured = settings.arduino_cli_path
    if not configured:
        return None
    resolved = shutil.which(configured)
    return Path(resolved) if resolved else None


def toolchain_reason(settings: Settings) -> str | None:
    """Why compilation can't run on this server, or None if it can."""
    if settings.compiler_url:
        if not settings.compiler_token.get_secret_value():
            return "The compile service is set up without a token. Set COMPILER_TOKEN."
        return None
    if _binary(settings) is None:
        return "Arduino CLI isn't configured on this server. Set ARDUINO_CLI_PATH."
    if settings.environment == "production" and not settings.compile_sandboxed:
        return "Compilation is off until this server runs it in an isolated environment."
    return None


def data_env(binary: Path) -> dict[str, str]:
    env = {
        key: os.environ[key]
        for key in ("PATH", "SYSTEMROOT", "TEMP", "TMP", "HOME", "USERPROFILE")
        if key in os.environ
    }
    root = binary.parent
    if (root / "data").is_dir():
        env["ARDUINO_DIRECTORIES_DATA"] = str(root / "data")
        env["ARDUINO_DIRECTORIES_DOWNLOADS"] = str(root / "downloads")
        env["ARDUINO_DIRECTORIES_USER"] = str(root / "user")
    return env


def _core_missing(binary: Path, fqbn: str) -> bool:
    data = binary.parent / "data"
    if not data.is_dir():
        return False
    core = ":".join(fqbn.split(":")[:2])
    vendor, architecture = _CORE_DIRS[core]
    return not (data / "packages" / vendor / "hardware" / architecture).is_dir()


def _reject(files: Sequence[SourceFile]) -> str | None:
    for file in files:
        path = PurePosixPath(file.path)
        if len(path.parts) > 2 or path.suffix not in _SUFFIXES:
            return f"{file.path} can't be compiled. Use .ino, .h, .c or .cpp files."
        if _FORBIDDEN.search(file.content):
            return f"{file.path} uses a construct that isn't allowed in a project build."
    return None


def _reject_libraries(libraries: Sequence[tuple[str, str]]) -> str | None:
    if len(libraries) > MAX_ADDED_LIBRARIES:
        return f"A project can add at most {MAX_ADDED_LIBRARIES} libraries."
    for name, version in libraries:
        if not LIBRARY_NAME.fullmatch(name) or not LIBRARY_VERSION.fullmatch(version):
            return f"{name} {version} isn't a library this build can install."
    return None


# Arduino cores the toolchains install (scripts/setup_toolchain.py, the compile service image
# and the desktop app). A board on any other core can't be compiled.
INSTALLED_PLATFORMS = frozenset({"arduino:avr", "esp32:esp32"})


def prepare_build(
    board_slug: str,
    files: Sequence[SourceFile],
    digest: str,
    libraries: Sequence[LibraryDependency] = (),
) -> tuple[str, SourceFile] | CompileResult:
    """The board's FQBN and the sketch file, or the result that stops the build here.

    Shared by every way of compiling (here, the compile service, the desktop app), so
    they all refuse the same code.
    """
    profile = PROFILES.get(board_slug)
    if profile is None:
        return CompileResult(
            status="unavailable",
            message="This board has no compile configuration.",
            source_hash=digest,
        )
    platform = ":".join(profile.fqbn.split(":")[:2])
    if platform not in INSTALLED_PLATFORMS:
        return CompileResult(
            status="unavailable",
            message=f"Ardiground can't compile for this board yet: its Arduino core "
            f"({platform}) isn't set up.",
            source_hash=digest,
        )
    main = main_file(list(files))
    if main is None:
        return CompileResult(
            status="failed", message="There is no .ino sketch file.", source_hash=digest
        )
    rejected = _reject(files) or _reject_libraries(build_libraries(libraries))
    if rejected:
        return CompileResult(status="failed", message=rejected, source_hash=digest)
    return profile.fqbn, main


def compile_firmware(
    settings: Settings,
    board_slug: str,
    files: Sequence[SourceFile],
    libraries: Sequence[LibraryDependency] = (),
) -> CompileResult:
    digest = source_hash(board_slug, files, libraries)
    profile = PROFILES.get(board_slug)

    def unavailable(message: str) -> CompileResult:
        return CompileResult(status="unavailable", message=message, source_hash=digest)

    reason = toolchain_reason(settings)
    if reason:
        return unavailable(reason)
    if profile is None:
        return unavailable("This board has no compile configuration.")
    prepared = prepare_build(board_slug, files, digest, libraries)
    if isinstance(prepared, CompileResult):
        return prepared
    fqbn, main = prepared
    added = build_libraries(libraries)
    if settings.compiler_url:
        return compile_remotely(settings, fqbn, main, files, digest, libraries=added)
    binary = _binary(settings)
    assert binary is not None  # noqa: S101  # toolchain_reason returned None
    if _core_missing(binary, fqbn):
        return unavailable(f"The toolchain for this board ({fqbn}) isn't installed.")
    if not _CONCURRENT.acquire(timeout=settings.compile_timeout_seconds):
        return unavailable("The compiler is busy. Please try again shortly.")
    try:
        with tempfile.TemporaryDirectory(prefix="ardiground-build-") as tmp:
            installed = install_libraries(binary, added, binary.parent / "added-libraries")
            if isinstance(installed, str):
                return CompileResult(
                    status="failed", message=installed, fqbn=fqbn, source_hash=digest
                )
            return _run(settings, binary, fqbn, main, files, Path(tmp), digest, installed)
    finally:
        _CONCURRENT.release()


def _library_folder(name: str, version: str) -> str:
    return f"{re.sub(r'[^A-Za-z0-9._-]', '_', name)}@{version}"


def install_libraries(
    binary: Path, libraries: Sequence[tuple[str, str]], cache: Path
) -> list[Path] | str:
    """Installs each added library once into its own folder in the cache.

    Returns the folders to pass to the compiler, or why one couldn't be installed. Libraries
    come only from the Arduino Library Manager's index, which checks each download's checksum.
    """
    folders: list[Path] = []
    for name, version in libraries:
        target = cache / _library_folder(name, version)
        if not (target / "libraries").is_dir():
            with _INSTALLING:
                if not (target / "libraries").is_dir():
                    problem = _install_one(binary, name, version, cache, target)
                    if problem:
                        return problem
        folders.append(target / "libraries")
    return folders


def _install_one(binary: Path, name: str, version: str, cache: Path, target: Path) -> str | None:
    cache.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix="installing-", dir=cache))
    env = data_env(binary)
    env["ARDUINO_DIRECTORIES_USER"] = str(staging)
    env["ARDUINO_DIRECTORIES_DOWNLOADS"] = str(cache / "downloads")
    try:
        process = subprocess.run(  # noqa: S603  # fixed argv, no shell; name and version checked
            [str(binary), "lib", "install", "--no-deps", "--no-color", f"{name}@{version}"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
            env=env,
            cwd=cache,
            check=False,
        )
    except subprocess.TimeoutExpired:
        shutil.rmtree(staging, ignore_errors=True)
        return f"Installing {name} {version} took too long."
    if process.returncode != 0 or not (staging / "libraries").is_dir():
        shutil.rmtree(staging, ignore_errors=True)
        detail = (process.stderr or process.stdout).strip()[-300:]
        return f"The library {name} {version} couldn't be installed. {detail}".strip()
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)
    # Windows can refuse for a moment while antivirus scans the new files.
    for attempt in range(5):
        try:
            staging.rename(target)
            return None
        except PermissionError:
            time.sleep(0.2 * (attempt + 1))
    shutil.copytree(staging, target)
    shutil.rmtree(staging, ignore_errors=True)
    return None


def _run(
    settings: Settings,
    binary: Path,
    fqbn: str,
    main: SourceFile,
    files: Sequence[SourceFile],
    root: Path,
    digest: str,
    library_folders: Sequence[Path] = (),
) -> CompileResult:
    sketch = root / "sketch"
    output_dir = root / "out"
    sketch.mkdir()
    for file in files:
        target = sketch / ("sketch.ino" if file.path == main.path else file.path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(file.content, encoding="utf-8")
    command = [
        str(binary),
        "compile",
        "--fqbn",
        fqbn,
        "--build-path",
        str(root / "build"),
        "--output-dir",
        str(output_dir),
        "--no-color",
        *[arg for folder in library_folders for arg in ("--libraries", str(folder))],
        str(sketch),
    ]
    try:
        process = subprocess.run(  # noqa: S603  # fixed argv, no shell
            command,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=settings.compile_timeout_seconds,
            env=data_env(binary),
            cwd=root,
            check=False,
        )
    except subprocess.TimeoutExpired:
        logger.warning("compile timed out", extra={"fqbn": fqbn})
        return CompileResult(
            status="failed",
            message="The build took too long and was stopped.",
            fqbn=fqbn,
            source_hash=digest,
        )
    text = (
        (process.stdout + process.stderr).replace(str(sketch), "sketch").replace(str(root), "build")
    )
    text = text.replace("sketch.ino", main.path)
    if process.returncode != 0:
        return CompileResult(
            status="failed",
            message="The code didn't compile.",
            output=text[-MAX_OUTPUT:],
            fqbn=fqbn,
            source_hash=digest,
        )
    size = _SIZE.search(text)
    hex_files = list(output_dir.glob("*.ino.hex"))
    encoded = None
    if hex_files and fqbn.startswith("arduino:avr:"):
        encoded = base64.b64encode(hex_files[0].read_bytes()).decode()
    return CompileResult(
        status="passed",
        message="Compiled successfully.",
        output=text[-MAX_OUTPUT:],
        size=size.group(0) if size else None,
        fqbn=fqbn,
        source_hash=digest,
        hex=encoded,
    )
