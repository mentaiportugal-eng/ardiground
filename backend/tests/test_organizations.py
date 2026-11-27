"""Individual and enterprise accounts: plans, organizations, members, join links and limits."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.main import app
from app.models import User
from app.services.organizations import ai_daily_limit
from tests.conftest import FakeGitHub, sign_in

ORG = {"name": "Acme Robotics", "website": "acme.example", "size": "11-50", "country": "Portugal"}


def account(client: TestClient) -> dict:
    return client.get("/api/v1/auth/me").json()["account"]


def create_org(client: TestClient, plan: str = "team", **extra: str) -> dict:
    response = client.post("/api/v1/organizations", json={**ORG, **extra, "plan_code": plan})
    assert response.status_code == 201, response.text
    return response.json()


def invite_link(client: TestClient, role: str = "member") -> str:
    response = client.post("/api/v1/organization/invites", json={"role": role})
    assert response.status_code == 201, response.text
    return str(response.json()["token"])


@pytest.fixture
def third_user(github: FakeGitHub) -> Iterator[TestClient]:
    with TestClient(app) as third:
        sign_in(third, github, user_id=3, login="linus")
        yield third


def test_everyone_chooses_once(authed: TestClient, db: Session) -> None:
    # Nobody has chosen until they answer the question on their first sign-in.
    assert account(authed) == {
        "type": "individual",
        "needs_choice": True,
        "plan": {"code": "individual", "name": "Individual"},
        "organization": None,
        "access": "ok",
        "individual_access": True,
        "trial": None,
    }
    assert authed.post("/api/v1/account/individual").status_code == 204
    assert account(authed)["needs_choice"] is False


def test_plans_offered(authed: TestClient) -> None:
    plans = {p["code"]: p for p in authed.get("/api/v1/plans").json()}
    assert list(plans) == ["individual", "team", "business", "enterprise-custom"]
    assert plans["team"]["max_members"] == 10
    assert plans["enterprise-custom"]["is_custom"] is True


def test_plans_are_public(client: TestClient) -> None:
    # The landing page lists them for people who haven't signed in.
    answer = client.get("/api/v1/plans")
    assert answer.status_code == 200
    assert [p["code"] for p in answer.json()][0] == "individual"


def test_creating_an_organization_makes_you_its_owner(authed: TestClient) -> None:
    org = create_org(authed)
    assert org["name"] == "Acme Robotics"
    assert org["website"] == "https://acme.example"
    assert (org["your_role"], org["member_count"], org["plan"]["code"]) == ("owner", 1, "team")
    me = account(authed)
    assert me["type"] == "enterprise" and me["needs_choice"] is False
    assert me["organization"]["role"] == "owner" and me["plan"]["name"] == "Team"
    assert (
        authed.post("/api/v1/organizations", json={**ORG, "plan_code": "team"}).status_code == 409
    )


def test_individual_and_unknown_plans_cannot_be_picked_for_an_organization(
    authed: TestClient,
) -> None:
    for plan in ("individual", "nope"):
        response = authed.post("/api/v1/organizations", json={**ORG, "plan_code": plan})
        assert response.status_code == 422


def test_join_link_adds_a_member(authed: TestClient, other_user: TestClient) -> None:
    create_org(authed)
    token = invite_link(authed)
    preview = other_user.get(f"/api/v1/invites/{token}").json()
    assert preview["organization_name"] == "Acme Robotics" and preview["role"] == "member"
    joined = other_user.post(f"/api/v1/invites/{token}/accept")
    assert joined.status_code == 200 and joined.json()["your_role"] == "member"
    members = authed.get("/api/v1/organization/members").json()
    assert [(m["username"], m["role"]) for m in members] == [("ada", "owner"), ("grace", "member")]


def test_members_cannot_manage(authed: TestClient, other_user: TestClient) -> None:
    create_org(authed)
    other_user.post(f"/api/v1/invites/{invite_link(authed)}/accept")
    assert other_user.post("/api/v1/organization/invites", json={}).status_code == 403
    assert other_user.patch("/api/v1/organization", json={"name": "Mine now"}).status_code == 403
    assert (
        other_user.post("/api/v1/organization/plan", json={"plan_code": "business"}).status_code
        == 403
    )


def test_seats_are_enforced(
    authed: TestClient, other_user: TestClient, third_user: TestClient, db: Session
) -> None:
    create_org(authed)
    authed.post("/api/v1/organization/plan", json={"plan_code": "enterprise-custom"})
    from app.models import Organization

    db.execute(update(Organization).values(custom_limits={"max_members": 2}))
    db.commit()
    assert other_user.post(f"/api/v1/invites/{invite_link(authed)}/accept").status_code == 200
    full = third_user.post(f"/api/v1/invites/{invite_link(authed)}/accept")
    assert full.status_code == 409 and full.json()["error"]["code"] == "organization_full"


def test_revoked_and_unknown_links_fail_the_same_way(
    authed: TestClient, other_user: TestClient
) -> None:
    create_org(authed)
    token = invite_link(authed)
    invite_id = authed.get("/api/v1/organization/invites").json()[0]["id"]
    assert authed.delete(f"/api/v1/organization/invites/{invite_id}").status_code == 204
    for value in (token, "x" * 43):
        response = other_user.post(f"/api/v1/invites/{value}/accept")
        assert response.status_code == 404 and response.json()["error"]["code"] == "invite_invalid"


def test_owner_hands_over_before_leaving(authed: TestClient, other_user: TestClient) -> None:
    create_org(authed)
    other_user.post(f"/api/v1/invites/{invite_link(authed)}/accept")
    left = authed.post("/api/v1/organization/leave")
    assert left.status_code == 409 and left.json()["error"]["code"] == "owner_must_transfer"
    grace = next(
        m for m in authed.get("/api/v1/organization/members").json() if m["username"] == "grace"
    )
    assert authed.post(f"/api/v1/organization/members/{grace['id']}/owner").status_code == 204
    assert authed.post("/api/v1/organization/leave").status_code == 204
    assert account(authed)["type"] == "individual"
    assert account(other_user)["organization"]["role"] == "owner"


def test_last_owner_leaving_deletes_the_organization(authed: TestClient) -> None:
    create_org(authed)
    assert authed.post("/api/v1/organization/leave").status_code == 204
    assert authed.get("/api/v1/organization").status_code == 404


def test_admins_remove_members_but_not_the_owner(
    authed: TestClient, other_user: TestClient, third_user: TestClient
) -> None:
    create_org(authed)
    other_user.post(f"/api/v1/invites/{invite_link(authed, 'admin')}/accept")
    third_user.post(f"/api/v1/invites/{invite_link(authed)}/accept")
    members = {m["username"]: m for m in other_user.get("/api/v1/organization/members").json()}
    assert (
        other_user.delete(f"/api/v1/organization/members/{members['ada']['id']}").status_code == 403
    )
    assert (
        other_user.delete(f"/api/v1/organization/members/{members['linus']['id']}").status_code
        == 204
    )


def test_plan_change_must_fit_the_members(
    authed: TestClient, other_user: TestClient, db: Session
) -> None:
    from app.models import Plan

    create_org(authed, plan="business")
    other_user.post(f"/api/v1/invites/{invite_link(authed)}/accept")
    db.execute(update(Plan).where(Plan.code == "team").values(max_members=1))
    db.commit()
    try:
        refused = authed.post("/api/v1/organization/plan", json={"plan_code": "team"})
        assert refused.status_code == 409
        assert refused.json()["error"]["code"] == "too_many_members"
        assert authed.get("/api/v1/organization").json()["plan"]["code"] == "business"
    finally:
        # Plans outlive each test's users: put Team back for the tests after this one.
        db.execute(update(Plan).where(Plan.code == "team").values(max_members=10))
        db.commit()


def test_ai_limit_follows_the_plan(authed: TestClient, db: Session) -> None:
    ada = db.scalar(select(User).where(User.username == "ada"))
    assert ada is not None
    settings = get_settings()
    assert ai_daily_limit(db, settings, ada.id) == settings.ai_daily_tokens_per_user
    create_org(authed, plan="business")
    assert ai_daily_limit(db, settings, ada.id) == 1_000_000


def test_custom_plan_waits_for_the_team(authed: TestClient, db: Session) -> None:
    org = create_org(authed, plan="enterprise-custom")
    assert org["custom_pending"] is True
    db.execute(update(User).where(User.username == "ada").values(is_admin=True))
    db.commit()
    listed = authed.get("/api/v1/admin/organizations?which=custom_pending").json()
    assert [o["name"] for o in listed["items"]] == ["Acme Robotics"]
    assert authed.get("/api/v1/admin/overview").json()["custom_requests"] == 1

    set_up = authed.patch(
        f"/api/v1/admin/organizations/{org['id']}",
        json={"custom_limits": {"max_members": 250, "ai_daily_tokens_per_member": 2_000_000}},
    ).json()
    assert set_up["custom_pending"] is False
    assert set_up["limits"] == {"max_members": 250, "ai_daily_tokens_per_member": 2_000_000}
    mine = authed.get("/api/v1/organization").json()
    assert mine["limits"]["max_members"] == 250
    actions = [a["action"] for a in authed.get("/api/v1/admin/activity").json()["items"]]
    assert "set_custom_limits" in actions


def test_admins_add_and_edit_plans(authed: TestClient, db: Session) -> None:
    db.execute(update(User).where(User.username == "ada").values(is_admin=True))
    db.commit()
    created = authed.post(
        "/api/v1/admin/plans",
        json={
            "code": "school",
            "name": "School",
            "max_members": 200,
            "ai_daily_tokens_per_member": 300000,
        },
    )
    assert created.status_code == 201 and created.json()["kind"] == "enterprise"
    assert "school" in [p["code"] for p in authed.get("/api/v1/plans").json()]

    plan_id = created.json()["id"]
    hidden = authed.patch(f"/api/v1/admin/plans/{plan_id}", json={"self_serve": False})
    assert hidden.json()["self_serve"] is False
    assert "school" not in [p["code"] for p in authed.get("/api/v1/plans").json()]

    individual = next(
        p for p in authed.get("/api/v1/admin/plans").json() if p["code"] == "individual"
    )
    refused = authed.patch(f"/api/v1/admin/plans/{individual['id']}", json={"active": False})
    assert refused.status_code == 409


def test_non_admins_cannot_touch_plans(authed: TestClient) -> None:
    assert authed.get("/api/v1/admin/plans").status_code == 403
    assert authed.get("/api/v1/admin/organizations").status_code == 403
