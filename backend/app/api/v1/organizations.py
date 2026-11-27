"""Individual and enterprise accounts: choosing a type, organizations, members and join links."""

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Query, Response, status

from app.api.deps import AppSettings, CurrentUser, DbSession
from app.core.errors import AppError
from app.models import Organization, OrganizationMember
from app.schemas.organizations import (
    AIUsageOut,
    EventOut,
    InviteCreate,
    InviteCreated,
    InviteOut,
    InvitePreview,
    Limits,
    MemberOut,
    OrganizationCreate,
    OrganizationOut,
    OrganizationUpdate,
    PlanChange,
    PlanOut,
    RoleChange,
    SecurityUpdate,
)
from app.services import audit
from app.services import organizations as orgs
from app.services.ai_usage import tokens_24h_by_user, usage_for

router = APIRouter(tags=["organizations"])
MANAGERS = ("owner", "admin")


def _member_name(db: DbSession, organization_id: uuid.UUID, member_id: uuid.UUID) -> str:
    """Who a member is, for the activity log (their username, or their id if they're gone)."""
    found = next((m for m in orgs.members_of(db, organization_id) if m.id == member_id), None)
    return found.user.username if found is not None else str(member_id)


def organization_out(db: DbSession, member: OrganizationMember) -> OrganizationOut:
    organization = member.organization
    return OrganizationOut(
        id=organization.id,
        name=organization.name,
        website=organization.website,
        size=organization.size,
        country=organization.country,
        plan=PlanOut.model_validate(organization.plan),
        limits=Limits(**orgs.limits_of(organization)),
        custom_pending=organization.custom_requested_at is not None,
        member_count=orgs.member_count(db, organization.id),
        your_role=member.role,
        created_at=organization.created_at,
        allow_public_sharing=organization.allow_public_sharing,
        allow_ai=organization.allow_ai,
    )


@router.get("/plans", response_model=list[PlanOut])
def plans(db: DbSession) -> Any:
    """The plans people can pick themselves. Public: the landing page lists them."""
    return orgs.offered_plans(db)


@router.get("/account/ai-usage", response_model=AIUsageOut)
def ai_usage(db: DbSession, settings: AppSettings, user: CurrentUser) -> Any:
    """The signed-in person's AI tokens against their plan's 24-hour limit."""
    return usage_for(db, settings, user.id)


@router.post("/account/individual", status_code=status.HTTP_204_NO_CONTENT)
def choose_individual(db: DbSession, user: CurrentUser) -> Response:
    orgs.choose_individual(db, user)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/organizations", response_model=OrganizationOut, status_code=status.HTTP_201_CREATED)
def create_organization(
    db: DbSession, user: CurrentUser, settings: AppSettings, body: OrganizationCreate
) -> Any:
    if not settings.individual_access and not user.is_admin:
        # By invitation only: a company's evaluation is set up in the backoffice.
        raise AppError(
            status.HTTP_403_FORBIDDEN,
            "invite_only",
            "Ardiground is open by invitation. Open the join link your organization sent you.",
        )
    details = body.model_dump(exclude={"plan_code"})
    orgs.create_organization(db, user, details, body.plan_code)
    return organization_out(db, orgs.require_member(db, user))


@router.get("/organization", response_model=OrganizationOut)
def my_organization(db: DbSession, user: CurrentUser) -> Any:
    return organization_out(db, orgs.require_member(db, user))


@router.patch("/organization", response_model=OrganizationOut)
def update_organization(db: DbSession, user: CurrentUser, body: OrganizationUpdate) -> Any:
    member = orgs.require_member(db, user, MANAGERS)
    orgs.update_details(db, member, body.model_dump(exclude_unset=True))
    return organization_out(db, orgs.require_member(db, user))


@router.patch("/organization/security", response_model=OrganizationOut)
def update_security(db: DbSession, user: CurrentUser, body: SecurityUpdate) -> Any:
    """Owners and admins switch public sharing and AI help on or off for every member."""
    member = orgs.require_member(db, user, MANAGERS)
    changes = body.model_dump(exclude_none=True)
    organization = member.organization
    changed = {k: v for k, v in changes.items() if getattr(organization, k) != v}
    for key, value in changed.items():
        setattr(organization, key, value)
    if changed:
        audit.record(db, user, "security.changed", "organization", organization.name, changed)
    db.commit()
    return organization_out(db, orgs.require_member(db, user))


