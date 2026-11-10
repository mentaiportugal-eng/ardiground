import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.security import SESSION_COOKIE, decrypt_secret, hash_token, pkce_challenge
from app.models import ExternalAccount, User, UserSession
from tests.conftest import FakeGitHub, sign_in


def test_me_is_anonymous_without_session(client: TestClient) -> None:
    body = client.get("/api/v1/auth/me").json()
    assert body["authenticated"] is False and body["user"] is None


def test_sign_in_creates_user_and_http_only_session(
    client: TestClient, github: FakeGitHub, db: Session
) -> None:
    started = client.get("/api/v1/auth/github/login", follow_redirects=False)
    assert "scope=read%3Auser" in started.headers["location"]
    # GitHub returns people to the web app's callback page, which is what gets registered.
    assert (
        httpx.URL(started.headers["location"])
        .params["redirect_uri"]
        .endswith("/auth/github/callback")
    )
    assert "/api/" not in httpx.URL(started.headers["location"]).params["redirect_uri"]
    state = started.headers["location"].split("state=")[1].split("&")[0]
    done = client.get(
        "/api/v1/auth/github/callback",
        params={"code": "abc", "state": state},
        follow_redirects=False,
    )
    cookie = next(h for h in done.headers.get_list("set-cookie") if SESSION_COOKIE in h)
    assert "HttpOnly" in cookie and "SameSite=lax" in cookie

    assert client.get("/api/v1/auth/me").json()["user"]["username"] == "ada"
    # The cookie value is never stored directly.
    stored = db.scalars(select(UserSession)).one()
    assert stored.token_hash == hash_token(client.cookies[SESSION_COOKIE])
    assert stored.token_hash != client.cookies[SESSION_COOKIE]


def test_sign_in_uses_pkce(client: TestClient, github: FakeGitHub) -> None:
    started = client.get("/api/v1/auth/github/login", follow_redirects=False)
    url = httpx.URL(started.headers["location"])
    assert url.params["code_challenge_method"] == "S256"
    client.get(
        "/api/v1/auth/github/callback",
        params={"code": "abc", "state": url.params["state"]},
        follow_redirects=False,
    )
    assert pkce_challenge(github.token_form["code_verifier"]) == url.params["code_challenge"]


def test_github_token_is_encrypted_and_never_returned(authed: TestClient, db: Session) -> None:
    account = db.scalars(select(ExternalAccount)).one()
    assert account.encrypted_access_token != "gho_secret"
    from app.core.config import get_settings

    assert decrypt_secret(get_settings(), account.encrypted_access_token) == "gho_secret"
    assert "gho_" not in authed.get("/api/v1/auth/me").text


def test_second_sign_in_reuses_user_and_tracks_rename(
    client: TestClient, github: FakeGitHub, db: Session
) -> None:
    sign_in(client, github)
    sign_in(client, github, login="ada-renamed")
    assert db.scalars(select(User)).one().username == "ada-renamed"


def test_callback_rejects_wrong_state(client: TestClient, github: FakeGitHub) -> None:
    client.get("/api/v1/auth/github/login", follow_redirects=False)
    response = client.get(
        "/api/v1/auth/github/callback",
        params={"code": "abc", "state": "forged"},
        follow_redirects=False,
    )
    assert response.headers["location"].endswith("/login?error=invalid_state")
    assert client.get("/api/v1/auth/me").json()["authenticated"] is False


def test_callback_rejects_missing_state_cookie(client: TestClient, github: FakeGitHub) -> None:
    response = client.get(
        "/api/v1/auth/github/callback",
        params={"code": "abc", "state": "x"},
        follow_redirects=False,
    )
    assert response.headers["location"].endswith("/login?error=invalid_state")


def _callback_after_start(client: TestClient, **params: str) -> str:
    started = client.get("/api/v1/auth/github/login", follow_redirects=False)
    state = started.headers["location"].split("state=")[1].split("&")[0]
    response = client.get(
        "/api/v1/auth/github/callback", params={"state": state, **params}, follow_redirects=False
    )
    return str(response.headers["location"])


def test_user_declining_github_authorization(client: TestClient, github: FakeGitHub) -> None:
    assert _callback_after_start(client, error="access_denied").endswith("error=access_denied")


def test_rejected_code_exchange(client: TestClient, github: FakeGitHub) -> None:
    github.token_response = {"error": "bad_verification_code"}
    assert _callback_after_start(client, code="bad").endswith("error=github_error")


def test_github_profile_failure(client: TestClient, github: FakeGitHub, db: Session) -> None:
    github.user_status = 502
    assert _callback_after_start(client, code="abc").endswith("error=github_error")
    assert db.scalars(select(User)).first() is None


def test_logout_revokes_session_server_side(authed: TestClient) -> None:
    stolen = authed.cookies[SESSION_COOKIE]
    assert authed.post("/api/v1/auth/logout").status_code == 204
    authed.cookies.set(SESSION_COOKIE, stolen)
    assert authed.get("/api/v1/auth/me").json()["authenticated"] is False


def test_session_checks_do_not_use_the_strict_sign_in_limit() -> None:
    from app.core.middleware import AUTH_PREFIX

    assert "/api/v1/auth/github/login".startswith(AUTH_PREFIX)
    assert not "/api/v1/auth/me".startswith(AUTH_PREFIX)


def test_cross_origin_write_is_blocked(authed: TestClient) -> None:
    response = authed.post(
        "/api/v1/projects", json={"name": "x"}, headers={"Origin": "https://evil.example"}
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "forbidden_origin"


def _prod(**overrides: str) -> Settings:
    values = {
        "environment": "production",
        "database_url": "postgresql://x/y",
        "secret_key": "s" * 40,
        "token_encryption_key": Fernet.generate_key().decode(),
        "public_base_url": "https://ardiground.example",
        **overrides,
    }
    return Settings(_env_file=None, **values)  # type: ignore[call-arg, arg-type]


def test_production_accepts_real_github_and_https() -> None:
    assert _prod().cookie_secure is True


@pytest.mark.parametrize(
    "overrides",
    [{"github_web_base": "http://127.0.0.1:8100"}, {"public_base_url": "http://insecure.example"}],
)
def test_production_rejects_unsafe_configuration(overrides: dict[str, str]) -> None:
    with pytest.raises(ValidationError):
        _prod(**overrides)


def test_web_app_origin_is_trusted_without_being_listed(authed: TestClient) -> None:
    # PUBLIC_BASE_URL is http://testserver in tests; ALLOWED_ORIGINS needn't repeat it.
    response = authed.post(
        "/api/v1/projects", json={"name": "x"}, headers={"Origin": "HTTP://TESTSERVER"}
    )
    assert response.status_code == 201


@pytest.mark.parametrize(
    "allowed",
    [
        "https://app.example/",
        "https://app.example;https://other.example",
        " https://app.example , https://other.example ",
        "https://APP.example/some/path",
    ],
)
def test_allowed_origins_tolerate_dashboard_typing(allowed: str) -> None:
    trusted = _prod(allowed_origins=allowed).trusted_origins
    assert "https://app.example" in trusted
    assert "https://ardiground.example" in trusted


def test_non_http_origins_are_ignored() -> None:
    assert _prod(allowed_origins="null,file:///x").trusted_origins == {"https://ardiground.example"}
