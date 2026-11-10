from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ProjectVersion

API = "/api/v1/projects"


def create(client: TestClient, name: str = "Thermostat", **extra: Any) -> dict[str, Any]:
    response = client.post(API, json={"name": name, **extra})
    assert response.status_code == 201, response.text
    return response.json()


def spec_with(**fields: Any) -> dict[str, Any]:
    return {"schema_version": 1, **fields}


def test_requires_authentication(client: TestClient) -> None:
    response = client.get(API)
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "not_authenticated"


def test_create_then_read_persists_with_empty_canonical_spec(authed: TestClient) -> None:
    created = create(authed, description="Greenhouse")
    fetched = authed.get(f"{API}/{created['id']}").json()
    assert fetched["name"] == "Thermostat"
    assert fetched["description"] == "Greenhouse"
    assert fetched["revision"] == 1
    assert fetched["spec"]["schema_version"] == 1
    assert fetched["is_owner"] is True


def test_blank_name_rejected(authed: TestClient) -> None:
    response = authed.post(API, json={"name": "   "})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_update_increments_revision_and_snapshots(authed: TestClient, db: Session) -> None:
    project = create(authed)
    updated = authed.patch(
        f"{API}/{project['id']}", json={"expected_revision": 1, "name": "Renamed"}
    ).json()
    assert (updated["name"], updated["revision"]) == ("Renamed", 2)
    versions = db.scalars(select(ProjectVersion).order_by(ProjectVersion.revision)).all()
    assert [(v.revision, v.name) for v in versions] == [(1, "Thermostat"), (2, "Renamed")]


def test_noop_save_does_not_create_a_revision(authed: TestClient) -> None:
    project = create(authed)
    same = authed.patch(
        f"{API}/{project['id']}", json={"expected_revision": 1, "name": "Thermostat"}
    ).json()
    assert same["revision"] == 1


def test_stale_revision_conflicts_and_changes_nothing(authed: TestClient) -> None:
    project = create(authed)
    url = f"{API}/{project['id']}"
    authed.patch(url, json={"expected_revision": 1, "name": "First"})
    conflict = authed.patch(url, json={"expected_revision": 1, "name": "Second"})
    assert conflict.status_code == 409
    assert conflict.json()["error"]["details"]["current_revision"] == 2
    assert authed.get(url).json()["name"] == "First"


def test_spec_board_and_components_update_denormalised_fields(authed: TestClient) -> None:
    project = create(authed)
    spec = spec_with(
        board={"slug": "arduino-uno-r3"},
        components=[
            {"instance_id": "dist", "slug": "hc-sr04", "quantity": 2},
            {"instance_id": "air", "slug": "aosong-am2302-dht22"},
        ],
    )
    saved = authed.patch(f"{API}/{project['id']}", json={"expected_revision": 1, "spec": spec})
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["board"]["name"] == "Arduino UNO R3"
    assert body["component_count"] == 3
    assert authed.get(API, params={"board": "arduino-uno-r3"}).json()["total"] == 1
    assert authed.get(API, params={"board": "arduino-nano"}).json()["total"] == 0


@pytest.mark.parametrize(
    ("spec", "code"),
    [
        (spec_with(board={"slug": "not-in-catalogue"}), "unknown_hardware"),
        (spec_with(board={"slug": "hc-sr04"}), "not_a_board"),
        (
            spec_with(components=[{"instance_id": "a", "slug": "made-up-sensor"}]),
            "unknown_hardware",
        ),
    ],
)
def test_spec_hardware_must_exist_in_catalogue(
    authed: TestClient, spec: dict[str, Any], code: str
) -> None:
    project = create(authed)
    response = authed.patch(f"{API}/{project['id']}", json={"expected_revision": 1, "spec": spec})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == code


def test_rejected_spec_leaves_project_unchanged(authed: TestClient) -> None:
    project = create(authed)
    url = f"{API}/{project['id']}"
    authed.patch(
        url,
        json={
            "expected_revision": 1,
            "name": "Should not apply",
            "spec": spec_with(board={"slug": "nope"}),
        },
    )
    current = authed.get(url).json()
    assert (current["name"], current["revision"]) == ("Thermostat", 1)


