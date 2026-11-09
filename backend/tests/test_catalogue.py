import io
import json
import tarfile
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_engine, get_session_factory
from app.hardware import ai_tools
from app.hardware.ingestion.arduino_importer import ArduinoDocsImporter, parse_product
from app.hardware.ingestion.base_importer import Importer, RawProduct, RawSpec, run_import
from app.hardware.ingestion.kicad_importer import KiCadSymbolImporter
from app.hardware.ingestion.kicad_mechanical import KiCadBoardShapes, parse_footprint
from app.hardware.ingestion.platformio_importer import parse_board
from app.hardware.services.hardware_search_service import clear_facet_cache
from app.hardware.services.specification_normalizer import (
    interfaces_in,
    parse_length_mm,
    parse_voltage,
)
from app.model_3d.services.model_generator import with_default_enclosure
from app.model_3d.services.parametric_engine import resolve_layout
from app.models import Component, HardwareCategory, Manufacturer
from app.schemas.project_spec import ProjectSpec
from app.services.hardware.compatibility import load_catalogue_facts
from app.services.hardware.seed import seed_catalogue
from app.services.hardware.seed_electrical import MODELS

API = "/api/v1/hardware"
NANO_SPECS = """
Board:
  Name: Arduino Thing
  SKU: ABX99999
Microcontroller: ATmega328P
Pins:
  Digital I/O Pins: 14
Communication:
  UART: Yes
  I2C: Yes
  SPI: No
Power:
  I/O Voltage: 5V
  Input voltage (nominal): 7-12V
Dimensions:
  Width: 53.4 mm
  Length: 68.6 mm
"""
PRODUCT_MD = (
    "---\ntitle: Thing\ncore: arduino:avr\nreleaseDate: 2021-01-04\nsku: [ABX99999]\n---\nBody"
)
DIRECTORY = "content/hardware/uno/boards/thing"


class Fixed(Importer):
    name = "fixture"
    license = "CC0-1.0"

    def __init__(self, *items: RawProduct) -> None:
        self.items = items

    def products(self):
        return iter(self.items)


def thing(**overrides: Any) -> RawProduct:
    values: dict[str, Any] = {
        "external_key": "fixture:thing",
        "slug": "acme-thing",
        "manufacturer": "Acme Devices",
        "model": "T-1",
        "revision": "",
        "name": "Acme Thing",
        "description": "A sensor.",
        "category": "sensor",
        "subcategory": "sensor-light",
        "family": None,
        "verification_status": "verified_datasheet",
        "source_key": "fixture",
        "source_title": "Datasheet",
        "source_url": "https://example.com/ds.pdf",
        "source_license": "CC0-1.0",
        "voltage_min": 3.0,
        "voltage_max": 5.0,
        "interfaces": ["i2c"],
        "specs": [RawSpec("src-range", "Range", "0-100 lux")],
    }
    return RawProduct(**{**values, **overrides})


@pytest.fixture(autouse=True)
def fresh_catalogue():
    """Imports commit, so put the shared catalogue back the way the other test files expect it."""
    clear_facet_cache()
    yield
    clear_facet_cache()
    with get_engine().begin() as connection:
        for statement in (
            "DELETE FROM components WHERE contributor IS DISTINCT FROM 'ardiground-seed'",
            "DELETE FROM component_specifications WHERE source_id IN "
            "(SELECT id FROM component_sources WHERE key LIKE 'import-%')",
            "DELETE FROM component_sources WHERE key LIKE 'import-%'",
            "DELETE FROM component_assets",
            "DELETE FROM component_software",
            "DELETE FROM hardware_categories WHERE slug = 'sensor-radar'",
            "UPDATE components SET external_key = NULL, content_hash = NULL, length_mm = NULL, "
            "width_mm = NULL, height_mm = NULL, operating_v_min = NULL, operating_v_max = NULL, "
            "gpio_count = NULL, sku = NULL, published_on = NULL, has_cad = false, "
            "has_datasheet = false, mechanical = NULL, asset_status = 'not_available'",
        ):
            connection.execute(text(statement))
    with get_session_factory()() as session:
        seed_catalogue(session)


def test_voltage_parsing() -> None:
    assert parse_voltage("7-12V") == (7, 12)
    assert parse_voltage("3.3 V") == (3.3, 3.3)
    assert parse_voltage("3 V or 5 V or 12 V") is None
    assert parse_voltage("about five") is None


