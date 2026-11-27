"""Company evaluations: set up in the backoffice, limited while they run, closed after."""

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.main import app
from app.models import Organization, User
from app.services.organizations import ai_daily_limit
from tests.conftest import FakeGitHub, sign_in

EMPTY_BOARD = {"ambient_max_c": 60}


def soon(days: int = 14) -> str:
    return (datetime.now(UTC) + timedelta(days=days)).isoformat()


@pytest.fixture
def admin(authed: TestClient, db: Session) -> TestClient:
    db.execute(update(User).where(User.username == "ada").values(is_admin=True))
    db.commit()
    return authed


@pytest.fixture
def client_person(github: FakeGitHub) -> Iterator[TestClient]:
    """Someone at the company being evaluated."""
    with TestClient(app) as person:
        sign_in(person, github, user_id=2, login="grace")
        yield person


def evaluation(admin: TestClient, **trial: Any) -> dict[str, Any]:
    body = {"name": "Afrizona", "country": "Angola", "trial": {"ends_at": soon(), **trial}}
    response = admin.post("/api/v1/admin/evaluations", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def join(person: TestClient, made: dict[str, Any]) -> None:
    token = made["invite"]["url"].rsplit("/", 1)[1]
    assert person.post(f"/api/v1/invites/{token}/accept").status_code == 200


def account(person: TestClient) -> dict[str, Any]:
    return person.get("/api/v1/auth/me").json()["account"]


def set_trial(admin: TestClient, org_id: str, trial: dict[str, Any] | None) -> dict[str, Any]:
    response = admin.patch(f"/api/v1/admin/organizations/{org_id}", json={"trial": trial})
    assert response.status_code == 200, response.text
    return response.json()


def test_an_admin_sets_up_an_evaluation_with_a_join_link(
    admin: TestClient, client_person: TestClient
) -> None:
    made = evaluation(admin)
    organization = made["organization"]
    assert organization["trial"]["ended"] is False
    assert organization["trial"]["downloads"] is False
    assert organization["trial"]["daily_lookups"] == 2000
    assert organization["member_count"] == 0  # nobody owns it until the company joins
    assert made["invite"]["role"] == "admin"
    assert "/join/" in made["invite"]["url"]

    join(client_person, made)
    me = account(client_person)
    assert me["organization"]["role"] == "admin"
    assert me["access"] == "ok"
    assert me["trial"]["ends_at"]


def test_only_admins_set_up_evaluations(authed: TestClient) -> None:
    body = {"name": "Afrizona", "trial": {"ends_at": soon()}}
    assert authed.post("/api/v1/admin/evaluations", json=body).status_code == 403


def test_an_evaluation_lasts_a_year_at_most(admin: TestClient) -> None:
    body = {"name": "Afrizona", "trial": {"ends_at": soon(400)}}
    response = admin.post("/api/v1/admin/evaluations", json=body)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "trial_too_long"


def test_downloads_stay_on_the_platform_during_a_trial(
    admin: TestClient, client_person: TestClient
) -> None:
    made = evaluation(admin)
    join(client_person, made)
    for path in ("/api/v1/custom-board/kicad?draft=true", "/api/v1/custom-board/fabricate"):
        refused = client_person.post(path, json=EMPTY_BOARD)
        assert refused.status_code == 403, path
        assert refused.json()["error"]["code"] == "trial_downloads_off"

    project = client_person.post("/api/v1/projects", json={"name": "Pump"}).json()
    refused = client_person.get(f"/api/v1/projects/{project['id']}/file")
    assert refused.json()["error"]["code"] == "trial_downloads_off"

    # Each refusal is in the organization's activity log, for the admin to see.
    org_id = made["organization"]["id"]
    events = admin.get(f"/api/v1/admin/organizations/{org_id}/events").json()["items"]
    blocked = [e for e in events if e["action"] == "trial.download_blocked"]
    assert {e["detail"]["file"] for e in blocked} == {"kicad", "fabrication", "ardg"}
    assert all(e["actor_username"] == "grace" for e in blocked)


def test_an_admin_can_allow_downloads(admin: TestClient, client_person: TestClient) -> None:
    made = evaluation(admin, downloads=True)
    join(client_person, made)
    project = client_person.post("/api/v1/projects", json={"name": "Pump"}).json()
    assert client_person.get(f"/api/v1/projects/{project['id']}/file").status_code == 200
    detail = admin.get(f"/api/v1/admin/organizations/{made['organization']['id']}").json()
    grace = next(m for m in detail["members"] if m["username"] == "grace")
    assert grace["downloads_today"] == 1


def test_catalogue_lookups_are_capped_per_day(
    admin: TestClient, client_person: TestClient
) -> None:
    made = evaluation(admin, daily_lookups=10)
    join(client_person, made)
    answers = [client_person.get("/api/v1/hardware").status_code for _ in range(12)]
    assert answers[:10] == [200] * 10
    assert answers[10:] == [429, 429]
    refused = client_person.get("/api/v1/hardware/categories")
    assert refused.json()["error"]["code"] == "trial_limit"

    org_id = made["organization"]["id"]
    detail = admin.get(f"/api/v1/admin/organizations/{org_id}").json()
    grace = next(m for m in detail["members"] if m["username"] == "grace")
    assert grace["lookups_today"] == 13
    events = admin.get(f"/api/v1/admin/organizations/{org_id}/events").json()["items"]
    # Logged once, when the limit is first passed, not on every refused request.
    assert [e["action"] for e in events].count("trial.lookup_limit") == 1
    # Admins are never limited.
    assert admin.get("/api/v1/hardware").status_code == 200


def test_writes_to_the_catalogue_are_not_counted(
    admin: TestClient, client_person: TestClient
) -> None:
    made = evaluation(admin, daily_lookups=10)
    join(client_person, made)
    for _ in range(12):
        client_person.post("/api/v1/hardware/compatibility", json={"parts": []})
    assert client_person.get("/api/v1/hardware").status_code == 200


def test_a_trial_can_lower_the_ai_limit(
    admin: TestClient, client_person: TestClient, db: Session
) -> None:
    made = evaluation(admin, ai_daily_tokens=5000)
    join(client_person, made)
    grace = db.scalar(select(User).where(User.username == "grace"))
    assert grace is not None
    assert ai_daily_limit(db, get_settings(), grace.id) == 5000


def test_after_the_trial_only_the_organization_is_open(
    admin: TestClient, client_person: TestClient, db: Session
) -> None:
    made = evaluation(admin)
    join(client_person, made)
    org_id = made["organization"]["id"]
    db.execute(
        update(Organization)
        .where(Organization.id == org_id)
        .values(trial_ends_at=datetime.now(UTC) - timedelta(minutes=1))
    )
    db.commit()

    assert account(client_person)["access"] == "trial_ended"
    for path in ("/api/v1/projects", "/api/v1/hardware", "/api/v1/custom-board/blocks"):
        refused = client_person.get(path)
        assert refused.status_code == 403, path
        assert refused.json()["error"]["code"] == "trial_ended"
    # They can still see their organization, and leave it.
    assert client_person.get("/api/v1/organization").status_code == 200

    # Extending it opens the workspace again.
    set_trial(admin, org_id, {"ends_at": soon(7)})
    assert client_person.get("/api/v1/projects").status_code == 200


def test_removing_the_trial_lifts_its_limits(
    admin: TestClient, client_person: TestClient
) -> None:
    made = evaluation(admin, daily_lookups=10)
    join(client_person, made)
    detail = set_trial(admin, made["organization"]["id"], None)
    assert detail["trial"] is None
    assert account(client_person)["trial"] is None
    assert all(client_person.get("/api/v1/hardware").status_code == 200 for _ in range(12))
    project = client_person.post("/api/v1/projects", json={"name": "Pump"}).json()
    assert client_person.get(f"/api/v1/projects/{project['id']}/file").status_code == 200


def test_admins_make_more_join_links(admin: TestClient, github: FakeGitHub) -> None:
    made = evaluation(admin)
    org_id = made["organization"]["id"]
    link = admin.post(f"/api/v1/admin/organizations/{org_id}/invites", json={"role": "member"})
    assert link.status_code == 201
    with TestClient(app) as third:
        sign_in(third, github, user_id=3, login="linus")
        join(third, {"invite": link.json()})
        assert account(third)["organization"]["role"] == "member"


# ---- By invitation only


@pytest.fixture
def invite_only(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "individual_access", False)


@pytest.mark.usefixtures("invite_only")
def test_by_invitation_people_without_an_organization_can_only_sign_in(
    authed: TestClient,
) -> None:
    me = account(authed)
    assert (me["access"], me["individual_access"]) == ("invite_only", False)
    refused = authed.get("/api/v1/projects")
    assert refused.status_code == 403
    assert refused.json()["error"]["code"] == "invite_only"
    # Nor can they make their own organization to get in.
    body = {"name": "Mine", "plan_code": "team"}
    assert authed.post("/api/v1/organizations", json=body).json()["error"]["code"] == "invite_only"


@pytest.mark.usefixtures("invite_only")
def test_by_invitation_a_join_link_lets_them_in(
    admin: TestClient, client_person: TestClient
) -> None:
    assert client_person.get("/api/v1/projects").status_code == 403
    join(client_person, evaluation(admin))
    assert client_person.get("/api/v1/projects").status_code == 200
    # Admins aren't held back by it.
    assert account(admin)["access"] == "ok"
    assert admin.get("/api/v1/projects").status_code == 200


def test_open_servers_let_individuals_in(authed: TestClient) -> None:
    me = account(authed)
    assert (me["access"], me["individual_access"], me["trial"]) == ("ok", True, None)
    assert authed.get("/api/v1/projects").status_code == 200
