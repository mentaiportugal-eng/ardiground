"""Individual and enterprise accounts: plans, organizations, members and join links.

A person with no organization is Individual. Creating an organization, or joining one with a
link, makes them Enterprise. One organization per person. Roles:

- owner: everything, including changing the plan and other people's roles. Can't leave while
  others are still members.
- admin: edits details, makes join links for members, removes members.
- member: sees the organization and its members.

There are no payments. A plan sets limits; Enterprise Custom gets limits an admin sets per
organization in the backoffice.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.core.config import Settings
from app.core.errors import AppError, not_found
from app.core.security import hash_token, new_token
from app.models import (
    INDIVIDUAL_PLAN,
    Organization,
    OrganizationInvite,
    OrganizationMember,
    Plan,
    User,
)

LIMIT_KEYS = ("max_members", "ai_daily_tokens_per_member")
INVITE_DAYS = 7
ROLES = ("owner", "admin", "member")


def _error(code: str, message: str, http: int = status.HTTP_409_CONFLICT) -> AppError:
    return AppError(http, code, message)


# ---- Plans and limits


def individual_plan(db: Session) -> Plan:
    plan = db.scalar(select(Plan).where(Plan.code == INDIVIDUAL_PLAN))
    if plan is None:  # pragma: no cover - created by migration 0011
        raise RuntimeError("the Individual plan is missing; run the migrations")
    return plan


def offered_plans(db: Session) -> list[Plan]:
    """Plans a person can pick themselves: active and self-serve, Individual first."""
    return list(
        db.scalars(
            select(Plan).where(Plan.active, Plan.self_serve).order_by(Plan.sort_order, Plan.name)
        )
    )


def limits_of(organization: Organization) -> dict[str, int | None]:
    """The limits that apply: the plan's, overridden by agreed custom limits on a custom plan."""
    plan = organization.plan
    limits: dict[str, int | None] = {key: getattr(plan, key) for key in LIMIT_KEYS}
    if plan.is_custom:
        for key in LIMIT_KEYS:
            if key in (organization.custom_limits or {}):
                limits[key] = organization.custom_limits[key]
    return limits


def membership(db: Session, user_id: uuid.UUID) -> OrganizationMember | None:
    return db.scalar(
        select(OrganizationMember)
        .options(joinedload(OrganizationMember.organization).joinedload(Organization.plan))
        .where(OrganizationMember.user_id == user_id)
    )


def ai_daily_limit(db: Session, settings: Settings, user_id: uuid.UUID) -> int | None:
    """Tokens one person may use in 24 hours: from their organization's plan, else the default.

    None means the plan sets no per-person limit (the server's global limit still applies).
    """
    member = membership(db, user_id)
    if member is None:
        plan_limit = individual_plan(db).ai_daily_tokens_per_member
        return plan_limit if plan_limit is not None else settings.ai_daily_tokens_per_user
    limit = limits_of(member.organization)["ai_daily_tokens_per_member"]
    organization = member.organization
    trial = organization.trial_ai_daily_tokens
    ends_at = organization.trial_ends_at
    if trial is not None and ends_at is not None and ends_at > datetime.now(UTC):
        return trial if limit is None else min(limit, trial)
    return limit


def member_count(db: Session, organization_id: uuid.UUID) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(OrganizationMember)
            .where(OrganizationMember.organization_id == organization_id)
        )
        or 0
    )


def _check_room(db: Session, organization: Organization, adding: int = 1) -> None:
    limit = limits_of(organization)["max_members"]
    if limit is not None and member_count(db, organization.id) + adding > limit:
        raise _error(
            "organization_full",
            f"This organization's plan allows {limit} members, and it has no room left.",
        )


def _self_serve_plan(db: Session, code: str) -> Plan:
    plan = db.scalar(select(Plan).where(Plan.code == code))
    if plan is None or not plan.active or not plan.self_serve or plan.kind != "enterprise":
        raise _error(
            "plan_unavailable", "That plan can't be chosen.", status.HTTP_422_UNPROCESSABLE_CONTENT
        )
    return plan


# ---- Account choice


