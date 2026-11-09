"""Structured output of hardware recommendation, and the proposal built from it."""

from pydantic import BaseModel


class BoardRecommendation(BaseModel):
    board_slug: str
    reason: str


class RecommendedComponent(BaseModel):
    slug: str
    quantity: int
    purpose: str
    reason: str


class ComponentRecommendation(BaseModel):
    components: list[RecommendedComponent]
    catalogue_gaps: list[str]
    assumptions: list[str]


class HardwareProposal(BaseModel):
    board: BoardRecommendation
    components: list[RecommendedComponent]
    catalogue_gaps: list[str]
    assumptions: list[str]
