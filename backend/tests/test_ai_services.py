import uuid
from collections.abc import Iterator

import pytest
from sqlalchemy.orm import Session

from app.ai.providers.base import AIInvalidOutput
from app.ai.schemas.hardware_recommendation import BoardRecommendation, ComponentRecommendation
from app.ai.schemas.project_analysis import ProjectAnalysis
from app.ai.services.board_recommender import recommend_board
from app.ai.services.hardware_recommender import NoCandidateBoard, recommend_hardware
from app.ai.services.metering import AIQuotaExceeded, MeteredLLM
from app.ai.services.requirement_analyzer import analyze_requirements
from app.core.config import get_settings
from app.models import AIUsageEvent, ProjectDraft, User
from app.services.hardware.compatibility import PartFacts, load_catalogue_facts
from tests.ai_support import (
    BUTTON,
    ESP32,
    ScriptedProvider,
    analysis,
    board,
    components,
    item,
    pomodoro_parts,
    question,
)


@pytest.fixture
def provider() -> ScriptedProvider:
    return ScriptedProvider()


@pytest.fixture
def owner(db: Session) -> Iterator[User]:
    user = User(id=uuid.uuid4(), username="ada")
    db.add(user)
    db.commit()
    yield user


@pytest.fixture
def llm(db: Session, owner: User, provider: ScriptedProvider) -> MeteredLLM:
    draft = ProjectDraft(
        id=uuid.uuid4(), owner_id=owner.id, status="created", prompt="a project", answers=[]
    )
    db.add(draft)
    db.commit()
    return MeteredLLM(provider, db, get_settings(), owner.id, draft.id)


@pytest.fixture
def facts(db: Session) -> dict[str, PartFacts]:
    return load_catalogue_facts(db)


# Requirement analysis


def test_analysis_passes_prompt_as_delimited_user_data(llm, provider) -> None:
    provider.script(analysis())
    result = analyze_requirements(llm, "A timer for kids", [], allow_questions=True)
    assert isinstance(result, ProjectAnalysis)
    call = provider.calls[0]
    assert "<project_description>\nA timer for kids\n</project_description>" in call["user"]
    assert "A timer for kids" not in call["system"]


def test_analysis_keeps_blocking_questions(llm, provider) -> None:
    provider.script(analysis(clarifying_questions=[question()]))
    result = analyze_requirements(llm, "A device", [], allow_questions=True)
    assert [q.id for q in result.clarifying_questions] == ["power"]


def test_analysis_caps_questions_at_three(llm, provider) -> None:
    provider.script(analysis(clarifying_questions=[question()] * 6))
    assert len(analyze_requirements(llm, "x", [], True).clarifying_questions) == 3


def test_questions_are_dropped_after_the_round_limit(llm, provider) -> None:
    provider.script(analysis(clarifying_questions=[question()]))
    result = analyze_requirements(llm, "x", [], allow_questions=False)
    assert result.clarifying_questions == []
    assert "Do not ask any more questions" in provider.calls[0]["user"]


def test_analysis_cleans_long_or_blank_model_output(llm, provider) -> None:
    provider.script(analysis(project_name="n" * 500, assumptions=["  ", "kept"]))
    result = analyze_requirements(llm, "x", [], True)
    assert len(result.project_name) == 120
    assert result.assumptions == ["kept"]


# Recommendation


def test_board_recommender_rejects_slug_outside_catalogue(llm, provider, facts) -> None:
    provider.script(board("invented-super-board"))
    with pytest.raises(AIInvalidOutput):
        recommend_board(llm, analysis(), list(facts.values()), None, [])


def test_valid_proposal_is_accepted_first_time(llm, provider, facts) -> None:
    provider.script(board(), pomodoro_parts())
    outcome = recommend_hardware(llm, analysis(), facts, None, 3)
    assert outcome.accepted
    assert provider.count(BoardRecommendation) == 1


