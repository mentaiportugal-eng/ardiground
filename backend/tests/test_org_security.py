"""An organization's security switches and its activity log."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import FakeGitHub, sign_in
from tests.test_organizations import create_org, invite_link

API = "/api/v1"


@pytest.fixture
def member(authed: TestClient, other_user: TestClient) -> TestClient:
    create_org(authed)
    other_user.post(f"{API}/invites/{invite_link(authed)}/accept")
    return other_user


def actions(client: TestClient) -> list[str]:
    return [e["action"] for e in client.get(f"{API}/organization/audit").json()]


def test_by_default_everything_is_allowed(authed: TestClient) -> None:
    org = create_org(authed)
    assert org["allow_public_sharing"] is True and org["allow_ai"] is True
    me = authed.get(f"{API}/auth/me").json()["account"]["organization"]
    assert me["allow_public_sharing"] is True and me["allow_ai"] is True


def test_only_owners_and_admins_change_the_switches(authed: TestClient, member: TestClient) -> None:
    assert member.patch(f"{API}/organization/security", json={"allow_ai": False}).status_code == 403
    done = authed.patch(f"{API}/organization/security", json={"allow_public_sharing": False})
    assert done.status_code == 200 and done.json()["allow_public_sharing"] is False
    assert authed.patch(f"{API}/organization/security", json={"bogus": 1}).status_code == 422


def test_public_projects_are_refused_when_the_organization_forbids_them(
    authed: TestClient, member: TestClient
) -> None:
    authed.patch(f"{API}/organization/security", json={"allow_public_sharing": False})
    refused = member.post(f"{API}/projects", json={"name": "Open", "visibility": "public"})
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "sharing_disabled"
    project = member.post(f"{API}/projects", json={"name": "Private one"}).json()
    again = member.patch(
        f"{API}/projects/{project['id']}",
        json={"expected_revision": project["revision"], "visibility": "public"},
    )
    assert again.status_code == 403
    # Allowed again once the switch is back on.
    authed.patch(f"{API}/organization/security", json={"allow_public_sharing": True})
    assert (
        member.post(f"{API}/projects", json={"name": "Open", "visibility": "public"}).status_code
        == 201
    )


def test_ai_is_refused_when_the_organization_turns_it_off(
    authed: TestClient, member: TestClient
) -> None:
    authed.patch(f"{API}/organization/security", json={"allow_ai": False})
    status = member.get(f"{API}/ai/status").json()
    assert status["available"] is False and "organization" in status["reason"]
    refused = member.post(f"{API}/ai/drafts", json={"prompt": "A Pomodoro timer for kids"})
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "ai_disabled"
    design = member.post(
        f"{API}/custom-board/design", json={"prompt": "A 24 V board with a relay output"}
    )
    assert design.status_code == 403


def test_a_person_without_an_organization_is_not_restricted(authed: TestClient) -> None:
    assert (
        authed.post(f"{API}/projects", json={"name": "Mine", "visibility": "public"}).status_code
        == 201
    )
    assert authed.get(f"{API}/ai/status").json()["reason"] != (
        "Your organization has turned AI assistance off for its members."
    )


def test_the_activity_log_records_what_members_do(authed: TestClient, member: TestClient) -> None:
    project = member.post(f"{API}/projects", json={"name": "Pump controller"}).json()
    member.patch(
        f"{API}/projects/{project['id']}",
        json={"expected_revision": project["revision"], "visibility": "private"},
    )
    member.get(f"{API}/projects/{project['id']}/file")
    member.delete(f"{API}/projects/{project['id']}")
    authed.patch(f"{API}/organization/security", json={"allow_ai": False})
    log = authed.get(f"{API}/organization/audit").json()
    got = [e["action"] for e in log]
    for expected in (
        "member.joined",
        "project.created",
        "project.visibility",
        "project.exported",
        "project.deleted",
        "security.changed",
    ):
        assert expected in got, got
    created = next(e for e in log if e["action"] == "project.created")
    assert created["actor_username"] == "grace" and created["target_label"] == "Pump controller"
    changed = next(e for e in log if e["action"] == "security.changed")
    assert changed["detail"] == {"allow_ai": False}
    # Newest first.
    assert log[0]["created_at"] >= log[-1]["created_at"]


def test_the_log_never_carries_a_projects_contents(authed: TestClient, member: TestClient) -> None:
    member.post(f"{API}/projects", json={"name": "Secret", "description": "launch codes"})
    text = str(authed.get(f"{API}/organization/audit").json())
    assert "launch codes" not in text


def test_only_managers_read_the_log(authed: TestClient, member: TestClient) -> None:
    assert member.get(f"{API}/organization/audit").status_code == 403
    assert authed.get(f"{API}/organization/audit").status_code == 200


def test_the_log_is_for_the_organization_alone(
    authed: TestClient, member: TestClient, github: FakeGitHub
) -> None:
    member.post(f"{API}/projects", json={"name": "Inside"})
    with TestClient(app) as outsider:
        sign_in(outsider, github, user_id=9, login="eve")
        outsider.post(f"{API}/account/individual")
        outsider.post(f"{API}/projects", json={"name": "Outside"})
        assert outsider.get(f"{API}/organization/audit").status_code in (403, 404, 409)
    labels = [e["target_label"] for e in authed.get(f"{API}/organization/audit").json()]
    assert "Outside" not in labels and "Inside" in labels


def test_events_are_paged(authed: TestClient, member: TestClient) -> None:
    for n in range(5):
        member.post(f"{API}/projects", json={"name": f"P{n}"})
    page = authed.get(f"{API}/organization/audit?limit=2&offset=1").json()
    assert len(page) == 2
