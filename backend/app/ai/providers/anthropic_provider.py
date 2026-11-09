"""Claude through the official Anthropic SDK, authenticated with a server-side API key."""

from typing import Any, TypeVar, cast

import anthropic
import httpx2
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
FALLBACK_BETA = "server-side-fallback-2026-07-01"


class AnthropicProvider(LLMProvider):
    name = "anthropic"

    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        effort: str,
        use_refusal_fallbacks: bool,
        timeout_seconds: float,
        max_retries: int,
        base_url: str | None = None,
        http_client: httpx2.Client | None = None,
    ) -> None:
        if not api_key:
            # Never construct a keyless client: the SDK would search the machine for other
            # credentials, such as a developer's `ant auth login` profile.
            raise AINotConfigured("ANTHROPIC_API_KEY is not set")
        self.model = model
        self._effort = effort
        self._use_refusal_fallbacks = use_refusal_fallbacks
        self._client = anthropic.Anthropic(
            api_key=api_key,
            base_url=base_url,
            timeout=timeout_seconds,
            max_retries=max_retries,
            http_client=http_client,
        )

    def generate(
        self, *, system: str, user: str, output_type: type[T], max_tokens: int
    ) -> LLMResult[T]:
        extra: dict[str, Any] = {}
        if self._use_refusal_fallbacks:
            extra = {"betas": [FALLBACK_BETA], "fallbacks": "default"}
        try:
            response = self._client.beta.messages.parse(
                model=self.model,
                max_tokens=max_tokens,
                system=system,
                messages=[{"role": "user", "content": user}],
                output_format=output_type,
                output_config={"effort": cast(Any, self._effort)},
                **extra,
            )
        except anthropic.AuthenticationError as exc:
            raise AIAuthenticationFailed from exc
        except anthropic.PermissionDeniedError as exc:
            raise AIAuthenticationFailed from exc
        except (anthropic.RateLimitError, anthropic.InternalServerError) as exc:
            raise AIUnavailable from exc
        except anthropic.APITimeoutError as exc:
            raise AIUnavailable from exc
        except anthropic.APIConnectionError as exc:
            raise AIUnavailable from exc
        except anthropic.BadRequestError as exc:
            raise AIRequestRejected(exc.message) from exc
        except anthropic.APIStatusError as exc:
            if exc.status_code >= 500:
                raise AIUnavailable from exc
            raise AIRequestRejected(exc.message) from exc
        except (ValidationError, ValueError) as exc:
            raise AIInvalidOutput from exc

        if response.stop_reason == "refusal":
            raise AIRefused
        if response.stop_reason == "max_tokens":
            raise AIInvalidOutput("response was cut off by AI_MAX_OUTPUT_TOKENS")
        parsed = response.parsed_output
        if parsed is None:
            raise AIInvalidOutput("no structured output in response")
        return LLMResult(
            output=parsed,
            input_tokens=response.usage.input_tokens,
            output_tokens=response.usage.output_tokens,
            model=response.model,
        )
