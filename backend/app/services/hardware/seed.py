"""Seed catalogue. Run with: python -m app.services.hardware.seed

Every value below was read on the verification date from the document named by its source key.
Values the sources only show in a drawing, or do not state, are deliberately absent. Do not
add a value without a source. Simulator support stays 'not_evaluated' until Phase 4 tests it.
"""

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.circuit.board_profiles import PROFILES, arduino_pin
from app.core.db import get_session_factory
from app.hardware.ingestion.base_importer import IMPORT_SOURCE_PREFIX
from app.hardware.taxonomy import get_or_create_manufacturer, seed_taxonomy
from app.models import (
    Component,
    ComponentInterface,
    ComponentPin,
    ComponentSource,
    ComponentSpecification,
    HardwareCategory,
)
from app.services.hardware.seed_board_pins import BOARD_PINS

VERIFIED_ON = date(2026, 11, 9)
CONTRIBUTOR = "ardiground-seed"
_STATUS = {"verified": "verified_datasheet", "partial": "incomplete"}
_SUBCATEGORY = {
    "arduino-uno-r3": ("board-arduino-uno", "UNO", "AVR"),
    "arduino-mega-2560-r3": ("board-arduino-mega", "Mega", "AVR"),
    "arduino-nano": ("board-arduino-nano", "Nano", "AVR"),
    "esp32-devkitc-v4-wroom-32e": ("board-esp32", "ESP32", "ESP32"),
    "raspberry-pi-pico": ("board-pico", "Raspberry Pi Pico", "RP2040"),
    "mauser-096-6784-nodemcu-v3": ("board-esp8266", "NodeMCU", "ESP8266"),
    "aosong-am2302-dht22": ("sensor-temperature", None, None),
    "hc-sr04": ("sensor-ultrasonic", None, None),
    "solomon-ssd1306": ("display-oled", None, None),
    "adafruit-oled-128x64-326": ("display-oled", None, None),
    "mauser-096-7806-oled-128x64": ("display-oled", None, None),
    "adafruit-tft-18-358": ("display-tft", None, None),
    "omron-b3f-1000": ("input-button", None, None),
    "hi-link-b0524s-1wr3": ("power", None, None),
    "omron-b3f-1025": ("input-button", None, None),
    "tdk-ps1240-buzzer": ("actuator-buzzer", None, None),
    "kingbright-wp7113srd-d": ("actuator-led", None, None),
    "mauser-017-0210-led-5mm-red": ("actuator-led", None, None),
    "seeed-grove-4-digit-display": ("display-seven-segment", None, None),
}
_INTERFACE_SPECS = {"wifi": "wifi", "bluetooth": "bluetooth", "i2c": "i2c", "spi": "spi"}


@dataclass(frozen=True)
class Spec:
    key: str
    label: str
    value: str
    source: str
    low: str | None = None
    high: str | None = None
    unit: str | None = None


@dataclass(frozen=True)
class Item:
    slug: str
    category: str
    manufacturer: str | None
    model: str
    name: str
    description: str
    status: str
    notes: str
    sources: dict[str, tuple[str, str]]
    specs: list[Spec]
    pins: list[tuple[str, str, str]] = field(default_factory=list)  # name, function, source
    dims: tuple[str | None, str | None, str | None] = (None, None, None)


def _adc(profile: object, name: str, kind: str) -> bool | None:
    if profile is None:
        return None
    allowed = getattr(profile, "analog")  # noqa: B009
    return name in allowed if allowed is not None else (kind == "analog" or None)


def v(
    key: str, label: str, source: str, low: str, high: str | None, unit: str | None, text: str
) -> Spec:
    """A numeric specification; `high` defaults to `low` for single values."""
    return Spec(key, label, text, source, low, high or low, unit)


