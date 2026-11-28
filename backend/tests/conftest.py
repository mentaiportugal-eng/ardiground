"""Tests run against real PostgreSQL (embedded via pgserver) with real Alembic migrations."""

import os
import shutil
import tempfile
import urllib.parse
from collections.abc import Iterator

import httpx
import pgserver
import pytest
from alembic import command
from alembic.config import Config
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

_pg_dir = tempfile.mkdtemp(prefix="ardiground-test-pg")
_server = pgserver.get_server(_pg_dir, cleanup_mode="delete")
os.environ.update(
    ENVIRONMENT="test",
    DATABASE_URL=_server.get_uri(),
    SECRET_KEY="t" * 40,
    TOKEN_ENCRYPTION_KEY=Fernet.generate_key().decode(),
    PUBLIC_BASE_URL="http://testserver",
    ALLOWED_ORIGINS="http://testserver",
    GITHUB_CLIENT_ID="test-client",
    GITHUB_CLIENT_SECRET="test-secret",
    RATE_LIMIT_PER_MINUTE="100000",
    AUTH_RATE_LIMIT_PER_MINUTE="100000",
    # The tests choose the AI set-up themselves: a developer's keys in backend/.env stay out.
    AI_PROVIDER="anthropic",
    ANTHROPIC_API_KEY="",
    OPENAI_API_KEY="",
    GEMINI_API_KEY="",
)

from app.api.deps import get_github_client  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.db import get_engine, get_session_factory  # noqa: E402
from app.main import app  # noqa: E402
from app.services.github.oauth import GitHubOAuthClient  # noqa: E402
from app.services.hardware.seed import seed_catalogue  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def database() -> Iterator[None]:
    command.upgrade(Config("alembic.ini"), "head")
    with get_session_factory()() as session:
        seed_catalogue(session)
    yield
    get_engine().dispose()
    _server.cleanup()
    shutil.rmtree(_pg_dir, ignore_errors=True)


@pytest.fixture(autouse=True)
def clean_tables(database: None) -> Iterator[None]:
    yield
    with get_engine().begin() as connection:
        connection.execute(text("TRUNCATE users CASCADE"))


@pytest.fixture
def db() -> Iterator[Session]:
    with get_session_factory()() as session:
        yield session


class FakeGitHub:
    """Stands in for github.com at the HTTP layer so the real client code runs."""

    def __init__(self) -> None:
        self.user = {"id": 1, "login": "ada", "name": "Ada", "email": None, "avatar_url": None}
        self.token_response: dict[str, str] = {"access_token": "gho_secret", "scope": "read:user"}
        self.user_status = 200
        self.token_form: dict[str, str] = {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/login/oauth/access_token":
            self.token_form = dict(urllib.parse.parse_qsl(request.content.decode()))
            return httpx.Response(200, json=self.token_response)
        if request.url.path == "/user":
            return httpx.Response(self.user_status, json=self.user)
        return httpx.Response(404)


@pytest.fixture
def github() -> Iterator[FakeGitHub]:
    fake = FakeGitHub()
    app.dependency_overrides[get_github_client] = lambda: GitHubOAuthClient(
        get_settings(), transport=httpx.MockTransport(fake)
    )
    yield fake
    app.dependency_overrides.pop(get_github_client, None)


def sign_in(client: TestClient, github: FakeGitHub, user_id: int = 1, login: str = "ada") -> None:
    github.user = {**github.user, "id": user_id, "login": login}
    started = client.get("/api/v1/auth/github/login", follow_redirects=False)
    state = httpx.URL(started.headers["location"]).params["state"]
    done = client.get(
        "/api/v1/auth/github/callback",
        params={"code": "abc", "state": state},
        follow_redirects=False,
    )
    assert done.headers["location"].endswith("/dashboard")


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def authed(client: TestClient, github: FakeGitHub) -> TestClient:
    sign_in(client, github)
    return client


@pytest.fixture
def other_user(github: FakeGitHub) -> Iterator[TestClient]:
    with TestClient(app) as second:
        sign_in(second, github, user_id=2, login="grace")
        yield second
