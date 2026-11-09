"""Parts from KiCad's symbol library (CC BY-SA 4.0 with a design-use exception).

The library is community-maintained, not manufacturer data, so records are marked incomplete: the
name, pins and datasheet link are useful, but electrical limits and dimensions aren't recorded.
These are mostly chips, so nothing here can be wired in Ardiground without a board-level pinout.
"""

import hashlib
import io
import logging
import os
import re
import shutil
import tarfile
import tempfile
import urllib.parse
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import IO

import httpx
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.hardware.ingestion.base_importer import Importer, RawAsset, RawPin, RawProduct, RawSpec

logger = logging.getLogger(__name__)

LICENSE = "CC-BY-SA-4.0"
USER_AGENT = "Ardiground-catalogue-importer"
ARCHIVE = (
    "https://gitlab.com/kicad/libraries/kicad-symbols/-/archive/master/kicad-symbols-master.tar.gz"
)
BLOB = "https://gitlab.com/kicad/libraries/kicad-symbols/-/blob/master/"
# Stops an import from filling the disk. It can be run again once there is room.
MIN_FREE_BYTES = 180 * 1024 * 1024
MAX_PINS = 100
_NOT_NAMED = {"", "~"}

Open = Callable[[], IO[bytes]]

# KiCad library -> (coarse category, subcategory). Add a line to import another library.
LIBRARIES: dict[str, tuple[str, str | None]] = {
    "Sensor": ("sensor", None),
    "Sensor_Audio": ("sensor", "sensor-sound"),
    "Sensor_Current": ("sensor", None),
    "Sensor_Distance": ("sensor", "sensor-distance"),
    "Sensor_Energy": ("sensor", None),
    "Sensor_Gas": ("sensor", "sensor-gas"),
    "Sensor_Humidity": ("sensor", "sensor-humidity"),
    "Sensor_Magnetic": ("sensor", "sensor-magnetometer"),
    "Sensor_Motion": ("sensor", "sensor-motion"),
    "Sensor_Optical": ("sensor", "sensor-light"),
    "Sensor_Pressure": ("sensor", "sensor-pressure"),
    "Sensor_Proximity": ("sensor", "sensor-proximity"),
    "Sensor_Temperature": ("sensor", "sensor-temperature"),
    "Sensor_Touch": ("sensor", "sensor-touch"),
    "Sensor_Voltage": ("sensor", None),
    "Display_Character": ("display", "display-character"),
    "Display_Graphic": ("display", None),
    "Motor": ("actuator", None),
    "Relay": ("actuator", "actuator-relay"),
    "Relay_SolidState": ("actuator", "actuator-relay"),
    "Driver_Motor": ("motor_driver", None),
    "RF": ("communication", None),
    "RF_Bluetooth": ("communication", "comm-bluetooth"),
    "RF_GPS": ("communication", "comm-gps"),
    "RF_GSM": ("communication", "comm-gsm"),
    "RF_Module": ("communication", None),
    "RF_NFC": ("communication", "comm-nfc"),
    "RF_RFID": ("communication", "comm-rfid"),
    "RF_WiFi": ("communication", "comm-wifi"),
    "RF_ZigBee": ("communication", "comm-zigbee"),
    "Interface": ("communication", None),
    "Interface_CAN_LIN": ("communication", "comm-can"),
    "Interface_Ethernet": ("communication", "comm-ethernet"),
    "Interface_UART": ("communication", "comm-uart"),
    "Interface_USB": ("communication", "comm-usb"),
    "MCU_Espressif": ("microcontroller", None),
    "MCU_Microchip_ATmega": ("microcontroller", None),
    "MCU_Microchip_ATtiny": ("microcontroller", None),
    "MCU_Microchip_SAMD": ("microcontroller", None),
    "MCU_Nordic": ("microcontroller", None),
    "MCU_RaspberryPi": ("microcontroller", None),
    "MCU_ST_STM32F1": ("microcontroller", None),
    "MCU_ST_STM32F4": ("microcontroller", None),
    "Regulator_Controller": ("power", None),
    "Regulator_Linear": ("power", None),
    "Regulator_Switching": ("power", None),
    "Converter_ACDC": ("power", None),
    "Converter_DCDC": ("power", None),
    "Battery_Management": ("power", None),
    "Power_Management": ("power", None),
    "Power_Protection": ("power", None),
    "Power_Supervisor": ("power", None),
    "Amplifier_Operational": ("component", "part-opamp"),
    "Analog_ADC": ("component", "part-ic"),
    "Analog_DAC": ("component", "part-ic"),
    "Connector": ("component", "part-connector"),
    "Diode": ("component", "part-diode"),
    "Driver_FET": ("component", "part-ic"),
    "Driver_LED": ("component", "part-ic"),
    "LED": ("component", "part-led"),
    "Logic_LevelTranslator": ("component", "part-logic"),
    "Memory_EEPROM": ("component", "part-ic"),
    "Memory_Flash": ("component", "part-ic"),
    "Switch": ("component", "part-switch"),
    "Timer_RTC": ("component", "part-ic"),
    "Transistor_BJT": ("component", "part-transistor"),
    "Transistor_FET": ("component", "part-mosfet"),
}
_LIBRARY_MAKERS = {
    "MCU_Espressif": "Espressif",
    "MCU_Microchip_ATmega": "Microchip",
    "MCU_Microchip_ATtiny": "Microchip",
    "MCU_Microchip_SAMD": "Microchip",
    "MCU_Nordic": "Nordic Semiconductor",
    "MCU_RaspberryPi": "Raspberry Pi",
    "MCU_ST_STM32F1": "STMicroelectronics",
    "MCU_ST_STM32F4": "STMicroelectronics",
}
# A datasheet published on a manufacturer's own site names who makes the part.
_DATASHEET_HOSTS = {
    "ti.com": "Texas Instruments",
    "st.com": "STMicroelectronics",
    "analog.com": "Analog Devices",
    "maximintegrated.com": "Analog Devices",
    "linear.com": "Analog Devices",
    "microchip.com": "Microchip",
    "atmel.com": "Microchip",
    "nxp.com": "NXP",
    "onsemi.com": "onsemi",
    "fairchildsemi.com": "onsemi",
    "infineon.com": "Infineon",
    "irf.com": "Infineon",
    "bosch-sensortec.com": "Bosch Sensortec",
    "vishay.com": "Vishay",
    "diodes.com": "Diodes Incorporated",
    "rohm.com": "ROHM",
    "renesas.com": "Renesas",
    "espressif.com": "Espressif",
    "nordicsemi.com": "Nordic Semiconductor",
    "murata.com": "Murata",
    "tdk.com": "TDK",
    "omron.com": "Omron",
    "te.com": "TE Connectivity",
    "panasonic.com": "Panasonic",
    "u-blox.com": "u-blox",
    "melexis.com": "Melexis",
    "sensirion.com": "Sensirion",
    "ams.com": "ams OSRAM",
    "allegromicro.com": "Allegro MicroSystems",
    "silabs.com": "Silicon Labs",
}
UNSPECIFIED_MAKER = "Unspecified"
_DIRECTIONS = {
    "input": "input",
    "output": "output",
    "bidirectional": "bidirectional",
    "tri_state": "output",
    "open_collector": "output",
    "open_emitter": "output",
    "power_in": "power",
    "power_out": "power",
}
_INTERFACES = {
    "i2c": r"\bi2c\b",
    "spi": r"\bspi\b",
    "uart": r"\buart\b",
    "can": r"\bcan\b",
    "usb": r"\busb\b",
    "wifi": r"\bwi-?fi\b",
    "bluetooth": r"\bbluetooth\b",
    "ethernet": r"\bethernet\b",
}
_STRING = r'"((?:[^"\\]|\\.)*)"'
_NAME = re.compile(r"\(symbol " + _STRING)
_EXTENDS = re.compile(r"\(extends " + _STRING)
_PIN = re.compile(
    r"\(pin\s+(\w+)\s+\w+.*?\(name\s+" + _STRING + r".*?\(number\s+" + _STRING, re.DOTALL
)


