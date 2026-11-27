"""Evaluations (trials) for companies, and who may use the workspace at all.

An admin puts an organization on trial with an end date. Until then its members work as usual
under the trial's limits:

- downloads: factory files, KiCad projects, project files and Wokwi files stay on the platform
  unless the admin allows them;
- lookups: catalogue and library reads per member per UTC day, so the catalogue can't be
  scraped;
- AI: tokens per member per 24 hours, when the admin sets a lower figure than the plan's.

After the end date members can still sign in, see their organization and leave it, and nothing
else. With INDIVIDUAL_ACCESS off, people without an organization are in the same position: the
workspace is by invitation, through an organization's join link. Admins are never limited.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any, Literal

from fastapi import status
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import AppError
from app.models import Organization, OrganizationEvent, UsageCounter, User
from app.services import organizations as orgs

DEFAULT_DAILY_LOOKUPS = 2000
LOOKUP = "lookup"
DOWNLOAD = "download"
Access = Literal["ok", "trial_ended", "invite_only"]


def _now() -> datetime:
    return datetime.now(UTC)


def _today() -> date:
    return _now().date()


def on_trial(organization: Organization) -> bool:
    """On a trial that is still running."""
    return organization.trial_ends_at is not None and organization.trial_ends_at > _now()


def trial_of(organization: Organization) -> dict[str, Any] | None:
    if organization.trial_ends_at is None:
        return None
    return {
        "ends_at": organization.trial_ends_at,
        "ended": not on_trial(organization),
        "downloads": organization.trial_downloads,
        "daily_lookups": organization.trial_daily_lookups or DEFAULT_DAILY_LOOKUPS,
        "ai_daily_tokens": organization.trial_ai_daily_tokens,
    }


def access_of(settings: Settings, user: User, organization: Organization | None) -> Access:
    if user.is_admin:
        return "ok"
    if organization is None:
        return "ok" if settings.individual_access else "invite_only"
    if organization.trial_ends_at is not None and not on_trial(organization):
        return "trial_ended"
    return "ok"


ACCESS_MESSAGES: dict[str, tuple[str, str]] = {
    "trial_ended": (
        "trial_ended",
        "Your organization's evaluation has ended. Contact us to keep using Ardiground.",
    ),
    "invite_only": (
        "invite_only",
        "Ardiground is open by invitation. Open the join link your organization sent you.",
    ),
}


def _event(
    db: Session,
    user: User,
    organization_id: uuid.UUID,
    action: str,
    label: str,
    detail: dict[str, Any] | None = None,
) -> None:
    db.add(
        OrganizationEvent(
            organization_id=organization_id,
            actor_id=user.id,
            actor_username=user.username,
            action=action,
            target_type="trial",
            target_label=label[:255],
            detail=detail or {},
        )
    )


def count(db: Session, user: User, organization_id: uuid.UUID | None, kind: str) -> int:
    """Adds one to today's counter and returns the new count."""
    statement = (
        insert(UsageCounter)
        .values(user_id=user.id, day=_today(), kind=kind, organization_id=organization_id, count=1)
        .on_conflict_do_update(
            index_elements=["user_id", "day", "kind"],
            set_={"count": UsageCounter.count + 1},
        )
        .returning(UsageCounter.count)
    )
    return int(db.execute(statement).scalar_one())


def counts_today(db: Session, organization_id: uuid.UUID) -> dict[tuple[uuid.UUID, str], int]:
    rows = db.execute(
        select(UsageCounter.user_id, UsageCounter.kind, func.sum(UsageCounter.count))
        .where(UsageCounter.organization_id == organization_id, UsageCounter.day == _today())
        .group_by(UsageCounter.user_id, UsageCounter.kind)
    ).all()
    return {(user_id, kind): int(total) for user_id, kind, total in rows}


# ---- Checks the API runs


@dataclass
class Guard:
    """What a request may do, worked out once per request."""

    user: User | None
    organization: Organization | None

    @property
    def trial(self) -> bool:
        return (
            self.user is not None
            and not self.user.is_admin
            and self.organization is not None
            and on_trial(self.organization)
        )


def guard_for(db: Session, user: User | None) -> Guard:
    member = orgs.membership(db, user.id) if user is not None else None
    return Guard(user, member.organization if member else None)


def require_access(db: Session, settings: Settings, user: User | None) -> Guard:
    """Refuses the workspace to people whose trial ended, or who need an invitation."""
    guard = guard_for(db, user)
    if user is None:
        return guard  # the endpoint itself decides whether signing in is needed
    access = access_of(settings, user, guard.organization)
    if access != "ok":
        code, message = ACCESS_MESSAGES[access]
        raise AppError(status.HTTP_403_FORBIDDEN, code, message)
    return guard


def count_lookup(db: Session, guard: Guard) -> None:
    """Counts a catalogue or library read on trial, and refuses it past the daily limit."""
    if not guard.trial:
        return
    assert guard.user is not None and guard.organization is not None  # noqa: S101
    organization = guard.organization
    limit = organization.trial_daily_lookups or DEFAULT_DAILY_LOOKUPS
    used = count(db, guard.user, organization.id, LOOKUP)
    if used == limit + 1:
        _event(db, guard.user, organization.id, "trial.lookup_limit", "catalogue", {"limit": limit})
    db.commit()
    if used > limit:
        raise AppError(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "trial_limit",
            f"Your evaluation allows {limit} catalogue and library lookups a day, and today's "
            "are used. They start again at midnight UTC.",
        )


def allow_download(db: Session, user: User, what: str, label: str, log: bool = True) -> None:
    """Lets a file leave the platform, or refuses it on a trial without downloads.

    Either way it goes in the organization's activity log.
    """
    guard = guard_for(db, user)
    organization = guard.organization
    if organization is None or user.is_admin:
        return
    if guard.trial and not organization.trial_downloads:
        _event(db, user, organization.id, "trial.download_blocked", label, {"file": what})
        db.commit()
        raise AppError(
            status.HTTP_403_FORBIDDEN,
            "trial_downloads_off",
            "Downloads aren't part of your evaluation: you can design, check and preview "
            "boards here. Contact us to get the files.",
        )
    if guard.trial:
        count(db, user, organization.id, DOWNLOAD)
    if log:
        _event(db, user, organization.id, "download", label, {"file": what})
    db.commit()