CATALOGUE: list[Item] = [
    Item(
        slug="arduino-uno-r3",
        category="board",
        manufacturer="Arduino",
        model="A000066",
        name="Arduino UNO R3",
        description="ATmega328P development board with USB, power jack and ICSP header.",
        status="partial",
        notes=(
            "Board dimensions appear only in a drawing in the datasheet and are not recorded. "
            "Per-pin current limits are not stated in the board documents; check the ATmega328P "
            "datasheet before relying on them. The VIN figures are the datasheet's maximum input "
            "table, not a recommended supply range."
        ),
        sources={
            "datasheet": (
                "Arduino UNO R3 datasheet (A000066)",
                "https://docs.arduino.cc/resources/datasheets/A000066-datasheet.pdf",
            ),
            "docs": ("Arduino UNO R3 documentation", "https://docs.arduino.cc/hardware/uno-rev3/"),
        },
        specs=[
            Spec("mcu", "Microcontroller", "ATmega328P", "datasheet"),
            v("clock", "CPU clock", "datasheet", "16", None, "MHz", "Up to 16 MHz"),
            v("flash", "Flash", "datasheet", "32", None, "kB", "32 kB"),
            v("sram", "SRAM", "datasheet", "2", None, "kB", "2 kB"),
            v("eeprom", "EEPROM", "datasheet", "1", None, "kB", "1 kB"),
            v("logic_voltage", "Logic level (IOREF)", "datasheet", "5", None, "V", "5 V"),
            v("vin", "VIN input (max table)", "datasheet", "6", "20", "V", "6 to 20 V"),
            v("vusb_max", "USB input maximum", "datasheet", "5.5", None, "V", "5.5 V"),
            v("digital_io", "Digital I/O pins", "docs", "14", None, "pins", "14"),
            v("pwm", "PWM outputs", "docs", "6", None, "pins", "6"),
            v("analog_in", "Analog inputs", "docs", "6", None, "pins", "6"),
            Spec("interfaces", "Interfaces", "1x USART, 1x SPI, 1x I2C", "datasheet"),
        ],
    ),
    Item(
        slug="arduino-mega-2560-r3",
        category="board",
        manufacturer="Arduino",
        model="A000067",
        name="Arduino Mega 2560 Rev3",
        description="ATmega2560 board with 54 digital I/O pins and four hardware serial ports.",
        status="partial",
        notes=(
            "Board dimensions appear only in a drawing and are not recorded. Per-pin current "
            "limits are not stated in the board documents."
        ),
        sources={
            "datasheet": (
                "Arduino Mega 2560 Rev3 datasheet (A000067)",
                "https://docs.arduino.cc/resources/datasheets/A000067-datasheet.pdf",
            ),
            "docs": (
                "Arduino Mega 2560 Rev3 documentation",
                "https://docs.arduino.cc/hardware/mega-2560/",
            ),
        },
        specs=[
            Spec("mcu", "Microcontroller", "ATmega2560", "datasheet"),
            v("clock", "CPU clock", "datasheet", "16", None, "MHz", "16 MHz"),
            v("flash", "Flash", "datasheet", "256", None, "kB", "256 kB (8 kB bootloader)"),
            v("sram", "SRAM", "datasheet", "8", None, "kB", "8 kB"),
            v("eeprom", "EEPROM", "datasheet", "4", None, "kB", "4 kB"),
            v("logic_voltage", "Logic level (IOREF)", "datasheet", "5", None, "V", "5 V"),
            v("vin", "VIN / DC jack (recommended)", "datasheet", "7", "12", "V", "7 to 12 V"),
            v("vusb", "USB input", "datasheet", "4.8", "5.5", "V", "4.8 to 5.5 V"),
            v("digital_io", "Digital I/O pins", "datasheet", "54", None, "pins", "54"),
            v("pwm", "PWM outputs", "datasheet", "15", None, "pins", "15"),
            v("analog_in", "Analog inputs", "datasheet", "16", None, "pins", "16"),
            v("uarts", "Hardware UARTs", "datasheet", "4", None, "ports", "4"),
            v("temp", "Operating temperature", "datasheet", "-40", "85", "C", "-40 to 85 °C"),
        ],
    ),
    Item(
        slug="arduino-nano",
        category="board",
        manufacturer="Arduino",
        model="A000005",
        name="Arduino Nano",
        description="Breadboard-friendly ATmega328 board with a Mini-B USB connector.",
        status="partial",
        notes=(
            "Power consumption is 'TBC' in the datasheet. Height and per-pin current limits are "
            "not stated in the board documents."
        ),
        sources={
            "datasheet": (
                "Arduino Nano datasheet (A000005)",
                "https://docs.arduino.cc/resources/datasheets/A000005-datasheet.pdf",
            ),
            "docs": ("Arduino Nano documentation", "https://docs.arduino.cc/hardware/nano/"),
        },
        specs=[
            Spec("mcu", "Microcontroller", "ATmega328", "datasheet"),
            v("clock", "CPU clock", "datasheet", "16", None, "MHz", "16 MHz"),
            v("flash", "Flash", "datasheet", "32", None, "kB", "32 kB (2 kB bootloader)"),
            v("sram", "SRAM", "datasheet", "2", None, "kB", "2 kB"),
            v("eeprom", "EEPROM", "datasheet", "1", None, "kB", "1 kB"),
            v("logic_voltage", "UART TTL level", "datasheet", "5", None, "V", "5 V"),
            v("vin", "Unregulated external supply", "datasheet", "7", "15", "V", "7 to 15 V"),
            v("digital_io", "Digital pins", "datasheet", "20", None, "pins", "20"),
            v("analog_in", "Analog pins", "datasheet", "8", None, "pins", "8"),
            v("pwm", "PWM outputs", "datasheet", "6", None, "pins", "6"),
            Spec("interfaces", "Interfaces", "UART, I2C (TWI), SPI", "datasheet"),
            v("weight", "Weight", "docs", "7", None, "g", "7 g"),
        ],
        dims=("45", "18", None),
    ),
    Item(
        slug="esp32-devkitc-v4-wroom-32e",
        category="board",
        manufacturer="Espressif",
        model="ESP32-DevKitC-32E (V4)",
        name="ESP32-DevKitC V4 (WROOM-32E)",
        description="Wi-Fi and Bluetooth development board built on the ESP32-WROOM-32E module.",
        status="partial",
        notes=(
            "Electrical values are for the ESP32-WROOM-32E module, not the whole board. The "
            "board outline is only in a drawing and is not recorded; dimensions shown here are "
            "the module's. GPIO is 3.3 V logic; do not connect 5 V signals directly."
        ),
        sources={
            "module": (
                "ESP32-WROOM-32E datasheet v2.1",
                "https://www.espressif.com/sites/default/files/documentation/"
                "esp32-wroom-32e_esp32-wroom-32ue_datasheet_en.pdf",
            ),
            "guide": (
                "ESP32-DevKitC V4 user guide",
                "https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32/"
                "esp32-devkitc/user_guide.html",
            ),
        },
        specs=[
            Spec("module", "Module", "ESP32-WROOM-32E", "guide"),
            v("clock", "CPU clock", "module", "80", "240", "MHz", "80 to 240 MHz"),
            v("flash", "Flash (this variant)", "guide", "4", None, "MB", "4 MB"),
            v("sram", "SRAM", "module", "520", None, "KB", "520 KB"),
            v("rom", "ROM", "module", "448", None, "KB", "448 KB"),
            v("vdd", "Module supply (VDD33)", "module", "3.0", "3.6", "V", "3.0 to 3.6 V"),
            v("supply_current", "Supply current capability", "module", "0.5", None, "A", "≥ 0.5 A"),
            v("ioh", "GPIO source current (typ., max drive)", "module", "40", None, "mA", "40 mA"),
            v(
                "temp",
                "Operating ambient (85 °C version)",
                "module",
                "-40",
                "85",
                "C",
                "-40 to 85 °C",
            ),
            Spec("interfaces", "Programmable functions", "PWM, ADC, DAC, I2C, I2S, SPI", "guide"),
            Spec(
                "power_input",
                "Power options (use only one)",
                "Micro USB, 5V/GND header, or 3V3/GND header",
                "guide",
            ),
        ],
        dims=("25.5", "18.0", "3.1"),
    ),
    Item(
        slug="raspberry-pi-pico",
        category="board",
        manufacturer="Raspberry Pi",
        model="Pico (RP2040)",
        name="Raspberry Pi Pico",
        description="RP2040 microcontroller board with 26 GPIO in a 40-pin DIP format.",
        status="partial",
        notes=(
            "Pico-W and Pico 2 are different products and are not covered by this record. "
            "Per-pin current is configurable and is documented in the RP2040 datasheet, which "
            "has not yet been reviewed for this entry."
        ),
        sources={
            "datasheet": (
                "Raspberry Pi Pico datasheet",
                "https://pip.raspberrypi.com/documents/RP-008307-DS",
            ),
            "docs": (
                "Raspberry Pi Pico-series documentation",
                "https://www.raspberrypi.com/documentation/microcontrollers/pico-series.html",
            ),
        },
        specs=[
            Spec("mcu", "Microcontroller", "RP2040 (dual-core Cortex-M0+)", "datasheet"),
            v("clock", "CPU clock", "datasheet", "133", None, "MHz", "Up to 133 MHz"),
            v("flash", "Flash", "docs", "2", None, "MB", "2 MB"),
            v("sram", "SRAM", "datasheet", "264", None, "kB", "264 kB"),
            v("logic_voltage", "GPIO voltage", "datasheet", "3.3", None, "V", "3.3 V"),
            v("vsys", "VSYS input", "datasheet", "1.8", "5.5", "V", "1.8 to 5.5 V"),
            Spec("vbus", "VBUS input", "5 V ± 10%", "datasheet"),
            v("gpio", "GPIO pins", "datasheet", "26", None, "pins", "26 (3 ADC-capable)"),
            v("pwm", "PWM channels", "datasheet", "16", None, "channels", "16"),
            Spec("interfaces", "Interfaces", "2x UART, 2x I2C, 2x SPI, USB 1.1", "datasheet"),
            Spec("mounting", "Mounting holes", "4x 2.1 mm (± 0.05 mm)", "datasheet"),
        ],
        dims=("51", "21", "1"),
    ),
    Item(
        slug="aosong-am2302-dht22",
        category="sensor",
        manufacturer="Aosong",
        model="AM2302 (DHT22)",
        name="AM2302 / DHT22 temperature and humidity sensor",
        description="Digital temperature and humidity sensor with a single-wire data bus.",
        status="partial",
        notes=(
            "Pin mapping is for the wired AM2302 variant described in the datasheet; other "
            "modules vary. Dimensions are only in a drawing. Datasheet copy is hosted by Adafruit."
        ),
        sources={
            "datasheet": (
                "AM2302 datasheet (Adafruit-hosted copy)",
                "https://cdn-shop.adafruit.com/datasheets/"
                "Digital+humidity+and+temperature+sensor+AM2302.pdf",
            )
        },
        specs=[
            v("vcc", "Power supply", "datasheet", "3.3", "5.5", "V", "3.3 to 5.5 V DC"),
            Spec("output", "Output", "Digital, 1-wire bus", "datasheet"),
            v("humidity", "Humidity range", "datasheet", "0", "100", "%RH", "0 to 100 %RH"),
            v("temp", "Temperature range", "datasheet", "-40", "80", "C", "-40 to 80 °C"),
            Spec("hum_acc", "Humidity accuracy", "± 2 %RH (max ± 5 %RH)", "datasheet"),
            Spec("temp_acc", "Temperature accuracy", "± 0.5 °C", "datasheet"),
        ],
        pins=[
            ("Red", "Power supply", "datasheet"),
            ("Black", "Ground", "datasheet"),
            ("Yellow", "Data output", "datasheet"),
        ],
    ),
    Item(
        slug="hc-sr04",
        category="sensor",
        manufacturer=None,
        model="HC-SR04",
        name="HC-SR04 ultrasonic ranging module",
        description="Ultrasonic distance module with trigger and echo signals.",
        status="verified",
        notes=(
            "Generic part with many makers; the source is a module vendor's datasheet. It "
            "describes Echo only as a TTL-level output on a 5 V module, so confirm the signal "
            "level before connecting it to a 3.3 V board."
        ),
        sources={
            "datasheet": (
                "HC-SR04 datasheet (Elecfreaks, SparkFun-hosted copy)",
                "https://cdn.sparkfun.com/datasheets/Sensors/Proximity/HCSR04.pdf",
            )
        },
        specs=[
            v("vcc", "Working voltage", "datasheet", "5", None, "V", "5 V DC"),
            v("current", "Working current", "datasheet", "15", None, "mA", "15 mA"),
            v("range", "Measuring range", "datasheet", "2", "400", "cm", "2 cm to 4 m"),
            Spec("angle", "Measuring angle", "15 degrees", "datasheet"),
            Spec("trigger", "Trigger input", "10 µs TTL pulse", "datasheet"),
            Spec("cycle", "Suggested measurement cycle", "Over 60 ms", "datasheet"),
        ],
        pins=[
            ("Vcc", "5 V supply", "datasheet"),
            ("Trig", "Trigger pulse input", "datasheet"),
            ("Echo", "Echo pulse output", "datasheet"),
            ("GND", "0 V ground", "datasheet"),
        ],
        dims=("45", "20", "15"),
    ),
    Item(
        slug="solomon-ssd1306",
        category="display",
        manufacturer="Solomon Systech",
        model="SSD1306",
        name="SSD1306 OLED display controller",
        description="128 x 64 dot-matrix OLED driver with parallel, SPI and I2C interfaces.",
        status="partial",
        notes=(
            "This record is the controller IC. Breakout modules add their own regulators and "
            "headers, so module supply voltage and dimensions must come from the module's "
            "documentation."
        ),
        sources={
            "datasheet": (
                "SSD1306 datasheet (Adafruit-hosted copy)",
                "https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf",
            )
        },
        specs=[
            Spec("resolution", "Resolution", "128 x 64", "datasheet"),
            v("vdd", "Logic supply (VDD)", "datasheet", "1.65", "3.3", "V", "1.65 to 3.3 V"),
            Spec("interfaces", "Interfaces", "6800/8080 parallel, 3/4-wire SPI, I2C", "datasheet"),
            Spec("i2c_address", "I2C addresses", "0x3C or 0x3D (selected by SA0)", "datasheet"),
        ],
    ),
]


