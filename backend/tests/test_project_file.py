import io
import json
import zipfile
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.project import project_file as files

API = "/api/v1/projects"


def example(client: TestClient) -> dict[str, Any]:
    """A complete project: board, parts, wiring, code and a case."""
    response = client.post(f"{API}/from-example/doorbell")
    assert response.status_code == 201, response.text
    return response.json()


def download(client: TestClient, project_id: str) -> bytes:
    response = client.get(f"{API}/{project_id}/file")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == files.MEDIA_TYPE
    assert response.headers["content-disposition"].endswith('.ardg"')
    return response.content


def upload(client: TestClient, data: bytes, name: str = "project.ardg") -> Any:
    return client.post(f"{API}/open-file", files={"file": (name, data, files.MEDIA_TYPE)})


def repack(data: bytes, change: Any) -> bytes:
    """Rebuilds a file after `change(entries)` edits its entries in place."""
    with zipfile.ZipFile(io.BytesIO(data)) as source:
        entries = {i.filename: source.read(i) for i in source.infolist()}
    change(entries)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as target:
        for name, body in entries.items():
            target.writestr(name, body)
    return buffer.getvalue()


def test_a_project_survives_saving_and_opening(authed: TestClient) -> None:
    original = example(authed)
    data = download(authed, original["id"])
    # Renamed since, so the file is no longer the same project and opens as a new one.
    renamed = authed.patch(
        f"{API}/{original['id']}",
        json={"expected_revision": original["revision"], "name": "Renamed doorbell"},
    )
    assert renamed.status_code == 200, renamed.text
    opened = upload(authed, data)
    assert opened.status_code == 201, opened.text
    copy = opened.json()
    assert copy["id"] != original["id"]
    assert copy["name"] == original["name"]
    assert copy["visibility"] == "private" and copy["revision"] == 1
    assert copy["spec"] == original["spec"]


def test_opening_the_same_file_again_makes_no_copy(authed: TestClient) -> None:
    original = example(authed)
    data = download(authed, original["id"])
    # A file of a project you already have opens that project.
    again = upload(authed, data)
    assert again.status_code == 200, again.text
    assert again.json()["id"] == original["id"]
    # And opening it twice more still gives the same project, not a new copy each time.
    assert upload(authed, data).json()["id"] == original["id"]
    names = [p["name"] for p in authed.get(API).json()["items"]]
    assert names.count(original["name"]) == 1


def test_an_edited_file_still_opens_as_a_new_project(authed: TestClient) -> None:
    original = example(authed)

    def change(entries: dict[str, bytes]) -> None:
        spec = json.loads(entries["project/spec.json"])
        spec["requirements"]["summary"] = "Changed in the file"
        entries["project/spec.json"] = json.dumps(spec).encode()
        manifest = json.loads(entries["ardiground.json"])
        manifest["spec"].pop("sha256", None)
        entries["ardiground.json"] = json.dumps(manifest).encode()

    opened = upload(authed, repack(download(authed, original["id"]), change))
    assert opened.status_code == 201, opened.text
    assert opened.json()["id"] != original["id"]


def test_the_file_layout(authed: TestClient) -> None:
    project = example(authed)
    with zipfile.ZipFile(io.BytesIO(download(authed, project["id"]))) as archive:
        first = archive.infolist()[0]
        assert first.filename == "mimetype" and first.compress_type == zipfile.ZIP_STORED
        assert archive.read("mimetype").decode() == files.MEDIA_TYPE
        manifest = json.loads(archive.read("ardiground.json"))
        assert manifest["format"] == "ardiground-project" and manifest["format_version"] == 1
        assert manifest["project"]["name"] == project["name"]
        assert json.loads(archive.read("project/spec.json")) == project["spec"]
        slugs = {h["slug"] for h in manifest["hardware"]}
        assert project["spec"]["board"]["slug"] in slugs
        board = json.loads(archive.read(f"hardware/{project['spec']['board']['slug']}.json"))
        assert board["pins"] and board["footprint"]


