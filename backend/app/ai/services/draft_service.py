"""Persistence and state transitions for the AI project creation flow."""

import uuid
from typing import Any

from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.providers.base import AIError, LLMProvider
from app.ai.schemas.draft import (
    AnalyzeRequest,
    DraftConfirm,
    DraftCreate,
    DraftErrorOut,
    DraftOut,
    ProposalOut,
    RecommendRequest,
    SelectedBoardOut,
    SelectedComponentOut,
    SelectionItem,
    SelectionUpdate,
)
from app.ai.schemas.project_analysis import ProjectAnalysis
from app.ai.services.hardware_recommender import recommend_hardware
from app.ai.services.metering import AIQuotaExceeded, MeteredLLM
from app.ai.services.project_generator import build_project_spec
from app.ai.services.requirement_analyzer import MAX_CLARIFICATION_ROUNDS, analyze_requirements
from app.core.config import Settings
from app.core.errors import AppError, not_found
from app.models import ProjectDraft, User
from app.project.services import builds
from app.project.services.project_orchestrator import build_project
from app.schemas.project_spec import ProjectSpec
from app.services import projects as project_service
from app.services.hardware import catalogue as catalogue_service
from app.services.hardware.compatibility import (
    CompatibilityReport,
    PartFacts,
    SelectedPart,
    load_catalogue_facts,
    validate_selection,
)


def _llm(
    provider: LLMProvider, db: Session, settings: Settings, draft: ProjectDraft, user: User
) -> MeteredLLM:
    return MeteredLLM(provider, db, settings, user.id, draft.id)


def _record_error(db: Session, draft: ProjectDraft, error: AIError) -> None:
    db.rollback()
    draft.error = {"code": error.code, "message": error.message, "retryable": error.retryable}
    db.commit()


def _raise_if_quota(error: AIError) -> None:
    if isinstance(error, AIQuotaExceeded):
        raise AppError(status.HTTP_429_TOO_MANY_REQUESTS, error.code, error.message) from error


def get_draft(db: Session, user: User, draft_id: uuid.UUID) -> ProjectDraft:
    draft = db.get(ProjectDraft, draft_id)
    if draft is None or draft.owner_id != user.id:
        raise not_found("Draft")
    return draft


def _require_open(draft: ProjectDraft) -> None:
    if draft.status == "confirmed":
        raise AppError(status.HTTP_409_CONFLICT, "draft_confirmed", "This draft is already saved.")


def _analysis(draft: ProjectDraft) -> ProjectAnalysis:
    if draft.analysis is None:
        raise AppError(status.HTTP_409_CONFLICT, "not_analyzed", "Analyse the project first.")
    return ProjectAnalysis.model_validate(draft.analysis)


def create_and_analyze(
    db: Session, user: User, settings: Settings, provider: LLMProvider, data: DraftCreate
) -> ProjectDraft:
    draft = ProjectDraft(
        id=uuid.uuid4(), owner_id=user.id, status="created", prompt=data.prompt.strip(), answers=[]
    )
    db.add(draft)
    db.commit()
    return analyze(db, user, settings, provider, draft.id, AnalyzeRequest())


def analyze(
    db: Session,
    user: User,
    settings: Settings,
    provider: LLMProvider,
    draft_id: uuid.UUID,
    data: AnalyzeRequest,
) -> ProjectDraft:
    draft = get_draft(db, user, draft_id)
    _require_open(draft)
    if data.answers:
        draft.answers = [*draft.answers, *[a.model_dump() for a in data.answers]]
        draft.clarification_rounds += 1
    draft.error = None
    try:
        analysis = analyze_requirements(
            _llm(provider, db, settings, draft, user),
            draft.prompt,
            AnalyzeRequest.model_validate({"answers": draft.answers}).answers,
            allow_questions=draft.clarification_rounds < MAX_CLARIFICATION_ROUNDS,
        )
    except AIError as error:
        _raise_if_quota(error)
        _record_error(db, draft, error)
        return draft
    draft.analysis = analysis.model_dump(mode="json")
    draft.status = "needs_clarification" if analysis.clarifying_questions else "analyzed"
    db.commit()
    return draft


