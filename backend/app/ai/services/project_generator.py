"""Builds the canonical project specification from a confirmed draft."""

from app.ai.schemas.draft import SelectionItem
from app.ai.schemas.project_analysis import ProjectAnalysis
from app.model_3d.services.vehicle import vehicle_wheels
from app.schemas.project_spec import (
    BoardSelection,
    ComponentInstance,
    Documentation,
    EnclosureConfig,
    ProjectSpec,
    Requirements,
)
from app.services.hardware.compatibility import CompatibilityReport


def _short(items: list[str], limit: int = 100) -> list[str]:
    return [item.strip()[:500] for item in items if item.strip()][:limit]


def build_project_spec(
    *,
    prompt: str,
    analysis: ProjectAnalysis,
    board_slug: str,
    board_reason: str | None,
    components: list[SelectionItem],
    catalogue_gaps: list[str],
    assumptions: list[str],
    report: CompatibilityReport,
) -> ProjectSpec:
    warnings = [check.message for check in report.checks if check.severity in ("warning", "error")]
    warnings += [f"No catalogue part for: {gap}" for gap in catalogue_gaps]
    return ProjectSpec(
        requirements=Requirements(
            summary=analysis.objective.strip()[:4000],
            original_prompt=prompt,
            functional=_short(analysis.functional_requirements),
            constraints=_short(analysis.constraints),
        ),
        board=BoardSelection(
            slug=board_slug, rationale=board_reason.strip()[:1000] if board_reason else None
        ),
        components=[
            ComponentInstance(
                instance_id=f"part{index}",
                slug=item.slug,
                quantity=item.quantity,
                purpose=item.purpose.strip()[:500] if item.purpose else None,
            )
            for index, item in enumerate(components, start=1)
        ],
        documentation=Documentation(
            assumptions=_short([*analysis.assumptions, *assumptions]),
            warnings=_short(warnings),
        ),
        enclosure=_enclosure_for(prompt, analysis),
    )


def _enclosure_for(prompt: str, analysis: ProjectAnalysis) -> EnclosureConfig | None:
    """A car or wheeled robot gets a chassis with wheels; anything else keeps the default box."""
    wheels = vehicle_wheels(
        prompt,
        analysis.objective,
        " ".join(analysis.functional_requirements),
        " ".join(analysis.constraints),
    )
    return EnclosureConfig(style="vehicle", wheels=wheels) if wheels else None
