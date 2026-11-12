"""Ardiground's compile service: turns an Arduino sketch into firmware with arduino-cli.

It runs apart from the API, as its own Vercel project, because compiling processes code people
wrote: a sketch could try to #include files from the machine, and compiler errors would echo
them back. This service has no database and none of the API's secrets, so there is nothing
worth reaching. The API calls it with a shared token (COMPILER_TOKEN).

    POST /compile             {"fqbn", "main", "files": [{"path", "content"}],
                               "libraries": [{"name", "version"}]}  ->  CompileResult fields
    POST /libraries/search    {"query"}            ->  {"libraries": [...]}  (catalogue.py)
    POST /libraries/resolve   {"name", "version"}  ->  {"libraries": [{"name", "version", ...}]}
    POST /simulate            {"family", "main", "files"}  ->  {"status", "message", "wasm"}
    GET  /health              whether arduino-cli, both cores (AVR, ESP32) and the libraries are in

Libraries people add to a project come only from the Arduino Library Manager's index (which
checks each download's checksum). Each is installed once per instance into a cache, then
passed to the compiler for the builds that ask for it.
"""

import base64
import hmac
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path, PurePosixPath
from typing import Annotated, Any, Literal

import catalogue
import wasm_build
from fastapi import FastAPI, Header, HTTPException, status
from pydantic import BaseModel, Field

ARDUINO_CLI = os.environ.get("ARDUINO_CLI", "arduino-cli")
# Read once, then removed from this process's environment so nothing compiled can print it.
TOKEN = os.environ.pop("COMPILER_TOKEN", "")
TIMEOUT_SECONDS = int(os.environ.get("COMPILE_TIMEOUT_SECONDS", "240"))

# The boards the image has a toolchain for (the AVR and ESP32 cores). The simulator runs AVR
# firmware only; ESP32 builds are compiled and checked, not simulated.
FQBNS = {
    "arduino:avr:uno",
    "arduino:avr:nano:cpu=atmega328",
    "arduino:avr:mega:cpu=atmega2560",
    "esp32:esp32:esp32",
}
MAX_FILES = 20
MAX_FILE_BYTES = 200_000
MAX_TOTAL_BYTES = 1_000_000
MAX_OUTPUT = 20_000
SUFFIXES = {".ino", ".h", ".hpp", ".c", ".cpp"}
FORBIDDEN = re.compile(
    r'#\s*include\s*[<"]\s*(?:/|\\|[A-Za-z]:|[^>"]*\.\.)'
    r"|\.incbin|__has_include|#\s*include_next|#\s*pragma\s+GCC\s+(?:system_header|poison)"
)
SIZE = re.compile(r"^Sketch uses .*$", re.MULTILINE)
CONCURRENT = threading.BoundedSemaphore(2)
INSTALLING = threading.Lock()
LIBRARY_CACHE = Path(
    os.environ.get("LIBRARY_CACHE", str(Path(tempfile.gettempdir()) / "ardiground-libraries"))
)
MAX_LIBRARIES = 15
CATALOGUE_FILE = Path(os.environ.get("LIBRARY_CATALOGUE", "/opt/arduino/catalogue.json"))
LIBRARY_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.+-]{0,79}$")
LIBRARY_VERSION = re.compile(r"^\d{1,6}(\.\d{1,6}){0,3}(-[0-9A-Za-z.-]{1,20})?$")
# Installed in the image (Dockerfile.vercel), so never installed again per build.
PROVIDED = {
    "Adafruit BusIO",
    "Adafruit GFX Library",
    "Adafruit SSD1306",
    "Adafruit ST7735 and ST7789 Library",
    "Adafruit seesaw Library",
    "SD",
    "DHT sensor library",
    "Adafruit Unified Sensor",
    "TM1637",
}
# Only what arduino-cli needs; the compiler never sees anything else from this process.
PASSED_ENV = (
    "PATH",
    "SYSTEMROOT",  # Windows, for local runs
    "ARDUINO_DIRECTORIES_DATA",
    "ARDUINO_DIRECTORIES_DOWNLOADS",
    "ARDUINO_DIRECTORIES_USER",
    "ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS",
)


class SourceFile(BaseModel):
    path: Annotated[str, Field(min_length=1, max_length=120)]
    content: Annotated[str, Field(max_length=MAX_FILE_BYTES)]