@router.get("/organization/audit", response_model=list[EventOut])
def activity(
    db: DbSession,
    user: CurrentUser,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> Any:
    """What members did in the organization, newest first. Owners and admins only."""
    member = orgs.require_member(db, user, MANAGERS)
    return audit.events_of(db, member.organization_id, limit, offset)


@router.post("/organization/plan", response_model=OrganizationOut)
def change_plan(db: DbSession, user: CurrentUser, body: PlanChange) -> Any:
    orgs.change_plan(db, orgs.require_member(db, user, ("owner",)), body.plan_code)
    return organization_out(db, orgs.require_member(db, user))


@router.get("/organization/members", response_model=list[MemberOut])
def members(db: DbSession, user: CurrentUser) -> Any:
    member = orgs.require_member(db, user)
    everyone = orgs.members_of(db, member.organization_id)
    usage = (
        tokens_24h_by_user(db, (m.user_id for m in everyone)) if member.role in MANAGERS else None
    )
    return [
        MemberOut(
            id=m.id,
            user_id=m.user_id,
            username=m.user.username,
            display_name=m.user.display_name,
            avatar_url=m.user.avatar_url,
            role=m.role,
            joined_at=m.joined_at,
            is_you=m.user_id == user.id,
            ai_tokens_24h=usage.get(m.user_id, 0) if usage is not None else None,
        )
        for m in everyone
    ]


@router.patch("/organization/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
def change_role(
    db: DbSession, user: CurrentUser, member_id: uuid.UUID, body: RoleChange
) -> Response:
    actor = orgs.require_member(db, user, ("owner",))
    label = _member_name(db, actor.organization_id, member_id)
    orgs.change_role(db, actor, member_id, body.role)
    audit.record(db, user, "member.role", "member", label, {"role": body.role})
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/organization/members/{member_id}/owner", status_code=status.HTTP_204_NO_CONTENT)
def transfer_ownership(db: DbSession, user: CurrentUser, member_id: uuid.UUID) -> Response:
    actor = orgs.require_member(db, user, ("owner",))
    label = _member_name(db, actor.organization_id, member_id)
    orgs.transfer_ownership(db, actor, member_id)
    audit.record(db, user, "member.owner", "member", label)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/organization/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(db: DbSession, user: CurrentUser, member_id: uuid.UUID) -> Response:
    actor = orgs.require_member(db, user, MANAGERS)
    label = _member_name(db, actor.organization_id, member_id)
    orgs.remove_member(db, actor, member_id)
    audit.record(db, user, "member.removed", "member", label)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/organization/leave", status_code=status.HTTP_204_NO_CONTENT)
def leave(db: DbSession, user: CurrentUser) -> Response:
    member = orgs.require_member(db, user)
    audit.record(db, user, "member.left", "member", user.username)
    db.flush()
    orgs.leave(db, member)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/organization/invites", response_model=list[InviteOut])
def invites(db: DbSession, user: CurrentUser) -> Any:
    member = orgs.require_member(db, user, MANAGERS)
    return orgs.open_invites(db, member.organization_id)


@router.post(
    "/organization/invites", response_model=InviteCreated, status_code=status.HTTP_201_CREATED
)
def create_invite(db: DbSession, user: CurrentUser, body: InviteCreate) -> Any:
    invite, token = orgs.create_invite(db, orgs.require_member(db, user, MANAGERS), body.role)
    audit.record(db, user, "invite.created", "invite", body.role)
    db.commit()
    return InviteCreated(**InviteOut.model_validate(invite).model_dump(), token=token)


@router.delete("/organization/invites/{invite_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_invite(db: DbSession, user: CurrentUser, invite_id: uuid.UUID) -> Response:
    orgs.revoke_invite(db, orgs.require_member(db, user, MANAGERS), invite_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# The path names it invite_token: "token" is already the session cookie in CurrentUser.
@router.get("/invites/{invite_token}", response_model=InvitePreview)
def preview_invite(db: DbSession, _: CurrentUser, invite_token: str) -> Any:
    invite = orgs.find_invite(db, invite_token)
    organization = db.get(Organization, invite.organization_id)
    assert organization is not None  # noqa: S101  # invites are deleted with their organization
    return InvitePreview(
        organization_name=organization.name,
        plan_name=organization.plan.name,
        role=invite.role,
        member_count=orgs.member_count(db, organization.id),
        max_members=orgs.limits_of(organization)["max_members"],
    )


@router.post("/invites/{invite_token}/accept", response_model=OrganizationOut)
def accept_invite(db: DbSession, user: CurrentUser, invite_token: str) -> Any:
    orgs.accept_invite(db, user, invite_token)
    audit.record(db, user, "member.joined", "member", user.username)
    db.commit()
    return organization_out(db, orgs.require_member(db, user))
