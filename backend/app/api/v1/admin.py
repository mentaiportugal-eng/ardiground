"""The backoffice. Every route needs a signed-in admin; anyone else gets 403 (or 401)."""

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Query

from app.api.deps import AdminUser, AppSettings, DbSession
from app.schemas.admin import (
    AdminActionPage,
    AdminOverview,
    AdminProjectPage,
    AdminUsage,
    AdminUserPage,
    AdminUserUpdate,
    SignOutResult,
    UserFilter,
)
from app.schemas.admin import AdminUser as AdminUserOut
from app.services import admin

router = APIRouter(prefix="/admin", tags=["admin"])

Page = Annotated[int, Query(ge=1, le=10_000)]
PageSize = Annotated[int, Query(ge=1, le=100)]
Search = Annotated[str, Query(max_length=100)]


@router.get("/overview", response_model=AdminOverview)
def overview(_: AdminUser, db: DbSession, settings: AppSettings) -> Any:
    return admin.overview(db, settings)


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
