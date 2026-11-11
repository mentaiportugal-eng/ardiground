"""Individual and enterprise accounts: choosing a type, organizations, members and join links."""

import uuid
from typing import Any

from fastapi import APIRouter, Response, status

from app.api.deps import AppSettings, CurrentUser, DbSession
from app.models import Organization, OrganizationMember
from app.schemas.organizations import (
    AIUsageOut,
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
)
from app.services import organizations as orgs
from app.services.ai_usage import tokens_24h_by_user, usage_for

router = APIRouter(tags=["organizations"])
MANAGERS = ("owner", "admin")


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
def create_organization(db: DbSession, user: CurrentUser, body: OrganizationCreate) -> Any:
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
    orgs.change_role(db, orgs.require_member(db, user, ("owner",)), member_id, body.role)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/organization/members/{member_id}/owner", status_code=status.HTTP_204_NO_CONTENT)
def transfer_ownership(db: DbSession, user: CurrentUser, member_id: uuid.UUID) -> Response:
    orgs.transfer_ownership(db, orgs.require_member(db, user, ("owner",)), member_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/organization/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(db: DbSession, user: CurrentUser, member_id: uuid.UUID) -> Response:
    orgs.remove_member(db, orgs.require_member(db, user, MANAGERS), member_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/organization/leave", status_code=status.HTTP_204_NO_CONTENT)
def leave(db: DbSession, user: CurrentUser) -> Response:
    orgs.leave(db, orgs.require_member(db, user))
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
    return organization_out(db, orgs.require_member(db, user))
