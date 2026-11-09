"""The `.ardg` project file: one portable file that a person can keep, send or open again.

The full specification is docs/PROJECT_FILE_FORMAT.md. In short, the file is a ZIP package:

    mimetype                  application/vnd.ardiground.project+zip, first and uncompressed
    ardiground.json           the manifest: format version, project name, checksums
    project/spec.json         the canonical project specification
    hardware/<slug>.json      a snapshot of each board and part's catalogue record

The specification is the only source of truth for the project. Hardware snapshots let a reader
without the catalogue (such as a future desktop app working offline) show the parts; when this
server opens a file, its own catalogue is used instead.

Reading never extracts to disk: only the named entries are read, each with a size limit.
"""

import hashlib
import io
import json
import re
import zipfile
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from pydantic import ValidationError

from app.schemas.project_spec import (
    CURRENT_SCHEMA_VERSION,
    ProjectSpec,
    UnsupportedSpecVersion,
    upgrade_spec,
)

MEDIA_TYPE = "application/vnd.ardiground.project+zip"
EXTENSION = ".ardg"
FORMAT = "ardiground-project"
FORMAT_VERSION = 1
MANIFEST = "ardiground.json"
SPEC = "project/spec.json"

MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_ENTRIES = 2000
MAX_ENTRY_BYTES = 20 * 1024 * 1024
MAX_TOTAL_BYTES = 60 * 1024 * 1024
MAX_RATIO = 200
SLUG = re.compile(r"^[a-z0-9][a-z0-9._-]{0,119}$")


