"""Ardiground's compile service: turns an Arduino sketch into firmware with arduino-cli.

It runs apart from the API, as its own Vercel project, because compiling processes code people
wrote: a sketch could try to #include files from the machine, and compiler errors would echo
them back. This service has no database and none of the API's secrets, so there is nothing
worth reaching. The API calls it with a shared token (COMPILER_TOKEN).

    POST /compile   {"fqbn", "main", "files": [{"path", "content"}]}  ->  CompileResult fields
    GET  /health    whether arduino-cli and the AVR core are installed
"""

import base64
import hmac
import os
import re
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path, PurePosixPath
from typing import Annotated, Literal

from fastapi import FastAPI, Header, HTTPException, status
from pydantic import BaseModel, Field

ARDUINO_CLI = os.environ.get("ARDUINO_CLI", "arduino-cli")
# Read once, then removed from this process's environment so nothing compiled can print it.
TOKEN = os.environ.pop("COMPILER_TOKEN", "")
TIMEOUT_SECONDS = int(os.environ.get("COMPILE_TIMEOUT_SECONDS", "240"))

# The boards the image has a toolchain for (the AVR core). The simulator runs AVR firmware only.
FQBNS = {"arduino:avr:uno", "arduino:avr:nano:cpu=atmega328", "arduino:avr:mega:cpu=atmega2560"}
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
# Only what arduino-cli needs; the compiler never sees anything else from this process.
PASSED_ENV = (
    "PATH",
    "SYSTEMROOT",  # Windows, for local runs
    "ARDUINO_DIRECTORIES_DATA",
    "ARDUINO_DIRECTORIES_DOWNLOADS",
    "ARDUINO_DIRECTORIES_USER",
)


class SourceFile(BaseModel):
    path: Annotated[str, Field(min_length=1, max_length=120)]
    content: Annotated[str, Field(max_length=MAX_FILE_BYTES)]


class CompileRequest(BaseModel):
    fqbn: str
    main: str
    files: Annotated[list[SourceFile], Field(min_length=1, max_length=MAX_FILES)]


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


@app.get("/health")
def health() -> dict[str, object]:
    binary = shutil.which(ARDUINO_CLI)
    data = os.environ.get("ARDUINO_DIRECTORIES_DATA", "")
    avr = bool(data) and (Path(data) / "packages" / "arduino" / "hardware" / "avr").is_dir()
    return {
        "status": "ok" if binary and avr else "incomplete",
        "arduino_cli": bool(binary),
        "avr": avr,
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
        with tempfile.TemporaryDirectory(prefix="build-") as tmp:
            return _run(binary, request, Path(tmp))
    finally:
        CONCURRENT.release()


def _run(binary: str, request: CompileRequest, root: Path) -> CompileResponse:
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
