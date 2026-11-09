"""Official Arduino products, from Arduino's own documentation repository (CC BY-SA 4.0).

No store pages are scraped. Product photos are not imported: their licence needs separate review.
"""

import re
import time
from collections.abc import Callable, Iterable
from datetime import date
from typing import Any

import httpx
import yaml

from app.hardware.ingestion.base_importer import (
    Importer,
    RawAsset,
    RawProduct,
    RawSoftware,
    RawSpec,
)
from app.hardware.services.specification_normalizer import (
    architecture_of,
    flatten,
    interfaces_in,
    parse_length_mm,
    parse_voltage,
    slugify_key,
)

API = "https://api.github.com/repos/arduino/docs-content/git/trees/main?recursive=1"
RAW = "https://raw.githubusercontent.com/arduino/docs-content/main/"
LICENSE = "CC-BY-SA-4.0"
USER_AGENT = "Ardiground-catalogue-importer"
_PAUSE_SECONDS = 0.1

# Products already in the catalogue with hand-checked pins. Imports add to them.
ALIASES = {
    "A000066": "arduino-uno-r3",
    "A000067": "arduino-mega-2560-r3",
    "A000005": "arduino-nano",
}
_FAMILY_CATEGORY = {
    "uno": "board-arduino-uno",
    "mega": "board-arduino-mega",
    "nano": "board-arduino-nano",
    "giga": "board-arduino-giga",
    "mkr": "board-arduino-mkr",
    "pro": "board-arduino-portenta",
    "portenta": "board-arduino-portenta",
    "nicla": "board-arduino-nicla",
    "opta": "board-arduino-opta",
}
_MODULINO = {
    "distance": ("sensor", "sensor-distance"),
    "thermo": ("sensor", "sensor-temperature"),
    "movement": ("sensor", "sensor-motion"),
    "latch-relay": ("actuator", "actuator-relay"),
    "relay": ("actuator", "actuator-relay"),
    "buzzer": ("actuator", "actuator-buzzer"),
    "pixels": ("actuator", "actuator-led"),
    "buttons": ("input", "input-button"),
    "knob": ("input", "input-encoder"),
    "joystick": ("input", None),
    "vibro": ("actuator", "actuator-vibration"),
    "light": ("sensor", "sensor-light"),
    "hall": ("sensor", "sensor-magnetometer"),
    "pressure": ("sensor", "sensor-pressure"),
    "airquality": ("sensor", "sensor-air-quality"),
}
_VOLTAGE_LABELS = ("i/o voltage", "operational voltage", "operating voltage", "circuit operating")
_GROUP_CATEGORY = {
    "shields": ("prototyping", "proto-shield"),
    "carriers": ("prototyping", "proto-carrier"),
    "accessories": ("prototyping", "proto-accessory"),
}

Fetch = Callable[[str], str]


def _category(family: str, group: str, folder: str) -> tuple[str, str | None]:
    if group == "modulino-nodes":
        name = folder.removeprefix("modulino-")
        return _MODULINO.get(name, ("input", None))
    if group == "kits" or family in ("kits", "edu"):
        return "kit", None
    if group in _GROUP_CATEGORY:
        return _GROUP_CATEGORY[group]
    if family == "accessories":
        return "prototyping", "proto-accessory"
    return "board", _FAMILY_CATEGORY.get(family, "board-other")


def _front_matter(text: str) -> dict[str, Any]:
    if not text.startswith("---"):
        return {}
    end = text.find("\n---", 3)
    if end < 0:
        return {}
    data = yaml.safe_load(text[3:end])
    return data if isinstance(data, dict) else {}