def test_length_parsing() -> None:
    assert parse_length_mm("53.4 mm") == 53.4
    assert parse_length_mm("5 cm") == 50
    assert parse_length_mm("10 mm x 20 mm") is None


def test_a_negated_interface_is_not_claimed() -> None:
    assert interfaces_in([("Communication / I2C", "Yes"), ("Communication / SPI", "No")]) == ["i2c"]


def test_arduino_record_is_parsed_with_provenance() -> None:
    files = {f"{DIRECTORY}/datasheet/datasheet.md", f"{DIRECTORY}/downloads/ABX99999-cad-files.zip"}
    product = parse_product(DIRECTORY, NANO_SPECS, PRODUCT_MD, files, "https://github.com/x")
    assert product is not None
    assert (product.model, product.category, product.subcategory) == (
        "ABX99999",
        "board",
        "board-arduino-uno",
    )
    assert (product.length_mm, product.width_mm) == (68.6, 53.4)
    assert (product.voltage_min, product.voltage_max) == (5, 5)
    assert product.architecture == "AVR"
    assert product.interfaces == ["i2c", "uart"]
    assert product.published_on == date(2021, 1, 4)
    assert {a.kind for a in product.assets} == {"documentation", "datasheet", "cad"}
    assert product.verification_status == "verified_manufacturer"


def test_regional_skus_use_the_first_variant() -> None:
    specs = "Board:\n  Name: Gateway\n  SKU:\n    EU: TPX00095\n    US: TPX00097\n"
    product = parse_product(DIRECTORY, specs, "", set(), "https://x.y")
    assert product is not None and product.model == "TPX00095"


def test_arduino_record_without_a_sku_is_skipped() -> None:
    assert parse_product(DIRECTORY, "Board:\n  Name: X\n", "", set(), "https://x.y") is None


def test_arduino_importer_runs_from_a_tree(db: Session) -> None:
    pages = {
        "git/trees": json.dumps(
            {
                "tree": [
                    {"path": f"{DIRECTORY}/tech-specs.yml", "type": "blob"},
                    {"path": f"{DIRECTORY}/product.md", "type": "blob"},
                ]
            }
        ),
        "tech-specs": NANO_SPECS,
        "product.md": PRODUCT_MD,
    }

    def fetch(url: str) -> str:
        return next(v for k, v in pages.items() if k in url)

    run = run_import(db, ArduinoDocsImporter(fetch=fetch, pause=0))
    assert (run.status, run.created) == ("finished", 1)
    row = db.scalar(select(Component).where(Component.slug == "arduino-thing"))
    assert row is not None and row.engineering_ready is False


def test_platformio_board_is_marked_incomplete() -> None:
    data = {
        "name": "Dev Board",
        "vendor": "Espressif",
        "build": {"mcu": "esp32", "f_cpu": "240000000L"},
        "upload": {"maximum_size": 4194304, "maximum_ram_size": 327680},
        "frameworks": ["arduino"],
        "connectivity": ["wifi"],
        "url": "https://en.wikipedia.org/wiki/ESP32",
    }
    product = parse_board("espressif32", "ESP32", "board-esp32", "dev", data)
    assert product is not None
    assert product.verification_status == "incomplete"
    assert [s.value for s in product.specs] == ["ESP32", "240 MHz", "4 MB", "320 KB"]
    assert product.interfaces == ["wifi"]
    assert all("wikipedia" not in a.url for a in product.assets)
    assert (
        parse_board("atmelavr", "AVR", "board-other", "uno", {**data, "vendor": "Arduino"}) is None
    )


def test_importing_twice_creates_no_duplicates(db: Session) -> None:
    first = run_import(db, Fixed(thing()))
    second = run_import(db, Fixed(thing()))
    assert (first.created, second.created, second.unchanged) == (1, 0, 1)
    assert (
        db.scalar(select(func.count()).select_from(Component).where(Component.slug == "acme-thing"))
        == 1
    )


def test_a_changed_source_updates_in_place(db: Session) -> None:
    run_import(db, Fixed(thing()))
    run = run_import(db, Fixed(thing(name="Acme Thing 2")))
    assert run.updated == 1
    row = db.scalar(select(Component).where(Component.slug == "acme-thing"))
    assert row is not None and row.name == "Acme Thing 2"


