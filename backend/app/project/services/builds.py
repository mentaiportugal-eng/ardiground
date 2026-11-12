"""Stores compile results. A few recent builds are kept per project."""

import uuid

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.firmware.schemas.firmware import CompileResult
from app.models import FirmwareBuild

# Enough for each of a project's boards to keep its latest builds.
_KEEP = 12


def latest(db: Session, project_id: uuid.UUID) -> FirmwareBuild | None:
    return db.scalars(
        select(FirmwareBuild)
        .where(FirmwareBuild.project_id == project_id)
        .order_by(FirmwareBuild.created_at.desc())
        .limit(1)
    ).first()


def recent(db: Session, project_id: uuid.UUID) -> list[FirmwareBuild]:
    """The kept builds, newest first. Each board finds its own by its code's source hash."""
    return list(
        db.scalars(
            select(FirmwareBuild)
            .where(FirmwareBuild.project_id == project_id)
            .order_by(FirmwareBuild.created_at.desc())
        )
    )


def matching(db: Session, project_id: uuid.UUID, digest: str) -> FirmwareBuild | None:
    """The newest build of exactly this code."""
    return db.scalars(
        select(FirmwareBuild)
        .where(FirmwareBuild.project_id == project_id, FirmwareBuild.source_hash == digest)
        .order_by(FirmwareBuild.created_at.desc())
        .limit(1)
    ).first()


def record(db: Session, project_id: uuid.UUID, result: CompileResult) -> None:
    """Only real compiler verdicts are stored; "unavailable" says nothing about the code."""
    if result.status == "unavailable" or result.source_hash is None:
        return
    db.add(
        FirmwareBuild(
            project_id=project_id,
            source_hash=result.source_hash,
            status=result.status,
            message=result.message,
            output=result.output,
            size=result.size,
            fqbn=result.fqbn,
            hex=result.hex,
        )
    )
    db.flush()
    keep = (
        select(FirmwareBuild.id)
        .where(FirmwareBuild.project_id == project_id)
        .order_by(FirmwareBuild.created_at.desc())
        .limit(_KEEP)
    )
    db.execute(
        delete(FirmwareBuild).where(
            FirmwareBuild.project_id == project_id, FirmwareBuild.id.not_in(keep)
        )
    )
    db.commit()
