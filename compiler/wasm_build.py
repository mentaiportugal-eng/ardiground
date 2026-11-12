"""Builds a sketch for the Playground's simulator: WebAssembly over Ardiground's Arduino API.

The sketch is compiled with zig's clang for wasm32 against arduino-api/ (Arduino.h, String,
Serial…), not against a board's core. So it simulates what the sketch asks of the Arduino
API, not the board's chip, and the same sketch runs for any board.

Used by the compile service (service.py) and, in local development, by the API.
"""

import base64
import os
import re
import subprocess
import tempfile
from pathlib import Path, PurePosixPath
from typing import Any

RUNTIME = Path(__file__).resolve().parent / "arduino-api"
SOURCES = ("core.cpp", "WString.cpp", "Print.cpp", "SPI.cpp", "Wire.cpp", "WiFi.cpp")
SUFFIXES = {".ino", ".h", ".hpp", ".c", ".cpp"}
# The same code check as a real build (service.py), so a sketch can't read files off the host.
FORBIDDEN = re.compile(
    r'#\s*include\s*[<"]\s*(?:/|\\|[A-Za-z]:|[^>"]*\.\.)'
    r"|\.incbin|__has_include|#\s*include_next|#\s*pragma\s+GCC\s+(?:system_header|poison)"
    r"|__attribute__\s*\(\(\s*import_(?:module|name)"
)
MAX_OUTPUT = 20_000
MAX_WASM = 4_000_000

# What each board family defines, so `#ifdef ESP32` code takes the board's branch.
BOARD_DEFINES = {
    "esp32": ["ESP32", "ARDUINO_ARCH_ESP32", "ARDUINO_ESP32_DEV", "LED_BUILTIN=2"],
    "esp8266": ["ESP8266", "ARDUINO_ARCH_ESP8266", "LED_BUILTIN=2"],
    "avr": ["ARDUINO_ARCH_AVR", "LED_BUILTIN=13"],
    "rp2040": ["ARDUINO_ARCH_RP2040", "LED_BUILTIN=25"],
}

_FUNCTION = re.compile(
    r"^[ \t]*((?:(?:static|inline|unsigned|signed|const|long|short|struct)\s+)*"
    r"[A-Za-z_][\w:<>]*[\s\*&]+)([A-Za-z_]\w*)\s*\(([^;{}()]*)\)\s*(?:const\s*)?\{",
    re.MULTILINE,
)
_KEYWORDS = {"if", "for", "while", "switch", "return", "else", "do", "case", "sizeof"}


def _depth_at(text: str) -> list[int]:
    """The brace depth before each character, ignoring braces in strings and comments."""
    depths = [0] * (len(text) + 1)
    depth, i, n = 0, 0, len(text)
    while i < n:
        depths[i] = depth
        c = text[i]
        if text.startswith("//", i):
            end = text.find("\n", i)
            end = n if end < 0 else end
            for j in range(i, end):
                depths[j] = depth
            i = end
            continue
        if text.startswith("/*", i):
            end = text.find("*/", i + 2)
            end = n if end < 0 else end + 2
            for j in range(i, end):
                depths[j] = depth
            i = end
            continue
        if c in "\"'":
            j = i + 1
            while j < n and text[j] != c:
                j += 2 if text[j] == "\\" else 1
            for k in range(i, min(j + 1, n)):
                depths[k] = depth
            i = j + 1
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth = max(depth - 1, 0)
        i += 1
    depths[n] = depth
    return depths


def prototypes(text: str) -> list[str]:
    """Declarations for the sketch's top-level functions, as the Arduino IDE adds them, so a
    function can be called above where it's written."""
    depths = _depth_at(text)
    found: list[str] = []
    for match in _FUNCTION.finditer(text):
        returns, name, params = match.group(1).strip(), match.group(2), match.group(3).strip()
        if depths[match.start()] != 0 or name in _KEYWORDS or name in ("setup", "loop"):
            continue
        if returns in _KEYWORDS or "::" in name:
            continue
        # Like the Arduino IDE, no prototype for a function with default values: they can only
        # be given once, and the sketch's own definition has them.
        if "=" in params:
            continue
        found.append(f"{returns} {name}({params});")
    return found


def _first_function_line(text: str) -> int | None:
    """The line (0-based) where the first top-level function definition starts, if any."""
    depths = _depth_at(text)
    for match in _FUNCTION.finditer(text):
        returns, name = match.group(1).strip(), match.group(2)
        if depths[match.start()] == 0 and name not in _KEYWORDS and returns not in _KEYWORDS:
            return text.count("\n", 0, match.start())
    return None


def sketch_source(files: list[dict[str, str]], main: str) -> str:
    """The .ino files as one C++ file: Arduino.h, then each file, main first, with the function
    prototypes placed where the Arduino IDE puts them: just before the sketch's first function,
    after the types and globals declared above it."""
    inos = [f for f in files if f["path"].endswith(".ino")]
    inos.sort(key=lambda f: (f["path"] != main, f["path"]))
    declared = "".join(f"{line}\n" for line in prototypes("\n".join(f["content"] for f in inos)))
    parts: list[str] = []
    placed = not declared
    for f in inos:
        lines = f["content"].split("\n")
        at = None if placed else _first_function_line(f["content"])
        if at is None:
            parts.append(f'#line 1 "{f["path"]}"\n{f["content"]}\n')
            continue
        before, after = "\n".join(lines[:at]), "\n".join(lines[at:])
        parts.append(
            f'#line 1 "{f["path"]}"\n{before}\n{declared}#line {at + 1} "{f["path"]}"\n{after}\n'
        )
        placed = True
    if not placed:
        parts.insert(0, declared)
    return "#include <Arduino.h>\n" + "".join(parts)