def test_same_maker_model_revision_is_one_product(db: Session) -> None:
    run_import(db, Fixed(thing()))
    run = run_import(db, Fixed(thing(external_key="other:key", slug="acme-other")))
    assert (run.created, run.updated) == (0, 1)


def test_new_manufacturers_register_themselves(db: Session) -> None:
    run_import(db, Fixed(thing()))
    assert db.scalar(select(Manufacturer).where(Manufacturer.slug == "acme-devices")) is not None


@pytest.mark.parametrize(
    "bad",
    [
        {"source_url": "http://example.com"},
        {"source_license": ""},
        {"slug": "Bad Slug"},
        {"verification_status": "trust-me"},
        {"voltage_min": 9.0, "voltage_max": 3.0},
        {"length_mm": -1.0},
    ],
)
def test_bad_records_are_rejected_not_stored(db: Session, bad: dict[str, Any]) -> None:
    run = run_import(db, Fixed(thing(**bad)))
    assert (run.created, run.rejected) == (0, 1)
    assert run.errors


def test_import_keeps_hand_checked_data(db: Session) -> None:
    before = db.scalar(select(Component).where(Component.slug == "arduino-uno-r3"))
    assert before is not None
    pins = len(before.pins)
    name = before.name
    run_import(
        db,
        Fixed(
            thing(
                external_key="fixture:uno",
                slug="arduino-uno-r3",
                merge_into_slug="arduino-uno-r3",
                manufacturer="Arduino",
                model="A000066",
                name="Different Name",
                length_mm=68.6,
                width_mm=53.4,
            )
        ),
    )
    db.expire_all()
    after = db.scalar(select(Component).where(Component.slug == "arduino-uno-r3"))
    assert after is not None
    assert (after.name, len(after.pins), after.engineering_ready) == (name, pins, True)
    assert float(after.length_mm or 0) == 68.6


def test_imported_products_without_pins_stay_out_of_the_wiring_set(db: Session) -> None:
    run_import(db, Fixed(thing()))
    assert "acme-thing" not in load_catalogue_facts(db)
    assert "acme-thing" in load_catalogue_facts(db, ["acme-thing"])


def test_search_filters_and_paginates(client: TestClient, db: Session) -> None:
    run_import(db, Fixed(thing()))

    def names(**params: Any) -> list[str]:
        return [i["slug"] for i in client.get(API, params=params).json()["items"]]

    assert "acme-thing" in names(q="acme")
    assert "acme-thing" in names(q="ac")
    assert "acme-thing" in names(manufacturer="acme-devices")
    assert "acme-thing" in names(interface="i2c", voltage=3.3)
    assert "acme-thing" not in names(interface="spi")
    assert "acme-thing" not in names(voltage=12)
    assert "acme-thing" in names(category="sensor-light")
    assert "acme-thing" in names(category="sensor")
    assert len(names(page_size=2)) == 2


def test_revision_spellings_find_the_same_board(client: TestClient) -> None:
    for q in ("Arduino Uno Rev3", "Arduino Uno R3", "uno rev3"):
        slugs = [i["slug"] for i in client.get(API, params={"q": q}).json()["items"]]
        assert "arduino-uno-r3" in slugs, q


def test_search_ignores_query_syntax(client: TestClient) -> None:
    assert client.get(API, params={"q": "a & | ! ( ) :*"}).status_code == 200


def test_facets_suggestions_and_tree(client: TestClient, db: Session) -> None:
    run_import(db, Fixed(thing()))
    facets = client.get(f"{API}/facets").json()
    assert {"value": "i2c", "label": "i2c"}.items() <= facets["interfaces"][0].items() or facets[
        "interfaces"
    ]
    assert any(m["value"] == "acme-devices" for m in facets["manufacturers"])
    assert client.get(f"{API}/suggest", params={"q": "acm"}).json()[0]["slug"] == "acme-thing"
    tree = client.get(f"{API}/category-tree").json()
    sensors = next(n for n in tree if n["slug"] == "sensor")
    assert any(c["slug"] == "sensor-light" and c["count"] == 1 for c in sensors["children"])


def test_details_stay_bounded(client: TestClient, db: Session) -> None:
    run_import(db, Fixed(thing()))
    default = {d["slug"] for d in client.get(f"{API}/details").json()}
    assert "acme-thing" not in default
    named = {
        d["slug"] for d in client.get(f"{API}/details", params={"include": "acme-thing"}).json()
    }
    assert "acme-thing" in named


