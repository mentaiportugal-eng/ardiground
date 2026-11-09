"""API contracts for the AI project creation flow."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.ai.schemas.project_analysis import ProjectAnalysis
from app.schemas.api import ComponentDetail, ProjectName
from app.services.hardware.compatibility import CompatibilityReport, Severity

DraftStatus = Literal[
    "created",
    "needs_clarification",
    "analyzed",
    "proposed",
    "recommendation_failed",
    "confirmed",
]


class AIStatus(BaseModel):
    available: bool
    provider: str
    model: str | None
    reason: str | None


class DraftCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    prompt: str = Field(min_length=10, max_length=4000)


class ClarificationAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: str = Field(min_length=1, max_length=500)
    answer: str = Field(min_length=1, max_length=1000)


class AnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    answers: list[ClarificationAnswer] = Field(default_factory=list, max_length=10)


class RecommendRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    feedback: str | None = Field(default=None, max_length=1000)


class SelectionItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slug: str = Field(max_length=80)
    quantity: int = Field(ge=1, le=100)
    purpose: str | None = Field(default=None, max_length=500)
    reason: str | None = Field(default=None, max_length=1000)


class SelectionUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    board_slug: str = Field(max_length=80)
    components: list[SelectionItem] = Field(max_length=50)


class DraftConfirm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: ProjectName
    description: str = Field(default="", max_length=4000)
    acknowledge_errors: bool = False


class DraftErrorOut(BaseModel):
    code: str
    message: str
    retryable: bool


class SelectedBoardOut(BaseModel):
    detail: ComponentDetail
    reason: str | None
    status: Severity


class SelectedComponentOut(BaseModel):
    detail: ComponentDetail
    quantity: int
    purpose: str | None
    reason: str | None
    status: Severity


class ProposalOut(BaseModel):
    board: SelectedBoardOut
    components: list[SelectedComponentOut]
    catalogue_gaps: list[str]
    assumptions: list[str]
    report: CompatibilityReport
    is_user_edited: bool


class DraftOut(BaseModel):
    id: uuid.UUID
    status: DraftStatus
    prompt: str
    analysis: ProjectAnalysis | None
    proposal: ProposalOut | None
    error: DraftErrorOut | None
    project_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
