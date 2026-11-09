import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy import func as sql_func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class ProjectDraft(TimestampMixin, Base):
    """An in-progress AI project creation, so a refresh or failed step loses nothing."""

    __tablename__ = "ai_project_drafts"
    __table_args__ = (
        CheckConstraint(
            "status IN ('created', 'needs_clarification', 'analyzed', 'proposed', "
            "'recommendation_failed', 'generating', 'confirmed')",
            name="status",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[str] = mapped_column(String(32))
    prompt: Mapped[str] = mapped_column(Text)
    answers: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    clarification_rounds: Mapped[int] = mapped_column(Integer, default=0)
    analysis: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    # What the model recommended, kept separate from what the user has selected.
    proposal: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    selection: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    is_user_edited: Mapped[bool] = mapped_column(Boolean, default=False)
    error: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("projects.id", ondelete="SET NULL")
    )


class AssistantProposal(TimestampMixin, Base):
    """A change Ask Ardiground suggested. The project is untouched until the user applies it."""

    __tablename__ = "ai_assistant_proposals"
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'applied', 'rejected', 'answered')", name="status"),
        Index("ix_ai_assistant_proposals_project_created", "project_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    status: Mapped[str] = mapped_column(String(16))
    message: Mapped[str] = mapped_column(Text)
    tab: Mapped[str] = mapped_column(String(16))
    reply: Mapped[str] = mapped_column(Text)
    changes: Mapped[dict[str, Any]] = mapped_column(JSONB)
    proposed_spec: Mapped[dict[str, Any]] = mapped_column(JSONB)
    previous_spec: Mapped[dict[str, Any]] = mapped_column(JSONB)
    report: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    circuit_report: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    firmware_report: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    compile_result: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    model_facts: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    base_revision: Mapped[int] = mapped_column(Integer)
    applied_revision: Mapped[int | None] = mapped_column(Integer)


class AIUsageEvent(Base):
    __tablename__ = "ai_usage_events"
    __table_args__ = (Index("ix_ai_usage_user_created", "user_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    draft_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("ai_project_drafts.id", ondelete="SET NULL")
    )
    stage: Mapped[str] = mapped_column(String(32))
    provider: Mapped[str] = mapped_column(String(32))
    model: Mapped[str] = mapped_column(String(120))
    input_tokens: Mapped[int] = mapped_column(Integer)
    output_tokens: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=sql_func.now(), index=True
    )
