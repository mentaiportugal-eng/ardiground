import json
import uuid
from typing import Literal

from fastapi import status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.errors import AppError, not_found
from app.models import Component, Project, ProjectVersion, User
from app.schemas.api import ProjectCreate, ProjectStats, ProjectUpdate
from app.schemas.project_spec import CURRENT_SCHEMA_VERSION, ProjectSpec, upgrade_spec

MAX_SPEC_BYTES = 2_000_000
SortField = Literal["updated_at", "created_at", "name"]
SORT_COLUMNS = {
    "updated_at": Project.updated_at,
    "created_at": Project.created_at,
    "name": func.lower(Project.name),
}


def _resolve_catalogue_refs(db: Session, spec: ProjectSpec) -> Component | None:
    """Every hardware reference in a spec must exist in the catalogue. Returns the board."""
    slugs = {c.slug for c in spec.components} | {b.slug for b in spec.boards}
    if spec.board:
        slugs.add(spec.board.slug)
    found = (
        {c.slug: c for c in db.scalars(select(Component).where(Component.slug.in_(slugs)))}
        if slugs
        else {}
    )
    missing = sorted(slugs - found.keys())
    if missing:
        raise AppError(
            422, "unknown_hardware", "The specification references unknown hardware.", missing
        )
    if spec.board is None:
        return None
    board = found[spec.board.slug]
    for chosen in (board, *(found[b.slug] for b in spec.boards)):
        if chosen.category != "board":
            raise AppError(422, "not_a_board", f"'{chosen.slug}' is not a development board.")
    return board


def _snapshot(project: Project, author_id: uuid.UUID, note: str | None = None) -> ProjectVersion:
    return ProjectVersion(
        note=note,
        project_id=project.id,
        revision=project.revision,
        name=project.name,
        description=project.description,
        spec_schema_version=project.spec_schema_version,
        spec=project.spec,
        created_by_id=author_id,
    )


def _apply_spec(project: Project, spec: ProjectSpec, board: Component | None) -> None:
    document = spec.model_dump(mode="json")
    if len(json.dumps(document)) > MAX_SPEC_BYTES:
        raise AppError(413, "spec_too_large", "The project specification is too large.")
    project.spec = document
    project.spec_schema_version = CURRENT_SCHEMA_VERSION
    project.board = board
    project.component_count = sum(c.quantity for c in spec.components)


def create_project(db: Session, owner: User, data: ProjectCreate) -> Project:
    project = Project(
        id=uuid.uuid4(),
        owner_id=owner.id,
        name=data.name,
        description=data.description,
        visibility=data.visibility,
        status="active",
        revision=1,
    )
    _apply_spec(project, ProjectSpec(), None)
    db.add(project)
    db.flush()
    db.add(_snapshot(project, owner.id))
    db.commit()
    return project


def create_project_from_spec(
    db: Session, owner: User, *, name: str, description: str, spec: ProjectSpec
) -> Project:
    """Persist a generated project. The caller commits, together with its own changes."""
    project = Project(
        id=uuid.uuid4(),
        owner_id=owner.id,
        name=name,
        description=description,
        visibility="private",
        status="active",
        revision=1,
    )
    _apply_spec(project, spec, _resolve_catalogue_refs(db, spec))
    db.add(project)
    db.flush()
    db.add(_snapshot(project, owner.id))
    return project


