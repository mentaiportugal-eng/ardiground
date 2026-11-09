"""Catalogue tools for AI features. Every fact returned comes from the database.

A value the catalogue doesn't hold comes back as UNKNOWN, so a caller can't mistake silence for a
specification.
"""

import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Any

from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.hardware.services.compatibility_service import PartRequest, check_compatibility
from app.hardware.services.hardware_search_service import HardwareQuery, search
from app.models import Component
from app.services.hardware import catalogue
from app.services.hardware.compatibility import (
    PartFacts,
    SelectedPart,
    boards_meeting,
    load_catalogue_facts,
    validate_selection,
)

UNKNOWN = "unknown"
_MAX_LIMIT = 50
_SHORTLIST_PER_CATEGORY = 12


def _summary(c: Component) -> dict[str, Any]:
    return {
        "slug": c.slug,
        "name": c.name,
        "manufacturer": c.manufacturer or UNKNOWN,
        "category": c.category,
        "verification_status": c.verification_status,
        "wireable_in_ardiground": c.engineering_ready,
        "highlights": c.highlights,
    }


def _search(
    db: Session, query: str, category: str | None, limit: int, ready: bool | None = None
) -> dict[str, Any]:
    items, total = search(
        db,
        HardwareQuery(
            q=query or None, category=category, page_size=min(limit, _MAX_LIMIT), ready=ready
        ),
    )
    return {"total": total, "items": [_summary(c) for c in items]}


def search_hardware(
    db: Session, query: str = "", category: str | None = None, limit: int = 20
) -> dict[str, Any]:
    return _search(db, query, category, limit)


def search_development_boards(db: Session, query: str = "", limit: int = 20) -> dict[str, Any]:
    return _search(db, query, "board", limit)


def search_sensors(db: Session, query: str = "", limit: int = 20) -> dict[str, Any]:
    return _search(db, query, "sensor", limit)


def search_displays(db: Session, query: str = "", limit: int = 20) -> dict[str, Any]:
    return _search(db, query, "display", limit)


def search_actuators(db: Session, query: str = "", limit: int = 20) -> dict[str, Any]:
    return _search(db, query, "actuator", limit)


def get_hardware_details(db: Session, slug: str) -> dict[str, Any]:
    return catalogue.get_component_detail(db, slug).model_dump(mode="json", exclude={"footprint"})


def get_board_pinout(db: Session, slug: str) -> dict[str, Any]:
    detail = catalogue.get_component_detail(db, slug)
    if not detail.pins:
        return {"slug": slug, "pins": UNKNOWN, "note": "No pinout is recorded for this product."}
    return {"slug": slug, "pins": [p.model_dump(mode="json") for p in detail.pins]}


def get_datasheet(db: Session, slug: str) -> dict[str, Any]:
    detail = catalogue.get_component_detail(db, slug)
    links = [a.url for a in detail.assets if a.kind == "datasheet"]
    links += [s.url for s in detail.sources if s.key == "datasheet"]
    return {"slug": slug, "datasheets": links or UNKNOWN}


def search_compatible_components(
    db: Session, board_slug: str, category: str | None = None, limit: int = 20
) -> dict[str, Any]:
    facts = load_catalogue_facts(db)
    extra = load_catalogue_facts(db, [board_slug])
    board = {**facts, **extra}.get(board_slug)
    if board is None:
        raise AppError(404, "not_found", "That board isn't in the catalogue.")
    results = []
    for part in sorted(facts.values(), key=lambda p: p.slug):
        if (
            part.category == "board"
            or not part.buildable
            or (category and part.category != category)
        ):
            continue
        report = validate_selection(board, [SelectedPart(part, 1)])
        if report.status != "incompatible":
            results.append(
                {
                    "slug": part.slug,
                    "name": part.name,
                    "category": part.category,
                    "status": report.status,
                }
            )
    return {"items": results[:limit], "total": len(results)}


def validate_hardware_compatibility(
    db: Session, board_slug: str, parts: list[dict[str, Any]], capabilities: list[str] | None = None
) -> dict[str, Any]:
    requests = [PartRequest(slug=str(p["slug"]), quantity=int(p.get("quantity", 1))) for p in parts]
    return check_compatibility(db, board_slug, requests, capabilities or []).model_dump(mode="json")


def compare_hardware(db: Session, slugs: list[str]) -> dict[str, Any]:
    if not 2 <= len(slugs) <= 4:
        raise AppError(422, "bad_compare", "Compare two to four products.")
    products = [catalogue.get_component_detail(db, slug) for slug in slugs]
    labels = sorted({s.label for p in products for s in p.specifications})
    return {
        "products": [p.name for p in products],
        "specifications": {
            label: [
                next((s.value for s in p.specifications if s.label == label), UNKNOWN)
                for p in products
            ]
            for label in labels
        },
    }