class Library(BaseModel):
    name: Annotated[str, Field(max_length=80)]
    version: Annotated[str, Field(max_length=40)]


class CompileRequest(BaseModel):
    fqbn: str
    main: str
    files: Annotated[list[SourceFile], Field(min_length=1, max_length=MAX_FILES)]
    libraries: Annotated[list[Library], Field(max_length=MAX_LIBRARIES)] = []


class SimulateRequest(BaseModel):
    family: Literal["esp32", "esp8266", "avr", "rp2040"]
    main: Annotated[str, Field(max_length=120)]
    files: Annotated[list[SourceFile], Field(min_length=1, max_length=MAX_FILES)]


class SearchRequest(BaseModel):
    query: Annotated[str, Field(max_length=80)]


class ResolveRequest(BaseModel):
    name: Annotated[str, Field(max_length=80)]
    version: Annotated[str, Field(max_length=40)]


class CompileResponse(BaseModel):
    status: Literal["passed", "failed", "unavailable"]
    message: str
    output: str = ""
    size: str | None = None
    hex: str | None = None


app = FastAPI(title="Ardiground compiler", docs_url=None, redoc_url=None, openapi_url=None)


def _authorised(authorization: str | None) -> None:
    if not TOKEN:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "COMPILER_TOKEN is not set.")
    given = (authorization or "").removeprefix("Bearer ").strip()
    if not hmac.compare_digest(given.encode(), TOKEN.encode()):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong or missing token.")


def _problem(request: CompileRequest) -> str | None:
    if sum(len(f.content.encode()) for f in request.files) > MAX_TOTAL_BYTES:
        return "The project's code is too large to compile here."
    paths = [f.path for f in request.files]
    if len(set(paths)) != len(paths) or request.main not in paths:
        return "The file list is not valid."
    for library in request.libraries:
        if not LIBRARY_NAME.fullmatch(library.name) or not LIBRARY_VERSION.fullmatch(
            library.version
        ):
            return f"{library.name} {library.version} isn't a library this build can install."
    for file in request.files:
        path = PurePosixPath(file.path)
        if (
            path.is_absolute()
            or ".." in path.parts
            or "\\" in file.path
            or len(path.parts) > 2
            or path.suffix not in SUFFIXES
        ):
            return f"{file.path} can't be compiled. Use .ino, .h, .c or .cpp files."
        if FORBIDDEN.search(file.content):
            return f"{file.path} uses a construct that isn't allowed in a project build."
    return None


# zig for the Arduino-API simulator's builds (Dockerfile.vercel installs it), and the cache of
# its C library, built into the image and copied out to a writable place on first use.
ZIG = os.environ.get("ZIG", "zig")
ZIG_CACHE_SEED = Path(os.environ.get("ZIG_CACHE_SEED", "/opt/zig-cache"))
ZIG_CACHE = Path(tempfile.gettempdir()) / "ardiground-zig-cache"
_ZIG_CACHE_READY = threading.Lock()


def _zig_cache() -> Path:
    with _ZIG_CACHE_READY:
        if not ZIG_CACHE.is_dir():
            if ZIG_CACHE_SEED.is_dir():
                shutil.copytree(ZIG_CACHE_SEED, ZIG_CACHE)
            else:
                ZIG_CACHE.mkdir(parents=True)
    return ZIG_CACHE


@app.post("/simulate")
def simulate(
    request: SimulateRequest, authorization: Annotated[str | None, Header()] = None
) -> dict[str, object]:
    """The sketch built as WebAssembly for the Playground's Arduino-API simulator."""
    _authorised(authorization)
    if sum(len(f.content.encode()) for f in request.files) > MAX_TOTAL_BYTES:
        return {"status": "failed", "message": "The project's code is too large to build here."}
    zig = shutil.which(ZIG)
    if zig is None:
        return {"status": "unavailable", "message": "zig is missing from this image."}
    if not CONCURRENT.acquire(timeout=30):
        busy = "The compiler is busy. Please try again shortly."
        return {"status": "unavailable", "message": busy}
    try:
        files = [{"path": f.path, "content": f.content} for f in request.files]
        # The pinned libraries in the image (Dockerfile.vercel), for sketches that include them.
        user = os.environ.get("ARDUINO_DIRECTORIES_USER", "")
        libraries = [Path(user) / "libraries"] if user else []
        return wasm_build.build(
            zig,
            files,
            request.main,
            request.family,
            cache=_zig_cache(),
            libraries=libraries,
            timeout=TIMEOUT_SECONDS,
        )
    finally:
        CONCURRENT.release()


