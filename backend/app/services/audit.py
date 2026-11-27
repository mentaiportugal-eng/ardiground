"""The organization's activity log, and the security switches it sets for its members.

A person with no organization is on their own: nothing is logged and nothing is restricted.
Events say who did what to which project or member; they never carry a project's contents.
"""

import uuid
from typing import Any

from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.models import OrganizationEvent, User
from app.services import organizations as orgs


def record(
    db: Session,
    user: User,
    action: str,
    target_type: str,
    label: str,
    detail: dict[str, Any] | None = None,
) -> None:
    """Writes an event for the person's organization, if they belong to one."""
    member = orgs.membership(db, user.id)
    if member is None:
        return
    db.add(
        OrganizationEvent(
            organization_id=member.organization_id,
            actor_id=user.id,
            actor_username=user.username,
            action=action,
            target_type=target_type,
            target_label=label[:255],
            detail=detail or {},
        )
    )


def events_of(
    db: Session, organization_id: uuid.UUID, limit: int = 100, offset: int = 0
) -> list[OrganizationEvent]:
    return list(
        db.scalars(
            select(OrganizationEvent)
            .where(OrganizationEvent.organization_id == organization_id)
            .order_by(OrganizationEvent.created_at.desc(), OrganizationEvent.id)
            .limit(limit)
            .offset(offset)
        )
    )


def require_public_sharing(db: Session, user: User) -> None:
    """Refuses a public project when the person's organization doesn't allow them."""
    member = orgs.membership(db, user.id)
    if member is not None and not member.organization.allow_public_sharing:
        raise AppError(
            status.HTTP_403_FORBIDDEN,
            "sharing_disabled",
            "Your organization doesn't allow public projects. Keep this one private.",
        )


def ai_allowed(db: Session, user: User) -> bool:
    member = orgs.membership(db, user.id)
    return member is None or member.organization.allow_ai


def require_ai(db: Session, user: User) -> None:
    """Refuses AI help when the person's organization has switched it off."""
    if not ai_allowed(db, user):
        raise AppError(
            status.HTTP_403_FORBIDDEN,
            "ai_disabled",
            "Your organization has turned AI assistance off for its members.",
        )
