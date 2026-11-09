"""OpenAI through its official SDK. Selected with AI_PROVIDER=openai."""

from typing import TypeVar

import httpx2
import openai
from pydantic import BaseModel, ValidationError

from app.ai.providers.base import (
    AIAuthenticationFailed,
    AIInvalidOutput,
    AINotConfigured,
    AIRefused,
    AIRequestRejected,
    AIUnavailable,
    LLMProvider,
    LLMResult,
)

T = TypeVar("T", bound=BaseModel)


class OpenAIProvider(LLMProvider):
    name = "openai"

    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        timeout_seconds: float,
        max_retries: int,
        base_url: str | None = None,
        http_client: httpx2.Client | None = None,
    ) -> None:
        if not api_key:
            raise AINotConfigured("OPENAI_API_KEY is not set")
        if not model:
            raise AINotConfigured("AI_MODEL is required when AI_PROVIDER=openai")
        self.model = model
        self._client = openai.OpenAI(
            api_key=api_key,
            base_url=base_url,
            timeout=timeout_seconds,
            max_retries=max_retries,
            http_client=http_client,
        )

    def generate(
        self, *, system: str, user: str, output_type: type[T], max_tokens: int
    ) -> LLMResult[T]:
        try:
            response = self._client.responses.parse(
                model=self.model,
                instructions=system,
                input=user,
                text_format=output_type,
                max_output_tokens=max_tokens,
            )
        except (openai.AuthenticationError, openai.PermissionDeniedError) as exc:
            raise AIAuthenticationFailed from exc
        except (
            openai.RateLimitError,
            openai.InternalServerError,
            openai.APITimeoutError,
            openai.APIConnectionError,
        ) as exc:
            raise AIUnavailable from exc
        except openai.BadRequestError as exc:
            raise AIRequestRejected(exc.message) from exc
        except openai.APIStatusError as exc:
            if exc.status_code >= 500:
                raise AIUnavailable from exc
            raise AIRequestRejected(exc.message) from exc
        except (ValidationError, ValueError) as exc:
            raise AIInvalidOutput from exc

        for item in response.output:
            if item.type == "message":
                for part in item.content:
                    if part.type == "refusal":
                        raise AIRefused
        parsed = response.output_parsed
        if response.status == "incomplete" or parsed is None:
            raise AIInvalidOutput("no complete structured output in response")
        usage = response.usage
        return LLMResult(
            output=parsed,
            input_tokens=usage.input_tokens if usage else 0,
            output_tokens=usage.output_tokens if usage else 0,
            model=response.model,
        )