def test_unknown_values_are_shown_as_unknown(client: TestClient, db: Session) -> None:
    run_import(db, Fixed(thing()))
    detail = client.get(f"{API}/acme-thing").json()
    assert detail["length_mm"] is None
    assert detail["pins"] == []
    assert detail["sources"][0]["license"] == "CC0-1.0"


def test_compatibility_explains_its_result(client: TestClient) -> None:
    body = {"board_slug": "esp32-devkitc-v4-wroom-32e", "parts": [{"slug": "hc-sr04"}]}
    result = client.post(f"{API}/compatibility", json=body).json()
    assert result["verdict"] == "warning"
    assert result["explanation"].startswith("Warning:")


def test_compatibility_requires_data_to_pass(client: TestClient, db: Session) -> None:
    run_import(db, Fixed(thing()))
    body = {"board_slug": "arduino-uno-r3", "parts": [{"slug": "acme-thing"}]}
    assert client.post(f"{API}/compatibility", json=body).json()["verdict"] != "compatible"


def test_tools_return_catalogue_facts(authed: TestClient, db: Session) -> None:
    run_import(db, Fixed(thing()))
    assert len(authed.get(f"{API}/tools").json()) == 13
    found = authed.post(f"{API}/tools/search_sensors", json={"query": "acme"}).json()
    assert found["items"][0]["slug"] == "acme-thing"
    pinout = authed.post(f"{API}/tools/get_board_pinout", json={"slug": "acme-thing"}).json()
    assert pinout["pins"] == "unknown"
    power = authed.post(
        f"{API}/tools/calculate_power_requirements",
        json={"parts": [{"slug": "acme-thing"}, {"slug": "hc-sr04"}]},
    ).json()
    assert power["parts_with_unknown_current"] == ["acme-thing"]
    assert authed.post(f"{API}/tools/nope", json={}).status_code == 404
    assert authed.post(f"{API}/tools/get_datasheet", json={"bad": 1}).status_code == 422


def test_the_model_only_sees_a_shortlist(db: Session) -> None:
    facts = load_catalogue_facts(db)
    parts = [p for p in facts.values() if p.category != "board"]
    shortlist = ai_tools.shortlist_parts(parts * 10, "a buzzer")
    assert len(shortlist) <= 12 * len({p.category for p in parts})


@pytest.fixture
def reviewer():
    settings = get_settings()
    original = settings.hardware_reviewers
    settings.hardware_reviewers = ["ada"]
    yield
    settings.hardware_reviewers = original


NEW = {
    "kind": "new_product",
    "title": "Acme Sensor",
    "details": "A sensor we use.",
    "source_url": "https://example.com/ds.pdf",
    "manufacturer": "Acme",
    "model": "S1",
    "category": "sensor",
}


def test_community_data_needs_review(authed: TestClient, db: Session, reviewer) -> None:
    created = authed.post(f"{API}/submissions", json=NEW).json()
    assert created["status"] == "pending"
    assert db.scalar(select(Component).where(Component.slug == "acme-s1")) is None
    queue = authed.get(f"{API}/submissions").json()
    assert queue["is_reviewer"] is True and len(queue["items"]) == 1
    done = authed.post(
        f"{API}/submissions/{created['id']}/review", json={"decision": "approved"}
    ).json()
    assert done["status"] == "approved"
    row = db.scalar(select(Component).where(Component.slug == "acme-s1"))
    assert (
        row is not None
        and row.verification_status == "community"
        and row.engineering_ready is False
    )


def test_only_reviewers_can_review(authed: TestClient) -> None:
    created = authed.post(f"{API}/submissions", json=NEW).json()
    response = authed.post(
        f"{API}/submissions/{created['id']}/review", json={"decision": "approved"}
    )
    assert response.status_code == 403


def test_a_submission_needs_a_real_source(authed: TestClient) -> None:
    assert (
        authed.post(f"{API}/submissions", json={**NEW, "source_url": "http://x.y"}).status_code
        == 422
    )
    assert (
        authed.post(f"{API}/submissions", json={**NEW, "kind": "missing_spec"}).status_code == 422
    )


