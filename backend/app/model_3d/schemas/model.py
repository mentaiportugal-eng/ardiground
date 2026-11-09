from typing import Literal

from pydantic import BaseModel

from app.model_3d.schemas.component_layout import PlacedComponent
from app.services.hardware.compatibility import Severity

ModelStatus = Literal["compatible", "issues", "unconfirmed"]


class ModelCheck(BaseModel):
    code: str
    severity: Severity
    message: str
    target: str | None = None


class ModelResolution(BaseModel):
    """The parametric model with every automatic value worked out."""

    width: float
    depth: float
    height: float
    required_width: float | None
    required_depth: float | None
    required_height: float | None
    corner_radius: float
    placements: list[PlacedComponent]
    checks: list[ModelCheck]
    status: ModelStatus


class ModelRevision(BaseModel):
    revision: int
    note: str | None
    created_at: str
    features: int
    size: str


class ModelComparison(BaseModel):
    from_revision: int
    to_revision: int
    changes: list[str]