def parse_product(
    directory: str,
    tech_specs: str,
    product_md: str,
    files: set[str],
    source_url: str,
) -> RawProduct | None:
    """One product directory. Returns None if it has no SKU to identify it by."""
    document = yaml.safe_load(tech_specs)
    if not isinstance(document, dict):
        return None
    front = _front_matter(product_md)
    head = next((v for v in document.values() if isinstance(v, dict) and "SKU" in v), {})
    raw_sku = head.get("SKU") or front.get("sku")
    # Regional variants come as a mapping or a list; the first one identifies the product.
    if isinstance(raw_sku, dict):
        raw_sku = next(iter(raw_sku.values()), "")
    text = str(raw_sku[0] if isinstance(raw_sku, list) and raw_sku else raw_sku or "").strip()
    if not text:
        return None
    sku = re.split(r"[\s,;/(]", text, maxsplit=1)[0]
    parts = directory.split("/")
    family, group, folder = parts[2], parts[3], parts[-1]
    category, subcategory = _category(family, group, folder)
    pairs = list(flatten(document))
    name = str(head.get("Name") or front.get("title") or folder).strip()
    specs: list[RawSpec] = []
    low = high = None
    length = width = height = None
    for label, value in pairs:
        key = slugify_key(f"src {label}")
        spec = RawSpec(key=key, label=label, value=value)
        lowered = label.lower()
        voltage = parse_voltage(value) if "volt" in lowered else None
        if voltage:
            spec.low, spec.high, spec.unit = voltage[0], voltage[1], "V"
        if voltage and low is None and any(t in lowered for t in _VOLTAGE_LABELS):
            low, high = voltage
        if "dimensions" in lowered:
            size = parse_length_mm(value)
            if size is not None and lowered.endswith("length"):
                length = size
            elif size is not None and lowered.endswith("width"):
                width = size
            elif size is not None and (lowered.endswith("height") or lowered.endswith("depth")):
                height = size
        specs.append(spec)
    mcu = str(document.get("Microcontroller") or head.get("Microcontroller") or "")
    gpio = next(
        (int(v) for label, v in pairs if "digital i/o" in label.lower() and v.isdigit()), None
    )
    published = front.get("releaseDate")
    assets = _assets(directory, sku, files, folder)
    software = []
    if isinstance(front.get("core"), str):
        software.append(RawSoftware(kind="core", name=front["core"]))
    alias = ALIASES.get(sku)
    return RawProduct(
        external_key=f"arduino-docs:{folder}",
        slug=alias or f"arduino-{folder}"[:80],
        merge_into_slug=alias,
        manufacturer="Arduino",
        model=sku,
        revision="",
        name=name if name.lower().startswith("arduino") else f"Arduino {name}",
        description=str(front.get("title") or name),
        category=category,
        subcategory=subcategory,
        family=family.capitalize() if family != "mkr" else "MKR",
        verification_status="verified_manufacturer",
        source_key="arduino-docs",
        source_title=f"Arduino documentation: {name}",
        source_url=source_url,
        source_license=LICENSE,
        sku=sku,
        architecture=architecture_of(mcu),
        voltage_min=low,
        voltage_max=high,
        gpio_count=gpio,
        length_mm=length,
        width_mm=width,
        height_mm=height,
        published_on=published if isinstance(published, date) else None,
        specs=specs,
        interfaces=interfaces_in(pairs),
        assets=assets,
        software=software,
    )


def _assets(directory: str, sku: str, files: set[str], folder: str) -> list[RawAsset]:
    assets = [
        RawAsset(
            "documentation",
            "Arduino documentation",
            f"https://docs.arduino.cc/hardware/{folder}/",
            LICENSE,
        )
    ]
    known = {
        "datasheet": (
            f"{directory}/datasheet/datasheet.md",
            f"https://docs.arduino.cc/resources/datasheets/{sku}-datasheet.pdf",
            "Datasheet",
        ),
        "pinout": (
            f"{directory}/downloads/{sku}-full-pinout.pdf",
            f"https://docs.arduino.cc/resources/pinouts/{sku}-full-pinout.pdf",
            "Full pinout",
        ),
        "schematic": (
            f"{directory}/downloads/{sku}-schematics.pdf",
            f"https://docs.arduino.cc/resources/schematics/{sku}-schematics.pdf",
            "Schematics",
        ),
    }
    for kind, (path, url, title) in known.items():
        if path in files:
            assets.append(RawAsset(kind, title, url, LICENSE))
    cad = f"{directory}/downloads/{sku}-cad-files.zip"
    if cad in files:
        assets.append(RawAsset("cad", "CAD files", RAW + cad, LICENSE))
    return assets


class ArduinoDocsImporter(Importer):
    name = "arduino-docs"
    license = LICENSE

    def __init__(self, fetch: Fetch | None = None, pause: float = _PAUSE_SECONDS) -> None:
        self._client = (
            None if fetch else httpx.Client(timeout=30, headers={"User-Agent": USER_AGENT})
        )
        self._fetch = fetch or self._get
        self._pause = pause

    def _get(self, url: str) -> str:
        assert self._client is not None  # noqa: S101
        response = self._client.get(url)
        response.raise_for_status()
        return response.text

    def products(self) -> Iterable[RawProduct]:
        tree = yaml.safe_load(self._fetch(API))["tree"]
        files = {entry["path"] for entry in tree if entry["type"] == "blob"}
        for path in sorted(p for p in files if p.endswith("/tech-specs.yml")):
            directory = path.rsplit("/", 1)[0]
            if not directory.startswith("content/hardware/") or "/_" in directory:
                continue
            tech_specs = self._fetch(RAW + path)
            product_path = f"{directory}/product.md"
            product_md = self._fetch(RAW + product_path) if product_path in files else ""
            url = f"https://github.com/arduino/docs-content/blob/main/{path}"
            try:
                product = parse_product(directory, tech_specs, product_md, files, url)
            except yaml.YAMLError:
                continue
            if product is not None:
                yield product
            if self._pause:
                time.sleep(self._pause)
