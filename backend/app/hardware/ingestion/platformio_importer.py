"""Board definitions from PlatformIO's platform repositories (Apache-2.0).

PlatformIO describes how to build for a board. It isn't the manufacturer, so these records are
marked incomplete: name, processor and memory are useful, but there are no pins or dimensions.
"""

import hashlib
import io
import json
import re
import tarfile
from collections.abc import Callable, Iterable
from pathlib import PurePosixPath
from typing import Any

import httpx

from app.hardware.ingestion.base_importer import (
    Importer,
    RawAsset,
    RawProduct,
    RawSoftware,
    RawSpec,
)
from app.hardware.services.specification_normalizer import architecture_of

LICENSE = "Apache-2.0"
USER_AGENT = "Ardiground-catalogue-importer"
_TARBALL = "https://codeload.github.com/platformio/platform-{name}/tar.gz/refs/heads/develop"
# platform, family label, category
PLATFORMS = [
    ("espressif32", "ESP32", "board-esp32"),
    ("espressif8266", "ESP8266", "board-esp8266"),
    ("raspberrypi", "Raspberry Pi Pico", "board-pico"),
    ("ststm32", "STM32", "board-stm32"),
    ("teensy", "Teensy", "board-teensy"),
    ("nordicnrf52", "nRF52", "board-other"),
    ("atmelavr", "AVR", "board-other"),
    ("atmelmegaavr", "megaAVR", "board-other"),
    ("atmelsam", "SAM", "board-other"),
    ("nxplpc", "NXP LPC", "board-other"),
    ("nxpimxrt", "NXP i.MX RT", "board-other"),
    ("microchippic32", "PIC32", "board-other"),
    ("titiva", "TI Tiva", "board-other"),
]
# Covered by the manufacturer's own data, or already hand-checked.
_SKIP_VENDORS = {"arduino"}
ALIASES = {("raspberrypi", "pico"): "raspberry-pi-pico"}
_VENDOR_NAMES = {
    "st": "STMicroelectronics",
    "ti": "Texas Instruments",
    "raspberrypi": "Raspberry Pi",
    "raspberry pi": "Raspberry Pi",
    "adafruit": "Adafruit",
    "sparkfun": "SparkFun",
    "seeedstudio": "Seeed Studio",
    "seeed studio": "Seeed Studio",
    "nordic": "Nordic Semiconductor",
    "pjrc": "PJRC",
    "espressif": "Espressif",
}
_INTERFACES = {"wifi": "wifi", "bluetooth": "bluetooth", "ethernet": "ethernet", "can": "can"}

Fetch = Callable[[str], bytes]


def _slug(vendor: str, board_id: str) -> str:
    text = "-".join(re.findall(r"[a-z0-9]+", f"{vendor} {board_id}".lower()))
    if len(text) <= 80:
        return text
    return f"{text[:71]}-{hashlib.sha256(text.encode()).hexdigest()[:8]}"


def _size(bytes_count: Any) -> str | None:
    if not isinstance(bytes_count, int) or bytes_count <= 0:
        return None
    if bytes_count >= 1024 * 1024:
        return f"{bytes_count / (1024 * 1024):g} MB"
    return f"{bytes_count / 1024:g} KB"


def _mhz(value: Any) -> float | None:
    text = str(value or "").rstrip("Ll")
    return int(text) / 1_000_000 if text.isdigit() else None


def parse_board(
    platform: str, family: str, category: str, board_id: str, data: dict[str, Any]
) -> RawProduct | None:
    vendor_raw = str(data.get("vendor") or "").strip()
    name = str(data.get("name") or "").strip()
    if not vendor_raw or not name or vendor_raw.lower() in _SKIP_VENDORS:
        return None
    vendor = _VENDOR_NAMES.get(vendor_raw.lower(), vendor_raw)
    build = data.get("build") or {}
    upload = data.get("upload") or {}
    mcu = str(build.get("mcu") or "").strip()
    specs: list[RawSpec] = []
    if mcu:
        specs.append(RawSpec("src-microcontroller", "Microcontroller", mcu.upper()))
    mhz = _mhz(build.get("f_cpu"))
    if mhz:
        specs.append(RawSpec("src-clock", "Clock", f"{mhz:g} MHz", mhz, mhz, "MHz"))
    flash = _size(upload.get("maximum_size"))
    if flash:
        specs.append(RawSpec("src-flash", "Program memory", flash))
    ram = _size(upload.get("maximum_ram_size"))
    if ram:
        specs.append(RawSpec("src-ram", "RAM", ram))
    url = f"https://github.com/platformio/platform-{platform}/blob/develop/boards/{board_id}.json"
    assets = [RawAsset("documentation", "PlatformIO board definition", url, LICENSE)]
    page = str(data.get("url") or "")
    if page.startswith("https://") and "wikipedia" not in page:
        assets.append(RawAsset("product_page", "Product page", page))
    software = [RawSoftware("framework", str(f)) for f in data.get("frameworks") or []]
    software.append(RawSoftware("platform", f"platformio:{platform}"))
    alias = ALIASES.get((platform, board_id))
    return RawProduct(
        external_key=f"platformio:{platform}:{board_id}",
        slug=alias or _slug(vendor, board_id),
        merge_into_slug=alias,
        manufacturer=vendor,
        model=board_id,
        revision=platform,
        name=name,
        description=f"{name}. PlatformIO build definition; pins and dimensions are not recorded.",
        category="board",
        subcategory=category,
        family=family,
        verification_status="incomplete",
        source_key="platformio",
        source_title=f"PlatformIO board definition: {board_id}",
        source_url=url,
        source_license=LICENSE,
        architecture=architecture_of(mcu) or family,
        specs=specs,
        interfaces=[_INTERFACES[c] for c in data.get("connectivity") or [] if c in _INTERFACES],
        assets=assets,
        software=software,
    )


class PlatformIOImporter(Importer):
    name = "platformio"
    license = LICENSE

    def __init__(
        self, fetch: Fetch | None = None, platforms: list[tuple[str, str, str]] | None = None
    ) -> None:
        self._fetch = fetch or self._get
        self._platforms = platforms or PLATFORMS

    @staticmethod
    def _get(url: str) -> bytes:
        response = httpx.get(
            url, timeout=120, follow_redirects=True, headers={"User-Agent": USER_AGENT}
        )
        response.raise_for_status()
        return response.content

    def products(self) -> Iterable[RawProduct]:
        for platform, family, category in self._platforms:
            archive = self._fetch(_TARBALL.format(name=platform))
            with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
                # Members are read as data only; nothing is extracted to disk.
                for member in tar:
                    path = PurePosixPath(member.name)
                    if (
                        not member.isfile()
                        or path.suffix != ".json"
                        or path.parent.name != "boards"
                    ):
                        continue
                    handle = tar.extractfile(member)
                    if handle is None:
                        continue
                    try:
                        data = json.loads(handle.read())
                    except ValueError:
                        continue
                    product = parse_board(platform, family, category, path.stem, data)
                    if product is not None:
                        yield product
