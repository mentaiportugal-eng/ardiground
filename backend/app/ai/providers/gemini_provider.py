"""Google Gemini through its REST API (generateContent). Selected with AI_PROVIDER=gemini.

There's no vendor SDK: one JSON request with the server-side key in the x-goog-api-key header.
The output is asked for as JSON matching the Pydantic model's JSON Schema. Gemini accepts a
subset of JSON Schema and may refuse a large one with 400 INVALID_ARGUMENT; then the request
is sent again with the schema in the instructions instead. Either way the answer is validated
with Pydantic here, so a response that doesn't fit is never used.
"""

import json
import re
import time
from typing import Any, TypeVar

import httpx2
from pydantic import BaseModel, ValidationError

from app.ai.providers.base import (
    AIAuthenticationFailed,
    AIInvalidOutput,
    AINotConfigured,
    AIOutOfCredit,
    AIRefused,
    AIRequestRejected,
    AIUnavailable,
    LLMProvider,
    LLMResult,
)

T = TypeVar("T", bound=BaseModel)

DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
# Finish and block reasons that mean Gemini declined to answer, rather than failed.
REFUSALS = {
    "SAFETY",
    "RECITATION",
    "BLOCKLIST",
    "PROHIBITED_CONTENT",
    "SPII",
    "IMAGE_SAFETY",
    "OTHER",
}
# AI_EFFORT as Gemini's thinking levels (Gemini 3 and later).
THINKING = {"low": "LOW", "medium": "MEDIUM", "high": "HIGH", "xhigh": "XHIGH", "max": "XHIGH"}
RETRY_STATUSES = {429, 500, 502, 503, 504}


def _thinks(model: str) -> bool:
    """Thinking levels are for Gemini 3 and later; earlier models answer them with an error."""
    match = re.match(r"gemini-(\d+)", model)
    return match is not None and int(match.group(1)) >= 3


def _schema_rejected(response: httpx2.Response) -> bool:
    if response.status_code != 400:
        return False
    text = response.text.lower()
    return "schema" in text or "response_json_schema" in text or "responsejsonschema" in text


def _error_message(response: httpx2.Response) -> str:
    try:
        error = response.json().get("error", {})
        return str(error.get("message") or error.get("status") or response.reason_phrase)
    except ValueError:
        return response.reason_phrase


class GeminiProvider(LLMProvider):
    name = "gemini"

    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        effort: str,
        timeout_seconds: float,
        max_retries: int,
        base_url: str | None = None,
        http_client: httpx2.Client | None = None,
    ) -> None:
        if not api_key:
            raise AINotConfigured("GEMINI_API_KEY is not set")
        if not model:
            raise AINotConfigured("AI_MODEL is required when AI_PROVIDER=gemini")
        self.model = model
        self._key = api_key
        self._effort = effort
        self._max_retries = max_retries
        self._base_url = (base_url or DEFAULT_BASE_URL).rstrip("/")
        self._client = http_client or httpx2.Client(timeout=timeout_seconds)

    def _body(
        self, system: str, user: str, schema: dict[str, Any], max_tokens: int, *, in_prompt: bool
    ) -> dict[str, Any]:
        config: dict[str, Any] = {
            "responseMimeType": "application/json",
            "maxOutputTokens": max_tokens,
        }
        if in_prompt:
            # The schema was refused as a parameter: describe the shape in the instructions.
            shape = json.dumps(schema, separators=(",", ":"))
            system = (
                f"{system}\n\nAnswer with one JSON object only, no other text, matching this "
                f"JSON Schema exactly:\n{shape}"
            )
        else:
            config["responseJsonSchema"] = schema
        if _thinks(self.model) and self._effort in THINKING:
            config["thinkingConfig"] = {"thinkingLevel": THINKING[self._effort]}
        return {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": config,
        }

    def _post(self, body: dict[str, Any]) -> httpx2.Response:
        url = f"{self._base_url}/models/{self.model}:generateContent"
        attempt = 0
        while True:
            try:
                response = self._client.post(url, json=body, headers={"x-goog-api-key": self._key})
            except (httpx2.TimeoutException, httpx2.TransportError) as exc:
                if attempt >= self._max_retries:
                    raise AIUnavailable from exc
            else:
                if response.status_code not in RETRY_STATUSES or attempt >= self._max_retries:
                    return response
            attempt += 1
            time.sleep(min(2**attempt, 8))

    def generate(
        self, *, system: str, user: str, output_type: type[T], max_tokens: int
    ) -> LLMResult[T]:
        schema = output_type.model_json_schema()
        response = self._post(self._body(system, user, schema, max_tokens, in_prompt=False))
        if _schema_rejected(response):
            response = self._post(self._body(system, user, schema, max_tokens, in_prompt=True))

        status = response.status_code
        # 402: a prepaid Gemini project has spent its credit; retrying won't help.
        if status == 402:
            raise AIOutOfCredit(_error_message(response))
        if status in (401, 403):
            raise AIAuthenticationFailed(_error_message(response))
        if status in RETRY_STATUSES or status >= 500:
            raise AIUnavailable(_error_message(response))
        if status >= 400:
            raise AIRequestRejected(_error_message(response))

        try:
            data = response.json()
        except ValueError as exc:
            raise AIInvalidOutput("the response was not JSON") from exc
        if (data.get("promptFeedback") or {}).get("blockReason"):
            raise AIRefused
        candidates = data.get("candidates") or []
        if not candidates:
            raise AIInvalidOutput("no candidates in response")
        candidate = candidates[0]
        finish = candidate.get("finishReason", "STOP")
        if finish in REFUSALS:
            raise AIRefused
        if finish != "STOP":
            raise AIInvalidOutput(f"the answer stopped early ({finish})")
        parts = (candidate.get("content") or {}).get("parts") or []
        text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
        try:
            output = output_type.model_validate_json(_strip_fence(text))
        except ValidationError as exc:
            raise AIInvalidOutput from exc

        usage = data.get("usageMetadata") or {}
        return LLMResult(
            output=output,
            input_tokens=int(usage.get("promptTokenCount", 0)),
            # Thinking is billed as output.
            output_tokens=int(usage.get("candidatesTokenCount", 0))
            + int(usage.get("thoughtsTokenCount", 0)),
            model=str(data.get("modelVersion") or self.model),
        )


def _strip_fence(text: str) -> str:
    """JSON sometimes comes back inside a ```json fence when the schema went in the prompt."""
    match = re.fullmatch(r"\s*```(?:json)?\s*(.*?)\s*```\s*", text, flags=re.DOTALL)
    return match.group(1) if match else text