def test_someone_else_can_open_a_public_project_file(
    authed: TestClient, other_user: TestClient
) -> None:
    project = example(authed)
    assert other_user.get(f"{API}/{project['id']}/file").status_code == 404
    authed.patch(f"{API}/{project['id']}", json={"expected_revision": 1, "visibility": "public"})
    assert other_user.get(f"{API}/{project['id']}/file").status_code == 200


@pytest.mark.parametrize(
    ("change", "code"),
    [
        (lambda e: e.pop("mimetype"), "not_a_project_file"),
        (lambda e: e.update(mimetype=b"application/zip"), "not_a_project_file"),
        (lambda e: e.pop("ardiground.json"), "corrupt_file"),
        (
            lambda e: e.update({"project/spec.json": b'{"schema_version": 1, "board": 5}'}),
            "corrupt_file",
        ),
        (lambda e: e.update({"ardiground.json": b"not json"}), "corrupt_file"),
    ],
)
def test_damaged_files_are_refused(authed: TestClient, change: Any, code: str) -> None:
    data = repack(download(authed, example(authed)["id"]), change)
    response = upload(authed, data)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == code


def test_a_newer_format_asks_for_an_update(authed: TestClient) -> None:
    def newer(entries: dict[str, bytes]) -> None:
        manifest = json.loads(entries["ardiground.json"])
        manifest["format_version"] = 99
        entries["ardiground.json"] = json.dumps(manifest).encode()

    response = upload(authed, repack(download(authed, example(authed)["id"]), newer))
    assert response.json()["error"]["code"] == "unsupported_format_version"
    assert "newer version" in response.json()["error"]["message"]


def test_an_invalid_specification_is_refused(authed: TestClient) -> None:
    def invalid(entries: dict[str, bytes]) -> None:
        spec = json.loads(entries["project/spec.json"])
        spec["components"] = [{"instance_id": "x", "slug": "nope", "quantity": -3}]
        entries["project/spec.json"] = json.dumps(spec).encode()
        manifest = json.loads(entries["ardiground.json"])
        manifest["spec"].pop("sha256")
        entries["ardiground.json"] = json.dumps(manifest).encode()

    response = upload(authed, repack(download(authed, example(authed)["id"]), invalid))
    assert response.json()["error"]["code"] == "invalid_project"


def test_hardware_this_catalogue_lacks_is_refused(authed: TestClient) -> None:
    def unknown(entries: dict[str, bytes]) -> None:
        spec = json.loads(entries["project/spec.json"])
        spec["components"].append(
            {"instance_id": "mystery", "slug": "not-a-real-part", "quantity": 1}
        )
        entries["project/spec.json"] = json.dumps(spec).encode()
        manifest = json.loads(entries["ardiground.json"])
        manifest["spec"].pop("sha256")
        entries["ardiground.json"] = json.dumps(manifest).encode()

    response = upload(authed, repack(download(authed, example(authed)["id"]), unknown))
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "unknown_hardware"


def test_files_that_are_not_projects_or_too_large_are_refused(authed: TestClient) -> None:
    assert upload(authed, b"hello").json()["error"]["code"] == "not_a_project_file"
    big = b"0" * (files.MAX_FILE_BYTES + 1)
    assert upload(authed, big).json()["error"]["code"] == "file_too_large"


def test_a_compression_bomb_is_refused() -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("mimetype", files.MEDIA_TYPE, zipfile.ZIP_STORED)
        archive.writestr("ardiground.json", b" " * (30 * 1024 * 1024))
    with pytest.raises(files.ProjectFileError) as error:
        files.read_project_file(buffer.getvalue())
    assert error.value.code == "file_too_large"


def test_unknown_entries_are_ignored_for_forward_compatibility(authed: TestClient) -> None:
    project = example(authed)
    data = repack(
        download(authed, project["id"]),
        lambda e: e.update({"future/extra.bin": b"\x00" * 10}),
    )
    opened = upload(authed, data)
    # It opens: the extra entry is ignored, so it's the same project as before.
    assert opened.status_code == 200, opened.text
    assert opened.json()["id"] == project["id"]
