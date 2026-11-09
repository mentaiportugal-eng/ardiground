"""Exercises the real vendor SDKs against a mocked HTTP transport. No network, no real model."""

import json
import os
from typing import Any

import httpx2
import pytest
from pydantic import BaseModel

from app.ai.providers.anthropic_provider import FALLBACK_BETA, AnthropicProvider
from app.ai.providers.base import (
    AIAuthenticationFailed,
    AIInvalidOutput,
    AINotConfigured,
    AIRefused,
    AIRequestRejected,
    AIUnavailable,
)
from app.ai.providers.factory import create_provider
from app.ai.providers.openai_provider import OpenAIProvider
from app.core.config import get_settings


class Answer(BaseModel):
    value: str


def message(text: str = '{"value": "ok"}', stop_reason: str = "end_turn") -> dict[str, Any]:
    return {
        "id": "msg_1",
        "type": "message",
        "role": "assistant",
        "model": "claude-opus-5-5",
        "content": [{"type": "text", "text": text}] if text else [],
        "stop_reason": stop_reason,
        "stop_sequence": None,
        "usage": {"input_tokens": 11, "output_tokens": 7},
    }


def anthropic_provider(handler, *, fallbacks: bool = True) -> AnthropicProvider:
    return AnthropicProvider(
        api_key="sk-ant-test-key",
        model="claude-opus-5-5",
        effort="low",
        use_refusal_fallbacks=fallbacks,
        timeout_seconds=5,
        max_retries=0,
        http_client=httpx2.Client(transport=httpx2.MockTransport(handler)),
    )


def run(provider) -> Any:
    return provider.generate(system="sys", user="usr", output_type=Answer, max_tokens=1000)


def test_anthropic_sends_key_schema_effort_and_fallback() -> None:
    seen: dict[str, Any] = {}

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen["headers"] = request.headers
        seen["body"] = json.loads(request.content)
        return httpx2.Response(200, json=message())

    result = run(anthropic_provider(handler))
    assert result.output == Answer(value="ok")
    assert (result.input_tokens, result.output_tokens) == (11, 7)
    assert seen["headers"]["authorization"] == "Bearer sk-ant-test-key"
    assert FALLBACK_BETA in seen["headers"]["anthropic-beta"]
    assert seen["body"]["fallbacks"] == "default"
    assert seen["body"]["output_config"]["effort"] == "low"
    assert seen["body"]["output_config"]["format"]["type"] == "json_schema"


def test_configured_key_wins_over_ambient_credentials(monkeypatch) -> None:
    monkeypatch.setenv("ANTHROPIC_AUTH_TOKEN", "someone-elses-session")
    seen: dict[str, Any] = {}

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen["headers"] = request.headers
        return httpx2.Response(200, json=message())

    run(anthropic_provider(handler))
    assert seen["headers"]["authorization"] == "Bearer sk-ant-test-key"
    assert "someone-elses-session" not in str(seen["headers"])


def test_anthropic_fallback_can_be_disabled() -> None:
    seen: dict[str, Any] = {}

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen["body"] = json.loads(request.content)
        return httpx2.Response(200, json=message())

    run(anthropic_provider(handler, fallbacks=False))
    assert "fallbacks" not in seen["body"]


def test_anthropic_without_key_never_builds_a_client(monkeypatch) -> None:
    def explode(*args: Any, **kwargs: Any) -> None:
        raise AssertionError("client must not be constructed")

    monkeypatch.setattr("anthropic.Anthropic", explode)
    with pytest.raises(AINotConfigured):
        AnthropicProvider(
            api_key="",
            model="m",
            effort="low",
            use_refusal_fallbacks=False,
            timeout_seconds=1,
            max_retries=0,
        )


def test_ambient_credentials_are_ignored_when_key_missing(monkeypatch) -> None:
    monkeypatch.setenv("ANTHROPIC_AUTH_TOKEN", "someone-elses-session")
    monkeypatch.setitem(os.environ, "ANTHROPIC_PROFILE", "personal")
    settings = get_settings().model_copy(update={"ai_provider": "anthropic"})
    with pytest.raises(AINotConfigured):
        create_provider(settings)


