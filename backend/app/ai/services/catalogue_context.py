"""Serialises verified catalogue facts for the model, in a stable order."""

import json
from collections.abc import Iterable, Sequence

from app.services.hardware.compatibility import CompatibilityCheck, PartFacts


def describe_parts(parts: Iterable[PartFacts]) -> str:
    entries = [
        {
            "slug": part.slug,
            "name": part.name,
            "category": part.category,
            "simulation_support": part.simulation_support,
            "dimensions_mm": {
                axis: float(value) if value is not None else "not recorded"
                for axis, value in zip(
                    ("length", "width", "height"), part.dimensions_mm, strict=True
                )
            },
            "specifications": {key: fact.value for key, fact in sorted(part.specs.items())},
            "pins": [
                {"name": pin.name, "kind": pin.kind, "optional": pin.optional} for pin in part.pins
            ],
        }
        for part in sorted(parts, key=lambda p: p.slug)
    ]
    return json.dumps(entries, indent=1, ensure_ascii=False)


def describe_issues(issues: Sequence[CompatibilityCheck]) -> str:
    return "\n".join(f"- {issue.message}" for issue in issues)