def test_private_project_is_invisible_to_other_users(
    authed: TestClient, other_user: TestClient
) -> None:
    project = create(authed)
    url = f"{API}/{project['id']}"
    assert other_user.get(url).status_code == 404
    assert other_user.patch(url, json={"expected_revision": 1, "name": "x"}).status_code == 404
    assert other_user.delete(url).status_code == 404
    assert other_user.get(API).json()["total"] == 0
    assert authed.get(url).json()["name"] == "Thermostat"


def test_public_project_is_read_only_for_other_users(
    authed: TestClient, other_user: TestClient
) -> None:
    project = create(authed, visibility="public")
    url = f"{API}/{project['id']}"
    assert other_user.get(url).json()["is_owner"] is False
    assert other_user.patch(url, json={"expected_revision": 1, "name": "x"}).status_code == 403
    assert other_user.delete(url).status_code == 403


def test_search_filter_sort_and_pagination(authed: TestClient) -> None:
    create(authed, "Alpha rover")
    create(authed, "beta station", description="weather rover")
    create(authed, "Gamma 100%")
    assert authed.get(API, params={"q": "rover"}).json()["total"] == 2
    # LIKE metacharacters are matched literally.
    assert authed.get(API, params={"q": "%"}).json()["total"] == 1
    names = [
        p["name"] for p in authed.get(API, params={"sort": "name", "order": "asc"}).json()["items"]
    ]
    assert names == ["Alpha rover", "beta station", "Gamma 100%"]
    page = authed.get(
        API, params={"page": 2, "page_size": 2, "sort": "name", "order": "asc"}
    ).json()
    assert [p["name"] for p in page["items"]] == ["Gamma 100%"]
    assert page["total"] == 3


def test_archive_filter_and_stats(authed: TestClient) -> None:
    keep = create(authed, "Keep")
    gone = create(authed, "Old")
    authed.patch(f"{API}/{gone['id']}", json={"expected_revision": 1, "status": "archived"})
    assert [p["id"] for p in authed.get(API, params={"status": "active"}).json()["items"]] == [
        keep["id"]
    ]
    assert authed.get(f"{API}/stats").json() == {
        "total": 2,
        "active": 1,
        "archived": 1,
        "boards_in_use": 0,
    }


def test_duplicate_is_a_private_independent_copy(
    authed: TestClient, other_user: TestClient
) -> None:
    source = create(authed, visibility="public")
    copy = other_user.post(f"{API}/{source['id']}/duplicate").json()
    assert copy["name"] == "Thermostat (copy)"
    assert (copy["visibility"], copy["is_owner"], copy["revision"]) == ("private", True, 1)
    assert authed.get(f"{API}/{copy['id']}").status_code == 404


def test_delete(authed: TestClient) -> None:
    project = create(authed)
    assert authed.delete(f"{API}/{project['id']}").status_code == 204
    assert authed.get(f"{API}/{project['id']}").status_code == 404


def test_parts_keep_a_name_of_their_own(authed: TestClient) -> None:
    project = authed.post(f"{API}/from-example/blink").json()
    spec = project["spec"]
    part = spec["components"][0]
    spec["components"][0] = {**part, "label": "  Status LED  "}
    saved = authed.patch(
        f"{API}/{project['id']}", json={"expected_revision": project["revision"], "spec": spec}
    )
    assert saved.status_code == 200, saved.text
    stored = saved.json()["spec"]["components"][0]
    assert stored["label"] == "Status LED"
    assert stored["slug"] == part["slug"]  # the catalogue part is untouched

    too_long = {**part, "label": "x" * 61}
    spec["components"][0] = too_long
    refused = authed.patch(
        f"{API}/{project['id']}", json={"expected_revision": saved.json()["revision"], "spec": spec}
    )
    assert refused.status_code == 422
