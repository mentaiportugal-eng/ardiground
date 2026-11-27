"""Plans, organizations (enterprise accounts) and their members.

There are no prices or payments: a plan only sets limits. A person with no organization is on
the Individual plan. A null limit means "no limit", except `ai_daily_tokens_per_member` on the
Individual plan, where null means the server default (AI_DAILY_TOKENS_PER_USER).
"""

import uuid
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    false,
    func,
    true,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin
from app.models.user import User

INDIVIDUAL_PLAN = "individual"


class Plan(TimestampMixin, Base):
    __tablename__ = "plans"
    __table_args__ = (CheckConstraint("kind IN ('individual', 'enterprise')", name="kind"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(Text, default="")
    kind: Mapped[str] = mapped_column(String(16))
    # Limits are set per organization by an admin (Enterprise Custom).
    is_custom: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Offered when someone creates an organization or changes plan themselves.
    self_serve: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    max_members: Mapped[int | None] = mapped_column(Integer)
    ai_daily_tokens_per_member: Mapped[int | None] = mapped_column(Integer)


class Organization(TimestampMixin, Base):
    __tablename__ = "organizations"
    __table_args__ = (
        CheckConstraint(
            "size IS NULL OR size IN ('1-10', '11-50', '51-200', '201-1000', '1000+')",
            name="size",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(120))
    website: Mapped[str | None] = mapped_column(String(300))
    size: Mapped[str | None] = mapped_column(String(16))
    country: Mapped[str | None] = mapped_column(String(80))
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plans.id", ondelete="RESTRICT"))
    # Enterprise Custom: the limits an admin agreed with this organization. Keys match the
    # plan's limit columns; a missing key falls back to the plan's own value.
    custom_limits: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    # Set when someone picks Enterprise Custom, cleared once an admin has set the limits.
    custom_requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    # Security switches an owner or admin sets for the whole organization.
    allow_public_sharing: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    allow_ai: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    # An evaluation (trial): set by an admin. Until this time members work under the trial's
    # limits below; after it, they can only sign in, see the organization and leave.
    trial_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Factory files, KiCad projects and project files may leave the platform.
    trial_downloads: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Catalogue and library lookups per member per UTC day; null is the default (trials.py).
    trial_daily_lookups: Mapped[int | None] = mapped_column(Integer)
    # AI tokens per member per 24 hours while on trial; null keeps the plan's limit.
    trial_ai_daily_tokens: Mapped[int | None] = mapped_column(Integer)

    plan: Mapped[Plan] = relationship()
    members: Mapped[list["OrganizationMember"]] = relationship(
        back_populates="organization", cascade="all, delete-orphan"
    )


class OrganizationMember(Base):
    """One person in one organization. A person belongs to at most one organization."""

    __tablename__ = "organization_members"
    __table_args__ = (CheckConstraint("role IN ('owner', 'admin', 'member')", name="role"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), unique=True
    )
    role: Mapped[str] = mapped_column(String(16))
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    organization: Mapped[Organization] = relationship(back_populates="members")
    user: Mapped[User] = relationship()


class OrganizationInvite(Base):
    """A join link. Only the SHA-256 of its token is stored, like sessions."""

    __tablename__ = "organization_invites"
    __table_args__ = (CheckConstraint("role IN ('admin', 'member')", name="role"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    role: Mapped[str] = mapped_column(String(16))
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    uses: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class OrganizationEvent(Base):
    """What happened in an organization: kept after the person or the project is deleted."""

    __tablename__ = "organization_events"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    actor_username: Mapped[str] = mapped_column(String(100))
    action: Mapped[str] = mapped_column(String(48))
    target_type: Mapped[str] = mapped_column(String(32))
    target_label: Mapped[str] = mapped_column(String(255))
    detail: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), default=lambda: datetime.now(UTC)
    )


class UsageCounter(Base):
    """How many times one person did one kind of thing on one UTC day (trials.py)."""

    __tablename__ = "usage_counters"
    __table_args__ = (Index("ix_usage_counters_organization_day", "organization_id", "day"),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE")
    )
    count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
