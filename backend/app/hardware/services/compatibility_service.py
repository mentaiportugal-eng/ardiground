"""Explained compatibility results, built on the deterministic validators."""

from collections.abc import Sequence
from typing import Literal

from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.errors import not_found
from app.firmware.services.dependency_resolver import library_for_part
from app.services.hardware.compatibility import (
    CompatibilityCheck,
    PartFacts,
    SelectedPart,
    load_catalogue_facts,
    validate_selection,
)

Verdict = Literal["compatible", "warning", "incompatible", "unknown"]


class PartRequest(BaseModel):
    slug: str
    quantity: int = 1


class CompatibilityResult(BaseModel):
    verdict: Verdict
    explanation: str
    checks: list[CompatibilityCheck]
    gpio_used: int | None
    gpio_available: int | None
    required_libraries: list[str]


def _verdict(checks: Sequence[CompatibilityCheck]) -> Verdict:
    severities = {c.severity for c in checks}
    if "error" in severities:
        return "incompatible"
    if "warning" in severities:
        return "warning"
    if severities - {"ok"}:
        return "unknown"
    return "compatible"


def _explain(verdict: Verdict, checks: Sequence[CompatibilityCheck]) -> str:
    worst = {"incompatible": "error", "warning": "warning", "unknown": "unknown"}.get(verdict)
    if worst:
        first = next(c.message for c in checks if c.severity == worst)
        prefix = {"incompatible": "Not compatible", "warning": "Warning", "unknown": "Unconfirmed"}
        return f"{prefix[verdict]}: {first}"
    return "Compatible: every recorded voltage, pin and interface check passed."


def _pin_gaps(board: PartFacts, parts: Sequence[SelectedPart]) -> list[CompatibilityCheck]:
    gaps = []
    if not board.pins:
        gaps.append(
            CompatibilityCheck(
                code="board_pins_unknown",
                severity="unknown",
                message=f"{board.name} has no recorded pinout, so pins can't be checked.",
                slugs=[board.slug],
            )
        )
    return gaps + [
        CompatibilityCheck(
            code="no_voltage_data",
            severity="unknown",
            message=f"{part.facts.name} has no recorded supply range.",
            slugs=[part.facts.slug],
        )
        for part in parts
        if part.facts.bounds("vcc") is None and part.facts.category in ("display", "sensor")
    ]


def check_compatibility(
    db: Session, board_slug: str, parts: Sequence[PartRequest], capabilities: Sequence[str] = ()
) -> CompatibilityResult:
    facts = load_catalogue_facts(db, [board_slug, *(p.slug for p in parts)])
    if board_slug not in facts:
        raise not_found("Board")
    selected = [SelectedPart(facts[p.slug], p.quantity) for p in parts if p.slug in facts]
    report = validate_selection(facts[board_slug], selected, capabilities)
    checks = [*report.checks, *_pin_gaps(facts[board_slug], selected)]
    missing = sorted(p.slug for p in parts if p.slug not in facts)
    checks += [
        CompatibilityCheck(
            code="unknown_part",
            severity="error",
            message=f"{slug} isn't in the catalogue.",
            slugs=[slug],
        )
        for slug in missing
    ]
    verdict = _verdict(checks)
    libraries = sorted({lib for p in selected if (lib := library_for_part(p.facts.slug))})
    return CompatibilityResult(
        verdict=verdict,
        explanation=_explain(verdict, checks),
        checks=checks,
        gpio_used=report.gpio_used,
        gpio_available=report.gpio_available,
        required_libraries=libraries,
    )
