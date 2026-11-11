"""Project workspace endpoints: wiring checks, feature availability and Ask Ardiground."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, status
from pydantic import BaseModel, Field

from app.ai.schemas.assistant import AssistantProposalOut, AssistantRequest, ProposalApply
from app.ai.services import project_assistant as assistant
from app.api.deps import AppSettings, CurrentUser, DbSession
from app.api.v1.ai import Provider
from app.circuit.board_profiles import PROFILES
from app.circuit.schemas.circuit import CircuitReport
from app.circuit.services.circuit_validator import validate_circuit
from app.core.errors import AppError
from app.firmware.schemas.firmware import CompileResult
from app.firmware.services.arduino_compiler import (
    build_libraries,
    compile_firmware,
    prepare_build,
    source_hash,
    toolchain_reason,
)
from app.firmware.services.simulator_build import (
    SimulatorBuild,
    build_for_simulator,
    family_of,
    simulator_reason,
)
from app.model_3d.schemas.model import ModelComparison, ModelRevision
from app.model_3d.services import model_revision_service as revisions
from app.project import wokwi_export
from app.project.services import builds
from app.project.services.project_consistency_validator import ProjectValidation, validate_project
from app.schemas.api import ProjectDetail, ProjectSummary
from app.schemas.project_spec import ProjectSpec
from app.services import projects as project_service
from app.services.hardware.compatibility import load_project_facts

router = APIRouter(tags=["workspace"])


class Capability(BaseModel):
    available: bool
    reason: str | None = None


class SimulationCapability(Capability):
    boards: list[str] = []
    limits: str | None = None
    # Boards the Playground runs with the Arduino-API simulator (the sketch's Arduino calls, not
    # the chip): every board with a profile the chip emulator doesn't cover, when it can build.
    api_boards: list[str] = []
    api_limits: str | None = None


class Capabilities(BaseModel):
    compile: Capability
    simulation: SimulationCapability
    enclosure_cad: Capability
    # Boards whose projects can be exported as Wokwi files (GET /projects/{id}/wokwi).
    wokwi_boards: list[str] = []


@router.get("/capabilities", response_model=Capabilities)
def capabilities(settings: AppSettings, _: CurrentUser) -> Capabilities:
    """What the server can actually do. Each flag flips when its integration ships."""
    reason = toolchain_reason(settings)
    boards = sorted(slug for slug, profile in PROFILES.items() if profile.simulator)
    return Capabilities(
        wokwi_boards=sorted(wokwi_export.BOARDS),
        compile=Capability(available=reason is None, reason=reason),
        simulation=SimulationCapability(
            available=reason is None,
            reason=reason
            and f"The simulator runs compiled code, and {reason[0].lower()}{reason[1:]}",
            boards=boards,
            api_boards=[]
            if simulator_reason(settings)
            else sorted(
                slug for slug in PROFILES if slug not in boards and family_of(slug) is not None
            ),
            api_limits=(
                "Runs your sketch's Arduino calls in the browser, not the board's chip: pins, "
                'buttons, LEDs, PWM, timing, serial output, and the 1.8" colour TFT (ST7735) '
                "with Adafruit's libraries. I2C parts, interrupts, Wi-Fi and chip registers "
                "aren't simulated yet."
            ),
            limits=(
                "The built-in simulator runs compiled firmware for ATmega328 boards in your "
                "browser: pins, buttons, LEDs, buzzers, TM1637 digit displays and serial output. "
                "It doesn't model I2C or SPI displays, or sensors."
            ),
        ),
        enclosure_cad=Capability(
            available=False,
            reason="No CAD kernel is connected, so STEP files can't be produced yet.",
        ),
    )


@router.post("/circuit/validate", response_model=CircuitReport)
def check_circuit(db: DbSession, _: CurrentUser, spec: ProjectSpec) -> CircuitReport:
    return validate_circuit(spec, load_project_facts(db, spec))


@router.post("/projects/{project_id}/validate", response_model=ProjectValidation)
def validate(
    db: DbSession,
    user: CurrentUser,
    settings: AppSettings,
    project_id: uuid.UUID,
    spec: ProjectSpec,
) -> ProjectValidation:
    """Checks the browser's working copy, so results follow edits before they are saved."""
    project_service.get_readable_project(db, user, project_id)
    return validate_project(
        spec,
        load_project_facts(db, spec),
        builds.latest(db, project_id),
        toolchain_reason(settings),
    )


class BuildOut(BaseModel):
    status: str
    message: str
    output: str
    size: str | None
    hex: str | None
    source_hash: str | None


def _build_out(result: CompileResult) -> BuildOut:
    return BuildOut(**result.model_dump(include=set(BuildOut.model_fields)))


@router.post("/projects/{project_id}/firmware/compile", response_model=BuildOut)
def compile_project(
    db: DbSession, user: CurrentUser, settings: AppSettings, project_id: uuid.UUID
) -> BuildOut:
    spec = _owned_spec(db, user, project_id)
    assert spec.board is not None  # noqa: S101  # _owned_spec checked it
    db.commit()  # A build can take minutes; don't hold a transaction open across it.
    result = compile_firmware(
        settings, spec.board.slug, spec.firmware.files, spec.firmware.libraries
    )
    builds.record(db, project_id, result)
    return _build_out(result)


