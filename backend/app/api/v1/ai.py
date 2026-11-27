import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status

from app.ai.providers.base import AINotConfigured, LLMProvider
from app.ai.providers.factory import create_provider
from app.ai.schemas.draft import (
    AIStatus,
    AnalyzeRequest,
    DraftConfirm,
    DraftCreate,
    DraftOut,
    RecommendRequest,
    SelectionUpdate,
)
from app.ai.services import draft_service as service
from app.api.deps import AppSettings, CurrentUser, DbSession
from app.core.errors import AppError
from app.services import audit

router = APIRouter(prefix="/ai", tags=["ai"])


def get_llm_provider(settings: AppSettings, db: DbSession, user: CurrentUser) -> LLMProvider:
    # An organization can switch AI off for its members: nothing reaches a model then.
    audit.require_ai(db, user)
    try:
        provider = create_provider(settings)
        audit.record(db, user, "ai.used", "ai", provider.model)
        return provider
    except AINotConfigured as error:
        raise AppError(status.HTTP_503_SERVICE_UNAVAILABLE, error.code, error.message) from error


def get_optional_llm_provider(settings: AppSettings) -> LLMProvider | None:
    try:
        return create_provider(settings)
    except AINotConfigured:
        return None


Provider = Annotated[LLMProvider, Depends(get_llm_provider)]
OptionalProvider = Annotated[LLMProvider | None, Depends(get_optional_llm_provider)]


@router.get("/status", response_model=AIStatus)
def ai_status(settings: AppSettings, db: DbSession, user: CurrentUser) -> AIStatus:
    if not audit.ai_allowed(db, user):
        return AIStatus(
            available=False,
            provider=settings.ai_provider,
            model=None,
            reason="Your organization has turned AI assistance off for its members.",
        )
    try:
        provider = create_provider(settings)
    except AINotConfigured:
        return AIStatus(
            available=False,
            provider=settings.ai_provider,
            model=None,
            reason="No API key is configured on the server.",
        )
    return AIStatus(available=True, provider=provider.name, model=provider.model, reason=None)


@router.post("/drafts", response_model=DraftOut, status_code=status.HTTP_201_CREATED)
def create_draft(
    db: DbSession,
    user: CurrentUser,
    settings: AppSettings,
    provider: Provider,
    data: DraftCreate,
) -> DraftOut:
    return service.to_out(db, service.create_and_analyze(db, user, settings, provider, data))


@router.get("/drafts/{draft_id}", response_model=DraftOut)
def get_draft(db: DbSession, user: CurrentUser, draft_id: uuid.UUID) -> DraftOut:
    return service.to_out(db, service.get_draft(db, user, draft_id))


@router.post("/drafts/{draft_id}/analyze", response_model=DraftOut)
def analyze_draft(
    db: DbSession,
    user: CurrentUser,
    settings: AppSettings,
    provider: Provider,
    draft_id: uuid.UUID,
    data: AnalyzeRequest,
) -> DraftOut:
    return service.to_out(db, service.analyze(db, user, settings, provider, draft_id, data))


@router.post("/drafts/{draft_id}/recommend", response_model=DraftOut)
def recommend_hardware(
    db: DbSession,
    user: CurrentUser,
    settings: AppSettings,
    provider: Provider,
    draft_id: uuid.UUID,
    data: RecommendRequest,
) -> DraftOut:
    return service.to_out(db, service.recommend(db, user, settings, provider, draft_id, data))


@router.put("/drafts/{draft_id}/selection", response_model=DraftOut)
def update_selection(
    db: DbSession, user: CurrentUser, draft_id: uuid.UUID, data: SelectionUpdate
) -> DraftOut:
    return service.to_out(db, service.update_selection(db, user, draft_id, data))


@router.post("/drafts/{draft_id}/confirm", response_model=DraftOut)
def confirm_draft(
    db: DbSession,
    user: CurrentUser,
    settings: AppSettings,
    provider: OptionalProvider,
    draft_id: uuid.UUID,
    data: DraftConfirm,
) -> DraftOut:
    return service.to_out(db, service.confirm(db, user, settings, provider, draft_id, data))
