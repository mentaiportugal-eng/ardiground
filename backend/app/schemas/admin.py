"""Contracts for /api/v1/admin, the backoffice. Every route needs an admin session."""

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel

from app.schemas.api import ORMModel

UserFilter = Literal["all", "admins", "disabled"]


class AdminActionOut(ORMModel):
    id: uuid.UUID
    actor_username: str
    action: str
    target_type: str
    target_id: str
    target_label: str
    detail: dict[str, Any]
    created_at: datetime


class AdminOverview(BaseModel):
    users: int
    admins: int
    disabled_users: int
    new_users_7d: int
    signed_in_users: int
    projects: int
    active_projects: int
    new_projects_7d: int
    # Same rolling window the AI quota uses.
    ai_tokens_24h: int
    ai_token_limit_24h: int
    pending_submissions: int
    catalogue_components: int
    recent_actions: list[AdminActionOut]


class AdminUser(BaseModel):
    id: uuid.UUID
    username: str
    display_name: str | None
    email: str | None
    avatar_url: str | None
    created_at: datetime
    last_sign_in_at: datetime | None
    is_admin: bool
    disabled_at: datetime | None
    project_count: int
    ai_tokens_7d: int
    is_you: bool


class AdminUserPage(BaseModel):
    items: list[AdminUser]
    total: int
    page: int
    page_size: int


class AdminUserUpdate(BaseModel):
    """Only the fields that are sent change."""

    is_admin: bool | None = None
    disabled: bool | None = None


class SignOutResult(BaseModel):
    sessions_ended: int


class AdminProject(BaseModel):
    id: uuid.UUID
    name: str
    owner_id: uuid.UUID
    owner_username: str
    visibility: str
    status: str
    revision: int
    component_count: int
    created_at: datetime
    updated_at: datetime


class AdminProjectPage(BaseModel):
    items: list[AdminProject]
    total: int
    page: int
    page_size: int


class UsageDay(BaseModel):
    day: date
    input_tokens: int
    output_tokens: int
    requests: int


class UsageUser(BaseModel):
    user_id: uuid.UUID
    username: str
    tokens: int
    requests: int


class AdminUsage(BaseModel):
    days: int
    by_day: list[UsageDay]
    top_users: list[UsageUser]
    daily_tokens_per_user: int
    daily_tokens_global: int


class AdminActionPage(BaseModel):
    items: list[AdminActionOut]
    total: int
    page: int
    page_size: int