def list_projects(
    db: Session,
    owner: User,
    *,
    q: str | None,
    project_status: str | None,
    board: str | None,
    sort: SortField,
    descending: bool,
    page: int,
    page_size: int,
) -> tuple[list[Project], int]:
    conditions = [Project.owner_id == owner.id]
    if project_status:
        conditions.append(Project.status == project_status)
    if q:
        # Escape LIKE metacharacters so user input is matched literally.
        escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        pattern = f"%{escaped}%"
        conditions.append(
            or_(
                Project.name.ilike(pattern, escape="\\"),
                Project.description.ilike(pattern, escape="\\"),
            )
        )
    statement = select(Project).where(*conditions)
    if board:
        statement = statement.join(Project.board).where(Component.slug == board)
    total = db.scalar(select(func.count()).select_from(statement.subquery())) or 0
    column = SORT_COLUMNS[sort]
    items = db.scalars(
        statement.options(joinedload(Project.board))
        .order_by(column.desc() if descending else column.asc(), Project.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return list(items), total


def project_stats(db: Session, owner: User) -> ProjectStats:
    row = db.execute(
        select(
            func.count().label("total"),
            func.count().filter(Project.status == "active").label("active"),
            func.count().filter(Project.status == "archived").label("archived"),
            func.count(func.distinct(Project.board_id)).label("boards"),
        ).where(Project.owner_id == owner.id)
    ).one()
    return ProjectStats(
        total=row.total, active=row.active, archived=row.archived, boards_in_use=row.boards
    )


def get_readable_project(db: Session, user: User, project_id: uuid.UUID) -> Project:
    """Private projects look absent to anyone but their owner."""
    project = db.scalar(
        select(Project).options(joinedload(Project.board)).where(Project.id == project_id)
    )
    if project is None or (project.owner_id != user.id and project.visibility != "public"):
        raise not_found("Project")
    return project


def _get_writable_project(db: Session, user: User, project_id: uuid.UUID) -> Project:
    project = get_readable_project(db, user, project_id)
    if project.owner_id != user.id:
        raise AppError(status.HTTP_403_FORBIDDEN, "forbidden", "Only the owner can change this.")
    return project


def update_project(
    db: Session, user: User, project_id: uuid.UUID, data: ProjectUpdate, note: str | None = None
) -> Project:
    _get_writable_project(db, user, project_id)
    # Lock the row so concurrent saves are serialised against the revision check.
    project = db.scalars(
        select(Project)
        .where(Project.id == project_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    if project.revision != data.expected_revision:
        raise AppError(
            status.HTTP_409_CONFLICT,
            "revision_conflict",
            "This project was changed elsewhere. Reload to get the latest version.",
            {"current_revision": project.revision},
        )

    before = (
        project.name,
        project.description,
        project.visibility,
        project.status,
        project.spec,
    )
    if data.name is not None:
        project.name = data.name
    if data.description is not None:
        project.description = data.description
    if data.visibility is not None:
        project.visibility = data.visibility
    if data.status is not None:
        project.status = data.status
    if data.spec is not None:
        _apply_spec(project, data.spec, _resolve_catalogue_refs(db, data.spec))

    after = (
        project.name,
        project.description,
        project.visibility,
        project.status,
        project.spec,
    )
    if after != before:
        project.revision += 1
        db.add(_snapshot(project, user.id, note))
    db.commit()
    db.refresh(project)
    return project


def list_versions(db: Session, user: User, project_id: uuid.UUID) -> list[ProjectVersion]:
    get_readable_project(db, user, project_id)
    return list(
        db.scalars(
            select(ProjectVersion)
            .where(ProjectVersion.project_id == project_id)
            .order_by(ProjectVersion.revision.desc())
            .limit(100)
        )
    )


def restore_version(
    db: Session, user: User, project_id: uuid.UUID, revision: int, expected_revision: int
) -> Project:
    """Restoring writes a new revision, so the restore can itself be undone."""
    _get_writable_project(db, user, project_id)
    version = db.scalar(
        select(ProjectVersion).where(
            ProjectVersion.project_id == project_id, ProjectVersion.revision == revision
        )
    )
    if version is None:
        raise not_found("Revision")
    return update_project(
        db,
        user,
        project_id,
        ProjectUpdate(
            expected_revision=expected_revision,
            name=version.name,
            description=version.description,
            spec=upgrade_spec(version.spec),
        ),
        note=f"Restored revision {revision}",
    )


def note_latest_version(db: Session, user: User, project_id: uuid.UUID, note: str) -> None:
    project = _get_writable_project(db, user, project_id)
    version = db.scalar(
        select(ProjectVersion).where(
            ProjectVersion.project_id == project_id, ProjectVersion.revision == project.revision
        )
    )
    if version is not None:
        version.note = note[:200]
        db.commit()


def duplicate_project(db: Session, user: User, project_id: uuid.UUID) -> Project:
    source = get_readable_project(db, user, project_id)
    copy = Project(
        id=uuid.uuid4(),
        owner_id=user.id,
        name=f"{source.name[:113]} (copy)",
        description=source.description,
        visibility="private",
        status="active",
        revision=1,
        spec=source.spec,
        spec_schema_version=source.spec_schema_version,
        board_id=source.board_id,
        component_count=source.component_count,
    )
    db.add(copy)
    db.flush()
    db.add(_snapshot(copy, user.id))
    db.commit()
    return get_readable_project(db, user, copy.id)


def delete_project(db: Session, user: User, project_id: uuid.UUID) -> None:
    db.delete(_get_writable_project(db, user, project_id))
    db.commit()


def read_spec(project: Project) -> ProjectSpec:
    return upgrade_spec(project.spec)


def find_same_project(
    db: Session, user: User, *, name: str, description: str | None, spec: ProjectSpec
) -> Project | None:
    """A project the person owns with exactly this name, description and content, if any.

    Used so opening the same project file twice doesn't make a second copy. Only projects with
    the same name are compared, so this stays cheap however many projects someone has.
    """
    wanted = spec.model_dump(mode="json")
    candidates = db.scalars(
        select(Project)
        .where(Project.owner_id == user.id, Project.name == name)
        .order_by(Project.updated_at.desc())
    )
    for project in candidates:
        if (project.description or "") != (description or ""):
            continue
        try:
            if read_spec(project).model_dump(mode="json") == wanted:
                return project
        except ValueError:
            continue
    return None
