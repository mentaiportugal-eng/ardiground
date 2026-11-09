"""Project workspace endpoints: wiring checks, feature availability and Ask Ardiground."""

import uuid

from fastapi import APIRouter, status
from pydantic import BaseModel

from app.ai.schemas.assistant import AssistantProposalOut, AssistantRequest, ProposalApply
from app.ai.services import project_assistant as assistant
from app.api.deps import AppSettings, CurrentUser, DbSession
from app.api.v1.ai import Provider
from app.circuit.board_profiles import PROFILES
from app.circuit.schemas.circuit import CircuitReport
from app.circuit.services.circuit_validator import validate_circuit
from app.core.errors import AppError
from app.firmware.schemas.firmware import CompileResult
from app.firmware.services.arduino_compiler import compile_firmware, source_hash, toolchain_reason
from app.model_3d.schemas.model import ModelComparison, ModelRevision
from app.model_3d.services import model_revision_service as revisions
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


class Capabilities(BaseModel):
    compile: Capability
    simulation: SimulationCapability
    enclosure_cad: Capability


@router.get("/capabilities", response_model=Capabilities)
def capabilities(settings: AppSettings, _: CurrentUser) -> Capabilities:
    """What the server can actually do. Each flag flips when its integration ships."""
    reason = toolchain_reason(settings)
    boards = sorted(slug for slug, profile in PROFILES.items() if profile.simulator)
    return Capabilities(
        compile=Capability(available=reason is None, reason=reason),
        simulation=SimulationCapability(
            available=reason is None,
            reason=reason
            and f"The simulator runs compiled code, and {reason[0].lower()}{reason[1:]}",
            boards=boards,
            limits=(
                "The built-in simulator runs compiled firmware for ATmega328 boards in your "
                "browser: pins, buttons, LEDs, buzzers, TM1637 digit displays and serial output. "
                "It "
                "doesn't model I2C or SPI displays, or sensors. Other boards can't be simulated "
                "yet."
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
    project = project_service.get_readable_project(db, user, project_id)
    if project.owner_id != user.id:
        raise AppError(status.HTTP_403_FORBIDDEN, "forbidden", "Only the owner can compile this.")
    spec = project_service.read_spec(project)
    if spec.board is None or not spec.firmware.files:
        raise AppError(status.HTTP_409_CONFLICT, "no_code", "There is no code to compile yet.")
    db.commit()  # A build can take minutes; don't hold a transaction open across it.
    result = compile_firmware(settings, spec.board.slug, spec.firmware.files)
    builds.record(db, project_id, result)
    return _build_out(result)


@router.get("/projects/{project_id}/firmware/build", response_model=BuildOut | None)
def latest_build(db: DbSession, user: CurrentUser, project_id: uuid.UUID) -> BuildOut | None:
    """The latest build, but only if it still matches the project's current code."""
    project = project_service.get_readable_project(db, user, project_id)
    spec = project_service.read_spec(project)
    build = builds.latest(db, project_id)
    if build is None or spec.board is None:
        return None
    if build.source_hash != source_hash(spec.board.slug, spec.firmware.files):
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
