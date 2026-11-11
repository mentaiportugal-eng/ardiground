"""Finds libraries in the Arduino Library Manager, for people to add to a project.

Search and dependency resolution run where an arduino-cli with the library index is: the
compile service (COMPILER_URL) in production, or ARDUINO_CLI_PATH locally. This server never
downloads a library itself; the compilers do, from the Library Manager's own index, which
checks each download's checksum.

Search reads a compact copy of the index (compiler/catalogue.py; locally it's made in memory
from the toolchain's index). `arduino-cli lib search` isn't used: it downloads the whole index
again whenever the copy is more than a minute old.
"""

import importlib.util
import json
import logging
import shutil
import subprocess
import threading
from pathlib import Path
from types import ModuleType
from typing import Any

import httpx
from pydantic import BaseModel

from app.core.config import Settings
from app.firmware.services.dependency_resolver import PINNED_LIBRARIES
from app.schemas.project_spec import LIBRARY_NAME, LIBRARY_VERSION

logger = logging.getLogger(__name__)

_TIMEOUT_SECONDS = 60


class CatalogueUnavailable(Exception):
    """The library catalogue can't be reached from here."""


class LibraryNotFound(Exception):
    """No such library or version in the catalogue."""


class LibraryInfo(BaseModel):
    name: str
    version: str
    versions: list[str]
    author: str
    sentence: str
    website: str | None
    category: str | None
    architectures: list[str]
    includes: list[str]
    dependencies: list[str]
    provided: bool
    """True when Ardiground already provides it, so it doesn't need adding."""


class ResolvedLibrary(BaseModel):
    name: str
    version: str
    includes: list[str]
    provided: bool


# ---- Local arduino-cli.


def _local_binary(settings: Settings) -> Path | None:
    if not settings.arduino_cli_path:
        return None
    found = shutil.which(settings.arduino_cli_path)
    return Path(found) if found else None


def _cli_json(binary: Path, *args: str) -> dict[str, Any]:
    from app.firmware.services.arduino_compiler import data_env  # noqa: PLC0415  # avoids a cycle

    process = subprocess.run(  # noqa: S603  # fixed argv, no shell
        [str(binary), *args, "--json"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=_TIMEOUT_SECONDS,
        env=data_env(binary),
        check=False,
    )
    if process.returncode != 0:
        raise LibraryNotFound(process.stderr.strip()[-300:] or "arduino-cli failed.")
    data = json.loads(process.stdout or "{}")
    return data if isinstance(data, dict) else {}


_REPO = Path(__file__).resolve().parents[4]
_LOCK = threading.Lock()
_cache: dict[str, Any] = {}


def _catalogue_code() -> ModuleType | None:
    """compiler/catalogue.py, the same search code the compile service runs."""
    if "module" not in _cache:
        path = _REPO / "compiler" / "catalogue.py"
        spec = importlib.util.spec_from_file_location("ardiground_catalogue", path)
        loaded: ModuleType | None = None
        if spec and spec.loader and path.is_file():
            loaded = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(loaded)
        _cache["module"] = loaded
    found: ModuleType | None = _cache["module"]
    return found


def _local_catalogue(binary: Path) -> tuple[ModuleType, dict[str, dict[str, Any]]]:
    """The compact catalogue, made from the toolchain's index once (again if the index changes)."""
    code = _catalogue_code()
    index = binary.parent / "data" / "library_index.json"
    if code is None or not index.is_file():
        raise CatalogueUnavailable("The library catalogue isn't available on this server.")
    stamp = index.stat().st_mtime
    with _LOCK:
        if _cache.get("stamp") != stamp:
            _cache["catalogue"] = code.build(json.loads(index.read_text(encoding="utf-8")))
            _cache["stamp"] = stamp
        catalogue: dict[str, dict[str, Any]] = _cache["catalogue"]
    return code, catalogue


def _local_search(binary: Path, query: str) -> list[LibraryInfo]:
    code, catalogue = _local_catalogue(binary)
    found = code.search(catalogue, query, set(PINNED_LIBRARIES))
    return [LibraryInfo.model_validate(item) for item in found]


def _local_resolve(binary: Path, name: str, version: str) -> list[ResolvedLibrary]:
    code, catalogue = _local_catalogue(binary)
    data = _cli_json(binary, "lib", "deps", f"{name}@{version}")
    resolved: list[ResolvedLibrary] = []
    for dependency in data.get("dependencies") or []:
        dep_name, dep_version = dependency.get("name"), dependency.get("version_required")
        if not (isinstance(dep_name, str) and isinstance(dep_version, str)):
            continue
        resolved.append(
            ResolvedLibrary(
                name=dep_name,
                version=dep_version,
                includes=code.includes_of(catalogue, dep_name, dep_version),
                provided=dep_name in PINNED_LIBRARIES,
            )
        )
    return resolved


# ---- The compile service.


def _remote(settings: Settings, path: str, body: dict[str, str]) -> dict[str, Any]:
    url = f"{(settings.compiler_url or '').rstrip('/')}{path}"
    try:
        with httpx.Client(timeout=_TIMEOUT_SECONDS + 30) as client:
            response = client.post(
                url,
                json=body,
                headers={"Authorization": f"Bearer {settings.compiler_token.get_secret_value()}"},
            )
    except httpx.HTTPError as exc:
        logger.warning("library catalogue unreachable: %s", type(exc).__name__)
        raise CatalogueUnavailable("The library catalogue can't be reached right now.") from exc
    if response.status_code == 404:
        raise LibraryNotFound(str(response.json().get("detail", "Not found.")))
    if response.status_code != 200:
        logger.warning("library catalogue answered %s", response.status_code)
        raise CatalogueUnavailable("The library catalogue can't answer right now.")
    data = response.json()
    return data if isinstance(data, dict) else {}


# ---- What the API calls.


def catalogue_reason(settings: Settings) -> str | None:
    if settings.compiler_url:
        return None
    if _local_binary(settings) is None:
        return "The library catalogue isn't available on this server."
    return None


def search_libraries(settings: Settings, query: str) -> list[LibraryInfo]:
    query = query.strip()[:80]
    if len(query) < 2:
        return []
    if settings.compiler_url:
        data = _remote(settings, "/libraries/search", {"query": query})
        return [LibraryInfo.model_validate(item) for item in data.get("libraries") or []][:30]
    binary = _local_binary(settings)
    if binary is None:
        raise CatalogueUnavailable("The library catalogue isn't available on this server.")
    return _local_search(binary, query)


def resolve_library(settings: Settings, name: str, version: str) -> list[ResolvedLibrary]:
    """The library at that version and everything it needs, each at an exact version."""
    if not LIBRARY_NAME.fullmatch(name) or not LIBRARY_VERSION.fullmatch(version):
        raise LibraryNotFound("That isn't a library name and version.")
    if settings.compiler_url:
        data = _remote(settings, "/libraries/resolve", {"name": name, "version": version})
        return [ResolvedLibrary.model_validate(item) for item in data.get("libraries") or []]
    binary = _local_binary(settings)
    if binary is None:
        raise CatalogueUnavailable("The library catalogue isn't available on this server.")
    resolved = _local_resolve(binary, name, version)
    if not any(lib.name == name for lib in resolved):
        raise LibraryNotFound(f"{name} {version} isn't in the Arduino Library Manager.")
    return resolved
