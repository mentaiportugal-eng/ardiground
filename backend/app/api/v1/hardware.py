from datetime import UTC, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field, HttpUrl
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import AppSettings, CurrentUser, DbSession
from app.core.errors import AppError, not_found
from app.hardware import ai_tools
from app.hardware.services.compatibility_service import (
    CompatibilityResult,
    PartRequest,
    check_compatibility,
)
from app.hardware.services.hardware_search_service import (
    HardwareQuery,
    clear_facet_cache,
    facets,
    search,
    suggest,
)
from app.hardware.taxonomy import get_or_create_manufacturer, manufacturer_slug
from app.models import (
    Component,
    ComponentSource,
    HardwareCategory,
    HardwareSubmission,
    ImportRun,
)
from app.schemas.api import (
    CategoryCount,
    CategoryNode,
    CompatibleItem,
    ComponentDetail,
    ComponentPage,
    ComponentSummary,
    FacetValue,
    HardwareFacets,
    Suggestion,
)
from app.services.hardware import catalogue
from app.services.hardware.compatibility import (
    SelectedPart,
    load_catalogue_facts,
    validate_selection,
)

router = APIRouter(prefix="/hardware", tags=["hardware"])

SubmissionKind = Literal[
    "new_product",
    "missing_spec",
    "pinout_correction",
    "cad_model",
    "circuit_symbol",
    "simulation_model",
]