class CompileJobFile(BaseModel):
    path: str
    content: str


class CompileJobLibrary(BaseModel):
    name: str
    version: str


class CompileJob(BaseModel):
    """What the desktop app compiles with its own toolchain."""

    fqbn: str
    main: str
    files: list[CompileJobFile]
    source_hash: str
    # Libraries the person added, which the desktop app installs before compiling.
    libraries: list[CompileJobLibrary] = []


class CompileJobOut(BaseModel):
    """Either a job to compile, or the build's result when the code can't be compiled."""

    job: CompileJob | None
    build: BuildOut | None


class DesktopBuild(BaseModel):
    """A build the desktop app made from a job. It is recorded only if the code still matches."""

    source_hash: Annotated[str, Field(min_length=64, max_length=64)]
    status: Literal["passed", "failed"]
    message: Annotated[str, Field(max_length=500)]
    output: Annotated[str, Field(max_length=20_000)] = ""
    size: Annotated[str | None, Field(max_length=300)] = None
    # Base64 Intel HEX; the largest AVR board (Mega, 256 kB) stays well under this.
    hex: Annotated[str | None, Field(max_length=1_500_000)] = None


def _owned_spec(db: DbSession, user: CurrentUser, project_id: uuid.UUID) -> ProjectSpec:
    project = project_service.get_readable_project(db, user, project_id)
    if project.owner_id != user.id:
        raise AppError(status.HTTP_403_FORBIDDEN, "forbidden", "Only the owner can compile this.")
    spec = project_service.read_spec(project)
    if spec.board is None or not spec.firmware.files:
        raise AppError(status.HTTP_409_CONFLICT, "no_code", "There is no code to compile yet.")
    return spec


@router.post("/projects/{project_id}/firmware/simulate", response_model=SimulatorBuild)
def build_simulation(
    db: DbSession, user: CurrentUser, settings: AppSettings, project_id: uuid.UUID
) -> SimulatorBuild:
    """The sketch built for the Playground's Arduino-API simulator (boards like the ESP32)."""
    project = project_service.get_readable_project(db, user, project_id)
    spec = project_service.read_spec(project)
    if spec.board is None or not spec.firmware.files:
        raise AppError(status.HTTP_409_CONFLICT, "no_code", "There is no code to run yet.")
    db.commit()  # A build can take a while; don't hold a transaction open across it.
    return build_for_simulator(settings, spec.board.slug, spec.firmware.files)


@router.post("/projects/{project_id}/firmware/compile-job", response_model=CompileJobOut)
def compile_job(db: DbSession, user: CurrentUser, project_id: uuid.UUID) -> CompileJobOut:
    """For the desktop app: the checked code and board, so it can compile on the computer."""
    spec = _owned_spec(db, user, project_id)
    assert spec.board is not None  # noqa: S101  # _owned_spec checked it
    digest = source_hash(spec.board.slug, spec.firmware.files, spec.firmware.libraries)
    prepared = prepare_build(spec.board.slug, spec.firmware.files, digest, spec.firmware.libraries)
    if isinstance(prepared, CompileResult):
        builds.record(db, project_id, prepared)
        db.commit()
        return CompileJobOut(job=None, build=_build_out(prepared))
    fqbn, main = prepared
    return CompileJobOut(
        job=CompileJob(
            fqbn=fqbn,
            main=main.path,
            files=[CompileJobFile(path=f.path, content=f.content) for f in spec.firmware.files],
            source_hash=digest,
            libraries=[
                CompileJobLibrary(name=name, version=version)
                for name, version in build_libraries(spec.firmware.libraries)
            ],
        ),
        build=None,
    )


@router.post("/projects/{project_id}/firmware/builds", response_model=BuildOut)
def record_desktop_build(
    db: DbSession, user: CurrentUser, project_id: uuid.UUID, body: DesktopBuild
) -> BuildOut:
    """Stores a build the desktop app made, so build status and the Playground see it."""
    spec = _owned_spec(db, user, project_id)
    assert spec.board is not None  # noqa: S101  # _owned_spec checked it
    if body.source_hash != source_hash(
        spec.board.slug, spec.firmware.files, spec.firmware.libraries
    ):
        raise AppError(
            status.HTTP_409_CONFLICT,
            "stale_build",
            "The code changed while it was compiling. Compile again.",
        )
    fqbn = PROFILES[spec.board.slug].fqbn if spec.board.slug in PROFILES else None
    result = CompileResult(**body.model_dump(), fqbn=fqbn)
    builds.record(db, project_id, result)
    db.commit()
    return _build_out(result)