def test_categories_expand_without_code(authed: TestClient, db: Session, reviewer) -> None:
    response = authed.post(
        f"{API}/category-tree", json={"slug": "sensor-radar", "name": "Radar", "parent": "sensor"}
    )
    assert response.status_code == 201
    assert (
        db.scalar(select(HardwareCategory).where(HardwareCategory.slug == "sensor-radar"))
        is not None
    )
    assert authed.post(f"{API}/manufacturers", json={"name": "Newco"}).status_code == 201


SYMBOL = """(kicad_symbol_lib
  (symbol "ABC123"
    (property "Datasheet" "https://www.ti.com/lit/abc123.pdf")
    (property "Description" "Digital I2C temperature sensor")
    (property "ki_keywords" "thermal")
    (symbol "ABC123_1_1"
      (pin power_in line (at 0 0 0) (length 2) (name "VDD" (effects)) (number "1" (effects)))
      (pin power_in line (at 0 2 0) (length 2) (name "GND" (effects)) (number "2" (effects)))
      (pin passive line (at 0 4 0) (length 2) (name "GND" (effects)) (number "3" (effects)))
      (pin bidirectional line (at 0 6 0) (length 2) (name "~" (effects)) (number "4" (effects)))
    )
  )
)"""
ALIAS = """(kicad_symbol_lib (symbol "ABC124" (extends "ABC123")
  (property "Description" "") (property "Datasheet" "http://example.com/a.pdf")))"""
FOOTPRINT = """(footprint "Board"
  (fp_line (start 0 0) (end 0 68.6) (stroke (width 0.1)) (layer "F.Fab") (uuid "a"))
  (fp_line (start 0 68.6) (end 53.4 68.6) (stroke (width 0.1)) (layer "F.Fab") (uuid "b"))
  (fp_line (start -9 -9) (end 99 99) (stroke (width 0.1)) (layer "F.CrtYd") (uuid "c"))
  (pad "" np_thru_hole circle (at 5 10 90) (size 3.2 3.2) (drill 3.2) (layers "*.Cu"))
  (pad "1" thru_hole rect (at 1 2 90) (size 1.6 1.6) (drill 1) (layers "*.Cu"))
)"""


def _kicad_archive(*files: tuple[str, str]) -> io.BytesIO:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
        for name, body in files:
            data = body.encode()
            info = tarfile.TarInfo(f"kicad-symbols-master/{name}")
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    buffer.seek(0)
    return buffer


def _symbols() -> KiCadSymbolImporter:
    return KiCadSymbolImporter(
        opener=lambda: _kicad_archive(
            ("Sensor_Temperature.kicad_symdir/ABC123.kicad_sym", SYMBOL),
            ("Sensor_Temperature.kicad_symdir/ABC124.kicad_sym", ALIAS),
            ("FPGA_Xilinx.kicad_symdir/XC.kicad_sym", SYMBOL.replace("ABC123", "XC")),
        ),
        min_free=0,
    )


def _remove_kicad(db: Session) -> None:
    for component in db.scalars(select(Component).where(Component.slug.like("kicad-%"))):
        db.delete(component)
    db.commit()


def test_kicad_symbols_import_real_pins_and_links(db: Session) -> None:
    products = list(_symbols().products())
    assert [p.model for p in products] == ["ABC123", "ABC124"]
    first, alias = products
    assert (first.manufacturer, first.category, first.subcategory) == (
        "Texas Instruments",
        "sensor",
        "sensor-temperature",
    )
    assert first.interfaces == ["i2c"]
    assert first.assets[0].kind == "datasheet"
    assert [p.name for p in first.pins] == ["VDD", "GND", "Pin 4"]
    assert "2, 3" in first.pins[1].function
    assert len(alias.pins) == 3
    assert alias.manufacturer == "Unspecified"
    assert alias.assets == []
    assert any(s.key == "src-datasheet-link" for s in alias.specs)
    first_run = run_import(db, _symbols())
    second_run = run_import(db, _symbols())
    try:
        assert (first_run.created, second_run.created, second_run.unchanged) == (2, 0, 2)
        row = db.scalar(select(Component).where(Component.slug == "kicad-abc123"))
        assert row is not None
        assert row.engineering_ready is False and row.asset_status == "not_available"
        assert row.mechanical is None and len(row.pins) == 3
    finally:
        _remove_kicad(db)


def test_a_full_disk_stops_the_import(db: Session) -> None:
    importer = KiCadSymbolImporter(opener=lambda: _kicad_archive(), min_free=2**62)
    with pytest.raises(RuntimeError, match="Free space"):
        importer.on_commit(db)


