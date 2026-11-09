from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from scripts.export_contracts import OUTPUT, render


@pytest.mark.parametrize("name", ["openapi.json", "project-spec.v1.schema.json"])
def test_exported_contracts_are_current(name: str) -> None:
    exported = Path(OUTPUT / name).read_text(encoding="utf-8")
    assert exported == render()[name], "Run: python scripts/export_contracts.py"


def test_health_checks_database(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200 and response.json() == {"status": "ok"}


def test_unknown_route_uses_error_envelope(client: TestClient) -> None:
    assert client.get("/api/v1/nope").json()["error"]["code"] == "http_error"


def test_security_headers_present(client: TestClient) -> None:
    headers = client.get("/health").headers
    assert headers["x-content-type-options"] == "nosniff"
    assert headers["x-request-id"]


def test_migrations_match_models() -> None:
    command.check(Config("alembic.ini"))