@router.get("/projects/{project_id}/firmware/build", response_model=BuildOut | None)
def latest_build(db: DbSession, user: CurrentUser, project_id: uuid.UUID) -> BuildOut | None:
    """The latest build, but only if it still matches the project's current code."""
    project = project_service.get_readable_project(db, user, project_id)
    spec = project_service.read_spec(project)
    build = builds.latest(db, project_id)
    if build is None or spec.board is None:
        return None
    if build.source_hash != source_hash(
        spec.board.slug, spec.firmware.files, spec.firmware.libraries
    ):
        return None
    return BuildOut(
        status=build.status,
        message=build.message,
        output=build.output,
        size=build.size,
        hex=build.hex,
        source_hash=build.source_hash,
    )


@router.post(
    "/projects/{project_id}/generate/circuit",
    response_model=AssistantProposalOut,
    status_code=status.HTTP_201_CREATED,
)
def regenerate_circuit(
    db: DbSession, user: CurrentUser, settings: AppSettings, project_id: uuid.UUID
) -> AssistantProposalOut:
    return assistant.to_out(assistant.regenerate_circuit(db, user, project_id, settings))


@router.post(
    "/projects/{project_id}/generate/sync",
    response_model=AssistantProposalOut,
    status_code=status.HTTP_201_CREATED,
)
def sync_circuit_and_code(
    db: DbSession, user: CurrentUser, settings: AppSettings, project_id: uuid.UUID
) -> AssistantProposalOut:
    return assistant.to_out(assistant.sync_circuit_and_code(db, user, project_id, settings))


@router.post(
    "/projects/{project_id}/generate/code",
    response_model=AssistantProposalOut,
    status_code=status.HTTP_201_CREATED,
)
def regenerate_code(
    db: DbSession,
    user: CurrentUser,
    settings: AppSettings,
    provider: Provider,
    project_id: uuid.UUID,
) -> AssistantProposalOut:
    return assistant.to_out(assistant.regenerate_code(db, user, settings, provider, project_id))


class ModelSave(BaseModel):
    note: str = ""


class ModelRestore(BaseModel):
    expected_revision: int


@router.get("/projects/{project_id}/model/revisions", response_model=list[ModelRevision])
def model_revisions(db: DbSession, user: CurrentUser, project_id: uuid.UUID) -> list[ModelRevision]:
    return revisions.list_model_revisions(db, user, project_id)


@router.get("/projects/{project_id}/model/compare", response_model=ModelComparison)
def compare_model(
    db: DbSession, user: CurrentUser, project_id: uuid.UUID, first: int, second: int
) -> ModelComparison:
    return revisions.compare_revisions(db, user, project_id, first, second)


@router.post(
    "/projects/{project_id}/model/revisions/{revision}/restore", response_model=ProjectDetail
)
def restore_model(
    db: DbSession, user: CurrentUser, project_id: uuid.UUID, revision: int, data: ModelRestore
) -> ProjectDetail:
    project = revisions.restore_model(db, user, project_id, revision, data.expected_revision)
    return ProjectDetail(
        **ProjectSummary.model_validate(project).model_dump(),
        spec=project_service.read_spec(project),
        is_owner=project.owner_id == user.id,
    )


@router.post("/projects/{project_id}/model/save", status_code=status.HTTP_204_NO_CONTENT)
def save_model(db: DbSession, user: CurrentUser, project_id: uuid.UUID, data: ModelSave) -> None:
    """Names the latest revision, so it is easy to find again."""
    project_service.note_latest_version(db, user, project_id, data.note.strip() or "Saved 3D model")


@router.get("/projects/{project_id}/assistant/proposals", response_model=list[AssistantProposalOut])
def list_proposals(
    db: DbSession, user: CurrentUser, project_id: uuid.UUID
) -> list[AssistantProposalOut]:
    return [assistant.to_out(p) for p in assistant.list_proposals(db, user, project_id)]


@router.post(
    "/projects/{project_id}/assistant/proposals",
    response_model=AssistantProposalOut,
    status_code=status.HTTP_201_CREATED,
)
def propose(
    db: DbSession,
    user: CurrentUser,
    settings: AppSettings,
    provider: Provider,
    project_id: uuid.UUID,
    data: AssistantRequest,
) -> AssistantProposalOut:
    return assistant.to_out(assistant.propose(db, user, settings, provider, project_id, data))


@router.post(
    "/projects/{project_id}/assistant/proposals/{proposal_id}/apply",
    response_model=AssistantProposalOut,
)
def apply_proposal(
    db: DbSession,
    user: CurrentUser,
    project_id: uuid.UUID,
    proposal_id: uuid.UUID,
    data: ProposalApply,
) -> AssistantProposalOut:
    return assistant.to_out(assistant.apply_proposal(db, user, project_id, proposal_id, data))


@router.post(
    "/projects/{project_id}/assistant/proposals/{proposal_id}/reject",
    response_model=AssistantProposalOut,
)
def reject_proposal(
    db: DbSession, user: CurrentUser, project_id: uuid.UUID, proposal_id: uuid.UUID
) -> AssistantProposalOut:
    return assistant.to_out(assistant.reject_proposal(db, user, project_id, proposal_id))
