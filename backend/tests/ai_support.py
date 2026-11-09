"""Scripted provider and sample outputs for AI tests. Nothing here claims real model behaviour."""

from collections import defaultdict, deque
from typing import Any

from pydantic import BaseModel

from app.ai.providers.base import AIError, LLMProvider, LLMResult
from app.ai.schemas.hardware_recommendation import (
    BoardRecommendation,
    ComponentRecommendation,
    RecommendedComponent,
)
from app.ai.schemas.project_analysis import ClarifyingQuestion, ProjectAnalysis
from app.firmware.schemas.firmware import FirmwareFile, GeneratedFirmware

ESP32 = "esp32-devkitc-v4-wroom-32e"
TFT = "adafruit-tft-18-358"
BUTTON = "omron-b3f-1000"
BUZZER = "tdk-ps1240-buzzer"


class ScriptedProvider(LLMProvider):
    """Returns queued outputs per schema. The last entry for a schema repeats."""

    name = "scripted"
    model = "scripted-model"

    def __init__(self) -> None:
        self.queues: dict[type, deque[Any]] = defaultdict(deque)
        self.calls: list[dict[str, Any]] = []
        self.queues[GeneratedFirmware].append(firmware())

    def script(self, *outputs: BaseModel | AIError) -> "ScriptedProvider":
        for output in outputs:
            key = type(output) if isinstance(output, BaseModel) else None
            if key is GeneratedFirmware:
                self.queues[key].clear()
            if key is None:
                self.queues[AIError].append(output)
            else:
                self.queues[key].append(output)
        return self

    def generate(self, *, system, user, output_type, max_tokens) -> LLMResult:
        self.calls.append({"system": system, "user": user, "type": output_type})
        if self.queues[AIError]:
            raise self.queues[AIError].popleft()
        queue = self.queues[output_type]
        output = queue.popleft() if len(queue) > 1 else queue[0]
        return LLMResult(output=output, input_tokens=1000, output_tokens=500, model=self.model)

    def count(self, output_type: type) -> int:
        return sum(1 for call in self.calls if call["type"] is output_type)


def firmware(code: str = "") -> GeneratedFirmware:
    body = code or '#include "ardiground_pins.h"\nvoid setup() {}\nvoid loop() {}\n'
    return GeneratedFirmware(
        files=[FirmwareFile(path="main.ino", content=body)],
        setup_instructions=["Upload main.ino."],
        notes="",
    )


def analysis(**overrides: Any) -> ProjectAnalysis:
    values: dict[str, Any] = {
        "project_name": "Kids Pomodoro Timer",
        "description": "A colourful countdown timer.",
        "objective": "Count down focus sessions.",
        "functional_requirements": ["Show time in colour", "Start and pause", "Play a sound"],
        "inputs": ["Buttons"],
        "outputs": ["Display", "Sound"],
        "required_capabilities": [],
        "constraints": [],
        "missing_information": [],
        "assumptions": ["Sessions last 25 minutes."],
        "clarifying_questions": [],
    }
    return ProjectAnalysis(**{**values, **overrides})


def question() -> ClarifyingQuestion:
    return ClarifyingQuestion(
        id="power",
        question="Wall adapter or battery?",
        why_it_matters="It decides the power design.",
        suggested_answers=["Wall", "Battery"],
    )


def board(slug: str = ESP32) -> BoardRecommendation:
    return BoardRecommendation(board_slug=slug, reason="Plenty of pins.")


def item(slug: str, quantity: int = 1) -> RecommendedComponent:
    return RecommendedComponent(slug=slug, quantity=quantity, purpose="A job", reason="It fits.")


def components(*items: RecommendedComponent, gaps: tuple[str, ...] = ()) -> ComponentRecommendation:
    return ComponentRecommendation(
        components=list(items), catalogue_gaps=list(gaps), assumptions=[]
    )


def pomodoro_parts() -> ComponentRecommendation:
    return components(item(TFT), item(BUTTON, 2), item(BUZZER))
