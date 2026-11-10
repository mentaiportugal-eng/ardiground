"""Quota enforcement and usage recording around every model call."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import TypeVar

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.ai.providers.base import AIError, LLMProvider, LLMResult
from app.core.config import Settings
from app.models import AIUsageEvent
from app.services.organizations import ai_daily_limit

T = TypeVar("T", bound=BaseModel)


class AIQuotaExceeded(AIError):
    code = "ai_quota_exceeded"
    message = "The daily AI usage limit has been reached. Please try again tomorrow."
    retryable = False


class MeteredLLM:
    """Wraps a provider for one task. Commits before each call so no transaction stays open."""

    def __init__(
        self,
        provider: LLMProvider,
        db: Session,
        settings: Settings,
        user_id: uuid.UUID,
        draft_id: uuid.UUID | None,
    ) -> None:
        self._provider = provider
        self._db = db
        self._settings = settings
        self._user_id = user_id
        self._draft_id = draft_id

    def _tokens_since(self, since: datetime, user_id: uuid.UUID | None) -> int:
        statement = select(
            func.coalesce(func.sum(AIUsageEvent.input_tokens + AIUsageEvent.output_tokens), 0)
        ).where(AIUsageEvent.created_at >= since)
        if user_id is not None:
            statement = statement.where(AIUsageEvent.user_id == user_id)
        return int(self._db.scalar(statement) or 0)

    def _ensure_quota(self) -> None:
        since = datetime.now(UTC) - timedelta(hours=24)
        # The person's plan decides their share (None: no per-person limit); the server's
        # global limit applies to everyone together.
        per_person = ai_daily_limit(self._db, self._settings, self._user_id)
        if (
            per_person is not None and self._tokens_since(since, self._user_id) >= per_person
        ) or self._tokens_since(since, None) >= self._settings.ai_daily_tokens_global:
            raise AIQuotaExceeded

    def generate(self, stage: str, *, system: str, user: str, output_type: type[T]) -> T:
        self._ensure_quota()
        self._db.commit()
        result: LLMResult[T] = self._provider.generate(
            system=system,
            user=user,
            output_type=output_type,
            max_tokens=self._settings.ai_max_output_tokens,
        )
        self._db.add(
            AIUsageEvent(
                user_id=self._user_id,
                draft_id=self._draft_id,
                stage=stage,
                provider=self._provider.name,
                model=result.model,
                input_tokens=result.input_tokens,
                output_tokens=result.output_tokens,
            )
        )
        self._db.commit()
        return result.output
