"""Contracts for /api/v1/admin, the backoffice. Every route needs an admin session."""

import uuid
from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.schemas.api import AccountTrial, ORMModel
from app.schemas.organizations import InviteRole, OrganizationDetails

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
    organizations: int = 0
    custom_requests: int = 0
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


Limit = Annotated[int, Field(ge=1, le=1_000_000_000)]
PlanName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)]


class AdminPlan(BaseModel):
    id: uuid.UUID
    code: str
    name: str
    description: str
    kind: Literal["individual", "enterprise"]
    is_custom: bool
    self_serve: bool
    active: bool
    sort_order: int
    max_members: int | None
    ai_daily_tokens_per_member: int | None
    organizations: int = 0


class AdminPlanCreate(BaseModel):
    """A new enterprise plan. Null limits mean no limit."""

    code: Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]{1,39}$")]
    name: PlanName
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""
    is_custom: bool = False
    self_serve: bool = True
    active: bool = True
    sort_order: Annotated[int, Field(ge=0, le=10_000)] = 100
    max_members: Limit | None = None
    ai_daily_tokens_per_member: Limit | None = None


class AdminPlanUpdate(BaseModel):
    """Only the fields that are sent change. Send null for a limit to remove it."""

    name: PlanName | None = None
    description: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=300)] = (
        None
    )
    is_custom: bool | None = None
    self_serve: bool | None = None
    active: bool | None = None
    sort_order: Annotated[int | None, Field(ge=0, le=10_000)] = None
    max_members: Limit | None = None
    ai_daily_tokens_per_member: Limit | None = None


class OrgLimits(BaseModel):
    max_members: int | None
    ai_daily_tokens_per_member: int | None


class AdminOrganization(BaseModel):
    id: uuid.UUID
    name: str
    website: str | None
    size: str | None
    country: str | None
    plan_code: str
    plan_name: str
    plan_is_custom: bool
    limits: OrgLimits
    custom_limits: dict[str, int | None]
    custom_pending: bool
    member_count: int
    created_at: datetime
    # Set while the organization is on an evaluation, and after it ends until it's removed.
    trial: AccountTrial | None = None


class AdminOrganizationMember(BaseModel):
    user_id: uuid.UUID
    username: str
    display_name: str | None
    role: str
    joined_at: datetime
    # Today's use (UTC day; AI over the last 24 hours), to spot scraping on an evaluation.
    lookups_today: int = 0
    downloads_today: int = 0
    ai_tokens_24h: int = 0


class AdminOrganizationDetail(AdminOrganization):
    members: list[AdminOrganizationMember]


class AdminOrganizationPage(BaseModel):
    items: list[AdminOrganization]
    total: int
    page: int
    page_size: int


class CustomLimits(BaseModel):
    max_members: Limit | None = None
    ai_daily_tokens_per_member: Limit | None = None


class TrialSettings(BaseModel):
    """An evaluation's end date and limits. Null limits use the defaults (services/trials.py)."""

    ends_at: datetime
    downloads: bool = False
    daily_lookups: Annotated[int | None, Field(ge=10, le=1_000_000)] = None
    ai_daily_tokens: Annotated[int | None, Field(ge=0, le=1_000_000_000)] = None


class AdminOrganizationUpdate(BaseModel):
    plan_code: Annotated[str | None, StringConstraints(max_length=40)] = None
    custom_limits: CustomLimits | None = None
    # Sets or changes the evaluation. Sent as null, it removes it: a normal organization.
    trial: TrialSettings | None = None


class AdminEvaluationCreate(OrganizationDetails):
    """A company's evaluation: an organization on trial, and a join link for its first person."""

    plan_code: Annotated[str, StringConstraints(max_length=40)] = "team"
    trial: TrialSettings
    invite_role: InviteRole = "admin"


class AdminInviteCreate(BaseModel):
    role: InviteRole = "member"


class AdminInviteCreated(BaseModel):
    # Shown once: only its hash is stored.
    url: str
    role: InviteRole
    expires_at: datetime


class AdminEvaluationCreated(BaseModel):
    organization: AdminOrganizationDetail
    invite: AdminInviteCreated


class AdminOrganizationEvent(ORMModel):
    id: uuid.UUID
    actor_username: str
    action: str
    target_type: str
    target_label: str
    detail: dict[str, Any]
    created_at: datetime


class AdminOrganizationEventPage(BaseModel):
    items: list[AdminOrganizationEvent]
    total: int
    page: int
    page_size: int
