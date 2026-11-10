"""Backoffice sign-in with a username and password."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.passwords import hash_password, password_problem, verify_password
from app.models import AdminAction, User
from app.services.admin import create_password_admin, set_password
from app.services.admin import main as admin_cli
from tests.conftest import FakeGitHub, sign_in

PASSWORD = "correct horse battery"
URL = "/api/v1/auth/password"


@pytest.fixture
def admin(db: Session) -> User:
    create_password_admin(db, "boss", PASSWORD)
    user = db.scalar(select(User).where(User.username == "boss"))
    assert user is not None
    return user


def test_hashes_verify_and_differ() -> None:
    first, second = hash_password(PASSWORD), hash_password(PASSWORD)
    assert first != second and first.startswith("scrypt$")
    assert verify_password(PASSWORD, first)
    assert not verify_password("wrong password!", first)
    assert not verify_password(PASSWORD, None)
    assert not verify_password(PASSWORD, "garbage")


def test_short_passwords_are_refused(db: Session) -> None:
    assert password_problem("short") is not None
    with pytest.raises(ValueError, match="at least 12"):
        create_password_admin(db, "boss", "short")


def test_admin_signs_in_and_reaches_the_backoffice(client: TestClient, admin: User) -> None:
    response = client.post(URL, json={"username": "BOSS", "password": PASSWORD})
    assert response.status_code == 200
    assert response.json()["user"]["is_admin"] is True
    assert "ardiground_session" in response.headers["set-cookie"] or response.cookies
    assert client.get("/api/v1/admin/overview").status_code == 200


def test_wrong_password_and_unknown_user_get_the_same_answer(
    client: TestClient, admin: User
) -> None:
    wrong = client.post(URL, json={"username": "boss", "password": "not the password"})
    unknown = client.post(URL, json={"username": "nobody", "password": PASSWORD})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    assert wrong.json()["error"]["code"] == "invalid_credentials"
    assert client.get("/api/v1/auth/me").json()["authenticated"] is False


def test_five_wrong_passwords_lock_the_account(
    client: TestClient, admin: User, db: Session
) -> None:
    for _ in range(5):
        client.post(URL, json={"username": "boss", "password": "not the password"})
    locked = client.post(URL, json={"username": "boss", "password": PASSWORD})
    assert locked.status_code == 401 and locked.json()["error"]["code"] == "locked"

    set_password(db, "boss", PASSWORD)  # an admin resetting it also unlocks it
    assert client.post(URL, json={"username": "boss", "password": PASSWORD}).status_code == 200


def test_github_accounts_without_a_password_cannot_use_it(
    client: TestClient, github: FakeGitHub, db: Session
) -> None:
    sign_in(client, github)
    db.execute(update(User).values(is_admin=True))
    db.commit()
    client.cookies.clear()
    response = client.post(URL, json={"username": "ada", "password": PASSWORD})
    assert response.json()["error"]["code"] == "invalid_credentials"


def test_non_admins_and_disabled_accounts_are_refused(
    client: TestClient, admin: User, db: Session
) -> None:
    db.execute(update(User).values(is_admin=False))
    db.commit()
    response = client.post(URL, json={"username": "boss", "password": PASSWORD})
    assert response.json()["error"]["code"] == "not_admin"

    db.execute(update(User).values(is_admin=True, disabled_at=User.created_at))
    db.commit()
    response = client.post(URL, json={"username": "boss", "password": PASSWORD})
    assert response.json()["error"]["code"] == "account_disabled"


def test_command_line_create_and_set_password(
    client: TestClient,
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setenv("ARDIGROUND_NEW_PASSWORD", PASSWORD)
    assert admin_cli(["create", "ops"]) == 0
    assert "ops can now sign in" in capsys.readouterr().out
    assert admin_cli(["create", "OPS"]) == 1
    assert "already exists" in capsys.readouterr().err

    monkeypatch.setenv("ARDIGROUND_NEW_PASSWORD", "another long password")
    assert admin_cli(["set-password", "ops"]) == 0
    assert client.post(URL, json={"username": "ops", "password": PASSWORD}).status_code == 401
    ok = client.post(URL, json={"username": "ops", "password": "another long password"})
    assert ok.status_code == 200

    actions = [a.action for a in db.scalars(select(AdminAction).order_by(AdminAction.created_at))]
    assert actions == ["create_admin", "set_password"]