@app.get("/health")
def health() -> dict[str, object]:
    binary = shutil.which(ARDUINO_CLI)
    data = os.environ.get("ARDUINO_DIRECTORIES_DATA", "")
    avr = bool(data) and (Path(data) / "packages" / "arduino" / "hardware" / "avr").is_dir()
    esp32 = bool(data) and (Path(data) / "packages" / "esp32" / "hardware" / "esp32").is_dir()
    user = os.environ.get("ARDUINO_DIRECTORIES_USER", "")
    libraries = (
        sorted(p.name for p in (Path(user) / "libraries").iterdir() if p.is_dir())
        if user and (Path(user) / "libraries").is_dir()
        else []
    )
    return {
        "status": "ok" if binary and avr and esp32 and set(libraries) else "incomplete",
        "arduino_cli": bool(binary),
        "avr": avr,
        "esp32": esp32,
        "libraries": libraries,
    }


@app.post("/compile", response_model=CompileResponse)
def compile_sketch(
    request: CompileRequest, authorization: Annotated[str | None, Header()] = None
) -> CompileResponse:
    _authorised(authorization)
    if request.fqbn not in FQBNS:
        # Not the person's fault: this service just has no toolchain for that board yet.
        return CompileResponse(
            status="unavailable", message=f"Compiling for {request.fqbn} isn't available yet."
        )
    problem = _problem(request)
    if problem:
        return CompileResponse(status="failed", message=problem)
    binary = shutil.which(ARDUINO_CLI)
    if binary is None:
        return CompileResponse(
            status="unavailable", message="arduino-cli is missing from this image."
        )
    if not CONCURRENT.acquire(timeout=30):
        return CompileResponse(
            status="unavailable", message="The compiler is busy. Please try again shortly."
        )
    try:
        wanted = [(lib.name, lib.version) for lib in request.libraries if lib.name not in PROVIDED]
        folders = install_libraries(binary, wanted)
        if isinstance(folders, str):
            return CompileResponse(status="failed", message=folders)
        with tempfile.TemporaryDirectory(prefix="build-") as tmp:
            return _run(binary, request, Path(tmp), folders)
    finally:
        CONCURRENT.release()


def _base_env() -> dict[str, str]:
    return {key: os.environ[key] for key in PASSED_ENV if key in os.environ}


def install_libraries(binary: str, libraries: list[tuple[str, str]]) -> list[Path] | str:
    """Installs each library once into its own cache folder; returns the folders, or why not."""
    folders: list[Path] = []
    for name, version in libraries:
        target = LIBRARY_CACHE / f"{re.sub(r'[^A-Za-z0-9._-]', '_', name)}@{version}"
        if not (target / "libraries").is_dir():
            with INSTALLING:
                if not (target / "libraries").is_dir():
                    problem = _install_one(binary, name, version, target)
                    if problem:
                        return problem
        folders.append(target / "libraries")
    return folders