@dataclass
class ParsedSymbol:
    name: str
    parent: str | None
    properties: dict[str, str]
    pins: list[tuple[str, str, str]]  # kind, name, number


def _property(source: str, name: str) -> str:
    match = re.search(r"\(property\s+" + f'"{name}"' + r"\s+" + _STRING, source)
    return match.group(1).strip() if match else ""


def parse_symbol(source: str) -> ParsedSymbol | None:
    name = _NAME.search(source)
    if name is None:
        return None
    parent = _EXTENDS.search(source)
    return ParsedSymbol(
        name=name.group(1),
        parent=parent.group(1) if parent else None,
        properties={
            key: _property(source, key)
            for key in ("Description", "Datasheet", "Footprint", "ki_keywords")
        },
        pins=[(m.group(1), m.group(2), m.group(3)) for m in _PIN.finditer(source)],
    )


def _pins(symbol_pins: list[tuple[str, str, str]]) -> list[RawPin]:
    """One row per pin name: a chip's several GND pins are one fact with several numbers."""
    grouped: dict[str, tuple[str, list[str]]] = {}
    for kind, name, number in symbol_pins:
        label = name if name not in _NOT_NAMED else f"Pin {number}"
        grouped.setdefault(label, (kind, []))[1].append(number)
    return [
        RawPin(
            name=label,
            function=f"Pin {', '.join(numbers)} ({kind.replace('_', ' ')})",
            direction=_DIRECTIONS.get(kind),
        )
        for label, (kind, numbers) in list(grouped.items())[:MAX_PINS]
    ]


def _maker(library: str, datasheet: str) -> str:
    if library in _LIBRARY_MAKERS:
        return _LIBRARY_MAKERS[library]
    host = (urllib.parse.urlparse(datasheet).hostname or "").lower()
    for domain, maker in _DATASHEET_HOSTS.items():
        if host == domain or host.endswith(f".{domain}"):
            return maker
    return UNSPECIFIED_MAKER


