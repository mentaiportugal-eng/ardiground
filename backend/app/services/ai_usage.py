"""How much AI a person has used, against the limit their plan gives them.

The limit is a rolling 24 hours, the same window the quota check in ai/services/metering.py
uses: tokens count until they are 24 hours old, then free up again.
"""

import uuid
from collections.abc import Iterable
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import Date, cast, func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.models import AIUsageEvent
from app.services.organizations import ai_daily_limit

WINDOW = timedelta(hours=24)
HISTORY_DAYS = 7


def _tokens() -> Any:
    return func.coalesce(func.sum(AIUsageEvent.input_tokens + AIUsageEvent.output_tokens), 0)


def usage_for(db: Session, settings: Settings, user_id: uuid.UUID) -> dict[str, Any]:
    now = datetime.now(UTC)
    since = now - WINDOW
    used = int(
        db.scalar(
            select(_tokens()).where(
                AIUsageEvent.user_id == user_id, AIUsageEvent.created_at >= since
            )
        )
        or 0
    )
    limit = ai_daily_limit(db, settings, user_id)
    oldest = db.scalar(
        select(func.min(AIUsageEvent.created_at)).where(
            AIUsageEvent.user_id == user_id, AIUsageEvent.created_at >= since
        )
    )
    everyone = int(db.scalar(select(_tokens()).where(AIUsageEvent.created_at >= since)) or 0)

    first_day = now.date() - timedelta(days=HISTORY_DAYS - 1)
    day = cast(func.timezone("UTC", AIUsageEvent.created_at), Date)
    per_day: dict[date, int] = {
        row[0]: int(row[1])
        for row in db.execute(
            select(day, _tokens())
            .where(
                AIUsageEvent.user_id == user_id,
                AIUsageEvent.created_at
                >= datetime.combine(first_day, datetime.min.time(), tzinfo=UTC),
            )
            .group_by(day)
        )
    }
    return {
        "used_24h": used,
        "limit_24h": limit,
        "remaining_24h": None if limit is None else max(limit - used, 0),
        "exhausted": limit is not None and used >= limit,
        # When the earliest tokens still counted turn 24 hours old and free up.
        "frees_from": oldest + WINDOW if oldest is not None and used > 0 else None,
        # The server-wide limit (everyone together) is reached: AI is paused for everyone.
        "paused_for_everyone": everyone >= settings.ai_daily_tokens_global,
        "by_day": [
            {
                "day": first_day + timedelta(days=i),
                "tokens": int(per_day.get(first_day + timedelta(days=i), 0)),
            }
            for i in range(HISTORY_DAYS)
        ],
    }


def tokens_24h_by_user(db: Session, user_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, int]:
    ids = list(user_ids)
    if not ids:
        return {}
    rows = db.execute(
        select(AIUsageEvent.user_id, _tokens())
        .where(
            AIUsageEvent.user_id.in_(ids),
            AIUsageEvent.created_at >= datetime.now(UTC) - WINDOW,
        )
        .group_by(AIUsageEvent.user_id)
    ).all()
    return {user_id: int(tokens) for user_id, tokens in rows}
