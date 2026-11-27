"""Request and response contracts for /api/v1."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.circuit.footprints import Footprint
from app.schemas.project_spec import ProjectSpec

ProjectName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Visibility = Literal["private", "public"]
ProjectStatus = Literal["active", "archived"]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class UserOut(ORMModel):
    id: uuid.UUID
    username: str
    display_name: str | None
    email: str | None
    avatar_url: str | None
    created_at: datetime
    is_admin: bool


class PasswordSignIn(BaseModel):
    username: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    password: Annotated[str, StringConstraints(min_length=1, max_length=256)]


class AccountPlan(BaseModel):
    code: str
    name: str


class AccountOrganization(BaseModel):
    id: uuid.UUID
    name: str
    role: Literal["owner", "admin", "member"]
    # What the organization allows its members.
    allow_public_sharing: bool = True
    allow_ai: bool = True


class AccountTrial(BaseModel):
    """An organization's evaluation: until when, and what it allows (services/trials.py)."""

    ends_at: datetime
    ended: bool
    # Factory files, KiCad projects, project files and Wokwi files may be downloaded.
    downloads: bool
    # Catalogue and library lookups per member per UTC day.
    daily_lookups: int
    # AI tokens per member per 24 hours while on trial; null keeps the plan's limit.
    ai_daily_tokens: int | None


class AccountOut(BaseModel):
    type: Literal["individual", "enterprise"]
    # True only for new accounts that haven't picked Individual or Enterprise yet.
    needs_choice: bool
    plan: AccountPlan
    organization: AccountOrganization | None
    # "ok", or why the workspace is closed: the organization's evaluation ended, or the
    # server is by invitation and the person has no organization yet.
    access: Literal["ok", "trial_ended", "invite_only"] = "ok"
    # False when the server is by invitation: Individual can't be chosen.
    individual_access: bool = True
    trial: AccountTrial | None = None


class AuthStatus(BaseModel):
    authenticated: bool
    user: UserOut | None
    github_configured: bool
    # Individual or enterprise, and the plan. Null when signed out.
    account: AccountOut | None = None


class BoardSummary(ORMModel):
    slug: str
    name: str


class ProjectSummary(ORMModel):
    id: uuid.UUID
    name: str
    description: str
    visibility: Visibility
    status: ProjectStatus
    revision: int
    board: BoardSummary | None
    component_count: int
    created_at: datetime
    updated_at: datetime


class ProjectDetail(ProjectSummary):
    spec: ProjectSpec
    is_owner: bool


class ExampleOut(BaseModel):
    id: str
    title: str
    blurb: str
    try_this: str
    board_name: str
    parts: list[str]
    simulates: bool


class ProjectCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: ProjectName
    description: str = Field(default="", max_length=4000)
    visibility: Visibility = "private"


class ProjectUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=1)
    name: ProjectName | None = None
    description: str | None = Field(default=None, max_length=4000)
    visibility: Visibility | None = None
    status: ProjectStatus | None = None
    spec: ProjectSpec | None = None


class VersionRestore(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=1)


class ProjectVersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    revision: int
    name: str
    note: str | None
    created_at: datetime


class ProjectPage(BaseModel):
    items: list[ProjectSummary]
    total: int
    page: int
    page_size: int


class ProjectStats(BaseModel):
    total: int
    active: int
    archived: int
    boards_in_use: int


class SourceOut(ORMModel):
    key: str
    title: str
    url: str
    license: str | None
    retrieved_on: date | None


class SpecificationOut(BaseModel):
    key: str
    label: str
    value: str
    numeric_min: Decimal | None
    numeric_max: Decimal | None
    unit: str | None
    source_key: str


class PinOut(ORMModel):
    name: str
    function: str
    kind: str | None
    optional: bool
    gpio: int | None
    direction: str | None
    adc: bool | None
    pwm: bool | None
    interrupt: bool | None
    restrictions: str | None


VerificationStatus = Literal[
    "verified_manufacturer",
    "verified_datasheet",
    "community",
    "pending_review",
    "incomplete",
    "deprecated",
]


class ComponentSummary(ORMModel):
    slug: str
    category: str
    manufacturer: str | None
    model: str
    name: str
    description: str
    verification_status: VerificationStatus
    simulation_support: Literal["not_evaluated", "supported", "unsupported"]
    buildable: bool
    image_url: str | None
    image_credit: str | None
    image_license: str | None
    image_source_url: str | None
    family: str | None
    architecture: str | None
    product_status: str
    highlights: list[str]
    interfaces_text: str
    engineering_ready: bool
    has_datasheet: bool
    has_cad: bool
    has_docs: bool
    datasheet_url: str | None
    asset_status: Literal["official", "verified_recreated", "approximate", "not_available"]


class AssetOut(ORMModel):
    kind: str
    title: str
    url: str
    license: str | None


class SoftwareOut(ORMModel):
    kind: str
    name: str
    version: str | None


class ComponentDetail(ComponentSummary):
    footprint: Footprint
    length_mm: Decimal | None
    width_mm: Decimal | None
    height_mm: Decimal | None
    verification_notes: str
    last_verified_on: date | None
    contributor: str | None
    sources: list[SourceOut]
    specifications: list[SpecificationOut]
    pins: list[PinOut]
    assets: list[AssetOut]
    software: list[SoftwareOut]
    revision: str
    sku: str | None
    published_on: date | None
    gpio_count: int | None
    operating_v_min: Decimal | None
    operating_v_max: Decimal | None
    mechanical: dict[str, Any] | None
    model_url: str | None


class ComponentPage(BaseModel):
    items: list[ComponentSummary]
    total: int
    page: int
    page_size: int


class CategoryNode(BaseModel):
    slug: str
    name: str
    count: int
    children: list["CategoryNode"] = []


class FacetValue(BaseModel):
    value: str
    label: str
    count: int


class HardwareFacets(BaseModel):
    manufacturers: list[FacetValue]
    families: list[FacetValue]
    architectures: list[FacetValue]
    interfaces: list[FacetValue]


class Suggestion(BaseModel):
    slug: str
    name: str
    manufacturer: str | None


class CompatibleItem(BaseModel):
    slug: str
    name: str
    category: str
    status: str


class CategoryCount(BaseModel):
    category: str
    count: int