def recommend(
    db: Session,
    user: User,
    settings: Settings,
    provider: LLMProvider,
    draft_id: uuid.UUID,
    data: RecommendRequest,
) -> ProjectDraft:
    draft = get_draft(db, user, draft_id)
    _require_open(draft)
    analysis = _analysis(draft)
    if draft.status == "needs_clarification":
        raise AppError(status.HTTP_409_CONFLICT, "needs_clarification", "Answer the questions.")
    draft.error = None
    facts = load_catalogue_facts(db)
    try:
        outcome = recommend_hardware(
            _llm(provider, db, settings, draft, user),
            analysis,
            facts,
            data.feedback,
            settings.ai_max_validation_attempts,
        )
    except AIError as error:
        _raise_if_quota(error)
        _record_error(db, draft, error)
        return draft
    draft.proposal = outcome.proposal.model_dump(mode="json")
    draft.selection = {
        "board_slug": outcome.proposal.board.board_slug,
        "components": [item.model_dump() for item in outcome.proposal.components],
    }
    draft.is_user_edited = False
    draft.status = "proposed" if outcome.accepted else "recommendation_failed"
    if not outcome.accepted:
        draft.error = {
            "code": "proposal_rejected",
            "message": "The AI could not produce hardware that passes validation.",
            "retryable": True,
        }
    db.commit()
    return draft


def _validate_stored(draft: ProjectDraft, facts: dict[str, PartFacts]) -> CompatibilityReport:
    selection = draft.selection or {}
    analysis = _analysis(draft)
    return validate_selection(
        facts[selection["board_slug"]],
        [
            SelectedPart(facts[item["slug"]], item["quantity"])
            for item in selection["components"]
            if item["slug"] in facts
        ],
        analysis.required_capabilities,
    )


def update_selection(
    db: Session, user: User, draft_id: uuid.UUID, data: SelectionUpdate
) -> ProjectDraft:
    """Apply the user's hardware choices. Validation is deterministic and calls no model."""
    draft = get_draft(db, user, draft_id)
    _require_open(draft)
    if draft.selection is None:
        raise AppError(status.HTTP_409_CONFLICT, "no_proposal", "No hardware proposal yet.")
    slugs = [item.slug for item in data.components]
    if len(slugs) != len(set(slugs)):
        raise AppError(422, "duplicate_component", "Each component can only be listed once.")
    facts = load_catalogue_facts(db, [data.board_slug, *slugs])
    missing = sorted({data.board_slug, *slugs} - facts.keys())
    if missing:
        raise AppError(422, "unknown_hardware", "That hardware is not in the catalogue.", missing)
    draft.selection = {
        "board_slug": data.board_slug,
        "components": [item.model_dump() for item in data.components],
    }
    draft.is_user_edited = True
    draft.error = None
    if draft.status == "recommendation_failed":
        draft.status = "proposed"
    db.commit()
    return draft


