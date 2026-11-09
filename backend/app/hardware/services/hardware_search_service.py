"""Catalogue search for the API and the AI. Runs in the database, so it scales with the indexes."""

import re
import time
from dataclasses import dataclass, field
from decimal import Decimal

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session, selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.models import Component, ComponentInterface, HardwareCategory, Manufacturer

_TOKEN = re.compile(r"[\w.+-]+", re.UNICODE)
_REVISION = re.compile(r"(?:rev|r)(\d+)", re.IGNORECASE)
_FACET_TTL_SECONDS = 60
_facet_cache: dict[str, tuple[float, dict[str, list[tuple[str, int]]]]] = {}


@dataclass
class HardwareQuery:
    q: str | None = None
    category: str | None = None
    manufacturer: str | None = None
    family: str | None = None
    interfaces: list[str] = field(default_factory=list)
    voltage: float | None = None
    min_gpio: int | None = None
    architecture: str | None = None
    simulation: bool = False
    has_cad: bool = False
    has_docs: bool = False
    ready: bool | None = None
    page: int = 1
    page_size: int = 24


def _tsquery(q: str) -> str | None:
    tokens = [re.sub(r"[^\w]", " ", t).strip() for t in _TOKEN.findall(q)]
    words = [w for token in tokens for w in token.split() if w]
    return " & ".join(_term(w) for w in words) or None


def _term(word: str) -> str:
    """Makers and shops write revisions differently, so Rev3 and R3 find the same board."""
    revision = _REVISION.fullmatch(word)
    if revision is None:
        return f"{word}:*"
    number = revision[1]
    return f"(rev{number} | r{number} | rev <-> {number})"


def _category_ids(db: Session, slug: str) -> list[object]:
    row = db.scalar(select(HardwareCategory).where(HardwareCategory.slug == slug))
    if row is None:
        return []
    children = db.scalars(select(HardwareCategory.id).where(HardwareCategory.parent_id == row.id))
    return [row.id, *children]


def _conditions(db: Session, query: HardwareQuery) -> list[ColumnElement[bool]]:
    conditions: list[ColumnElement[bool]] = []
    if query.category:
        ids = _category_ids(db, query.category)
        match = Component.category == query.category
        conditions.append(match | Component.category_id.in_(ids) if ids else match)
    if query.manufacturer:
        conditions.append(
            Component.manufacturer_id
            == select(Manufacturer.id)
            .where(Manufacturer.slug == query.manufacturer)
            .scalar_subquery()
        )
    if query.family:
        conditions.append(Component.family == query.family)
    if query.architecture:
        conditions.append(Component.architecture == query.architecture)
    for interface in query.interfaces:
        conditions.append(
            Component.id.in_(
                select(ComponentInterface.component_id).where(
                    ComponentInterface.interface == interface
                )
            )
        )
    if query.voltage is not None:
        value = Decimal(str(query.voltage))
        conditions.append(
            (Component.operating_v_min <= value) & (Component.operating_v_max >= value)
        )
    if query.min_gpio is not None:
        conditions.append(Component.gpio_count >= query.min_gpio)
    if query.simulation:
        conditions.append(Component.simulation_support == "supported")
    if query.has_cad:
        conditions.append(Component.has_cad.is_(True))
    if query.has_docs:
        conditions.append(Component.has_docs.is_(True))
    if query.ready is not None:
        conditions.append(Component.engineering_ready.is_(query.ready))
    return conditions


def search(db: Session, query: HardwareQuery) -> tuple[list[Component], int]:
    conditions = _conditions(db, query)
    order: list[object] = [Component.engineering_ready.desc(), Component.name]
    ts = _tsquery(query.q) if query.q and query.q.strip() else None
    if query.q and query.q.strip() and ts is None:
        return [], 0  # Only punctuation: there is nothing to match, which isn't "show everything".
    if ts:
        parsed = func.to_tsquery("simple", ts)
        conditions.append(Component.search_vector.op("@@")(parsed))
        order = [func.ts_rank(Component.search_vector, parsed).desc(), *order]
    total = db.scalar(select(func.count(Component.id)).where(*conditions)) or 0
    items = db.scalars(
        select(Component)
        .options(selectinload(Component.assets), selectinload(Component.sources))
        .where(*conditions)
        .order_by(*order)  # type: ignore[arg-type]
        .offset((query.page - 1) * query.page_size)
        .limit(query.page_size)
    ).all()
    return list(items), total


def suggest(db: Session, q: str, limit: int = 8) -> list[Component]:
    ts = _tsquery(q)
    if not ts:
        return []
    parsed = func.to_tsquery("simple", ts)
    return list(
        db.scalars(
            select(Component)
            .where(Component.search_vector.op("@@")(parsed))
            .order_by(func.ts_rank(Component.search_vector, parsed).desc(), Component.name)
            .limit(limit)
        )
    )


def facets(db: Session) -> dict[str, list[tuple[str, int]]]:
    """Filter options with counts. Cached briefly: these scan the whole table."""
    cached = _facet_cache.get("all")
    if cached and time.monotonic() - cached[0] < _FACET_TTL_SECONDS:
        return cached[1]

    def counted(column: ColumnElement[str], limit: int = 40) -> list[tuple[str, int]]:
        rows = db.execute(
            select(column, func.count())
            .select_from(Component)
            .where(column.is_not(None))
            .group_by(column)
            .order_by(func.count().desc(), column)
            .limit(limit)
        ).all()
        return [(str(a), int(b)) for a, b in rows]

    makers = db.execute(
        select(Manufacturer.slug, Manufacturer.name, func.count(Component.id))
        .join(Component, Component.manufacturer_id == Manufacturer.id)
        .group_by(Manufacturer.slug, Manufacturer.name)
        .order_by(func.count(Component.id).desc(), Manufacturer.name)
        .limit(60)
    ).all()
    interfaces = db.execute(
        select(ComponentInterface.interface, func.count())
        .group_by(ComponentInterface.interface)
        .order_by(func.count().desc())
    ).all()
    result = {
        "manufacturers": [(f"{slug}|{name}", int(count)) for slug, name, count in makers],
        "families": counted(Component.family),  # type: ignore[arg-type]
        "architectures": counted(Component.architecture),  # type: ignore[arg-type]
        "interfaces": [(str(a), int(b)) for a, b in interfaces],
    }
    _facet_cache["all"] = (time.monotonic(), result)
    return result


def clear_facet_cache() -> None:
    _facet_cache.clear()


def has_trigram(db: Session) -> bool:
    return bool(db.scalar(text("select count(*) from pg_extension where extname='pg_trgm'")))