def test_footprint_geometry_is_normalised() -> None:
    shape = parse_footprint(FOOTPRINT)
    assert shape is not None
    assert (shape["length_mm"], shape["width_mm"]) == (68.6, 53.4)
    assert shape["holes"] == [{"x": 10.0, "y": 48.4, "diameter": 3.2}]
    assert shape["pads"] == [{"number": "1", "x": 2.0, "y": 52.4, "through": True}]


def test_connector_overhang_is_trimmed_only_at_a_real_edge() -> None:
    overhang = """(footprint "Board"
      (fp_line (start 0 0) (end 75 0) (stroke (width 0.1)) (layer "F.Fab") (uuid "a"))
      (fp_line (start 0 0) (end 0 53) (stroke (width 0.1)) (layer "F.Fab") (uuid "b"))
      (fp_line (start 68.6 10) (end 68.6 50) (stroke (width 0.1)) (layer "F.Fab") (uuid "c"))
      (fp_line (start 75 40) (end 75 50) (stroke (width 0.1)) (layer "F.Fab") (uuid "d"))
    )"""
    trimmed = parse_footprint(overhang, 68.6)
    assert trimmed is not None and trimmed["length_mm"] == 68.6
    untouched = parse_footprint(overhang, 60.0)
    assert untouched is not None and untouched["length_mm"] == 75.0


def test_board_shapes_are_verified_against_published_size(db: Session) -> None:
    uno = db.scalar(select(Component).where(Component.slug == "arduino-uno-r3"))
    nano = db.scalar(select(Component).where(Component.slug == "arduino-nano"))
    assert uno is not None and nano is not None
    uno.length_mm, uno.width_mm = Decimal("68.6"), Decimal("53.4")
    nano.length_mm, nano.width_mm = Decimal("99"), Decimal("18")
    db.commit()
    first = KiCadBoardShapes(fetch=lambda _: FOOTPRINT).run(db)
    second = KiCadBoardShapes(fetch=lambda _: FOOTPRINT).run(db)
    db.expire_all()
    assert (first.updated, second.unchanged) == (3, 3)
    assert uno.asset_status == "verified_recreated"
    assert nano.asset_status == "approximate"
    assert uno.mechanical is not None and len(uno.mechanical["holes"]) == 1


def test_a_recorded_board_shape_reaches_the_enclosure(db: Session) -> None:
    uno = db.scalar(select(Component).where(Component.slug == "arduino-uno-r3"))
    assert uno is not None
    uno.length_mm, uno.width_mm = Decimal("68.6"), Decimal("53.4")
    db.commit()
    KiCadBoardShapes(fetch=lambda _: FOOTPRINT).run(db)
    facts = load_catalogue_facts(db, ["arduino-uno-r3"])
    spec = with_default_enclosure(ProjectSpec.model_validate({"board": {"slug": "arduino-uno-r3"}}))
    layout = resolve_layout(spec.enclosure, spec, facts)
    placed = layout.placements[0]
    assert placed.dims_source == "recorded" and placed.mechanical is not None
    assert placed.mechanical.holes[0].diameter == 3.2
    uno.mechanical = {**(uno.mechanical or {}), "outline_matches_manufacturer_size": False}
    db.commit()
    facts = load_catalogue_facts(db, ["arduino-uno-r3"])
    assert resolve_layout(spec.enclosure, spec, facts).placements[0].mechanical is None


def test_every_listed_model_file_exists() -> None:
    public = Path(__file__).resolve().parents[2] / "frontend" / "angular-app" / "public"
    assert not [path for path in MODELS.values() if not (public / path).is_file()]


def test_a_recorded_model_file_reaches_the_enclosure(db: Session) -> None:
    uno = db.scalar(select(Component).where(Component.slug == "arduino-uno-r3"))
    assert uno is not None and uno.model_url == "models/hardware/arduino-uno-r3.glb"
    uno.length_mm, uno.width_mm = Decimal("68.6"), Decimal("53.4")
    db.commit()
    facts = load_catalogue_facts(db, ["arduino-uno-r3"])
    spec = with_default_enclosure(ProjectSpec.model_validate({"board": {"slug": "arduino-uno-r3"}}))
    assert resolve_layout(spec.enclosure, spec, facts).placements[0].model_url == uno.model_url
