"""The backoffice's view of plans and organizations. Every change goes in the activity log."""

import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.core.errors import AppError, not_found
from app.models import AdminAction, Organization, OrganizationMember, Plan, User
from app.services import organizations as orgs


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
    }


def organization_detail(db: Session, organization_id: uuid.UUID) -> dict[str, Any]:
    organization = db.get(Organization, organization_id)
    if organization is None:
        raise not_found("Organization")
    members = orgs.members_of(db, organization.id)
    return {
        **_organization_row(organization, len(members)),
        "members": [
            {
                "user_id": m.user_id,
                "username": m.user.username,
                "display_name": m.user.display_name,
                "role": m.role,
                "joined_at": m.joined_at,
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
    organization.updated_at = datetime.now(UTC)
    db.commit()
    return organization_detail(db, organization.id)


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
