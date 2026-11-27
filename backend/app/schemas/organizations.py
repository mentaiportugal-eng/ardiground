"""Contracts for individual and enterprise accounts (/api/v1/account, /organization, /invites)."""

import uuid
from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.schemas.api import ORMModel

OrgName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=120)]
OrgSize = Literal["1-10", "11-50", "51-200", "201-1000", "1000+"]
Role = Literal["owner", "admin", "member"]
InviteRole = Literal["admin", "member"]
Limit = Annotated[int, Field(ge=1, le=1_000_000_000)]


class PlanOut(ORMModel):
    code: str
    name: str
    description: str
    kind: Literal["individual", "enterprise"]
    is_custom: bool
    max_members: int | None
    ai_daily_tokens_per_member: int | None


class OrganizationDetails(BaseModel):
    name: OrgName
    website: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=300)] = None
    size: OrgSize | None = None
    country: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=80)] = None

    @field_validator("website", "country")
    @classmethod
    def blank_is_none(cls, value: str | None) -> str | None:
        return value or None

    @field_validator("website")
    @classmethod
    def web_address(cls, value: str | None) -> str | None:
        if value and not value.lower().startswith(("http://", "https://")):
            value = f"https://{value}"
        return value


class OrganizationCreate(OrganizationDetails):
    plan_code: Annotated[str, StringConstraints(max_length=40)]


class OrganizationUpdate(BaseModel):
    """Only the fields that are sent change."""

    name: OrgName | None = None
    website: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=300)] = None
    size: OrgSize | None = None
    country: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=80)] = None


class PlanChange(BaseModel):
    plan_code: Annotated[str, StringConstraints(max_length=40)]


class Limits(BaseModel):
    max_members: int | None
    ai_daily_tokens_per_member: int | None


class OrganizationOut(BaseModel):
    id: uuid.UUID
    name: str
    website: str | None
    size: OrgSize | None
    country: str | None
    plan: PlanOut
    limits: Limits
    # Enterprise Custom picked, and an admin hasn't set the agreed limits yet.
    custom_pending: bool
    member_count: int
    your_role: Role
    created_at: datetime
    allow_public_sharing: bool = True
    allow_ai: bool = True


class SecurityUpdate(BaseModel):
    """The organization's security switches. Only what is sent changes."""

    model_config = ConfigDict(extra="forbid")
    allow_public_sharing: bool | None = None
    allow_ai: bool | None = None


class EventOut(BaseModel):
    id: uuid.UUID
    actor_username: str
    action: str
    target_type: str
    target_label: str
    detail: dict[str, Any]
    created_at: datetime


class MemberOut(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    username: str
    display_name: str | None
    avatar_url: str | None
    role: Role
    joined_at: datetime
    is_you: bool
    # AI tokens in the last 24 hours. Shown to owners and admins only; null for members.
    ai_tokens_24h: int | None = None


class RoleChange(BaseModel):
    role: InviteRole


class InviteCreate(BaseModel):
    role: InviteRole = "member"


class InviteOut(ORMModel):
    id: uuid.UUID
    role: InviteRole
    created_at: datetime
    expires_at: datetime
    uses: int


class InviteCreated(InviteOut):
    # Shown once: only its hash is stored.
    token: str


class InvitePreview(BaseModel):
    organization_name: str
    plan_name: str
    role: InviteRole
    member_count: int
    max_members: int | None


class UsageDay(BaseModel):
    day: date
    tokens: int


class AIUsageOut(BaseModel):
    """A person's AI use over the rolling 24 hours the limit counts, and the last 7 days."""

    used_24h: int
    # Null: the plan sets no per-person limit.
    limit_24h: int | None
    remaining_24h: int | None
    exhausted: bool
    frees_from: datetime | None
    paused_for_everyone: bool
    by_day: list[UsageDay]
