"""The provider boundary. Nothing outside app/ai/providers imports a vendor SDK."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Generic, TypeVar

from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)


class AIError(Exception):
    code = "ai_error"
    message = "The AI service failed."
    retryable = True

    def __init__(self, detail: str | None = None) -> None:
        super().__init__(detail or self.message)


class AINotConfigured(AIError):
    code = "ai_not_configured"
    message = "AI generation is not configured on this server."
    retryable = False


class AIAuthenticationFailed(AIError):
    code = "ai_authentication_failed"
    message = "The server's AI credentials were rejected."
    retryable = False


class AIUnavailable(AIError):
    code = "ai_unavailable"
    message = "The AI service is busy or unreachable. Please try again."


class AIInvalidOutput(AIError):
    code = "ai_invalid_output"
    message = "The AI returned a response that could not be used. Please try again."


class AIRefused(AIError):
    code = "ai_refused"
    message = "The AI declined this request. Try describing the project differently."
    retryable = False


class AIRequestRejected(AIError):
    code = "ai_request_rejected"
    message = "The AI service rejected the request."
    retryable = False


class AIOutOfCredit(AIError):
    """The provider account has no credit or quota left: someone has to top it up."""

    code = "ai_out_of_credit"
    message = (
        "The AI account on this server has run out of credit. Add credit with the AI provider "
        "(for Gemini, in Google AI Studio), then try again."
    )
    retryable = False


@dataclass(frozen=True)
class LLMResult(Generic[T]):  # noqa: UP046
    output: T
    input_tokens: int
    output_tokens: int
    model: str


class LLMProvider(ABC):
    name: str
    model: str

    @abstractmethod
    def generate(
        self, *, system: str, user: str, output_type: type[T], max_tokens: int
    ) -> LLMResult[T]:
        """Return validated structured output, or raise an AIError."""
