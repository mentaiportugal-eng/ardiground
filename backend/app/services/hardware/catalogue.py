from collections.abc import Iterable

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.circuit.footprints import footprint_for
from app.core.errors import not_found
from app.models import Component, ComponentSpecification, HardwareCategory
from app.schemas.api import (
    AssetOut,
    CategoryCount,
    CategoryNode,
    ComponentDetail,
    PinOut,
    SoftwareOut,
    SourceOut,
    SpecificationOut,
)


def category_counts(db: Session) -> list[CategoryCount]:
    rows = db.execute(
        select(Component.category, func.count(Component.id))
        .group_by(Component.category)
        .order_by(Component.category)
    ).all()
    return [CategoryCount(category=category, count=count) for category, count in rows]


def list_component_details(db: Session, include: Iterable[str] = ()) -> list[ComponentDetail]:
    """Parts that can be wired, parts with a 3D model, and any named ones.

    Never the whole catalogue.
    """
    extra = set(include)
    slugs = db.scalars(
        select(Component.slug)
        .where(
            or_(
                Component.engineering_ready.is_(True),
                Component.model_url.is_not(None),
                Component.slug.in_(extra),
            )
        )
        .order_by(Component.slug)
    ).all()
    return [get_component_detail(db, slug) for slug in slugs]


def get_component_detail(db: Session, slug: str) -> ComponentDetail:
    component = db.scalar(
        select(Component)
        .options(
            selectinload(Component.sources),
            selectinload(Component.pins),
            selectinload(Component.assets),
            selectinload(Component.software),
            selectinload(Component.specifications).selectinload(ComponentSpecification.source),
        )
        .where(Component.slug == slug)
    )
    if component is None:
        raise not_found("Component")
    return ComponentDetail(
        footprint=footprint_for(
            component.slug, component.category, [p.name for p in component.pins]
        ),
        slug=component.slug,
        category=component.category,
        manufacturer=component.manufacturer,
        model=component.model,
        name=component.name,
        description=component.description,
        verification_status=component.verification_status,
        simulation_support=component.simulation_support,
        buildable=component.buildable,
        image_url=component.image_url,
        image_credit=component.image_credit,
        image_license=component.image_license,
        image_source_url=component.image_source_url,
        length_mm=component.length_mm,
        width_mm=component.width_mm,
        height_mm=component.height_mm,
        verification_notes=component.verification_notes,
        last_verified_on=component.last_verified_on,
        contributor=component.contributor,
        family=component.family,
        architecture=component.architecture,
        product_status=component.product_status,
        highlights=component.highlights,
        interfaces_text=component.interfaces_text,
        engineering_ready=component.engineering_ready,
        has_datasheet=component.has_datasheet,
        has_cad=component.has_cad,
        has_docs=component.has_docs,
        datasheet_url=component.datasheet_url,
        asset_status=component.asset_status,
        mechanical=component.mechanical,
        model_url=component.model_url,
        assets=[AssetOut.model_validate(a) for a in component.assets],
        software=[SoftwareOut.model_validate(x) for x in component.software],
        revision=component.revision,
        sku=component.sku,
        published_on=component.published_on,
        gpio_count=component.gpio_count,
        operating_v_min=component.operating_v_min,
        operating_v_max=component.operating_v_max,
        sources=[SourceOut.model_validate(s) for s in component.sources],
        pins=[PinOut.model_validate(p) for p in component.pins],
        specifications=[
            SpecificationOut(
                key=s.key,
                label=s.label,
                value=s.value,
                numeric_min=s.numeric_min,
                numeric_max=s.numeric_max,
                unit=s.unit,
                source_key=s.source.key,
            )
            for s in component.specifications
        ],
    )


def category_tree(db: Session) -> list[CategoryNode]:
    rows = db.scalars(select(HardwareCategory).order_by(HardwareCategory.position)).all()
    counts = dict(
        db.execute(
            select(Component.category_id, func.count()).group_by(Component.category_id)
        ).all()
    )
    nodes = {
        row.id: CategoryNode(slug=row.slug, name=row.name, count=counts.get(row.id, 0))
        for row in rows
    }
    roots: list[CategoryNode] = []
    for row in rows:
        if row.parent_id is None:
            roots.append(nodes[row.id])
        else:
            nodes[row.parent_id].children.append(nodes[row.id])
            nodes[row.parent_id].count += nodes[row.id].count
    return roots
