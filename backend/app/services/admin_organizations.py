"""The backoffice's view of plans and organizations. Every change goes in the activity log."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.config import Settings
from app.core.errors import AppError, not_found
from app.core.security import hash_token, new_token
from app.models import (
    AdminAction,
    Organization,
    OrganizationEvent,
    OrganizationInvite,
    OrganizationMember,
    Plan,
    User,
)
from app.services import organizations as orgs
from app.services import trials
from app.services.ai_usage import tokens_24h_by_user

# A join link an admin makes for a company lasts longer than a member's: it goes by email.
ADMIN_INVITE_DAYS = 14
MAX_TRIAL_DAYS = 366


def _log(
    db: Session,
    actor: User,
    action: str,
    target_type: str,
    target_id: uuid.UUID,
    label: str,
    detail: dict[str, Any] | None = None,
) -> None:
    db.add(
        AdminAction(
            actor_id=actor.id,
            actor_username=actor.username,
            action=action,
            target_type=target_type,
            target_id=str(target_id),
            target_label=label[:255],
            detail=detail or {},
        )
    )


def _contains(text: str) -> str:
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


# ---- Plans


def list_plans(db: Session) -> list[dict[str, Any]]:
    counts = dict(
        db.execute(select(Organization.plan_id, func.count()).group_by(Organization.plan_id)).all()
    )
    return [
        {**_plan_fields(plan), "organizations": int(counts.get(plan.id, 0))}
        for plan in db.scalars(select(Plan).order_by(Plan.sort_order, Plan.name))
    ]


def _plan_fields(plan: Plan) -> dict[str, Any]:
    return {
        "id": plan.id,
        "code": plan.code,
        "name": plan.name,
        "description": plan.description,
        "kind": plan.kind,
        "is_custom": plan.is_custom,
        "self_serve": plan.self_serve,
        "active": plan.active,
        "sort_order": plan.sort_order,
        "max_members": plan.max_members,
        "ai_daily_tokens_per_member": plan.ai_daily_tokens_per_member,
    }


def create_plan(db: Session, actor: User, fields: dict[str, Any]) -> Plan:
    if db.scalar(select(Plan.id).where(Plan.code == fields["code"])) is not None:
        raise AppError(status.HTTP_409_CONFLICT, "plan_exists", "A plan with that code exists.")
    plan = Plan(kind="enterprise", **fields)
    db.add(plan)
    db.flush()
    _log(db, actor, "create_plan", "plan", plan.id, plan.name)
    db.commit()
    return plan


def update_plan(db: Session, actor: User, plan_id: uuid.UUID, changes: dict[str, Any]) -> Plan:
    plan = db.get(Plan, plan_id)
    if plan is None:
        raise not_found("Plan")
    if plan.kind == "individual" and (
        changes.get("active") is False or "max_members" in changes or "is_custom" in changes
    ):
        raise AppError(
            status.HTTP_409_CONFLICT,
            "individual_plan",
            "The Individual plan is always on, for one person.",
        )
    before = {key: getattr(plan, key) for key in changes}
    for key, value in changes.items():
        setattr(plan, key, value)
    changed = {
        key: {"from": before[key], "to": value}
        for key, value in changes.items()
        if before[key] != value
    }
    if changed:
        _log(db, actor, "update_plan", "plan", plan.id, plan.name, changed)
    db.commit()
    return plan


# ---- Organizations


def list_organizations(
    db: Session, q: str, which: str, page: int, page_size: int
) -> dict[str, Any]:
    members = (
        select(func.count())
        .select_from(OrganizationMember)
        .where(OrganizationMember.organization_id == Organization.id)
        .correlate(Organization)
        .scalar_subquery()
    )
    conditions: list[Any] = []
    if q:
        conditions.append(or_(Organization.name.ilike(_contains(q), escape="\\")))
    if which == "custom_pending":
        conditions.append(Organization.custom_requested_at.is_not(None))
    total = int(db.scalar(select(func.count()).select_from(Organization).where(*conditions)) or 0)
    rows = db.execute(
        select(Organization, members)
        .options(joinedload(Organization.plan))
        .where(*conditions)
        .order_by(Organization.created_at.desc(), Organization.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [_organization_row(organization, count) for organization, count in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


def _organization_row(organization: Organization, member_count: int) -> dict[str, Any]:
    return {
        "id": organization.id,
        "name": organization.name,
        "website": organization.website,
        "size": organization.size,
        "country": organization.country,
        "plan_code": organization.plan.code,
        "plan_name": organization.plan.name,
        "plan_is_custom": organization.plan.is_custom,
        "limits": orgs.limits_of(organization),
        "custom_limits": organization.custom_limits or {},
        "custom_pending": organization.custom_requested_at is not None,
        "member_count": int(member_count or 0),
        "created_at": organization.created_at,
        "trial": trials.trial_of(organization),
    }


def organization_detail(db: Session, organization_id: uuid.UUID) -> dict[str, Any]:
    organization = db.get(Organization, organization_id)
    if organization is None:
        raise not_found("Organization")
    members = orgs.members_of(db, organization.id)
    used = trials.counts_today(db, organization.id)
    tokens = tokens_24h_by_user(db, (m.user_id for m in members))
    return {
        **_organization_row(organization, len(members)),
        "members": [
            {
                "user_id": m.user_id,
                "username": m.user.username,
                "display_name": m.user.display_name,
                "role": m.role,
                "joined_at": m.joined_at,
                "lookups_today": used.get((m.user_id, trials.LOOKUP), 0),
                "downloads_today": used.get((m.user_id, trials.DOWNLOAD), 0),
                "ai_tokens_24h": tokens.get(m.user_id, 0),
            }
            for m in members
        ],
    }


def update_organization(
    db: Session,
    actor: User,
    organization_id: uuid.UUID,
    plan_code: str | None,
    custom_limits: dict[str, int | None] | None,
    trial: dict[str, Any] | None = None,
    trial_sent: bool = False,
) -> dict[str, Any]:
    """Moves an organization to any active enterprise plan, and sets agreed custom limits.

    Admins may move an organization to a plan with fewer seats than it has members; nobody
    is removed, but no one new can join until there is room.
    """
    organization = db.get(Organization, organization_id)
    if organization is None:
        raise not_found("Organization")
    if plan_code is not None and plan_code != organization.plan.code:
        plan = db.scalar(select(Plan).where(Plan.code == plan_code))
        if plan is None or not plan.active or plan.kind != "enterprise":
            raise AppError(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "plan_unavailable",
                "That plan can't be used.",
            )
        _log(
            db,
            actor,
            "change_organization_plan",
            "organization",
            organization.id,
            organization.name,
            {"from": organization.plan.name, "to": plan.name},
        )
        organization.plan = plan
        if not plan.is_custom:
            organization.custom_requested_at = None
    if custom_limits is not None:
        if not organization.plan.is_custom:
            raise AppError(
                status.HTTP_409_CONFLICT,
                "not_custom",
                "Custom limits apply only to an organization on a custom plan.",
            )
        organization.custom_limits = {
            key: value for key, value in custom_limits.items() if key in orgs.LIMIT_KEYS
        }
        organization.custom_requested_at = None  # set up: no longer waiting for the team
        _log(
            db,
            actor,
            "set_custom_limits",
            "organization",
            organization.id,
            organization.name,
            {"limits": organization.custom_limits},
        )
    if trial_sent:
        _set_trial(db, actor, organization, trial)
    organization.updated_at = datetime.now(UTC)
    db.commit()
    return organization_detail(db, organization.id)


def _set_trial(
    db: Session, actor: User, organization: Organization, trial: dict[str, Any] | None
) -> None:
    """Puts the organization on an evaluation, changes it, or (with None) removes it."""
    if trial is None:
        if organization.trial_ends_at is None:
            return
        organization.trial_ends_at = None
        organization.trial_downloads = False
        organization.trial_daily_lookups = None
        organization.trial_ai_daily_tokens = None
        _log(db, actor, "remove_trial", "organization", organization.id, organization.name)
        return
    ends_at: datetime = trial["ends_at"]
    if ends_at.tzinfo is None:
        ends_at = ends_at.replace(tzinfo=UTC)
    if ends_at > datetime.now(UTC) + timedelta(days=MAX_TRIAL_DAYS):
        raise AppError(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "trial_too_long",
            "An evaluation can last a year at most.",
        )
    organization.trial_ends_at = ends_at
    organization.trial_downloads = bool(trial.get("downloads", False))
    organization.trial_daily_lookups = trial.get("daily_lookups")
    organization.trial_ai_daily_tokens = trial.get("ai_daily_tokens")
    _log(
        db,
        actor,
        "set_trial",
        "organization",
        organization.id,
        organization.name,
        {
            "ends_at": ends_at.isoformat(),
            "downloads": organization.trial_downloads,
            "daily_lookups": organization.trial_daily_lookups,
            "ai_daily_tokens": organization.trial_ai_daily_tokens,
        },
    )


def _invite(
    db: Session, settings: Settings, actor: User, organization: Organization, role: str
) -> dict[str, Any]:
    token = new_token()
    invite = OrganizationInvite(
        organization_id=organization.id,
        token_hash=hash_token(token),
        role=role,
        created_by_id=actor.id,
        expires_at=datetime.now(UTC) + timedelta(days=ADMIN_INVITE_DAYS),
    )
    db.add(invite)
    _log(
        db,
        actor,
        "create_invite",
        "organization",
        organization.id,
        organization.name,
        {"role": role},
    )
    base = settings.public_base_url.rstrip("/")
    return {"url": f"{base}/join/{token}", "role": role, "expires_at": invite.expires_at}


def create_evaluation(
    db: Session,
    settings: Settings,
    actor: User,
    details: dict[str, Any],
    plan_code: str,
    trial: dict[str, Any],
    invite_role: str,
) -> dict[str, Any]:
    """A company's evaluation: an organization with no owner yet, on trial, and a join link.

    With no owner, nobody in it can change its plan; the admin who joins first runs it.
    """
    plan = db.scalar(select(Plan).where(Plan.code == plan_code))
    if plan is None or not plan.active or plan.kind != "enterprise":
        raise AppError(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "plan_unavailable", "That plan can't be used."
        )
    organization = Organization(**details, plan=plan, custom_limits={}, created_by_id=None)
    db.add(organization)
    db.flush()
    _log(db, actor, "create_evaluation", "organization", organization.id, organization.name)
    _set_trial(db, actor, organization, trial)
    invite = _invite(db, settings, actor, organization, invite_role)
    db.commit()
    return {"organization": organization_detail(db, organization.id), "invite": invite}


def create_invite(
    db: Session, settings: Settings, actor: User, organization_id: uuid.UUID, role: str
) -> dict[str, Any]:
    organization = db.get(Organization, organization_id)
    if organization is None:
        raise not_found("Organization")
    invite = _invite(db, settings, actor, organization, role)
    db.commit()
    return invite


def organization_events(
    db: Session, organization_id: uuid.UUID, page: int, page_size: int
) -> dict[str, Any]:
    if db.get(Organization, organization_id) is None:
        raise not_found("Organization")
    where = OrganizationEvent.organization_id == organization_id
    total = int(db.scalar(select(func.count()).select_from(OrganizationEvent).where(where)) or 0)
    items = list(
        db.scalars(
            select(OrganizationEvent)
            .where(where)
            .order_by(OrganizationEvent.created_at.desc(), OrganizationEvent.id)
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    )
    return {"items": items, "total": total, "page": page, "page_size": page_size}


def counts(db: Session) -> dict[str, int]:
    return {
        "organizations": int(db.scalar(select(func.count()).select_from(Organization)) or 0),
        "custom_requests": int(
            db.scalar(
                select(func.count())
                .select_from(Organization)
                .where(Organization.custom_requested_at.is_not(None))
            )
            or 0
        ),
    }