@router.get("", response_model=ComponentPage)
def search_hardware(
    db: DbSession,
    q: Annotated[str | None, Query(max_length=120)] = None,
    category: Annotated[str | None, Query(max_length=60)] = None,
    manufacturer: Annotated[str | None, Query(max_length=80)] = None,
    family: Annotated[str | None, Query(max_length=60)] = None,
    interface: Annotated[list[str] | None, Query(max_length=8)] = None,
    voltage: Annotated[float | None, Query(ge=0, le=1000)] = None,
    min_gpio: Annotated[int | None, Query(ge=0, le=1000)] = None,
    architecture: Annotated[str | None, Query(max_length=40)] = None,
    simulation: bool = False,
    has_cad: bool = False,
    has_docs: bool = False,
    ready: bool | None = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 24,
) -> ComponentPage:
    items, total = search(
        db,
        HardwareQuery(
            q=q,
            category=category,
            manufacturer=manufacturer,
            family=family,
            interfaces=interface or [],
            voltage=voltage,
            min_gpio=min_gpio,
            architecture=architecture,
            simulation=simulation,
            has_cad=has_cad,
            has_docs=has_docs,
            ready=ready,
            page=page,
            page_size=page_size,
        ),
    )
    return ComponentPage(
        items=[ComponentSummary.model_validate(c) for c in items],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/categories", response_model=list[CategoryCount])
def list_categories(db: DbSession) -> list[CategoryCount]:
    return catalogue.category_counts(db)


@router.get("/category-tree", response_model=list[CategoryNode])
def category_tree(db: DbSession) -> list[CategoryNode]:
    return catalogue.category_tree(db)


@router.get("/facets", response_model=HardwareFacets)
def hardware_facets(db: DbSession) -> HardwareFacets:
    data = facets(db)

    def plain(key: str) -> list[FacetValue]:
        return [FacetValue(value=v, label=v, count=c) for v, c in data[key]]

    return HardwareFacets(
        manufacturers=[
            FacetValue(value=v.split("|")[0], label=v.split("|")[1], count=c)
            for v, c in data["manufacturers"]
        ],
        families=plain("families"),
        architectures=plain("architectures"),
        interfaces=plain("interfaces"),
    )


@router.get("/suggest", response_model=list[Suggestion])
def hardware_suggestions(
    db: DbSession, q: Annotated[str, Query(min_length=1, max_length=80)]
) -> list[Suggestion]:
    return [
        Suggestion(slug=c.slug, name=c.name, manufacturer=c.manufacturer) for c in suggest(db, q)
    ]


@router.get("/details", response_model=list[ComponentDetail])
def details(
    db: DbSession, include: Annotated[list[str] | None, Query(max_length=200)] = None
) -> list[ComponentDetail]:
    """Every part that can be wired up or has a 3D model, plus any named ones.

    The workspace loads this.
    """
    return catalogue.list_component_details(db, include or [])


class CompatibilityRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    board_slug: str
    parts: list[PartRequest] = Field(default_factory=list, max_length=100)
    capabilities: list[str] = Field(default_factory=list, max_length=10)


@router.post("/compatibility", response_model=CompatibilityResult)
def compatibility(db: DbSession, body: CompatibilityRequest) -> CompatibilityResult:
    return check_compatibility(db, body.board_slug, body.parts, body.capabilities)


class ToolInfo(BaseModel):
    name: str
    description: str
    parameters: dict[str, str]


@router.get("/tools", response_model=list[ToolInfo])
def list_tools(_: CurrentUser) -> list[ToolInfo]:
    return [
        ToolInfo(name=name, description=tool.description, parameters=tool.parameters)
        for name, tool in ai_tools.TOOLS.items()
    ]


@router.post("/tools/{name}")
def call_tool(
    db: DbSession, _: CurrentUser, name: str, arguments: dict[str, Any]
) -> dict[str, Any]:
    return ai_tools.call_tool(db, name, arguments)


class ImportRunOut(BaseModel):
    source: str
    license: str
    status: str
    created: int
    updated: int
    unchanged: int
    rejected: int
    started_at: datetime


@router.get("/imports", response_model=list[ImportRunOut])
def import_runs(db: DbSession) -> list[ImportRunOut]:
    rows = db.scalars(select(ImportRun).order_by(ImportRun.started_at.desc()).limit(10))
    return [
        ImportRunOut(
            source=r.source,
            license=r.license,
            status=r.status,
            created=r.created,
            updated=r.updated,
            unchanged=r.unchanged,
            rejected=r.rejected,
            started_at=r.started_at,
        )
        for r in rows
    ]


class SubmissionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: SubmissionKind
    component_slug: str | None = Field(default=None, max_length=80)
    title: str = Field(min_length=3, max_length=160)
    details: str = Field(min_length=3, max_length=4000)
    source_url: HttpUrl
    manufacturer: str | None = Field(default=None, max_length=120)
    model: str | None = Field(default=None, max_length=120)
    category: str | None = Field(default=None, max_length=60)


class SubmissionOut(BaseModel):
    id: str
    kind: str
    component_slug: str | None
    title: str
    details: str
    source_url: str
    status: str
    reviewer_note: str
    created_at: datetime


class SubmissionList(BaseModel):
    items: list[SubmissionOut]
    is_reviewer: bool


class Review(BaseModel):
    model_config = ConfigDict(extra="forbid")
    decision: Literal["approved", "rejected"]
    note: str = Field(default="", max_length=2000)


def _submission_out(s: HardwareSubmission) -> SubmissionOut:
    return SubmissionOut(
        id=str(s.id),
        kind=s.kind,
        component_slug=s.component_slug,
        title=s.title,
        details=s.details,
        source_url=s.source_url,
        status=s.status,
        reviewer_note=s.reviewer_note,
        created_at=s.created_at,
    )


@router.post("/submissions", response_model=SubmissionOut, status_code=status.HTTP_201_CREATED)
def submit(db: DbSession, user: CurrentUser, body: SubmissionIn) -> SubmissionOut:
    url = str(body.source_url)
    if not url.startswith("https://"):
        raise AppError(422, "bad_source", "The source must be an https link.")
    if body.kind != "new_product" and body.component_slug is None:
        raise AppError(422, "no_product", "Say which product this is about.")
    row = HardwareSubmission(
        user_id=user.id,
        kind=body.kind,
        component_slug=body.component_slug,
        title=body.title,
        details=body.details,
        source_url=url,
        payload={"manufacturer": body.manufacturer, "model": body.model, "category": body.category},
    )
    db.add(row)
    db.commit()
    return _submission_out(row)


@router.get("/submissions", response_model=SubmissionList)
def submissions(db: DbSession, user: CurrentUser, settings: AppSettings) -> SubmissionList:
    """Reviewers see the open queue; everyone else sees their own submissions."""
    reviewer = user.username in settings.hardware_reviewers
    statement = select(HardwareSubmission).order_by(HardwareSubmission.created_at.desc()).limit(100)
    if reviewer:
        statement = statement.where(HardwareSubmission.status == "pending")
    else:
        statement = statement.where(HardwareSubmission.user_id == user.id)
    return SubmissionList(
        items=[_submission_out(s) for s in db.scalars(statement)], is_reviewer=reviewer
    )


def _require_reviewer(user: Any, settings: Any) -> None:
    if user.username not in settings.hardware_reviewers:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only reviewers can do this.")


@router.post("/submissions/{submission_id}/review", response_model=SubmissionOut)
def review(
    db: DbSession, user: CurrentUser, settings: AppSettings, submission_id: UUID, body: Review
) -> SubmissionOut:
    _require_reviewer(user, settings)
    row = db.get(HardwareSubmission, submission_id)
    if row is None:
        raise not_found("Submission")
    row.status = body.decision
    row.reviewer_note = body.note
    row.reviewed_by_id = user.id
    row.reviewed_at = datetime.now(UTC)
    if body.decision == "approved" and row.kind == "new_product":
        _create_community_product(db, row)
    db.commit()
    clear_facet_cache()
    return _submission_out(row)


def _create_community_product(db: Session, row: HardwareSubmission) -> None:
    """Lists the product as community data. It carries no specifications until they are sourced."""
    maker = str(row.payload.get("manufacturer") or "").strip()
    model = str(row.payload.get("model") or "").strip()
    if not maker or not model:
        raise AppError(422, "incomplete", "A new product needs a manufacturer and model.")
    slug = manufacturer_slug(f"{maker} {model}")[:80]
    if db.scalar(select(Component.id).where(Component.slug == slug)) is not None:
        raise AppError(409, "duplicate", "That product is already listed.")
    company = get_or_create_manufacturer(db, maker)
    component = Component(
        slug=slug,
        category=str(row.payload.get("category") or "component"),
        manufacturer=company.name,
        manufacturer_id=company.id,
        model=model,
        name=row.title,
        description=row.details[:2000],
        verification_status="community",
        contributor="community",
        buildable=False,
        highlights=[],
    )
    component.sources.append(
        ComponentSource(key="community", title="Submitted source", url=row.source_url)
    )
    db.add(component)


class CategoryIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slug: str = Field(pattern=r"^[a-z0-9_-]{2,60}$")
    name: str = Field(min_length=2, max_length=120)
    parent: str | None = None


@router.post("/category-tree", response_model=CategoryNode, status_code=status.HTTP_201_CREATED)
def add_category(
    db: DbSession, user: CurrentUser, settings: AppSettings, body: CategoryIn
) -> CategoryNode:
    _require_reviewer(user, settings)
    parent_id = None
    if body.parent:
        parent = db.scalar(select(HardwareCategory).where(HardwareCategory.slug == body.parent))
        if parent is None:
            raise not_found("Category")
        parent_id = parent.id
    db.add(HardwareCategory(slug=body.slug, name=body.name, parent_id=parent_id, position=999))
    db.commit()
    return CategoryNode(slug=body.slug, name=body.name, count=0)


class ManufacturerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=2, max_length=120)
    website: HttpUrl | None = None