def confirm(
    db: Session,
    user: User,
    settings: Settings,
    provider: LLMProvider | None,
    draft_id: uuid.UUID,
    data: DraftConfirm,
) -> ProjectDraft:
    # Lock so a double submit cannot create two projects.
    draft = db.scalars(
        select(ProjectDraft)
        .where(ProjectDraft.id == draft_id, ProjectDraft.owner_id == user.id)
        .with_for_update()
    ).first()
    if draft is None:
        raise not_found("Draft")
    if draft.status == "confirmed":
        return draft
    if draft.status == "generating":
        raise AppError(status.HTTP_409_CONFLICT, "draft_generating", "This project is being built.")
    if draft.selection is None:
        raise AppError(status.HTTP_409_CONFLICT, "no_proposal", "No hardware proposal yet.")
    selection = draft.selection
    selected = load_catalogue_facts(
        db, [selection["board_slug"], *[item["slug"] for item in selection["components"]]]
    )
    report = _validate_stored(draft, selected)
    if report.errors() and not data.acknowledge_errors:
        raise AppError(
            status.HTTP_409_CONFLICT,
            "incompatible_selection",
            "This hardware has unresolved compatibility errors.",
            [check.message for check in report.errors()],
        )
    proposal = draft.proposal or {}
    spec = build_project_spec(
        prompt=draft.prompt,
        analysis=_analysis(draft),
        board_slug=selection["board_slug"],
        board_reason=(proposal.get("board") or {}).get("reason")
        if (proposal.get("board") or {}).get("board_slug") == selection["board_slug"]
        else None,
        components=[SelectionItem.model_validate(item) for item in selection["components"]],
        catalogue_gaps=proposal.get("catalogue_gaps", []),
        assumptions=proposal.get("assumptions", []),
        report=report,
    )
    previous_status = draft.status
    # Generation calls a model and can take minutes, so the row lock can't be held across it.
    draft.status = "generating"
    db.commit()
    try:
        llm = _llm(provider, db, settings, draft, user) if provider is not None else None
        generated = build_project(llm, settings, spec, selected, data.name)
        final = _with_notes(generated.spec, generated.problems)
        project = project_service.create_project_from_spec(
            db, user, name=data.name, description=data.description, spec=final
        )
        draft.project_id = project.id
        draft.status = "confirmed"
        db.commit()
    except Exception:
        db.rollback()
        draft.status = previous_status
        db.commit()
        raise
    if generated.build is not None:
        builds.record(db, project.id, generated.build)
    return draft


def _with_notes(spec: ProjectSpec, notes: list[str]) -> ProjectSpec:
    if not notes:
        return spec
    warnings = [*spec.documentation.warnings, *(note.strip()[:500] for note in notes)]
    documentation = spec.documentation.model_copy(update={"warnings": warnings[:100]})
    return spec.model_copy(update={"documentation": documentation})


def _card_status(report: CompatibilityReport, slug: str) -> Any:
    return report.status_of(slug)


def to_out(db: Session, draft: ProjectDraft) -> DraftOut:
    proposal_out: ProposalOut | None = None
    if draft.selection is not None and draft.analysis is not None:
        selection = draft.selection
        stored = draft.proposal or {}
        slugs = [selection["board_slug"], *[item["slug"] for item in selection["components"]]]
        facts = load_catalogue_facts(db, slugs)
        report = _validate_stored(draft, facts)
        board_reason = None
        if (stored.get("board") or {}).get("board_slug") == selection["board_slug"]:
            board_reason = stored["board"].get("reason")
        proposal_out = ProposalOut(
            board=SelectedBoardOut(
                detail=catalogue_service.get_component_detail(db, selection["board_slug"]),
                reason=board_reason,
                status=_card_status(report, selection["board_slug"]),
            ),
            components=[
                SelectedComponentOut(
                    detail=catalogue_service.get_component_detail(db, item["slug"]),
                    quantity=item["quantity"],
                    purpose=item.get("purpose"),
                    reason=item.get("reason"),
                    status=_card_status(report, item["slug"]),
                )
                for item in selection["components"]
            ],
            catalogue_gaps=stored.get("catalogue_gaps", []),
            assumptions=stored.get("assumptions", []),
            report=report,
            is_user_edited=draft.is_user_edited,
        )
    return DraftOut(
        id=draft.id,
        status=draft.status,
        prompt=draft.prompt,
        analysis=ProjectAnalysis.model_validate(draft.analysis) if draft.analysis else None,
        proposal=proposal_out,
        error=DraftErrorOut.model_validate(draft.error) if draft.error else None,
        project_id=draft.project_id,
        created_at=draft.created_at,
        updated_at=draft.updated_at,
    )
