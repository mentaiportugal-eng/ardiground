"""Which Arduino libraries a set of includes needs, and which project parts justify them."""

import re
from collections.abc import Iterable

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
# Headers that ship with an Arduino core, by core family.
_CORE_HEADERS = {"Arduino.h", "Wire.h", "SPI.h", "EEPROM.h", "Stream.h"}
_ESP32_HEADERS = {"WiFi.h", "WiFiClient.h", "HTTPClient.h", "WiFiClientSecure.h", "Preferences.h"}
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


def check_includes(
    headers: Iterable[str],
    local_files: set[str],
    project_slugs: set[str],
    board_slug: str,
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
        if header in local_files:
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
                ("unknown_library", "warning", f"{header} isn't a library Ardiground knows.")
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