@router.post("/manufacturers", status_code=status.HTTP_201_CREATED)
def add_manufacturer(
    db: DbSession, user: CurrentUser, settings: AppSettings, body: ManufacturerIn
) -> dict[str, str]:
    _require_reviewer(user, settings)
    maker = get_or_create_manufacturer(db, body.name, str(body.website) if body.website else None)
    db.commit()
    return {"slug": maker.slug, "name": maker.name}


@router.get("/compare", response_model=list[ComponentDetail])
def compare(
    db: DbSession, slugs: Annotated[list[str], Query(max_length=4)]
) -> list[ComponentDetail]:
    return [catalogue.get_component_detail(db, slug) for slug in slugs]


@router.get("/{slug}/compatible", response_model=list[CompatibleItem])
def compatible_with(db: DbSession, slug: str) -> list[CompatibleItem]:
    catalogue.get_component_detail(db, slug)
    facts = {**load_catalogue_facts(db), **load_catalogue_facts(db, [slug])}
    target = facts[slug]
    if not target.pins:
        return []  # Without a verified pinout, nothing can honestly be called compatible.
    items: list[CompatibleItem] = []
    for other in sorted(facts.values(), key=lambda p: p.slug):
        if not other.buildable or other.slug == slug:
            continue
        if target.category == "board" and other.category != "board":
            report = validate_selection(target, [SelectedPart(other, 1)])
        elif target.category != "board" and other.category == "board":
            report = validate_selection(other, [SelectedPart(target, 1)])
        else:
            continue
        if report.status != "incompatible":
            items.append(
                CompatibleItem(
                    slug=other.slug, name=other.name, category=other.category, status=report.status
                )
            )
    return items


@router.get("/{slug}", response_model=ComponentDetail)
def get_component(db: DbSession, slug: str) -> ComponentDetail:
    return catalogue.get_component_detail(db, slug)