def account_of(db: Session, user: User, settings: Settings) -> dict[str, Any]:
    """What /auth/me says about the person's account."""
    from app.services import trials  # trials builds on this module

    member = membership(db, user.id)
    if member is None:
        plan = individual_plan(db)
        return {
            "type": "individual",
            # Everyone is asked once on first sign-in after migration 0011, existing accounts too.
            "needs_choice": user.account_chosen_at is None,
            "plan": {"code": plan.code, "name": plan.name},
            "organization": None,
            "access": trials.access_of(settings, user, None),
            "individual_access": settings.individual_access or user.is_admin,
            "trial": None,
        }
    organization = member.organization
    return {
        "type": "enterprise",
        "needs_choice": False,
        "access": trials.access_of(settings, user, organization),
        "individual_access": settings.individual_access or user.is_admin,
        "trial": trials.trial_of(organization),
        "plan": {"code": organization.plan.code, "name": organization.plan.name},
        "organization": {
            "id": organization.id,
            "name": organization.name,
            "role": member.role,
            "allow_public_sharing": organization.allow_public_sharing,
            "allow_ai": organization.allow_ai,
        },
    }


def choose_individual(db: Session, user: User) -> None:
    if membership(db, user.id) is not None:
        raise _error("in_organization", "Leave your organization first.")
    user.account_chosen_at = user.account_chosen_at or datetime.now(UTC)
    db.commit()


# ---- Organizations


def create_organization(
    db: Session, user: User, details: dict[str, Any], plan_code: str
) -> OrganizationMember:
    if membership(db, user.id) is not None:
        raise _error("in_organization", "You already belong to an organization.")
    plan = _self_serve_plan(db, plan_code)
    now = datetime.now(UTC)
    organization = Organization(
        **details,
        plan=plan,
        custom_limits={},
        custom_requested_at=now if plan.is_custom else None,
        created_by_id=user.id,
    )
    member = OrganizationMember(organization=organization, user_id=user.id, role="owner")
    db.add_all([organization, member])
    user.account_chosen_at = user.account_chosen_at or now
    db.commit()
    return member


def require_member(db: Session, user: User, roles: tuple[str, ...] = ROLES) -> OrganizationMember:
    member = membership(db, user.id)
    if member is None:
        raise _error(
            "no_organization", "You don't belong to an organization.", status.HTTP_404_NOT_FOUND
        )
    if member.role not in roles:
        raise _error(
            "forbidden",
            "Your role in this organization can't do that.",
            status.HTTP_403_FORBIDDEN,
        )
    return member


def update_details(db: Session, member: OrganizationMember, details: dict[str, Any]) -> None:
    for key, value in details.items():
        setattr(member.organization, key, value)
    db.commit()


def change_plan(db: Session, member: OrganizationMember, plan_code: str) -> None:
    organization = member.organization
    plan = _self_serve_plan(db, plan_code)
    if plan.id == organization.plan_id:
        return
    previous = organization.plan
    organization.plan = plan
    if plan.is_custom:
        organization.custom_requested_at = datetime.now(UTC)
    limit = limits_of(organization)["max_members"]
    if limit is not None and member_count(db, organization.id) > limit:
        organization.plan = previous
        raise _error(
            "too_many_members",
            f"{plan.name} allows {limit} members. Remove some members first.",
        )
    db.commit()


# ---- Members


def members_of(db: Session, organization_id: uuid.UUID) -> list[OrganizationMember]:
    order = {"owner": 0, "admin": 1, "member": 2}
    members = list(
        db.scalars(
            select(OrganizationMember)
            .options(joinedload(OrganizationMember.user))
            .where(OrganizationMember.organization_id == organization_id)
        )
    )
    return sorted(members, key=lambda m: (order[m.role], m.joined_at))


def _member_in(db: Session, organization_id: uuid.UUID, member_id: uuid.UUID) -> OrganizationMember:
    target = db.get(OrganizationMember, member_id)
    if target is None or target.organization_id != organization_id:
        raise not_found("Member")
    return target


def change_role(db: Session, actor: OrganizationMember, member_id: uuid.UUID, role: str) -> None:
    """Owners only. The owner role moves with transfer_ownership, not here."""
    target = _member_in(db, actor.organization_id, member_id)
    if target.role == "owner" or role not in ("admin", "member"):
        raise _error("role_unchangeable", "The owner's role can't be changed here.")
    target.role = role
    db.commit()