def recommend_development_board(
    db: Session, capabilities: list[str] | None = None, min_gpio: int = 0
) -> dict[str, Any]:
    facts = load_catalogue_facts(db)
    matches = []
    for board in boards_meeting(facts.values(), capabilities or []):
        available = board.low("digital_io", "gpio")
        if available is None or int(available) >= min_gpio:
            matches.append(
                {
                    "slug": board.slug,
                    "name": board.name,
                    "gpio": int(available) if available is not None else UNKNOWN,
                }
            )
    return {"boards": matches}


def calculate_power_requirements(db: Session, parts: list[dict[str, Any]]) -> dict[str, Any]:
    facts = load_catalogue_facts(db, [str(p["slug"]) for p in parts])
    known = 0.0
    unknown: list[str] = []
    for item in parts:
        fact = facts.get(str(item["slug"]))
        current = fact.low("current") if fact else None
        if current is None:
            unknown.append(str(item["slug"]))
        else:
            known += float(current) * int(item.get("quantity", 1))
    return {
        "known_current_ma": known,
        "parts_with_unknown_current": unknown,
        "complete": not unknown,
    }


@dataclass(frozen=True)
class Tool:
    function: Callable[..., dict[str, Any]]
    description: str
    parameters: dict[str, str]


_SEARCH_PARAMS = {"query": "string", "limit": "integer"}
TOOLS: dict[str, Tool] = {
    "search_hardware": Tool(
        search_hardware, "Search the whole catalogue.", {**_SEARCH_PARAMS, "category": "string"}
    ),
    "search_development_boards": Tool(
        search_development_boards, "Search development boards.", _SEARCH_PARAMS
    ),
    "search_sensors": Tool(search_sensors, "Search sensors.", _SEARCH_PARAMS),
    "search_displays": Tool(search_displays, "Search displays.", _SEARCH_PARAMS),
    "search_actuators": Tool(search_actuators, "Search actuators.", _SEARCH_PARAMS),
    "get_hardware_details": Tool(
        get_hardware_details, "All recorded data for one product.", {"slug": "string"}
    ),
    "get_board_pinout": Tool(get_board_pinout, "A board's recorded pins.", {"slug": "string"}),
    "get_datasheet": Tool(get_datasheet, "Datasheet links for a product.", {"slug": "string"}),
    "search_compatible_components": Tool(
        search_compatible_components,
        "Wireable parts that pass checks with a board.",
        {"board_slug": "string", "category": "string", "limit": "integer"},
    ),
    "validate_hardware_compatibility": Tool(
        validate_hardware_compatibility,
        "Deterministic check of a board and parts.",
        {"board_slug": "string", "parts": "array", "capabilities": "array"},
    ),
    "compare_hardware": Tool(compare_hardware, "Compare two to four products.", {"slugs": "array"}),
    "recommend_development_board": Tool(
        recommend_development_board,
        "Boards recording every required capability.",
        {"capabilities": "array", "min_gpio": "integer"},
    ),
    "calculate_power_requirements": Tool(
        calculate_power_requirements, "Total recorded current for a parts list.", {"parts": "array"}
    ),
}


def call_tool(db: Session, name: str, arguments: Mapping[str, Any]) -> dict[str, Any]:
    tool = TOOLS.get(name)
    if tool is None:
        raise AppError(404, "unknown_tool", "No such hardware tool.")
    unexpected = set(arguments) - set(tool.parameters)
    if unexpected:
        raise AppError(422, "bad_arguments", f"Unexpected arguments: {sorted(unexpected)}")
    try:
        return tool.function(db, **arguments)
    except TypeError as error:
        raise AppError(422, "bad_arguments", "Those arguments don't fit this tool.") from error


def shortlist_parts(parts: Iterable[PartFacts], text: str) -> list[PartFacts]:
    """What the model is shown: parts ranked against the request, capped per category.

    It keeps prompts bounded as the catalogue grows, and means every recommendation starts from
    a catalogue search rather than from what the model remembers.
    """
    words = {w for w in re.findall(r"[a-z0-9]+", text.lower()) if len(w) > 2}

    def score(part: PartFacts) -> tuple[int, str]:
        haystack = set(re.findall(r"[a-z0-9]+", f"{part.name} {part.category} {part.slug}".lower()))
        return (-len(words & haystack), part.slug)

    grouped: dict[str, list[PartFacts]] = {}
    for part in parts:
        grouped.setdefault(part.category, []).append(part)
    return [
        part
        for group in grouped.values()
        for part in sorted(group, key=score)[:_SHORTLIST_PER_CATEGORY]
    ]
