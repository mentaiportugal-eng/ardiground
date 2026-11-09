"""Turns free-form spec text into numbers. Text that can't be read safely stays unset."""

import re
from collections.abc import Iterable, Mapping
from typing import Any

_NUMBER = r"(\d+(?:[.,]\d+)?)"
_RANGE = re.compile(rf"{_NUMBER}\s*(?:V|VDC|Vdc)?\s*(?:-|–|to)\s*{_NUMBER}\s*(?:V|VDC|Vdc)\b")
_SINGLE = re.compile(rf"{_NUMBER}\s*(?:V|VDC|Vdc)\b")
_MILLIMETRES = re.compile(rf"{_NUMBER}\s*mm\b", re.IGNORECASE)
_CENTIMETRES = re.compile(rf"{_NUMBER}\s*cm\b", re.IGNORECASE)
_INTERFACES = (
    ("i2c", re.compile(r"\bi[²2]c\b|\bqwiic\b|\bwire\b", re.IGNORECASE)),
    ("spi", re.compile(r"\bspi\b", re.IGNORECASE)),
    ("uart", re.compile(r"\buart\b|\bserial\b", re.IGNORECASE)),
    ("wifi", re.compile(r"\bwi-?fi\b", re.IGNORECASE)),
    ("ble", re.compile(r"\bble\b|bluetooth low energy", re.IGNORECASE)),
    ("bluetooth", re.compile(r"\bbluetooth\b", re.IGNORECASE)),
    ("can", re.compile(r"\bcan(?:\s*bus|\s*fd)?\b", re.IGNORECASE)),
    ("ethernet", re.compile(r"\bethernet\b", re.IGNORECASE)),
    ("lora", re.compile(r"\blora\b", re.IGNORECASE)),
    ("nfc", re.compile(r"\bnfc\b", re.IGNORECASE)),
    ("rs485", re.compile(r"\brs-?485\b", re.IGNORECASE)),
    ("usb", re.compile(r"\busb\b", re.IGNORECASE)),
)
_ARCHITECTURES = (
    ("AVR", re.compile(r"atmega|attiny|avr", re.IGNORECASE)),
    ("ESP32", re.compile(r"esp32", re.IGNORECASE)),
    ("ESP8266", re.compile(r"esp8266", re.IGNORECASE)),
    ("RP2040", re.compile(r"rp2040", re.IGNORECASE)),
    ("RP2350", re.compile(r"rp2350", re.IGNORECASE)),
    ("STM32", re.compile(r"stm32", re.IGNORECASE)),
    ("nRF52", re.compile(r"nrf52", re.IGNORECASE)),
    ("SAMD", re.compile(r"samd|sam d", re.IGNORECASE)),
    ("RA4M1", re.compile(r"ra4m1", re.IGNORECASE)),
)


def _number(text: str) -> float:
    return float(text.replace(",", "."))


def parse_voltage(text: str) -> tuple[float, float] | None:
    """Reads "3.3V", "7-12V" or "5 V". Lists of alternatives are left unparsed."""
    if len(_SINGLE.findall(text)) > 2:
        return None
    ranged = _RANGE.search(text)
    if ranged:
        low, high = _number(ranged.group(1)), _number(ranged.group(2))
        return (low, high) if low <= high else None
    single = _SINGLE.findall(text)
    if len(single) == 1:
        value = _number(single[0])
        return value, value
    return None


def parse_length_mm(text: str) -> float | None:
    found = _MILLIMETRES.findall(text)
    if len(found) == 1:
        return _number(found[0])
    centimetres = _CENTIMETRES.findall(text)
    if not found and len(centimetres) == 1:
        return _number(centimetres[0]) * 10
    return None


def slugify_key(text: str) -> str:
    return "-".join(re.findall(r"[a-z0-9]+", text.lower()))[:64]


def flatten(document: Mapping[str, Any], prefix: str = "") -> Iterable[tuple[str, str]]:
    """Nested spec blocks to ("Power / I/O Voltage", "5V") pairs, in document order."""
    for key, value in document.items():
        label = f"{prefix} / {key}" if prefix else str(key)
        if isinstance(value, Mapping):
            yield from flatten(value, label)
        elif isinstance(value, list):
            yield label, ", ".join(str(item) for item in value)
        elif value is not None:
            yield label, _text(value)


def _text(value: Any) -> str:
    if value is True:
        return "Yes"
    if value is False:
        return "No"
    return str(value).strip()


def interfaces_in(pairs: Iterable[tuple[str, str]]) -> list[str]:
    """Only claims an interface the source states and doesn't negate."""
    found: set[str] = set()
    for label, value in pairs:
        if value.strip().lower() in ("no", "none", "n/a", "-"):
            continue
        text = f"{label} {value}"
        found.update(name for name, pattern in _INTERFACES if pattern.search(text))
    return sorted(found)


def architecture_of(text: str) -> str | None:
    return next((name for name, pattern in _ARCHITECTURES if pattern.search(text)), None)
