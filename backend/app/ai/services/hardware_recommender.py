"""Orchestrates board and component recommendation against deterministic validation."""

from collections.abc import Mapping
from dataclasses import dataclass

from app.ai.providers.base import AIInvalidOutput
from app.ai.schemas.hardware_recommendation import ComponentRecommendation, HardwareProposal
from app.ai.schemas.project_analysis import ProjectAnalysis
from app.ai.services.board_recommender import recommend_board
from app.ai.services.component_recommender import recommend_components
from app.ai.services.metering import MeteredLLM
from app.hardware.ai_tools import shortlist_parts
from app.services.hardware.compatibility import (
    CompatibilityCheck,
    CompatibilityReport,
    PartFacts,
    SelectedPart,
    boards_meeting,
    validate_selection,
)


@dataclass(frozen=True)
class RecommendationOutcome:
    proposal: HardwareProposal
    report: CompatibilityReport
    accepted: bool


class NoCandidateBoard(AIInvalidOutput):
    code = "no_candidate_board"
    message = "No board in the catalogue offers every capability this project needs."
    retryable = False


def _rejected_slugs(
    recommendation: ComponentRecommendation, catalogue: Mapping[str, PartFacts]
) -> list[CompatibilityCheck]:
    return [
        CompatibilityCheck(
            code="unknown_part",
            severity="error",
            message=f"'{item.slug[:80]}' is not an available catalogue part.",
            slugs=[item.slug[:80]],
        )
        for item in recommendation.components
        if item.slug not in catalogue
        or catalogue[item.slug].category == "board"
        or not catalogue[item.slug].buildable
    ]


def recommend_hardware(
    llm: MeteredLLM,
    analysis: ProjectAnalysis,
    catalogue: Mapping[str, PartFacts],
    feedback: str | None,
    max_attempts: int,
) -> RecommendationOutcome:
    """Return a proposal; `accepted` is true only if it passed validation."""
    candidates = boards_meeting(catalogue.values(), analysis.required_capabilities)
    if not candidates:
        raise NoCandidateBoard
    # Every recommendation starts from a catalogue search, and the prompt stays bounded.
    components_catalogue = shortlist_parts(
        (p for p in catalogue.values() if p.category != "board" and p.buildable),
        analysis.model_dump_json(),
    )

    issues: list[CompatibilityCheck] = []
    outcome: RecommendationOutcome | None = None
    for _ in range(max_attempts):
        board_choice = recommend_board(llm, analysis, candidates, feedback, issues)
        board = catalogue[board_choice.board_slug]
        recommendation = recommend_components(
            llm, analysis, board, components_catalogue, feedback, issues
        )
        rejected = _rejected_slugs(recommendation, catalogue)
        valid_items = [
            item
            for item in recommendation.components
            if item.slug in catalogue
            and catalogue[item.slug].category != "board"
            and catalogue[item.slug].buildable
        ]
        report = validate_selection(
            board,
            [SelectedPart(catalogue[item.slug], item.quantity) for item in valid_items],
            analysis.required_capabilities,
        )
        if rejected:
            report = report.model_copy(
                update={"status": "incompatible", "checks": [*rejected, *report.checks]}
            )
        outcome = RecommendationOutcome(
            proposal=HardwareProposal(
                board=board_choice,
                components=valid_items,
                catalogue_gaps=recommendation.catalogue_gaps,
                assumptions=recommendation.assumptions,
            ),
            report=report,
            accepted=report.status != "incompatible",
        )
        if outcome.accepted:
            return outcome
        issues = report.errors()
    assert outcome is not None  # noqa: S101  # max_attempts is validated to be at least 1
    return outcome
