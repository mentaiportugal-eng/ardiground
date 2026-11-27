"""The backoffice. Every route needs a signed-in admin; anyone else gets 403 (or 401)."""

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Query

from app.api.deps import AdminUser, AppSettings, DbSession
from app.schemas.admin import (
    AdminActionPage,
    AdminEvaluationCreate,
    AdminEvaluationCreated,
    AdminInviteCreate,
    AdminInviteCreated,
    AdminOrganizationDetail,
    AdminOrganizationEventPage,
    AdminOrganizationPage,
    AdminOrganizationUpdate,
    AdminOverview,
    AdminPlan,
    AdminPlanCreate,
    AdminPlanUpdate,
    AdminProjectPage,
    AdminUsage,
    AdminUserPage,
    AdminUserUpdate,
    SignOutResult,
    UserFilter,
)
from app.schemas.admin import AdminUser as AdminUserOut
from app.services import admin
from app.services import admin_organizations as admin_orgs

router = APIRouter(prefix="/admin", tags=["admin"])

Page = Annotated[int, Query(ge=1, le=10_000)]
PageSize = Annotated[int, Query(ge=1, le=100)]
Search = Annotated[str, Query(max_length=100)]


@router.get("/overview", response_model=AdminOverview)
def overview(_: AdminUser, db: DbSession, settings: AppSettings) -> Any:
    return {**admin.overview(db, settings), **admin_orgs.counts(db)}


@router.get("/users", response_model=AdminUserPage)
def users(
    actor: AdminUser,
    db: DbSession,
    q: Search = "",
    which: UserFilter = "all",
    page: Page = 1,
    page_size: PageSize = 25,
) -> Any:
    return admin.list_users(db, actor, q.strip(), which, page, page_size)


@router.patch("/users/{user_id}", response_model=AdminUserOut)
def update_user(user_id: uuid.UUID, body: AdminUserUpdate, actor: AdminUser, db: DbSession) -> Any:
    target = admin.get_user(db, user_id)
    admin.update_user(db, actor, target, is_admin=body.is_admin, disabled=body.disabled)
    return admin.user_detail(db, actor, target)


@router.post("/users/{user_id}/sign-out", response_model=SignOutResult)
def sign_out_user(user_id: uuid.UUID, actor: AdminUser, db: DbSession) -> Any:
    return {"sessions_ended": admin.sign_out_user(db, actor, admin.get_user(db, user_id))}


@router.get("/projects", response_model=AdminProjectPage)
def projects(
    _: AdminUser, db: DbSession, q: Search = "", page: Page = 1, page_size: PageSize = 25
) -> Any:
    return admin.list_projects(db, q.strip(), page, page_size)


@router.get("/usage", response_model=AdminUsage)
def usage(
    _: AdminUser,
    db: DbSession,
    settings: AppSettings,
    days: Annotated[int, Query(ge=1, le=90)] = 14,
) -> Any:
    return admin.usage(db, settings, days)


@router.get("/activity", response_model=AdminActionPage)
def activity(_: AdminUser, db: DbSession, page: Page = 1, page_size: PageSize = 50) -> Any:
    return admin.list_actions(db, page, page_size)


@router.get("/plans", response_model=list[AdminPlan])
def plans(_: AdminUser, db: DbSession) -> Any:
    return admin_orgs.list_plans(db)


@router.post("/plans", response_model=AdminPlan, status_code=201)
def create_plan(actor: AdminUser, db: DbSession, body: AdminPlanCreate) -> Any:
    return admin_orgs._plan_fields(admin_orgs.create_plan(db, actor, body.model_dump()))


@router.patch("/plans/{plan_id}", response_model=AdminPlan)
def update_plan(actor: AdminUser, db: DbSession, plan_id: uuid.UUID, body: AdminPlanUpdate) -> Any:
    plan = admin_orgs.update_plan(db, actor, plan_id, body.model_dump(exclude_unset=True))
    return admin_orgs._plan_fields(plan)


@router.get("/organizations", response_model=AdminOrganizationPage)
def organizations(
    _: AdminUser,
    db: DbSession,
    q: Search = "",
    which: Annotated[str, Query(pattern="^(all|custom_pending)$")] = "all",
    page: Page = 1,
    page_size: PageSize = 25,
) -> Any:
    return admin_orgs.list_organizations(db, q.strip(), which, page, page_size)


@router.get("/organizations/{organization_id}", response_model=AdminOrganizationDetail)
def organization(_: AdminUser, db: DbSession, organization_id: uuid.UUID) -> Any:
    return admin_orgs.organization_detail(db, organization_id)


@router.patch("/organizations/{organization_id}", response_model=AdminOrganizationDetail)
def update_organization(
    actor: AdminUser, db: DbSession, organization_id: uuid.UUID, body: AdminOrganizationUpdate
) -> Any:
    limits = body.custom_limits.model_dump() if body.custom_limits is not None else None
    return admin_orgs.update_organization(
        db,
        actor,
        organization_id,
        body.plan_code,
        limits,
        trial=body.trial.model_dump() if body.trial is not None else None,
        trial_sent="trial" in body.model_fields_set,
    )


@router.post("/evaluations", response_model=AdminEvaluationCreated, status_code=201)
def create_evaluation(
    actor: AdminUser, db: DbSession, settings: AppSettings, body: AdminEvaluationCreate
) -> Any:
    """Sets up a company's evaluation and returns the join link to send its first person."""
    details = body.model_dump(exclude={"plan_code", "trial", "invite_role"})
    return admin_orgs.create_evaluation(
        db, settings, actor, details, body.plan_code, body.trial.model_dump(), body.invite_role
    )


@router.post(
    "/organizations/{organization_id}/invites", response_model=AdminInviteCreated, status_code=201
)
def create_invite(
    actor: AdminUser,
    db: DbSession,
    settings: AppSettings,
    organization_id: uuid.UUID,
    body: AdminInviteCreate,
) -> Any:
    return admin_orgs.create_invite(db, settings, actor, organization_id, body.role)


@router.get("/organizations/{organization_id}/events", response_model=AdminOrganizationEventPage)
def organization_events(
    _: AdminUser,
    db: DbSession,
    organization_id: uuid.UUID,
    page: Page = 1,
    page_size: PageSize = 50,
) -> Any:
    """The organization's activity log: projects, members, downloads and trial limits."""
    return admin_orgs.organization_events(db, organization_id, page, page_size)