def test_validation_errors_are_fed_back_until_it_passes(llm, provider, facts) -> None:
    too_many = components(item(BUTTON, 50))
    provider.script(board(), too_many, pomodoro_parts())
    outcome = recommend_hardware(llm, analysis(), facts, None, 3)
    assert outcome.accepted
    assert provider.count(ComponentRecommendation) == 2
    second_prompt = [c for c in provider.calls if c["type"] is ComponentRecommendation][1]["user"]
    assert "failed validation" in second_prompt and "signal pins" in second_prompt


def test_proposal_is_not_accepted_when_it_never_validates(llm, provider, facts) -> None:
    provider.script(board(), components(item(BUTTON, 50)))
    outcome = recommend_hardware(llm, analysis(), facts, None, 2)
    assert not outcome.accepted
    assert outcome.report.status == "incompatible"
    assert provider.count(ComponentRecommendation) == 2


def test_invented_component_is_never_kept(llm, provider, facts) -> None:
    provider.script(board(), components(item("flux-capacitor")), pomodoro_parts())
    outcome = recommend_hardware(llm, analysis(), facts, None, 3)
    assert outcome.accepted
    assert "flux-capacitor" not in {c.slug for c in outcome.proposal.components}


def test_only_capable_boards_are_offered_to_the_model(llm, provider, facts) -> None:
    provider.script(board(), pomodoro_parts())
    recommend_hardware(llm, analysis(required_capabilities=["wifi"]), facts, None, 3)
    prompt = provider.calls[0]["user"]
    assert ESP32 in prompt and "arduino-uno-r3" not in prompt


def test_no_capable_board_stops_before_calling_the_model(llm, provider, db) -> None:
    # Without any Wi-Fi board (the ESP32 and the NodeMCU), nothing meets the requirement.
    facts = {
        s: f
        for s, f in load_catalogue_facts(db).items()
        if s not in (ESP32, "mauser-096-6784-nodemcu-v3")
    }
    with pytest.raises(NoCandidateBoard):
        recommend_hardware(llm, analysis(required_capabilities=["wifi"]), facts, None, 3)
    assert provider.calls == []


def test_model_sees_dimensions_and_simulation_status(llm, provider, facts) -> None:
    provider.script(board(), pomodoro_parts())
    recommend_hardware(llm, analysis(), facts, None, 3)
    prompt = provider.calls[1]["user"]
    assert '"length": 56.0' in prompt
    assert '"height": "not recorded"' in prompt
    assert '"simulation_support": "not_evaluated"' in prompt


def test_user_feedback_reaches_both_recommenders(llm, provider, facts) -> None:
    provider.script(board(), pomodoro_parts())
    recommend_hardware(llm, analysis(), facts, "Prefer something cheaper", 3)
    assert all("<user_feedback>" in call["user"] for call in provider.calls)


def test_bare_ic_is_hidden_from_component_catalogue(llm, provider, facts) -> None:
    provider.script(board(), pomodoro_parts())
    recommend_hardware(llm, analysis(), facts, None, 3)
    assert "solomon-ssd1306" not in provider.calls[1]["user"]


# Metering


def test_usage_is_recorded_per_call(llm, provider, db, owner) -> None:
    provider.script(analysis())
    analyze_requirements(llm, "x", [], True)
    event = db.query(AIUsageEvent).one()
    assert (event.stage, event.input_tokens, event.output_tokens) == ("requirements", 1000, 500)


def test_quota_blocks_the_call_before_it_is_made(db, owner, provider, monkeypatch) -> None:
    draft = ProjectDraft(
        id=uuid.uuid4(), owner_id=owner.id, status="created", prompt="p", answers=[]
    )
    db.add(draft)
    db.commit()
    settings = get_settings().model_copy(update={"ai_daily_tokens_per_user": 0})
    llm = MeteredLLM(provider, db, settings, owner.id, draft.id)
    provider.script(analysis())
    with pytest.raises(AIQuotaExceeded):
        analyze_requirements(llm, "x", [], True)
    assert provider.calls == []
