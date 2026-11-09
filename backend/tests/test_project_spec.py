from typing import Any

import pytest
from pydantic import ValidationError

from app.schemas import project_spec as ps
from app.schemas.project_spec import ProjectSpec, UnsupportedSpecVersion, upgrade_spec


def comp(instance_id: str = "a", slug: str = "hc-sr04") -> dict[str, Any]:
    return {"instance_id": instance_id, "slug": slug}


def pin(instance_id: str, name: str = "VCC") -> dict[str, str]:
    return {"instance_id": instance_id, "pin": name}


@pytest.mark.parametrize(
    "document",
    [
        {"unexpected": True},
        {"components": [comp(), comp()]},
        {"components": [comp("board")]},
        {"components": [{**comp(), "quantity": 0}]},
        {"board": {"slug": "Bad Slug!"}},
        {"connections": [{"source": pin("missing"), "target": pin("alsomissing")}]},
        {"components": [comp()], "connections": [{"source": pin("board"), "target": pin("a")}]},
        {"firmware": {"files": [{"path": "../evil.ino"}]}},
        {"firmware": {"files": [{"path": "/etc/passwd"}]}},
        {"firmware": {"files": [{"path": "a.ino"}, {"path": "a.ino"}]}},
    ],
)
def test_invalid_documents_are_rejected(document: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        ProjectSpec.model_validate(document)


def test_valid_connected_document() -> None:
    spec = ProjectSpec.model_validate(
        {
            "board": {"slug": "arduino-uno-r3"},
            "components": [comp()],
            "connections": [{"source": pin("board", "5V"), "target": pin("a", "Vcc")}],
            "firmware": {"files": [{"path": "src/main.ino", "content": "void setup(){}"}]},
        }
    )
    assert spec.schema_version == 1


def test_upgrade_rejects_unknown_versions() -> None:
    with pytest.raises(UnsupportedSpecVersion):
        upgrade_spec({"schema_version": 99})
    with pytest.raises(UnsupportedSpecVersion):
        upgrade_spec({})


def test_upgrade_applies_registered_migrations(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(
        ps.MIGRATIONS,
        0,
        lambda doc: {
            "schema_version": 1,
            "requirements": {"summary": doc["goal"]},
        },
    )
    assert upgrade_spec({"schema_version": 0, "goal": "blink"}).requirements.summary == "blink"