class ProjectFileError(ValueError):
    """A file that can't be opened, with a stable code and a sentence for the reader."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class OpenedProject:
    name: str
    description: str
    spec: ProjectSpec
    format_version: int
    hardware: dict[str, dict[str, Any]] = field(default_factory=dict)


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _json(value: Any) -> bytes:
    return (json.dumps(value, indent=2, ensure_ascii=False, sort_keys=False) + "\n").encode("utf-8")


def file_name(project_name: str) -> str:
    base = re.sub(r"[^A-Za-z0-9]+", "-", project_name).strip("-").lower()[:80]
    return f"{base or 'project'}{EXTENSION}"


def write_project_file(
    *,
    name: str,
    description: str,
    spec: ProjectSpec,
    hardware: dict[str, dict[str, Any]],
    generator_version: str,
    source_revision: int | None = None,
) -> bytes:
    """The bytes of a `.ardg` file. `hardware` maps each slug to its catalogue record."""
    spec_bytes = _json(spec.model_dump(mode="json"))
    entries: list[tuple[str, bytes]] = [(SPEC, spec_bytes)]
    listed = []
    for slug in sorted(hardware):
        path = f"hardware/{slug}.json"
        data = _json(hardware[slug])
        entries.append((path, data))
        record = hardware[slug]
        listed.append(
            {
                "slug": slug,
                "name": record.get("name"),
                "model": record.get("model"),
                "path": path,
                "sha256": _sha256(data),
            }
        )
    manifest = {
        "format": FORMAT,
        "format_version": FORMAT_VERSION,
        "created_at": datetime.now(UTC).replace(microsecond=0).isoformat(),
        "generator": {"name": "Ardiground", "version": generator_version},
        "project": {"name": name, "description": description, "source_revision": source_revision},
        "spec": {
            "path": SPEC,
            "schema_version": spec.schema_version,
            "sha256": _sha256(spec_bytes),
        },
        "hardware": listed,
        "notes": (
            "Hardware snapshots copy catalogue records, each under the licence its sources state."
        ),
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        # Like ODF and EPUB: the type comes first and uncompressed, so a reader can sniff it.
        archive.writestr(
            zipfile.ZipInfo("mimetype", date_time=(1980, 1, 1, 0, 0, 0)),
            MEDIA_TYPE,
            zipfile.ZIP_STORED,
        )
        archive.writestr(MANIFEST, _json(manifest), zipfile.ZIP_DEFLATED)
        for path, data in entries:
            archive.writestr(path, data, zipfile.ZIP_DEFLATED)
    return buffer.getvalue()


def _read(archive: zipfile.ZipFile, info: zipfile.ZipInfo) -> bytes:
    if info.file_size > MAX_ENTRY_BYTES or (
        info.compress_size and info.file_size / info.compress_size > MAX_RATIO
    ):
        raise ProjectFileError(
            "file_too_large", f"'{info.filename}' inside the file is too large to open."
        )
    with archive.open(info) as stream:
        data = stream.read(MAX_ENTRY_BYTES + 1)
    if len(data) > MAX_ENTRY_BYTES:
        raise ProjectFileError(
            "file_too_large", f"'{info.filename}' inside the file is too large to open."
        )
    return data


def _load_json(data: bytes, what: str) -> Any:
    try:
        return json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ProjectFileError(
            "corrupt_file", f"The {what} in this file is not valid JSON."
        ) from error


def read_project_file(data: bytes) -> OpenedProject:
    """Checks a `.ardg` file and returns its project. Raises ProjectFileError otherwise."""
    if len(data) > MAX_FILE_BYTES:
        raise ProjectFileError("file_too_large", "Project files can be at most 10 MB.")
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as error:
        raise ProjectFileError(
            "not_a_project_file", "This is not an Ardiground project file."
        ) from error
    with archive:
        infos = archive.infolist()
        names = [i.filename for i in infos]
        if len(infos) > MAX_ENTRIES or sum(i.file_size for i in infos) > MAX_TOTAL_BYTES:
            raise ProjectFileError("file_too_large", "This project file is too large to open.")
        if len(names) != len(set(names)):
            raise ProjectFileError("corrupt_file", "This project file has duplicate entries.")
        by_name = {i.filename: i for i in infos}
        if (
            "mimetype" not in by_name
            or _read(archive, by_name["mimetype"]).strip() != MEDIA_TYPE.encode()
        ):
            raise ProjectFileError("not_a_project_file", "This is not an Ardiground project file.")
        if MANIFEST not in by_name:
            raise ProjectFileError("corrupt_file", "This project file has no manifest.")
        manifest = _load_json(_read(archive, by_name[MANIFEST]), "manifest")
        if not isinstance(manifest, dict) or manifest.get("format") != FORMAT:
            raise ProjectFileError("not_a_project_file", "This is not an Ardiground project file.")
        version = manifest.get("format_version")
        if not isinstance(version, int) or version < 1:
            raise ProjectFileError("corrupt_file", "This project file has no valid format version.")
        if version > FORMAT_VERSION:
            raise ProjectFileError(
                "unsupported_format_version",
                f"This file was made by a newer version of Ardiground (format {version}). "
                "Update Ardiground to open it.",
            )

        raw_entry = manifest.get("spec")
        spec_entry: dict[str, Any] = raw_entry if isinstance(raw_entry, dict) else {}
        spec_path = spec_entry.get("path", SPEC)
        if spec_path not in by_name:
            raise ProjectFileError(
                "corrupt_file", "This project file has no project specification."
            )
        spec_bytes = _read(archive, by_name[spec_path])
        if spec_entry.get("sha256") and spec_entry["sha256"] != _sha256(spec_bytes):
            raise ProjectFileError(
                "corrupt_file",
                "This project file is damaged: its specification doesn't match its checksum.",
            )
        raw_spec = _load_json(spec_bytes, "project specification")
        if not isinstance(raw_spec, dict):
            raise ProjectFileError(
                "corrupt_file", "The project specification in this file is not valid."
            )
        if (
            isinstance(raw_spec.get("schema_version"), int)
            and raw_spec["schema_version"] > CURRENT_SCHEMA_VERSION
        ):
            raise ProjectFileError(
                "unsupported_format_version",
                "This project was made by a newer version of Ardiground. "
                "Update Ardiground to open it.",
            )
        try:
            spec = upgrade_spec(raw_spec)
        except UnsupportedSpecVersion as error:
            raise ProjectFileError(
                "unsupported_format_version",
                "This project's specification version can't be opened.",
            ) from error
        except ValidationError as error:
            first = error.errors()[0]
            where = ".".join(str(p) for p in first.get("loc", ()))
            raise ProjectFileError(
                "invalid_project",
                f"The project in this file is not valid ({where}: {first.get('msg')}).",
            ) from error

        hardware: dict[str, dict[str, Any]] = {}
        for item in manifest.get("hardware") or []:
            if not isinstance(item, dict):
                continue
            slug, path = item.get("slug"), item.get("path")
            if not (isinstance(slug, str) and SLUG.match(slug) and path in by_name):
                continue
            body = _read(archive, by_name[path])
            if item.get("sha256") and item["sha256"] != _sha256(body):
                raise ProjectFileError(
                    "corrupt_file",
                    f"This project file is damaged: the record for '{slug}' "
                    "doesn't match its checksum.",
                )
            record = _load_json(body, f"record for '{slug}'")
            if isinstance(record, dict):
                hardware[slug] = record

    raw_project = manifest.get("project")
    project: dict[str, Any] = raw_project if isinstance(raw_project, dict) else {}
    name = str(project.get("name") or "").strip()[:120] or "Opened project"
    description = str(project.get("description") or "")[:4000]
    return OpenedProject(
        name=name, description=description, spec=spec, format_version=version, hardware=hardware
    )
