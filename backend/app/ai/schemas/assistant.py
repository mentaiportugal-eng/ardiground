"""The change plan Ask Ardiground returns, and the review payload the browser receives."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.circuit.schemas.circuit import CircuitReport
from app.firmware.schemas.firmware import FirmwareReport
from app.model_3d.schemas.model import ModelResolution
from app.schemas.project_spec import EnclosureConfig
from app.services.hardware.compatibility import CompatibilityReport

WorkspaceTab = Literal["overview", "circuit", "code", "model", "playground", "documentation"]
ProposalStatus = Literal["pending", "applied", "rejected", "answered"]


class PlanModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PlanPinEnd(PlanModel):
    instance_id: str
    pin: str
    unit: int


class PlanWire(PlanModel):
    source: PlanPinEnd
    target: PlanPinEnd


class PlanPart(PlanModel):
    instance_id: str
    slug: str
    quantity: int
    purpose: str


class PlanQuantity(PlanModel):
    instance_id: str
    quantity: int


class PlanCutout(PlanModel):
    label: str
    face: str
    offset_u_mm: float
    offset_v_mm: float
    width_mm: float
    height_mm: float


class PlanFeature(PlanModel):
    name: str
    kind: str
    body: str
    operation: str
    shape: str
    position: list[float]
    rotation: list[float]
    size: list[float]
    opening_kind: str | None
    component: str | None
    face_point: list[float] | None
    face_normal: list[float] | None
    distance: float | None
    inset: float | None


class PlanConnectorFace(PlanModel):
    component: str
    face: str


class PlanEnclosure(PlanModel):
    style: str | None
    case_color: str | None
    button_color: str | None
    display_frame_color: str | None
    accent_color: str | None
    width_mm: float | None
    height_mm: float | None
    depth_mm: float | None
    wall_mm: float | None
    base_mm: float | None
    lid_mm: float | None
    corner_radius_mm: float | None
    front_slope_deg: float | None
    clearance_mm: float | None
    mount_hole_mm: float | None
    mount_holes: bool | None
    ventilation: bool | None
    cutouts: list[PlanCutout] | None
    add_features: list[PlanFeature] | None
    remove_feature_ids: list[str] | None
    connector_faces: list[PlanConnectorFace] | None


class ChangeSummary(PlanModel):
    hardware: list[str]
    circuit: list[str]
    code: list[str]
    model: list[str]
    documentation: list[str]


class ProjectChangePlan(PlanModel):
    reply: str
    summary: ChangeSummary
    board_slug: str | None
    add_components: list[PlanPart]
    remove_instance_ids: list[str]
    quantity_changes: list[PlanQuantity]
    add_connections: list[PlanWire]
    remove_connections: list[PlanWire]
    firmware_request: str | None
    enclosure: PlanEnclosure | None
    documentation_notes: str | None


class AssistantRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(min_length=2, max_length=2000)
    tab: WorkspaceTab = "overview"


class ProposalApply(BaseModel):
    model_config = ConfigDict(extra="forbid")
    acknowledge_errors: bool = False


class FileChange(BaseModel):
    path: str
    before: str | None
    after: str | None


class AssistantProposalOut(BaseModel):
    id: uuid.UUID
    status: ProposalStatus
    message: str
    reply: str
    tab: WorkspaceTab
    changes: ChangeSummary
    files: list[FileChange]
    report: CompatibilityReport | None
    circuit_report: CircuitReport | None
    firmware_report: FirmwareReport | None
    compile_status: str | None
    compile_message: str | None
    compile_output: str
    model_report: ModelResolution | None
    proposed_enclosure: EnclosureConfig | None
    base_revision: int
    applied_revision: int | None
    created_at: datetime
