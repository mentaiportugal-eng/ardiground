"""Which Arduino libraries a set of includes needs, and which project parts justify them."""

import re
from collections.abc import Iterable, Sequence

from app.schemas.project_spec import LibraryDependency

# Header -> (library name, the catalogue parts it drives; empty means any project may use it).
_LIBRARIES: dict[str, tuple[str, frozenset[str]]] = {
    "Adafruit_GFX.h": ("Adafruit GFX Library", frozenset()),
    "Adafruit_BusIO_Register.h": ("Adafruit BusIO", frozenset()),
    "Adafruit_SSD1306.h": ("Adafruit SSD1306", frozenset({"adafruit-oled-128x64-326"})),
    "Adafruit_ST7735.h": ("Adafruit ST7735 and ST7789 Library", frozenset({"adafruit-tft-18-358"})),
    "DHT.h": ("DHT sensor library", frozenset({"aosong-am2302-dht22"})),
    "DHT_U.h": ("DHT sensor library", frozenset({"aosong-am2302-dht22"})),
    "TM1637Display.h": ("TM1637", frozenset({"seeed-grove-4-digit-display"})),
}
# Every library a compiler needs for the headers above, at an exact version: the libraries
# themselves plus what they depend on (seesaw and SD, for the ST7735 library). Each compiler
# installs exactly these, without pulling anything else, so a build is the same everywhere.
# The same list is in compiler/Dockerfile.vercel, desktop/src/compiler.js and
# scripts/setup_toolchain.py; tests/test_library_pins.py checks they agree.
PINNED_LIBRARIES: dict[str, str] = {
    "Adafruit BusIO": "1.17.4",
    "Adafruit GFX Library": "1.13.0",
    "Adafruit SSD1306": "2.5.17",
    "Adafruit ST7735 and ST7789 Library": "1.12.0",
    "Adafruit seesaw Library": "1.7.9",
    "SD": "1.3.0",
    "DHT sensor library": "1.4.7",
    "Adafruit Unified Sensor": "1.1.15",
    "TM1637": "1.2.0",
}
# Headers that ship with an Arduino core, by core family.
_CORE_HEADERS = {"Arduino.h", "Wire.h", "SPI.h", "EEPROM.h", "Stream.h"}
_ESP32_HEADERS = {
    "WiFi.h",
    "WiFiClient.h",
    "HTTPClient.h",
    "WiFiClientSecure.h",
    "Preferences.h",
    "esp_system.h",
}
_AVR_HEADERS = {"avr/pgmspace.h", "avr/interrupt.h", "avr/io.h", "util/delay.h"}
_REQUIRED_HEADER = {
    "adafruit-oled-128x64-326": "Adafruit_SSD1306.h",
    "adafruit-tft-18-358": "Adafruit_ST7735.h",
    "aosong-am2302-dht22": "DHT.h",
    "seeed-grove-4-digit-display": "TM1637Display.h",
}
_INCLUDE = re.compile(r'^\s*#\s*include\s*[<"]([^>"]+)[>"]', re.MULTILINE)


def library_for_part(slug: str) -> str | None:
    header = _REQUIRED_HEADER.get(slug)
    return _LIBRARIES[header][0] if header else None


def includes_of(sources: Iterable[str]) -> list[str]:
    found: list[str] = []
    for source in sources:
        found.extend(_INCLUDE.findall(source))
    return found


def resolve_libraries(headers: Iterable[str]) -> list[str]:
    names = {_LIBRARIES[h][0] for h in headers if h in _LIBRARIES}
    if "Adafruit_ST7735.h" in set(headers) or "Adafruit_SSD1306.h" in set(headers):
        names.update({"Adafruit GFX Library", "Adafruit BusIO"})
    return sorted(names)


def _squash(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.casefold())


def _from_added(header: str, added: Sequence[LibraryDependency]) -> bool:
    """Whether a header comes from a library the person added.

    The Library Manager lists most libraries' headers. For one that doesn't, a header named
    like the library (Servo.h for "Servo") counts as its own.
    """
    stem = _squash(header.rsplit("/", 1)[-1].rsplit(".", 1)[0])
    for lib in added:
        if header in lib.includes:
            return True
        if not lib.includes and stem and (stem in _squash(lib.name) or _squash(lib.name) in stem):
            return True
    return False


def check_includes(
    headers: Iterable[str],
    local_files: set[str],
    project_slugs: set[str],
    board_slug: str,
    added: Sequence[LibraryDependency] = (),
) -> list[tuple[str, str, str]]:
    """Returns (code, severity, message) findings."""
    findings: list[tuple[str, str, str]] = []
    wanted = set(headers)
    known = (
        _CORE_HEADERS | _AVR_HEADERS
        if "esp32" not in board_slug
        else _CORE_HEADERS | _ESP32_HEADERS
    )
    for header in sorted(wanted):
        if header in local_files or _from_added(header, added):
            continue
        if header in _LIBRARIES:
            parts = _LIBRARIES[header][1]
            if parts and not parts & project_slugs:
                findings.append(
                    (
                        "library_without_part",
                        "error",
                        f"{header} drives a part this project doesn't have.",
                    )
                )
        elif header not in known and not header.startswith(("avr/", "util/")):
            findings.append(
                (
                    "unknown_library",
                    "warning",
                    f"{header} isn't in a library this project has. "
                    "Add its library from Libraries in the Code tab.",
                )
            )
    for slug, header in _REQUIRED_HEADER.items():
        if slug in project_slugs and header not in wanted:
            findings.append(
                (
                    "part_without_library",
                    "warning",
                    f"This project has a part that normally uses {header}, but the code "
                    f"doesn't include it.",
                )
            )
    return findings
