from pathlib import Path
from urllib.parse import urlparse

from fastapi.testclient import TestClient

from app.services.hardware.seed import CATALOGUE, seed_catalogue
from app.services.hardware.seed_electrical import (
    ADDITIONAL_ITEMS,
    EXTRA_SPECS,
    ILLUSTRATIONS,
    IMAGES,
    PIN_KINDS,
)

API = "/api/v1/hardware"


ALL_ITEMS = [*CATALOGUE, *ADDITIONAL_ITEMS]
WEB_ROOT = Path(__file__).resolve().parents[2] / "frontend" / "angular-app" / "public"


def test_every_seeded_value_cites_a_declared_source() -> None:
    for item in ALL_ITEMS:
        for spec in [*item.specs, *EXTRA_SPECS.get(item.slug, [])]:
            assert spec.source in item.sources, f"{item.slug}:{spec.key}"
        for _, _, source in item.pins:
            assert source in item.sources, item.slug
        for key, (_, url) in item.sources.items():
            # A generic part (a resistor, an adjustable source) has no maker and no document: its
            # one value is the person's, and its source says so instead of linking anywhere.
            if key == "generic":
                assert url == "", item.slug
                continue
            assert urlparse(url).scheme == "https", url


def test_every_pin_has_an_electrical_kind() -> None:
    for item in ALL_ITEMS:
        for name, _, _ in item.pins:
            assert (item.slug, name) in PIN_KINDS, f"{item.slug}:{name}"


def test_every_image_exists_and_is_attributed() -> None:
    for slug, (path, credit, licence, source) in IMAGES.items():
        assert (WEB_ROOT / path).read_bytes()[:3] == b"\xff\xd8\xff", slug
        assert credit and licence and source.startswith("https://commons.wikimedia.org/")


def test_every_illustration_exists_and_says_what_it_was_drawn_from() -> None:
    for slug, (path, credit, source) in ILLUSTRATIONS.items():
        assert (WEB_ROOT / path).read_text(encoding="utf-8").startswith("<svg"), slug
        assert "illustration" in credit and source.startswith("https://"), slug
        # A verified photo takes precedence, so a part never has both.
        assert slug not in IMAGES, slug


def test_numeric_bounds_are_ordered() -> None:
    for item in ALL_ITEMS:
        for spec in [*item.specs, *EXTRA_SPECS.get(item.slug, [])]:
            if spec.low is not None:
                assert float(spec.low) <= float(spec.high), f"{item.slug}:{spec.key}"


def test_no_seed_claims_simulator_support(client: TestClient) -> None:
    items = client.get(API).json()["items"]
    assert items and {i["simulation_support"] for i in items} == {"not_evaluated"}


def test_search_and_category_filter(client: TestClient) -> None:
    assert client.get(API, params={"q": "esp32"}).json()["total"] == 1
    assert client.get(API, params={"category": "board"}).json()["total"] == 6
    assert client.get(API, params={"q": "%"}).json()["total"] == 0


def test_categories(client: TestClient) -> None:
    counts = {c["category"]: c["count"] for c in client.get(f"{API}/categories").json()}
    assert counts == {
        "actuator": 4,
        "board": 6,
        "communication": 1,
        "display": 5,
        "input": 2,
        "motor_driver": 1,
        "passive": 1,
        "power": 7,
        "sensor": 2,
    }


def test_detail_links_each_spec_to_a_returned_source(client: TestClient) -> None:
    body = client.get(f"{API}/arduino-uno-r3").json()
    assert body["last_verified_on"] == "2026-11-09"
    keys = {s["key"] for s in body["sources"]}
    assert body["specifications"]
    assert all(s["source_key"] in keys for s in body["specifications"])
    # Values not stated in text by the sources stay unset rather than guessed.
    assert body["length_mm"] is None


def test_detail_includes_pins_and_dimensions(client: TestClient) -> None:
    body = client.get(f"{API}/hc-sr04").json()
    assert [p["name"] for p in body["pins"]] == ["Vcc", "Trig", "Echo", "GND"]
    assert float(body["length_mm"]) == 45


def test_unknown_component_is_404(client: TestClient) -> None:
    assert client.get(f"{API}/nope").status_code == 404


def test_seed_is_idempotent(client: TestClient, db) -> None:  # type: ignore[no-untyped-def]
    before = client.get(f"{API}/arduino-uno-r3").json()
    seed_catalogue(db)
    assert client.get(f"{API}/arduino-uno-r3").json() == before
    assert client.get(API).json()["total"] == len(ALL_ITEMS)


def test_all_details_match_the_catalogue(client: TestClient) -> None:
    details = client.get("/api/v1/hardware/details").json()
    assert len(details) == client.get("/api/v1/hardware", params={"ready": True}).json()["total"]
    uno = next(d for d in details if d["slug"] == "arduino-uno-r3")
    assert {"name": "A4/SDA", "kind": "i2c_sda"}.items() <= next(
        p for p in uno["pins"] if p["name"] == "A4/SDA"
    ).items()
