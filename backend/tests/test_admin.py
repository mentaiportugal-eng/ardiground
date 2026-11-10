"""The backoffice: who may enter, what admins can change, and what they can't."""

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.main import app
from app.models import AdminAction, AIUsageEvent, User
from app.services.admin import main as admin_cli
from tests.conftest import FakeGitHub, sign_in

ADMIN_ROUTES = [
    ("get", "/api/v1/admin/overview"),
    ("get", "/api/v1/admin/users"),
    ("get", "/api/v1/admin/projects"),
    ("get", "/api/v1/admin/usage"),
    ("get", "/api/v1/admin/activity"),
    ("patch", "/api/v1/admin/users/00000000-0000-0000-0000-000000000000"),
    ("post", "/api/v1/admin/users/00000000-0000-0000-0000-000000000000/sign-out"),
]


def make_admin(db: Session, username: str = "ada") -> None:
    db.execute(update(User).where(User.username == username).values(is_admin=True))
    db.commit()


def user_id(db: Session, username: str) -> str:
    return str(db.scalar(select(User.id).where(User.username == username)))


@pytest.fixture
def admin(authed: TestClient, db: Session) -> TestClient:
    make_admin(db)
    return authed


@pytest.mark.parametrize(("method", "path"), ADMIN_ROUTES)
def test_signed_out_people_get_401(client: TestClient, method: str, path: str) -> None:
    response = getattr(client, method)(path, **({"json": {}} if method == "patch" else {}))
    assert response.status_code == 401


@pytest.mark.parametrize(("method", "path"), ADMIN_ROUTES)
def test_people_who_are_not_admins_get_403(authed: TestClient, method: str, path: str) -> None:
    response = getattr(authed, method)(path, **({"json": {}} if method == "patch" else {}))
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "admin_only"


def test_me_says_who_is_an_admin(authed: TestClient, db: Session) -> None:
    assert authed.get("/api/v1/auth/me").json()["user"]["is_admin"] is False
    make_admin(db)
    assert authed.get("/api/v1/auth/me").json()["user"]["is_admin"] is True


def test_overview_counts(admin: TestClient, other_user: TestClient) -> None:
    other_user.post("/api/v1/projects", json={"name": "Lamp"})
    body = admin.get("/api/v1/admin/overview").json()
    assert body["users"] == 2
    assert body["admins"] == 1
    assert body["signed_in_users"] == 2
    assert body["projects"] == 1
    assert body["catalogue_components"] > 0


def test_users_list_search_and_filters(admin: TestClient, other_user: TestClient) -> None:
    other_user.post("/api/v1/projects", json={"name": "Lamp"})
    everyone = admin.get("/api/v1/admin/users").json()
    assert everyone["total"] == 2
    rows = {row["username"]: row for row in everyone["items"]}
    assert rows["ada"]["is_you"] and rows["ada"]["is_admin"]
    assert rows["grace"]["project_count"] == 1
    assert rows["grace"]["last_sign_in_at"] is not None

    assert [r["username"] for r in admin.get("/api/v1/admin/users?q=gra").json()["items"]] == [
        "grace"
    ]
    assert admin.get("/api/v1/admin/users?q=%25").json()["total"] == 0
    admins = admin.get("/api/v1/admin/users?which=admins").json()["items"]
    assert [r["username"] for r in admins] == ["ada"]


def test_granting_and_revoking_admin_is_logged(
    admin: TestClient, other_user: TestClient, db: Session
) -> None:
    grace = user_id(db, "grace")
    granted = admin.patch(f"/api/v1/admin/users/{grace}", json={"is_admin": True})
    assert granted.status_code == 200 and granted.json()["is_admin"] is True
    assert other_user.get("/api/v1/admin/overview").status_code == 200

    admin.patch(f"/api/v1/admin/users/{grace}", json={"is_admin": False})
    assert other_user.get("/api/v1/admin/overview").status_code == 403

    actions = admin.get("/api/v1/admin/activity").json()["items"]
    assert [(a["action"], a["actor_username"], a["target_label"]) for a in actions] == [
        ("revoke_admin", "ada", "grace"),
        ("grant_admin", "ada", "grace"),
    ]