def _slug(name: str) -> str:
    body = "-".join(re.findall(r"[a-z0-9]+", name.lower()))
    text_slug = f"kicad-{body}"
    if len(text_slug) <= 80:
        return text_slug
    return f"{text_slug[:71]}-{hashlib.sha256(name.encode()).hexdigest()[:8]}"


def product_from_symbol(
    library: str, symbol: ParsedSymbol, parents: dict[str, ParsedSymbol]
) -> RawProduct | None:
    if symbol.name.startswith(("#", "~")):
        return None
    parent = parents.get(symbol.parent) if symbol.parent else None
    properties = dict(symbol.properties)
    if parent is not None:
        for key, value in parent.properties.items():
            properties[key] = properties[key] or value
    pins = symbol.pins or (parent.pins if parent is not None else [])
    if not pins:
        return None
    category, subcategory = LIBRARIES[library]
    description = properties["Description"] or symbol.name
    datasheet = properties["Datasheet"] if properties["Datasheet"] != "~" else ""
    file_name = urllib.parse.quote(f"{library}.kicad_symdir/{symbol.name}.kicad_sym")
    specs = [
        RawSpec("src-library", "KiCad library", library),
        RawSpec("src-pin-count", "Pin count", str(len(pins)), float(len(pins)), float(len(pins))),
    ]
    if properties["Footprint"]:
        specs.append(RawSpec("src-package", "Package", properties["Footprint"]))
    assets: list[RawAsset] = []
    if datasheet.startswith("https://"):
        assets.append(RawAsset("datasheet", "Datasheet", datasheet[:2048]))
    elif datasheet:
        specs.append(RawSpec("src-datasheet-link", "Datasheet link", datasheet))
    searchable = f"{description} {properties['ki_keywords']}".lower()
    return RawProduct(
        external_key=f"kicad:{library}:{symbol.name}",
        slug=_slug(symbol.name),
        manufacturer=_maker(library, datasheet),
        model=symbol.name,
        revision=library,
        name=symbol.name,
        description=description[:2000],
        category=category,
        subcategory=subcategory,
        family=None,
        verification_status="incomplete",
        source_key="kicad-symbols",
        source_title=f"KiCad symbol library: {library}/{symbol.name}",
        source_url=BLOB + file_name,
        source_license=LICENSE,
        specs=specs,
        interfaces=[k for k, pattern in _INTERFACES.items() if re.search(pattern, searchable)],
        assets=assets,
        pins=_pins(pins),
    )


def products_from_archive(archive: IO[bytes]) -> Iterator[RawProduct]:
    """Reads the archive as a stream: files are parsed in memory and nothing is extracted."""
    seen: set[str] = set()
    current: str | None = None
    symbols: list[ParsedSymbol] = []

    def flush() -> Iterator[RawProduct]:
        parents = {s.name: s for s in symbols}
        for symbol in symbols:
            if current is None or symbol.name in seen:
                continue
            product = product_from_symbol(current, symbol, parents)
            if product is not None:
                seen.add(symbol.name)
                yield product

    with tarfile.open(fileobj=archive, mode="r|gz") as tar:
        for member in tar:
            path = PurePosixPath(member.name)
            if not member.isfile() or path.suffix != ".kicad_sym":
                continue
            library = path.parent.name.removesuffix(".kicad_symdir")
            if library not in LIBRARIES:
                continue
            if library != current:
                yield from flush()
                current, symbols = library, []
            handle = tar.extractfile(member)
            if handle is None:
                continue
            parsed = parse_symbol(handle.read().decode("utf-8", "replace"))
            if parsed is not None:
                symbols.append(parsed)
    yield from flush()


class KiCadSymbolImporter(Importer):
    name = "kicad-symbols"
    license = LICENSE

    def __init__(self, opener: Open | None = None, min_free: int = MIN_FREE_BYTES) -> None:
        self._open = opener or self._download
        self._min_free = min_free
        # Keeps the write-ahead log from growing on small local disks. Needs database admin rights.
        self._checkpoint = os.environ.get("IMPORT_CHECKPOINT") == "1"

    @staticmethod
    def _download() -> IO[bytes]:
        response = httpx.get(
            ARCHIVE, timeout=300, follow_redirects=True, headers={"User-Agent": USER_AGENT}
        )
        response.raise_for_status()
        return io.BytesIO(response.content)

    def products(self) -> Iterable[RawProduct]:
        with self._open() as archive:
            yield from products_from_archive(archive)

    def on_commit(self, db: Session) -> None:
        if self._checkpoint:
            db.execute(text("CHECKPOINT"))
            db.commit()
        free = shutil.disk_usage(tempfile.gettempdir()).free
        if free < self._min_free:
            raise RuntimeError(f"Stopped with {free // (1024 * 1024)} MB free. Free space, re-run.")