def transfer_ownership(db: Session, actor: OrganizationMember, member_id: uuid.UUID) -> None:
    target = _member_in(db, actor.organization_id, member_id)
    if target.id == actor.id:
        return
    target.role = "owner"
    actor.role = "admin"
    db.commit()


def remove_member(db: Session, actor: OrganizationMember, member_id: uuid.UUID) -> None:
    target = _member_in(db, actor.organization_id, member_id)
    if target.id == actor.id:
        raise _error("remove_self", "To leave the organization, use Leave instead.")
    if target.role == "owner" or (actor.role == "admin" and target.role == "admin"):
        raise _error("forbidden", "Your role can't remove that person.", status.HTTP_403_FORBIDDEN)
    db.delete(target)
    db.commit()


def leave(db: Session, member: OrganizationMember) -> None:
    """Leaves the organization. The owner can only leave as its last member, which deletes it."""
    organization = member.organization
    if member.role == "owner":
        if member_count(db, organization.id) > 1:
            raise _error(
                "owner_must_transfer",
                "Make someone else the owner before you leave.",
            )
        db.delete(organization)
    else:
        db.delete(member)
    db.commit()


# ---- Join links


def create_invite(
    db: Session, actor: OrganizationMember, role: str
) -> tuple[OrganizationInvite, str]:
    if role == "admin" and actor.role != "owner":
        raise _error("forbidden", "Only the owner can invite admins.", status.HTTP_403_FORBIDDEN)
    token = new_token()
    invite = OrganizationInvite(
        organization_id=actor.organization_id,
        token_hash=hash_token(token),
        role=role,
        created_by_id=actor.user_id,
        expires_at=datetime.now(UTC) + timedelta(days=INVITE_DAYS),
    )
    db.add(invite)
    db.commit()
    return invite, token


def open_invites(db: Session, organization_id: uuid.UUID) -> list[OrganizationInvite]:
    now = datetime.now(UTC)
    return list(
        db.scalars(
            select(OrganizationInvite)
            .where(
                OrganizationInvite.organization_id == organization_id,
                OrganizationInvite.revoked_at.is_(None),
                OrganizationInvite.expires_at > now,
            )
            .order_by(OrganizationInvite.created_at.desc())
        )
    )


def revoke_invite(db: Session, actor: OrganizationMember, invite_id: uuid.UUID) -> None:
    invite = db.get(OrganizationInvite, invite_id)
    if invite is None or invite.organization_id != actor.organization_id:
        raise not_found("Invite")
    invite.revoked_at = invite.revoked_at or datetime.now(UTC)
    db.commit()


def find_invite(db: Session, token: str) -> OrganizationInvite:
    """A usable invite, or 404 for unknown, revoked and expired ones alike."""
    if not 10 <= len(token) <= 200:
        raise _error(
            "invite_invalid",
            "This invite link has expired or been turned off. Ask for a new one.",
            status.HTTP_404_NOT_FOUND,
        )
    invite = db.scalar(
        select(OrganizationInvite).where(OrganizationInvite.token_hash == hash_token(token))
    )
    if invite is None or invite.revoked_at is not None or invite.expires_at <= datetime.now(UTC):
        raise _error(
            "invite_invalid",
            "This invite link has expired or been turned off. Ask for a new one.",
            status.HTTP_404_NOT_FOUND,
        )
    return invite


def accept_invite(db: Session, user: User, token: str) -> OrganizationMember:
    invite = find_invite(db, token)
    current = membership(db, user.id)
    if current is not None:
        if current.organization_id == invite.organization_id:
            return current
        raise _error(
            "in_organization",
            "You already belong to another organization. Leave it first.",
        )
    organization = db.get(Organization, invite.organization_id)
    assert organization is not None  # noqa: S101  # cascade keeps invites with organizations
    _check_room(db, organization)
    member = OrganizationMember(organization=organization, user_id=user.id, role=invite.role)
    db.add(member)
    invite.uses += 1
    user.account_chosen_at = user.account_chosen_at or datetime.now(UTC)
    db.commit()
    return member
