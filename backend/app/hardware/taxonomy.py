"""Starting category tree. New categories and manufacturers are rows, added through the API."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import HardwareCategory, Manufacturer

# slug, name, children. Top-level entries also name the coarse category the validators use.
TREE: list[tuple[str, str, list[tuple[str, str]]]] = [
    (
        "board",
        "Development boards",
        [
            ("board-arduino-uno", "Arduino UNO"),
            ("board-arduino-mega", "Arduino Mega"),
            ("board-arduino-nano", "Arduino Nano"),
            ("board-arduino-giga", "Arduino GIGA"),
            ("board-arduino-mkr", "Arduino MKR"),
            ("board-arduino-portenta", "Arduino Portenta"),
            ("board-arduino-nicla", "Arduino Nicla"),
            ("board-arduino-opta", "Arduino Opta"),
            ("board-esp32", "ESP32"),
            ("board-esp8266", "ESP8266"),
            ("board-pico", "Raspberry Pi Pico"),
            ("board-stm32", "STM32"),
            ("board-teensy", "Teensy"),
            ("board-other", "Other microcontroller platforms"),
        ],
    ),
    ("microcontroller", "Microcontrollers", []),
    ("sbc", "Single-board computers", []),
    (
        "sensor",
        "Sensors",
        [
            ("sensor-temperature", "Temperature"),
            ("sensor-humidity", "Humidity"),
            ("sensor-pressure", "Pressure"),
            ("sensor-distance", "Distance"),
            ("sensor-ultrasonic", "Ultrasonic"),
            ("sensor-infrared", "Infrared"),
            ("sensor-motion", "Motion"),
            ("sensor-accelerometer", "Accelerometer"),
            ("sensor-gyroscope", "Gyroscope"),
            ("sensor-magnetometer", "Magnetometer"),
            ("sensor-light", "Light"),
            ("sensor-colour", "Colour"),
            ("sensor-gas", "Gas"),
            ("sensor-air-quality", "Air quality"),
            ("sensor-sound", "Sound"),
            ("sensor-vibration", "Vibration"),
            ("sensor-touch", "Touch"),
            ("sensor-proximity", "Proximity"),
            ("sensor-soil", "Soil moisture"),
            ("sensor-water", "Water level"),
            ("sensor-gps", "GPS"),
            ("sensor-environmental", "Environmental"),
            ("sensor-biometric", "Biometric"),
        ],
    ),
    (
        "display",
        "Displays",
        [
            ("display-oled", "OLED"),
            ("display-lcd", "LCD"),
            ("display-tft", "TFT"),
            ("display-epaper", "E-paper"),
            ("display-led-matrix", "LED matrix"),
            ("display-seven-segment", "Seven-segment"),
            ("display-touch", "Touchscreen"),
            ("display-rgb-matrix", "RGB matrix"),
            ("display-character", "Character displays"),
        ],
    ),
    (
        "actuator",
        "Actuators",
        [
            ("actuator-servo", "Servo motors"),
            ("actuator-dc-motor", "DC motors"),
            ("actuator-stepper", "Stepper motors"),
            ("actuator-linear", "Linear actuators"),
            ("actuator-solenoid", "Solenoids"),
            ("actuator-relay", "Relays"),
            ("actuator-pump", "Pumps"),
            ("actuator-fan", "Fans"),
            ("actuator-speaker", "Speakers"),
            ("actuator-buzzer", "Buzzers"),
            ("actuator-vibration", "Vibration motors"),
            ("actuator-led", "LEDs and indicators"),
        ],
    ),
    (
        "input",
        "Input components",
        [("input-button", "Buttons"), ("input-encoder", "Rotary encoders")],
    ),
    (
        "communication",
        "Communication",
        [
            ("comm-wifi", "Wi-Fi"),
            ("comm-bluetooth", "Bluetooth"),
            ("comm-ble", "BLE"),
            ("comm-nfc", "NFC"),
            ("comm-rfid", "RFID"),
            ("comm-gps", "GPS"),
            ("comm-gsm", "GSM"),
            ("comm-lte", "LTE"),
            ("comm-lora", "LoRa"),
            ("comm-zigbee", "Zigbee"),
            ("comm-can", "CAN bus"),
            ("comm-rs485", "RS485"),
            ("comm-ethernet", "Ethernet"),
            ("comm-usb", "USB"),
            ("comm-uart", "UART modules"),
        ],
    ),
    (
        "component",
        "Electronic components",
        [
            ("part-resistor", "Resistors"),
            ("part-capacitor", "Capacitors"),
            ("part-inductor", "Inductors"),
            ("part-diode", "Diodes"),
            ("part-led", "LEDs"),
            ("part-transistor", "Transistors"),
            ("part-mosfet", "MOSFETs"),
            ("part-ic", "Integrated circuits"),
            ("part-logic", "Logic gates"),
            ("part-opamp", "Operational amplifiers"),
            ("part-regulator", "Voltage regulators"),
            ("part-switch", "Switches"),
            ("part-fuse", "Fuses"),
            ("part-connector", "Connectors"),
        ],
    ),
    (
        "power",
        "Power management",
        [
            ("power-battery", "Batteries and charger modules"),
            ("power-supply", "Adjustable supplies"),
        ],
    ),
    ("motor_driver", "Motor drivers", []),
    (
        "prototyping",
        "Prototyping and accessories",
        [
            ("proto-breadboard", "Breadboards"),
            ("proto-jumper", "Jumper wires"),
            ("proto-pcb", "PCB boards"),
            ("proto-shield", "Shields"),
            ("proto-carrier", "Carriers and expansion boards"),
            ("proto-power-supply", "Power supplies"),
            ("proto-battery", "Batteries"),
            ("proto-cable", "USB cables"),
            ("proto-enclosure", "Enclosures"),
            ("proto-heatsink", "Heatsinks"),
            ("proto-accessory", "Other accessories"),
        ],
    ),
    ("kit", "Electronic kits", []),
    ("robotics", "Robotics components", []),
]

MANUFACTURERS = [
    ("Arduino", "https://www.arduino.cc"),
    ("Espressif", "https://www.espressif.com"),
    ("Raspberry Pi", "https://www.raspberrypi.com"),
    ("STMicroelectronics", "https://www.st.com"),
    ("Adafruit", "https://www.adafruit.com"),
    ("SparkFun", "https://www.sparkfun.com"),
    ("Seeed Studio", "https://www.seeedstudio.com"),
    ("PJRC", "https://www.pjrc.com"),
    ("Microchip", "https://www.microchip.com"),
    ("NXP", "https://www.nxp.com"),
    ("Nordic Semiconductor", "https://www.nordicsemi.com"),
    ("Texas Instruments", "https://www.ti.com"),
    ("DFRobot", "https://www.dfrobot.com"),
    ("Waveshare", "https://www.waveshare.com"),
    ("Pololu", "https://www.pololu.com"),
    ("Pimoroni", "https://shop.pimoroni.com"),
    ("Bosch Sensortec", "https://www.bosch-sensortec.com"),
    ("Analog Devices", "https://www.analog.com"),
]


def manufacturer_slug(name: str) -> str:
    cleaned = "".join(ch.lower() if ch.isalnum() else "-" for ch in name.strip())
    return "-".join(part for part in cleaned.split("-") if part)[:80] or "unknown"


def get_or_create_manufacturer(db: Session, name: str, website: str | None = None) -> Manufacturer:
    """New makers need no code change: an importer naming one registers it."""
    slug = manufacturer_slug(name)
    found = db.scalar(select(Manufacturer).where(Manufacturer.slug == slug))
    if found is None:
        found = Manufacturer(slug=slug, name=name.strip()[:120], website=website)
        db.add(found)
        db.flush()
    return found


def seed_taxonomy(db: Session) -> None:
    known = {c.slug: c for c in db.scalars(select(HardwareCategory))}
    for top_index, (slug, name, children) in enumerate(TREE):
        parent = known.get(slug)
        if parent is None:
            parent = HardwareCategory(slug=slug, name=name, parent_id=None, position=top_index)
            db.add(parent)
            db.flush()
            known[slug] = parent
        for index, (child_slug, child_name) in enumerate(children):
            if child_slug not in known:
                child = HardwareCategory(
                    slug=child_slug, name=child_name, parent_id=parent.id, position=index
                )
                db.add(child)
                known[child_slug] = child
    for name, website in MANUFACTURERS:
        get_or_create_manufacturer(db, name, website)
    db.flush()
