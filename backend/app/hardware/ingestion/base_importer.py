"""The contract every importer meets, and the idempotent pipeline that stores its products."""

import hashlib
import json
import logging
from abc import ABC, abstractmethod
from collections.abc import Iterable
from dataclasses import asdict, dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.hardware.ingestion.product_validator import problems_with
from app.hardware.taxonomy import get_or_create_manufacturer
from app.models import (
    Component,
    ComponentAsset,
    ComponentInterface,
    ComponentPin,
    ComponentSoftware,
    ComponentSource,
    ComponentSpecification,
    HardwareCategory,
    ImportRun,
    Manufacturer,
)

logger = logging.getLogger(__name__)

IMPORT_SOURCE_PREFIX = "import-"
_COMMIT_EVERY = 200
_MAX_ERRORS = 50


@dataclass
class RawSpec:
    key: str
    label: str
    value: str
    low: float | None = None
    high: float | None = None
    unit: str | None = None


@dataclass
class RawAsset:
    kind: str  # datasheet, pinout, schematic, cad, documentation, product_page
    title: str
    url: str
    license: str | None = None


@dataclass
class RawSoftware:
    kind: str  # framework, core, platform, library
    name: str
    version: str | None = None


@dataclass
class RawPin:
    name: str
    function: str
    direction: str | None = None


@dataclass
class RawProduct:
    external_key: str
    slug: str
    manufacturer: str
    model: str
    revision: str
    name: str
    description: str
    category: str
    subcategory: str | None
    family: str | None
    verification_status: str
    source_key: str
    source_title: str
    source_url: str
    source_license: str
    product_status: str = "unknown"
    sku: str | None = None
    architecture: str | None = None
    voltage_min: float | None = None
    voltage_max: float | None = None
    gpio_count: int | None = None
    length_mm: float | None = None
    width_mm: float | None = None
    height_mm: float | None = None
    published_on: date | None = None
    specs: list[RawSpec] = field(default_factory=list)
    interfaces: list[str] = field(default_factory=list)
    assets: list[RawAsset] = field(default_factory=list)
    software: list[RawSoftware] = field(default_factory=list)
    merge_into_slug: str | None = None
    pins: list[RawPin] = field(default_factory=list)


class Importer(ABC):
    """One data source. Implementations only read and normalise; they never touch the database."""

    name: str
    license: str

    @abstractmethod
    def products(self) -> Iterable[RawProduct]: ...

    def on_commit(self, db: Session) -> None:  # noqa: B027  # most importers need no hook
        """Called after each batch is committed. May raise to stop the run."""


def _hash(product: RawProduct) -> str:
    return hashlib.sha256(
        json.dumps(asdict(product), sort_keys=True, default=str).encode()
    ).hexdigest()


def _dec(value: float | None) -> Decimal | None:
    return Decimal(str(value)) if value is not None else None


def _highlights(product: RawProduct) -> list[str]:
    wanted = ("microcontroller", "clock", "flash", "ram", "voltage", "sensor")
    picked = [
        f"{s.label}: {s.value}"[:80] for s in product.specs if any(w in s.key for w in wanted)
    ]
    return picked[:3] or [f"{s.label}: {s.value}"[:80] for s in product.specs[:3]]


def _find(db: Session, product: RawProduct, maker: Manufacturer) -> Component | None:
    load = (
        selectinload(Component.sources),
        selectinload(Component.specifications),
        selectinload(Component.interfaces),
        selectinload(Component.assets),
        selectinload(Component.software),
        selectinload(Component.pins),
    )
    conditions = [
        Component.external_key == product.external_key,
        (Component.manufacturer_id == maker.id)
        & (Component.model == product.model[:120])
        & (Component.revision == product.revision),
    ]
    if product.merge_into_slug:
        conditions.append(Component.slug == product.merge_into_slug)
    for condition in conditions:
        found = db.scalar(select(Component).options(*load).where(condition))
        if found is not None:
            return found
    return None


def _apply_children(db: Session, component: Component, product: RawProduct, merged: bool) -> None:
    """Replaces only what this importer owns. Hand-verified values are never overwritten."""
    key = IMPORT_SOURCE_PREFIX + product.source_key
    component.specifications[:] = [
        s for s in component.specifications if s.source is None or s.source.key != key
    ]
    component.interfaces.clear()
    component.assets.clear()
    component.software.clear()
    if product.pins and not merged:
        component.pins.clear()
    # Old rows have to go first: the unit of work inserts before it deletes, and keys repeat.
    db.flush()
    source = next((s for s in component.sources if s.key == key), None)
    if source is None:
        source = ComponentSource(key=key, title=product.source_title[:255], url=product.source_url)
        component.sources.append(source)
    source.title = product.source_title[:255]
    source.url = product.source_url
    source.license = product.source_license
    source.retrieved_on = datetime.now(UTC).date()
    if product.pins and not merged:
        db.flush()
        component.pins.extend(
            ComponentPin(
                position=index,
                name=pin.name[:40],
                function=pin.function[:160],
                direction=pin.direction,
                source_id=source.id,
            )
            for index, pin in enumerate(product.pins)
        )

    taken = {s.key for s in component.specifications}
    position = 1000
    for spec in product.specs:
        if spec.key in taken:
            continue
        taken.add(spec.key)
        position += 1
        component.specifications.append(
            ComponentSpecification(
                position=position,
                key=spec.key,
                label=spec.label[:120],
                value=spec.value[:255],
                numeric_min=_dec(spec.low),
                numeric_max=_dec(spec.high),
                unit=(spec.unit or None) and spec.unit[:16],
                source=source,
            )
        )
    component.interfaces[:] = [
        ComponentInterface(interface=i) for i in sorted(set(product.interfaces))
    ]
    component.assets[:] = [
        ComponentAsset(kind=a.kind, title=a.title[:255], url=a.url, license=a.license)
        for a in product.assets
    ]
    component.software[:] = [
        ComponentSoftware(kind=s.kind, name=s.name[:120], version=s.version)
        for s in product.software
    ]