def test_disabling_ends_sessions_and_blocks_sign_in(
    admin: TestClient, other_user: TestClient, github: FakeGitHub, db: Session
) -> None:
    grace = user_id(db, "grace")
    body = admin.patch(f"/api/v1/admin/users/{grace}", json={"disabled": True}).json()
    assert body["disabled_at"] is not None
    assert other_user.get("/api/v1/auth/me").json()["authenticated"] is False

    with TestClient(app) as again:
        with pytest.raises(AssertionError):
            sign_in(again, github, user_id=2, login="grace")
        assert again.get("/api/v1/auth/me").json()["authenticated"] is False

    admin.patch(f"/api/v1/admin/users/{grace}", json={"disabled": False})
    with TestClient(app) as again:
        sign_in(again, github, user_id=2, login="grace")
        assert again.get("/api/v1/auth/me").json()["authenticated"] is True


def test_disabled_sign_in_lands_on_login_with_a_reason(
    admin: TestClient, other_user: TestClient, github: FakeGitHub, db: Session
) -> None:
    admin.patch(f"/api/v1/admin/users/{user_id(db, 'grace')}", json={"disabled": True})
    github.user = {**github.user, "id": 2, "login": "grace"}
    with TestClient(app) as again:
        started = again.get("/api/v1/auth/github/login", follow_redirects=False)
        state = started.headers["location"].split("state=")[1].split("&")[0]
        done = again.get(
            "/api/v1/auth/github/callback",
            params={"code": "abc", "state": state},
            follow_redirects=False,
        )
    assert done.headers["location"].endswith("/login?error=account_disabled")


def test_admins_cannot_lock_themselves_out(admin: TestClient, db: Session) -> None:
    me = user_id(db, "ada")
    for change in ({"is_admin": False}, {"disabled": True}):
        response = admin.patch(f"/api/v1/admin/users/{me}", json=change)
        assert response.status_code == 409
        assert response.json()["error"]["code"] == "own_account"
    assert admin.get("/api/v1/admin/overview").status_code == 200


def test_sign_out_everywhere(admin: TestClient, other_user: TestClient, db: Session) -> None:
    response = admin.post(f"/api/v1/admin/users/{user_id(db, 'grace')}/sign-out")
    assert response.json() == {"sessions_ended": 1}
    assert other_user.get("/api/v1/auth/me").json()["authenticated"] is False


def test_unknown_user_is_404(admin: TestClient) -> None:
    response = admin.patch(
        "/api/v1/admin/users/00000000-0000-0000-0000-000000000000", json={"is_admin": True}
    )
    assert response.status_code == 404


def test_projects_across_owners(admin: TestClient, other_user: TestClient) -> None:
    admin.post("/api/v1/projects", json={"name": "Mine"})
    other_user.post("/api/v1/projects", json={"name": "Lamp"})
    body = admin.get("/api/v1/admin/projects").json()
    assert {(p["name"], p["owner_username"]) for p in body["items"]} == {
        ("Mine", "ada"),
        ("Lamp", "grace"),
    }
    assert [p["name"] for p in admin.get("/api/v1/admin/projects?q=grace").json()["items"]] == [
        "Lamp"
    ]


