"""Enclosure history, drawn from the project's revisions."""

import uuid
from collections.abc import Mapping
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import not_found
from app.model_3d.schemas.model import ModelComparison, ModelRevision
from app.models import Project, ProjectVersion, User
from app.schemas.api import ProjectUpdate
from app.schemas.project_spec import EnclosureConfig, upgrade_spec
from app.services import projects as project_service

_DEFAULT = EnclosureConfig().model_dump(mode="json")
_LABELS = {
    "width_mm": "width",
    "depth_mm": "depth",
    "height_mm": "height",
    "wall_mm": "wall",
    "base_mm": "base",
    "lid_mm": "lid",
    "corner_radius_mm": "corner radius",
    "clearance_mm": "clearance",
    "mount_hole_mm": "mounting hole",
    "front_slope_deg": "front slope",
    "style": "style",
    "ventilation": "ventilation",
    "colors": "colours",
}


def _enclosure(version: ProjectVersion) -> dict[str, Any]:
    return {**_DEFAULT, **(version.spec.get("enclosure") or {})}


def _size(model: Mapping[str, Any]) -> str:
    def part(key: str) -> str:
        return f"{model[key]:g}" if model.get(key) else "auto"

    return " × ".join(part(k) for k in ("width_mm", "depth_mm", "height_mm"))


def list_model_revisions(db: Session, user: User, project_id: uuid.UUID) -> list[ModelRevision]:
    versions = project_service.list_versions(db, user, project_id)
    result: list[ModelRevision] = []
    for index, version in enumerate(versions):
        older = versions[index + 1] if index + 1 < len(versions) else None
        current = _enclosure(version)
        if older is not None and current == _enclosure(older):
            continue
        result.append(
            ModelRevision(
                revision=version.revision,
                note=version.note,
                created_at=version.created_at.isoformat(),
                features=len(current["features"]),
                size=_size(current),
            )
        )
    return result


def _version(db: Session, project_id: uuid.UUID, revision: int) -> ProjectVersion:
    version = db.scalar(
        select(ProjectVersion).where(
            ProjectVersion.project_id == project_id, ProjectVersion.revision == revision
        )
    )
    if version is None:
        raise not_found("Revision")
    return version


def compare_revisions(
    db: Session, user: User, project_id: uuid.UUID, first: int, second: int
) -> ModelComparison:
    project_service.get_readable_project(db, user, project_id)
    before = _enclosure(_version(db, project_id, first))
    after = _enclosure(_version(db, project_id, second))
    changes: list[str] = []
    for key, label in _LABELS.items():
        if before.get(key) != after.get(key):
            changes.append(f"{label}: {before.get(key) or 'auto'} → {after.get(key) or 'auto'}")
    old = {f["id"]: f for f in before["features"]}
    new = {f["id"]: f for f in after["features"]}
    changes += [f"Added {new[i]['name']}" for i in new.keys() - old.keys()]
    changes += [f"Removed {old[i]['name']}" for i in old.keys() - new.keys()]
    changes += [f"Changed {new[i]['name']}" for i in new.keys() & old.keys() if new[i] != old[i]]
    if before["overrides"] != after["overrides"]:
        changes.append("Part placement changed")
    return ModelComparison(from_revision=first, to_revision=second, changes=sorted(changes))


def restore_model(
    db: Session, user: User, project_id: uuid.UUID, revision: int, expected_revision: int
) -> Project:
    """Restores the enclosure only; wiring and code stay as they are now."""
    project = project_service.get_readable_project(db, user, project_id)
    current = project_service.read_spec(project)
    source = upgrade_spec(_version(db, project_id, revision).spec)
    restored = current.model_copy(update={"enclosure": source.enclosure})
    return project_service.update_project(
        db,
        user,
        project_id,
        ProjectUpdate(expected_revision=expected_revision, spec=restored),
        note=f"Restored 3D model from revision {revision}",
    )