_INCLUDE = re.compile(r'^\s*#\s*include\s*[<"]([^>"]+)[>"]', re.MULTILINE)


def _library_sources(folder: Path) -> list[Path]:
    """A library's code: its src/ folder (or the folder itself), plus a utility/ folder."""
    found: list[Path] = []
    for place in (folder, folder / "utility"):
        if place.is_dir():
            found += sorted(p for p in place.iterdir() if p.suffix in (".cpp", ".c", ".h", ".hpp"))
    return found


def find_libraries(files: list[dict[str, str]], roots: list[Path]) -> list[Path]:
    """The library folders the sketch's includes need, following the libraries' own includes,
    the way the Arduino IDE finds them. Only the given library roots are searched."""
    provides: dict[str, Path] = {}
    for root in roots:
        if not root.is_dir():
            continue
        for library in sorted(root.iterdir()):
            folder = library / "src" if (library / "src").is_dir() else library
            if not folder.is_dir():
                continue
            for header_file in folder.glob("*.h"):
                provides.setdefault(header_file.name, folder)
    builtin = {p.name for p in RUNTIME.rglob("*.h")}
    project = {PurePosixPath(f["path"]).name for f in files}
    wanted = [m for f in files for m in _INCLUDE.findall(f["content"])]
    chosen: list[Path] = []
    while wanted:
        header = PurePosixPath(wanted.pop()).name
        if header in builtin or header in project:
            continue
        found = provides.get(header)
        if found is None or found in chosen:
            continue
        chosen.append(found)
        for source in _library_sources(found):
            wanted += _INCLUDE.findall(source.read_text(encoding="utf-8", errors="replace"))
    return chosen


def problem(files: list[dict[str, str]], main: str) -> str | None:
    paths = [f["path"] for f in files]
    if len(set(paths)) != len(paths) or main not in paths:
        return "The file list is not valid."
    for file in files:
        path = PurePosixPath(file["path"])
        if (
            path.is_absolute()
            or ".." in path.parts
            or "\\" in file["path"]
            or len(path.parts) > 2
            or path.suffix not in SUFFIXES
        ):
            return f"{file['path']} can't be compiled. Use .ino, .h, .c or .cpp files."
        if FORBIDDEN.search(file["content"]):
            return f"{file['path']} uses a construct that isn't allowed in a project build."
    return None


def build(
    zig: str,
    files: list[dict[str, str]],
    main: str,
    family: str,
    *,
    cache: Path,
    libraries: list[Path] | None = None,
    timeout: int = 180,
) -> dict[str, Any]:
    """Compiles the sketch to WebAssembly. Returns status, message, output and wasm (base64)."""
    rejected = problem(files, main)
    if rejected:
        return {"status": "failed", "message": rejected, "output": ""}
    defines = BOARD_DEFINES.get(family, [])
    with tempfile.TemporaryDirectory(prefix="sim-build-") as tmp:
        root = Path(tmp)
        sketch = root / "sketch"
        sketch.mkdir()
        for file in files:
            if not file["path"].endswith(".ino"):
                target = sketch / file["path"]
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(file["content"], encoding="utf-8")
        (sketch / "sketch.cpp").write_text(sketch_source(files, main), encoding="utf-8")
        sources = [str(sketch / "sketch.cpp")]
        sources += [str(sketch / f["path"]) for f in files if f["path"].endswith((".cpp", ".c"))]
        sources += [str(RUNTIME / name) for name in SOURCES]
        # Libraries the sketch includes, from the pinned set installed with the toolchain.
        folders = find_libraries(files, libraries or [])
        for folder in folders:
            sources += [str(p) for p in _library_sources(folder) if p.suffix in (".cpp", ".c")]
        output = root / "sketch.wasm"
        command = [
            zig,
            "c++",
            "-target",
            "wasm32-wasi",
            "-mexec-model=reactor",
            "-Os",
            "-s",
            "-fno-exceptions",
            "-fno-rtti",
            "-w",
            f"-I{RUNTIME}",
            f"-I{sketch}",
            *[f"-I{folder}" for folder in folders],
            *[f"-I{folder / 'utility'}" for folder in folders if (folder / "utility").is_dir()],
            "-DARDUINO=10607",
            "-DARDUINO_API_SIMULATOR=1",
            *[f"-D{d}" for d in defines],
            "-o",
            str(output),
            *sources,
        ]
        env = {
            "ZIG_GLOBAL_CACHE_DIR": str(cache),
            # One cache for every build: unchanged files, such as a library's, aren't recompiled.
            "ZIG_LOCAL_CACHE_DIR": str(cache),
        }
        for key in ("PATH", "SYSTEMROOT", "TEMP", "TMP", "HOME", "USERPROFILE", "LOCALAPPDATA"):
            if key in os.environ:
                env.setdefault(key, os.environ[key])
        try:
            process = subprocess.run(  # noqa: S603  # fixed argv, no shell
                command,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout,
                env=env,
                cwd=root,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return {
                "status": "failed",
                "message": "The build took too long and was stopped.",
                "output": "",
            }
        text = (
            (process.stdout + process.stderr)
            .replace(str(sketch), "sketch")
            .replace(str(root), "build")
        )
        text = text.replace("sketch/sketch.cpp", main).replace(str(RUNTIME), "arduino-api")[
            -MAX_OUTPUT:
        ]
        if process.returncode != 0 or not output.is_file():
            return {
                "status": "failed",
                "message": "The code didn't compile for the simulator.",
                "output": text,
            }
        data = output.read_bytes()
        if len(data) > MAX_WASM:
            return {
                "status": "failed",
                "message": "The simulated program is too large.",
                "output": text,
            }
        return {
            "status": "passed",
            "message": "Built for the simulator.",
            "output": text,
            "wasm": base64.b64encode(data).decode(),
        }