def test_usage_by_day_and_user(admin: TestClient, db: Session) -> None:
    ada = db.scalar(select(User).where(User.username == "ada"))
    assert ada is not None
    now = datetime.now(UTC)
    for created, tokens in (
        (now, 100),
        (now - timedelta(days=2), 40),
        (now - timedelta(days=30), 999),
    ):
        db.add(
            AIUsageEvent(
                user_id=ada.id,
                stage="analyze",
                provider="anthropic",
                model="test",
                input_tokens=tokens,
                output_tokens=0,
                created_at=created,
            )
        )
    db.commit()
    body = admin.get("/api/v1/admin/usage?days=7").json()
    assert len(body["by_day"]) == 7
    assert sum(d["input_tokens"] for d in body["by_day"]) == 140
    assert body["by_day"][-1]["input_tokens"] == 100
    assert body["top_users"] == [
        {"user_id": str(ada.id), "username": "ada", "tokens": 140, "requests": 2}
    ]
    assert admin.get("/api/v1/admin/overview").json()["ai_tokens_24h"] == 100


def test_command_line_grants_the_first_admin(
    authed: TestClient, db: Session, capsys: pytest.CaptureFixture[str]
) -> None:
    assert admin_cli(["grant", "ADA"]) == 0
    assert "ada is now an admin" in capsys.readouterr().out
    assert authed.get("/api/v1/admin/overview").status_code == 200
    action = db.scalar(select(AdminAction))
    assert action is not None and action.actor_username == "command line"

    assert admin_cli(["grant", "nobody"]) == 1
    assert "sign in to Ardiground once" in capsys.readouterr().err
    assert admin_cli(["revoke", "ada"]) == 0
    assert authed.get("/api/v1/admin/overview").status_code == 403


@pytest.fixture
def backoffice_url() -> Iterator[str]:
    url = "https://backoffice.example"
    settings = get_settings().model_copy(update={"backoffice_base_url": url})
    app.dependency_overrides[get_settings] = lambda: settings
    yield url
    app.dependency_overrides.pop(get_settings, None)


def backoffice_sign_in(
    client: TestClient, github: FakeGitHub, login: str = "ada"
) -> httpx.Response:
    github.user = {**github.user, "login": login}
    started = client.get("/api/v1/auth/github/login?app=backoffice", follow_redirects=False)
    redirect_uri = httpx.URL(started.headers["location"]).params["redirect_uri"]
    assert redirect_uri == "https://backoffice.example/auth/github/callback"
    state = httpx.URL(started.headers["location"]).params["state"]
    done = client.get(
        "/api/v1/auth/github/callback",
        params={"code": "abc", "state": state},
        follow_redirects=False,
    )
    assert github.token_form["redirect_uri"] == redirect_uri
    return done


def test_backoffice_sign_in_returns_to_the_backoffice(
    client: TestClient, github: FakeGitHub, backoffice_url: str
) -> None:
    done = backoffice_sign_in(client, github)
    assert done.headers["location"] == f"{backoffice_url}/"
    assert client.get("/api/v1/auth/me").json()["authenticated"] is True


def test_backoffice_sign_in_errors_go_to_the_backoffice_login(
    client: TestClient, github: FakeGitHub, backoffice_url: str, db: Session
) -> None:
    backoffice_sign_in(client, github)
    db.execute(update(User).values(disabled_at=datetime.now(UTC)))
    db.commit()
    with TestClient(app) as again:
        done = backoffice_sign_in(again, github)
    assert done.headers["location"] == f"{backoffice_url}/login?error=account_disabled"


def test_backoffice_sign_in_needs_its_address(client: TestClient, github: FakeGitHub) -> None:
    response = client.get("/api/v1/auth/github/login?app=backoffice", follow_redirects=False)
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "backoffice_not_configured"


def test_web_sign_in_is_unchanged(client: TestClient, github: FakeGitHub) -> None:
    started = client.get("/api/v1/auth/github/login", follow_redirects=False)
    assert httpx.URL(started.headers["location"]).params["redirect_uri"] == (
        "http://testserver/auth/github/callback"
    )


def test_backoffice_origin_is_trusted() -> None:
    settings = get_settings().model_copy(update={"backoffice_base_url": "https://bo.example/"})
    assert "https://bo.example" in settings.trusted_origins
