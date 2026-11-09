import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings
from app.main import describe_settings_errors, misconfigured_app


def test_invalid_settings_are_named_without_their_values() -> None:
    with pytest.raises(ValidationError) as caught:
        Settings(
            _env_file=None,
            environment="Production",
            database_url="postgresql://u:topsecretpw@h/db",
            secret_key="short-secret-value",
            token_encryption_key="notavalidfernetkey",
        )
    problems = describe_settings_errors(caught.value)
    text = "; ".join(problems)
    assert "ENVIRONMENT" in text and "SECRET_KEY" in text and "TOKEN_ENCRYPTION_KEY" in text
    for secret in ("topsecretpw", "short-secret-value", "notavalidfernetkey"):
        assert secret not in text


def test_missing_settings_answer_every_request_with_the_reason() -> None:
    client = TestClient(misconfigured_app(["SECRET_KEY: not set"]))
    for path in ("/health", "/api/v1/auth/me"):
        response = client.get(path)
        assert response.status_code == 503
        assert response.json()["error"] == {
            "code": "misconfigured",
            "message": "The server's settings are incomplete: SECRET_KEY: not set",
            "details": None,
        }
