"""Structured output of requirement analysis. Model output is validated against this."""

from typing import Literal

from pydantic import BaseModel

Capability = Literal["wifi", "bluetooth", "i2c", "spi", "pwm", "adc"]


class ClarifyingQuestion(BaseModel):
    id: str
    question: str
    why_it_matters: str
    suggested_answers: list[str]


class ProjectAnalysis(BaseModel):
    project_name: str
    description: str
    objective: str
    functional_requirements: list[str]
    inputs: list[str]
    outputs: list[str]
    required_capabilities: list[Capability]
    constraints: list[str]
    missing_information: list[str]
    assumptions: list[str]
    clarifying_questions: list[ClarifyingQuestion]