def seed_catalogue(session: Session) -> int:
    """Idempotent: seeded entries are replaced from this file, others are left alone."""
    # Imported here because seed_electrical builds on the types defined above.
    from app.services.hardware.seed_batteries import BATTERY_SUBCATEGORIES
    from app.services.hardware.seed_electrical import (
        ADDITIONAL_ITEMS,
        EXTRA_SPECS,
        ILLUSTRATION_NOTE,
        ILLUSTRATIONS,
        IMAGES,
        MODELS,
        NOT_BUILDABLE,
        PIN_KINDS,
    )
    from app.services.hardware.seed_motion import MOTION_SUBCATEGORIES
    from app.services.hardware.seed_passives import PASSIVE_SUBCATEGORIES

    items = [*CATALOGUE, *ADDITIONAL_ITEMS]
    seed_taxonomy(session)
    categories = {c.slug: c for c in session.scalars(select(HardwareCategory))}
    for item in items:
        component = session.scalar(select(Component).where(Component.slug == item.slug))
        if component is None:
            component = Component(slug=item.slug)
            session.add(component)
        component.category = item.category
        component.manufacturer = item.manufacturer
        component.model = item.model
        component.name = item.name
        component.description = item.description
        component.verification_status = _STATUS[item.status]
        subcategory, family, architecture = (
            _SUBCATEGORY[item.slug]
            if item.slug in _SUBCATEGORY
            else {**BATTERY_SUBCATEGORIES, **PASSIVE_SUBCATEGORIES, **MOTION_SUBCATEGORIES}[
                item.slug
            ]
        )
        component.category_id = categories[subcategory].id
        component.family = family
        component.architecture = architecture
        component.manufacturer_id = (
            get_or_create_manufacturer(session, item.manufacturer).id if item.manufacturer else None
        )
        component.verification_notes = item.notes
        component.last_verified_on = VERIFIED_ON
        component.contributor = CONTRIBUTOR
        component.simulation_support = "not_evaluated"
        component.buildable = item.slug not in NOT_BUILDABLE
        (
            component.image_url,
            component.image_credit,
            component.image_license,
            component.image_source_url,
        ) = IMAGES.get(item.slug, (None, None, None, None))
        # Without a verified photo, an original illustration if there is one, captioned as such.
        if component.image_url is None and item.slug in ILLUSTRATIONS:
            path, credit, source = ILLUSTRATIONS[item.slug]
            component.image_url, component.image_credit = path, credit
            component.image_license, component.image_source_url = ILLUSTRATION_NOTE, source
        component.model_url = MODELS.get(item.slug)
        # An importer may have supplied a size the seed doesn't record; keep it.
        for attribute, value in zip(("length_mm", "width_mm", "height_mm"), item.dims, strict=True):
            if value is not None:
                setattr(component, attribute, Decimal(value))
        # Children reference sources, so remove them before their sources. Imported data stays.
        component.specifications[:] = [
            s for s in component.specifications if s.source.key.startswith(IMPORT_SOURCE_PREFIX)
        ]
        component.pins.clear()
        session.flush()
        component.sources[:] = [
            s for s in component.sources if s.key.startswith(IMPORT_SOURCE_PREFIX)
        ]
        session.flush()

        sources = {
            key: ComponentSource(key=key, title=title, url=url)
            for key, (title, url) in item.sources.items()
        }
        component.sources.extend(sources.values())
        session.flush()
        component.specifications.extend(
            ComponentSpecification(
                position=index,
                key=spec.key,
                label=spec.label,
                value=spec.value,
                numeric_min=Decimal(spec.low) if spec.low is not None else None,
                numeric_max=Decimal(spec.high) if spec.high is not None else None,
                unit=spec.unit,
                source_id=sources[spec.source].id,
            )
            for index, spec in enumerate([*item.specs, *EXTRA_SPECS.get(item.slug, [])])
        )
        profile = PROFILES.get(item.slug)
        pin_rows = item.pins or [pin[:3] for pin in BOARD_PINS.get(item.slug, [])]
        for i, (name, fn, src) in enumerate(pin_rows):
            kind, optional = PIN_KINDS[(item.slug, name)]
            number = arduino_pin(item.slug, name) if profile else None
            component.pins.append(
                ComponentPin(
                    position=i,
                    name=name,
                    function=fn,
                    source_id=sources[src].id,
                    kind=kind,
                    optional=optional,
                    gpio=int(number) if number and number.isdigit() else None,
                    direction={
                        "input_only": "input",
                        "ground": "power",
                        "power_5v": "power",
                        "power_3v3": "power",
                        "power_in": "power",
                    }.get(kind),
                    adc=_adc(profile, name, kind),
                    pwm=name in profile.pwm if profile and profile.pwm is not None else None,
                    restrictions=(profile.avoid.get(name) if profile else None)
                    or ("Used for SPI flash." if kind == "flash_reserved" else None),
                )
            )
        spec_keys = {spec.key for spec in [*item.specs, *EXTRA_SPECS.get(item.slug, [])]}
        interfaces = {name for key, name in _INTERFACE_SPECS.items() if key in spec_keys}
        interfaces.update(
            prefix[:-1]
            for prefix in ("i2c_", "spi_")
            for (slug, _), (kind, _) in PIN_KINDS.items()
            if slug == item.slug and kind.startswith(prefix)
        )
        # Imports may have added interfaces the seed doesn't list.
        held = {i.interface for i in component.interfaces}
        component.interfaces.extend(
            ComponentInterface(interface=i) for i in sorted(interfaces - held)
        )
        component.interfaces_text = " ".join(sorted(interfaces | held))
        component.engineering_ready = bool(pin_rows) and component.buildable
        component.has_datasheet = "datasheet" in item.sources or component.has_datasheet
        component.has_cad = "cad" in item.sources or component.has_cad
        component.has_docs = True
        component.highlights = [f"{s.label}: {s.value}"[:80] for s in item.specs[:3]]
        gpio = next(
            (s.low for s in EXTRA_SPECS.get(item.slug, []) if s.key == "gpio"), None
        ) or next((s.low for s in item.specs if s.key in ("digital_io", "gpio")), None)
        component.gpio_count = int(float(gpio)) if gpio else component.gpio_count
        supply = next((s for s in item.specs if s.key == "vcc"), None) or next(
            (s for s in item.specs if s.key == "logic_voltage"), None
        )
        if supply is not None and supply.low is not None:
            component.operating_v_min = Decimal(supply.low)
            component.operating_v_max = Decimal(supply.high or supply.low)
        session.flush()
    # Imported products can have a model too, and the loop above only visits hand-checked ones.
    for slug, path in MODELS.items():
        component = session.scalar(select(Component).where(Component.slug == slug))
        if component is not None:
            component.model_url = path
    session.commit()
    return len(items)


if __name__ == "__main__":
    with get_session_factory()() as db:
        print(f"Seeded {seed_catalogue(db)} catalogue entries.")  # noqa: T201