def _install_one(binary: str, name: str, version: str, target: Path) -> str | None:
    LIBRARY_CACHE.mkdir(parents=True, exist_ok=True)
    # The library lands in `staging`; arduino-cli's own temporary files go to `home`.
    staging = Path(tempfile.mkdtemp(prefix="installing-", dir=LIBRARY_CACHE))
    home = tempfile.mkdtemp(prefix="library-home-")
    env = _base_env()
    env["ARDUINO_DIRECTORIES_USER"] = str(staging)
    env["ARDUINO_DIRECTORIES_DOWNLOADS"] = str(LIBRARY_CACHE / "downloads")
    for key in ("HOME", "USERPROFILE", "TMPDIR", "TEMP", "TMP"):
        env[key] = home
    try:
        process = subprocess.run(  # noqa: S603  # fixed argv, no shell; name and version checked
            [binary, "lib", "install", "--no-deps", "--no-color", f"{name}@{version}"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
            env=env,
            cwd=home,
            check=False,
        )
    except subprocess.TimeoutExpired:
        shutil.rmtree(staging, ignore_errors=True)
        return f"Installing {name} {version} took too long."
    finally:
        shutil.rmtree(home, ignore_errors=True)
    if process.returncode != 0 or not (staging / "libraries").is_dir():
        shutil.rmtree(staging, ignore_errors=True)
        detail = (process.stderr or process.stdout).strip()[-300:]
        return f"The library {name} {version} couldn't be installed. {detail}".strip()
    shutil.rmtree(target, ignore_errors=True)
    staging.rename(target)
    return None


def _cli_json(*args: str) -> dict[str, Any]:
    binary = shutil.which(ARDUINO_CLI)
    if binary is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "arduino-cli is missing.")
    with tempfile.TemporaryDirectory(prefix="search-") as home:
        env = _base_env()
        for key in ("HOME", "USERPROFILE", "TMPDIR", "TEMP", "TMP"):
            env[key] = home
        process = subprocess.run(  # noqa: S603  # fixed argv, no shell
            [binary, *args, "--json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=60,
            env=env,
            cwd=home,
            check=False,
        )
    if process.returncode != 0:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such library or version.")
    data = json.loads(process.stdout or "{}")
    return data if isinstance(data, dict) else {}


_CATALOGUE: dict[str, dict[str, Any]] | None = None


def _catalogue() -> dict[str, dict[str, Any]]:
    """The compact library catalogue made at image build time (catalogue.py), read once."""
    global _CATALOGUE  # noqa: PLW0603  # one read per instance
    if _CATALOGUE is None:
        try:
            _CATALOGUE = json.loads(CATALOGUE_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE, "The library catalogue is missing."
            ) from exc
    return _CATALOGUE


@app.post("/libraries/search")
def search_libraries(
    request: SearchRequest, authorization: Annotated[str | None, Header()] = None
) -> dict[str, object]:
    _authorised(authorization)
    return {"libraries": catalogue.search(_catalogue(), request.query, PROVIDED)}


@app.post("/libraries/resolve")
def resolve_library(
    request: ResolveRequest, authorization: Annotated[str | None, Header()] = None
) -> dict[str, object]:
    """The library at that version and everything it needs, each at an exact version."""
    _authorised(authorization)
    if not LIBRARY_NAME.fullmatch(request.name) or not LIBRARY_VERSION.fullmatch(request.version):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That isn't a library name and version.")
    data = _cli_json("lib", "deps", f"{request.name}@{request.version}")
    resolved: list[dict[str, Any]] = []
    for dependency in data.get("dependencies") or []:
        name, version = dependency.get("name"), dependency.get("version_required")
        if not (isinstance(name, str) and isinstance(version, str)):
            continue
        resolved.append(
            {
                "name": name,
                "version": version,
                "includes": catalogue.includes_of(_catalogue(), name, version),
                "provided": name in PROVIDED,
            }
        )
    if not any(lib["name"] == request.name for lib in resolved):
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            f"{request.name} {request.version} isn't in the Arduino Library Manager.",
        )
    return {"libraries": resolved}


def _run(
    binary: str, request: CompileRequest, root: Path, library_folders: list[Path]
) -> CompileResponse:
    sketch = root / "sketch"
    output_dir = root / "out"
    sketch.mkdir()
    for file in request.files:
        target = sketch / ("sketch.ino" if file.path == request.main else file.path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(file.content, encoding="utf-8")
    env = {key: os.environ[key] for key in PASSED_ENV if key in os.environ}
    # arduino-cli writes caches and temporary files under these; keep them inside this build.
    for key in ("HOME", "USERPROFILE", "TMPDIR", "TEMP", "TMP"):
        env[key] = str(root)
    env["ARDUINO_BUILD_CACHE_PATH"] = str(root / "cache")
    command = [
        binary,
        "compile",
        "--fqbn",
        request.fqbn,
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
            timeout=TIMEOUT_SECONDS,
            env=env,
            cwd=root,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return CompileResponse(status="failed", message="The build took too long and was stopped.")
    text = (
        (process.stdout + process.stderr).replace(str(sketch), "sketch").replace(str(root), "build")
    )
    text = text.replace("sketch.ino", request.main)[-MAX_OUTPUT:]
    if process.returncode != 0:
        return CompileResponse(status="failed", message="The code didn't compile.", output=text)
    size = SIZE.search(text)
    hex_files = list(output_dir.glob("*.ino.hex"))
    return CompileResponse(
        status="passed",
        message="Compiled successfully.",
        output=text,
        size=size.group(0) if size else None,
        hex=base64.b64encode(hex_files[0].read_bytes()).decode() if hex_files else None,
    )