def _store(db: Session, product: RawProduct, categories: dict[str, HardwareCategory]) -> str:
    maker = get_or_create_manufacturer(db, product.manufacturer)
    digest = _hash(product)
    component = _find(db, product, maker)
    if component is not None and component.content_hash == digest:
        return "unchanged"
    created = component is None
    merged = bool(component is not None and product.merge_into_slug == component.slug)
    if component is None:
        component = Component(
            slug=product.slug,
            category=product.category,
            model=product.model[:120],
            name=product.name[:160],
            description=product.description,
            verification_status=product.verification_status,
            buildable=False,
        )
        db.add(component)
    category = categories.get(product.subcategory or "") or categories.get(product.category)
    if not merged:
        # A seeded record keeps its own hand-checked identity and status.
        component.name = product.name[:160]
        component.description = product.description
        component.category = product.category
        component.manufacturer = maker.name
        component.verification_status = product.verification_status
        component.revision = product.revision
        component.model = product.model[:120]
        component.product_status = product.product_status
        component.family = product.family
        component.architecture = product.architecture
        component.highlights = _highlights(product)
        component.category_id = category.id if category else None
    component.manufacturer_id = maker.id
    component.external_key = product.external_key
    component.content_hash = digest
    component.interfaces_text = " ".join(sorted(set(product.interfaces)))
    # On a merged record, a value this source doesn't state must not erase one already held.
    for attribute, new in (
        ("sku", product.sku),
        ("published_on", product.published_on),
        ("operating_v_min", _dec(product.voltage_min)),
        ("operating_v_max", _dec(product.voltage_max)),
        ("gpio_count", product.gpio_count),
    ):
        if new is not None or not merged:
            setattr(component, attribute, new)
    for attribute, value in (
        ("length_mm", product.length_mm),
        ("width_mm", product.width_mm),
        ("height_mm", product.height_mm),
    ):
        if value is not None and getattr(component, attribute) is None:
            setattr(component, attribute, _dec(value))
    kinds = {a.kind for a in product.assets}
    component.has_datasheet = "datasheet" in kinds or (merged and component.has_datasheet)
    component.has_cad = "cad" in kinds or (merged and component.has_cad)
    component.has_docs = bool(kinds) or (merged and component.has_docs)
    component.last_verified_on = datetime.now(UTC).date()
    if "cad" in kinds and product.verification_status == "verified_manufacturer":
        component.asset_status = "official"
    _apply_children(db, component, product, merged)
    db.flush()
    return "created" if created else "updated"


def run_import(db: Session, importer: Importer) -> ImportRun:
    """Safe to repeat: products match on source key, then maker, model and revision."""
    run = ImportRun(source=importer.name, license=importer.license, status="running")
    db.add(run)
    db.commit()
    categories = {c.slug: c for c in db.scalars(select(HardwareCategory))}
    counts = {"created": 0, "updated": 0, "unchanged": 0, "rejected": 0}
    errors: list[str] = []
    try:
        for index, product in enumerate(importer.products(), start=1):
            problems = problems_with(product)
            if problems:
                counts["rejected"] += 1
                if len(errors) < _MAX_ERRORS:
                    errors.append(f"{product.external_key}: {'; '.join(problems)}")
                continue
            try:
                with db.begin_nested():
                    counts[_store(db, product, categories)] += 1
            except Exception as error:  # noqa: BLE001  # one bad record must not stop the run
                counts["rejected"] += 1
                logger.warning("import record failed", extra={"key": product.external_key})
                if len(errors) < _MAX_ERRORS:
                    errors.append(f"{product.external_key}: {type(error).__name__}")
            if index % _COMMIT_EVERY == 0:
                db.commit()
                importer.on_commit(db)
        run.status = "finished"
    except Exception as error:  # noqa: BLE001  # the run record must say how it ended
        db.rollback()
        run.status = "failed"
        errors.append(f"{type(error).__name__}: {str(error)[:300]}")
        logger.exception("import failed", extra={"source": importer.name})
    run.created = counts["created"]
    run.updated = counts["updated"]
    run.unchanged = counts["unchanged"]
    run.rejected = counts["rejected"]
    run.errors = errors
    run.finished_at = datetime.now(UTC)
    db.commit()
    return run
