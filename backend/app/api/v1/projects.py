import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request, Response, UploadFile, status

from app.api.deps import CurrentUser, DbSession
from app.core.errors import AppError, not_found
from app.models import Project
from app.project import examples
from app.project import project_file as files
from app.project import wokwi_export as wokwi
from app.schemas.api import (
    ExampleOut,
    ProjectCreate,
    ProjectDetail,
    ProjectPage,
    ProjectStats,
    ProjectStatus,
    ProjectSummary,
    ProjectUpdate,
    ProjectVersionOut,
    VersionRestore,
)
from app.services import audit, trials
from app.services import projects as service
from app.services.hardware import catalogue
from app.services.hardware.compatibility import load_catalogue_facts

router = APIRouter(prefix="/projects", tags=["projects"])


def _detail(project: Project, user_id: uuid.UUID) -> ProjectDetail:
    summary = ProjectSummary.model_validate(project)
    return ProjectDetail(
        **summary.model_dump(),
        spec=service.read_spec(project),
        is_owner=project.owner_id == user_id,
    )


@router.get("", response_model=ProjectPage)
def list_projects(
    db: DbSession,
    user: CurrentUser,
    q: Annotated[str | None, Query(max_length=120)] = None,
    project_status: Annotated[ProjectStatus | None, Query(alias="status")] = None,
    board: Annotated[str | None, Query(max_length=80)] = None,
    sort: service.SortField = "updated_at",
    order: Literal["asc", "desc"] = "desc",
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 24,
) -> ProjectPage:
    items, total = service.list_projects(
        db,
        user,
        q=q,
        project_status=project_status,
        board=board,
        sort=sort,
        descending=order == "desc",
        page=page,
        page_size=page_size,
    )
    return ProjectPage(
        items=[ProjectSummary.model_validate(p) for p in items],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/stats", response_model=ProjectStats)
def stats(db: DbSession, user: CurrentUser) -> ProjectStats:
    return service.project_stats(db, user)


@router.post("", response_model=ProjectDetail, status_code=status.HTTP_201_CREATED)
def create_project(db: DbSession, user: CurrentUser, data: ProjectCreate) -> ProjectDetail:
    if data.visibility == "public":
        audit.require_public_sharing(db, user)
    project = service.create_project(db, user, data)
    audit.record(db, user, "project.created", "project", project.name)
    db.commit()
    return _detail(project, user.id)


@router.get("/examples", response_model=list[ExampleOut])
def list_examples(
    db: DbSession, uses: Annotated[str | None, Query(max_length=80)] = None
) -> list[ExampleOut]:
    found = examples.examples_using(uses)
    facts = load_catalogue_facts(db, [s for e in found for s in examples.slugs_of(e)])
    return [
        ExampleOut(
            id=e.id,
            title=e.title,
            blurb=e.blurb,
            try_this=e.try_this,
            board_name=facts[e.board].name,
            parts=[
                f"{facts[p.slug].name} ×{p.quantity}" if p.quantity > 1 else facts[p.slug].name
                for p in e.parts
            ],
            simulates=e.simulates,
        )
        for e in found
        if all(slug in facts for slug in examples.slugs_of(e))
    ]


@router.post(
    "/from-example/{example_id}",
    response_model=ProjectDetail,
    status_code=status.HTTP_201_CREATED,
)
def open_example(db: DbSession, user: CurrentUser, example_id: str) -> ProjectDetail:
    example = examples.example_by_id(example_id)
    if example is None:
        raise not_found("Example")
    facts = load_catalogue_facts(db, examples.slugs_of(example))
    if any(slug not in facts for slug in examples.slugs_of(example)):
        raise not_found("Example")
    spec, problems = examples.build_example_spec(example, facts)
    if problems:
        raise AppError(status.HTTP_409_CONFLICT, "example_incomplete", problems[0])
    project = service.create_project_from_spec(
        db, user, name=example.title, description=example.blurb, spec=spec
    )
    db.commit()
    return _detail(project, user.id)


@router.get("/{project_id}", response_model=ProjectDetail)
def get_project(db: DbSession, user: CurrentUser, project_id: uuid.UUID) -> ProjectDetail:
    return _detail(service.get_readable_project(db, user, project_id), user.id)


@router.patch("/{project_id}", response_model=ProjectDetail)
def update_project(
    db: DbSession, user: CurrentUser, project_id: uuid.UUID, data: ProjectUpdate
) -> ProjectDetail:
    if data.visibility == "public":
        audit.require_public_sharing(db, user)
    project = service.update_project(db, user, project_id, data)
    if data.visibility is not None:
        audit.record(
            db, user, "project.visibility", "project", project.name, {"visibility": data.visibility}
        )
        db.commit()
    return _detail(project, user.id)


@router.get("/{project_id}/versions", response_model=list[ProjectVersionOut])
def list_versions(
    db: DbSession, user: CurrentUser, project_id: uuid.UUID
) -> list[ProjectVersionOut]:
    versions = service.list_versions(db, user, project_id)
    return [ProjectVersionOut.model_validate(v) for v in versions]


@router.post("/{project_id}/versions/{revision}/restore", response_model=ProjectDetail)
def restore_version(
    db: DbSession, user: CurrentUser, project_id: uuid.UUID, revision: int, data: VersionRestore
) -> ProjectDetail:
    project = service.restore_version(db, user, project_id, revision, data.expected_revision)
    return _detail(project, user.id)


@router.post(
    "/{project_id}/duplicate", response_model=ProjectDetail, status_code=status.HTTP_201_CREATED
)
def duplicate_project(db: DbSession, user: CurrentUser, project_id: uuid.UUID) -> ProjectDetail:
    return _detail(service.duplicate_project(db, user, project_id), user.id)


@router.get(
    "/{project_id}/file",
    response_class=Response,
    responses={
        200: {
            "content": {files.MEDIA_TYPE: {}},
            "description": "The project as a .ardg file.",
        }
    },
)
def download_project_file(
    request: Request, db: DbSession, user: CurrentUser, project_id: uuid.UUID
) -> Response:
    """The project as one `.ardg` file, with a snapshot of the hardware it uses."""
    project = service.get_readable_project(db, user, project_id)
    trials.allow_download(db, user, "ardg", project.name, log=False)
    audit.record(db, user, "project.exported", "project", project.name)
    db.commit()
    spec = service.read_spec(project)
    slugs = {c.slug for c in spec.components} | {b.slug for b in spec.boards}
    if spec.board:
        slugs.add(spec.board.slug)
    hardware = {
        slug: catalogue.get_component_detail(db, slug).model_dump(mode="json")
        for slug in sorted(slugs)
    }
    data = files.write_project_file(
        name=project.name,
        description=project.description,
        spec=spec,
        hardware=hardware,
        generator_version=request.app.version,
        source_revision=project.revision,
    )
    name = files.file_name(project.name)
    return Response(
        data,
        media_type=files.MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


@router.get(
    "/{project_id}/wokwi",
    response_class=Response,
    responses={
        200: {"content": {"application/zip": {}}, "description": "The project as Wokwi files."},
        409: {"description": "The project's board can't be exported to Wokwi."},
    },
)
def download_wokwi_files(db: DbSession, user: CurrentUser, project_id: uuid.UUID) -> Response:
    """The project as the files of a Wokwi project, to simulate boards Ardiground can't."""
    project = service.get_readable_project(db, user, project_id)
    trials.allow_download(db, user, "wokwi", project.name)
    spec = service.read_spec(project)
    names = {c.slug: catalogue.get_component_detail(db, c.slug).name for c in spec.components}
    try:
        exported = wokwi.export(spec, project.name, names)
    except wokwi.WokwiUnsupported as error:
        raise AppError(status.HTTP_409_CONFLICT, "wokwi_unsupported", str(error)) from error
    name = files.file_name(project.name).removesuffix(".ardg") + "-wokwi.zip"
    return Response(
        wokwi.zip_files(exported.files),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{name}"',
            "X-Wokwi-New-Project": exported.new_project,
        },
    )


@router.post("/open-file", response_model=ProjectDetail, status_code=status.HTTP_201_CREATED)
def open_project_file(
    db: DbSession, user: CurrentUser, file: UploadFile, response: Response
) -> ProjectDetail:
    """Opens a `.ardg` file as a new private project (201).

    Opening a file again doesn't make another copy: when the person already has a project with
    the same name, description and content, that project is returned instead (200). Every
    board and part the file uses must be in this catalogue.
    """
    data = file.file.read(files.MAX_FILE_BYTES + 1)
    try:
        opened = files.read_project_file(data)
    except files.ProjectFileError as error:
        raise AppError(422, error.code, error.message) from error
    existing = service.find_same_project(
        db, user, name=opened.name, description=opened.description, spec=opened.spec
    )
    if existing is not None:
        response.status_code = status.HTTP_200_OK
        return _detail(existing, user.id)
    project = service.create_project_from_spec(
        db, user, name=opened.name, description=opened.description, spec=opened.spec
    )
    audit.record(db, user, "project.imported", "project", project.name)
    db.commit()
    return _detail(project, user.id)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(db: DbSession, user: CurrentUser, project_id: uuid.UUID) -> None:
    project = service.get_readable_project(db, user, project_id)
    audit.record(db, user, "project.deleted", "project", project.name)
    service.delete_project(db, user, project_id)