def _error(status: int, kind: str) -> Any:
    return lambda _: httpx2.Response(
        status, json={"type": "error", "error": {"type": kind, "message": "nope"}}
    )


@pytest.mark.parametrize(
    ("status", "kind", "expected"),
    [
        (401, "authentication_error", AIAuthenticationFailed),
        (403, "permission_error", AIAuthenticationFailed),
        (429, "rate_limit_error", AIUnavailable),
        (500, "api_error", AIUnavailable),
        (529, "overloaded_error", AIUnavailable),
        (400, "invalid_request_error", AIRequestRejected),
    ],
)
def test_anthropic_maps_http_errors(status: int, kind: str, expected: type) -> None:
    with pytest.raises(expected):
        run(anthropic_provider(_error(status, kind)))


def test_anthropic_connection_failure_is_retryable() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ConnectError("down", request=request)

    with pytest.raises(AIUnavailable):
        run(anthropic_provider(handler))


def test_anthropic_refusal() -> None:
    with pytest.raises(AIRefused):
        run(anthropic_provider(lambda _: httpx2.Response(200, json=message("", "refusal"))))


def test_anthropic_truncation_is_invalid_output() -> None:
    with pytest.raises(AIInvalidOutput):
        run(anthropic_provider(lambda _: httpx2.Response(200, json=message("{", "max_tokens"))))


def test_anthropic_output_failing_schema_is_invalid() -> None:
    with pytest.raises(AIInvalidOutput):
        run(anthropic_provider(lambda _: httpx2.Response(200, json=message('{"wrong": 1}'))))


def test_error_messages_do_not_contain_the_api_key() -> None:
    with pytest.raises(AIAuthenticationFailed) as caught:
        run(anthropic_provider(_error(401, "authentication_error")))
    assert "sk-ant-test-key" not in str(caught.value)
    assert "sk-ant-test-key" not in repr(caught.value)


def openai_response(output: list[dict[str, Any]], status: str = "completed") -> dict[str, Any]:
    return {
        "id": "resp_1",
        "object": "response",
        "created_at": 0,
        "model": "test-model",
        "status": status,
        "output": output,
        "parallel_tool_calls": False,
        "tool_choice": "auto",
        "tools": [],
        "usage": {
            "input_tokens": 3,
            "output_tokens": 2,
            "total_tokens": 5,
            "input_tokens_details": {"cached_tokens": 0},
            "output_tokens_details": {"reasoning_tokens": 0},
        },
    }


def output_message(content: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": "m",
        "type": "message",
        "role": "assistant",
        "status": "completed",
        "content": [content],
    }


def openai_provider(handler) -> OpenAIProvider:
    return OpenAIProvider(
        api_key="sk-test",
        model="test-model",
        timeout_seconds=5,
        max_retries=0,
        http_client=httpx2.Client(transport=httpx2.MockTransport(handler)),
    )


def test_openai_structured_output() -> None:
    body = openai_response(
        [output_message({"type": "output_text", "text": '{"value": "ok"}', "annotations": []})]
    )
    result = run(openai_provider(lambda _: httpx2.Response(200, json=body)))
    assert result.output == Answer(value="ok")
    assert result.input_tokens == 3


def test_openai_refusal() -> None:
    body = openai_response([output_message({"type": "refusal", "refusal": "no"})])
    with pytest.raises(AIRefused):
        run(openai_provider(lambda _: httpx2.Response(200, json=body)))


def test_openai_rate_limit() -> None:
    with pytest.raises(AIUnavailable):
        run(openai_provider(_error(429, "rate_limit_error")))


def test_openai_requires_explicit_model() -> None:
    settings = get_settings().model_copy(
        update={"ai_provider": "openai", "openai_api_key": get_settings().secret_key}
    )
    with pytest.raises(AINotConfigured):
        create_provider(settings)
