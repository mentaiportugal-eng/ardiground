"""Machine-readable hardware facts and additional parts used by compatibility validation.

Every value is read from the source named by its key, as in seed.py. Do not add a value
without a source.
"""

from app.services.hardware.seed import Item, Spec, v
from app.services.hardware.seed_board_pins import BOARD_PIN_KINDS

ADAFRUIT_OLED = "adafruit-oled-128x64-326"
ADAFRUIT_TFT = "adafruit-tft-18-358"


def _yes(key: str, label: str, source: str, text: str = "Available") -> Spec:
    return Spec(key, label, text, source, "1", "1", None)


# Additional facts for parts defined in seed.py.
EXTRA_SPECS: dict[str, list[Spec]] = {
    "arduino-uno-r3": [
        v("rail_5v", "5 V rail", "datasheet", "5", None, "V", "+5V power rail"),
        v("rail_3v3", "3.3 V rail", "datasheet", "3.3", None, "V", "+3V3 power rail"),
        _yes("i2c", "I2C", "datasheet", "1x I2C"),
        _yes("spi", "SPI", "datasheet", "1x SPI"),
    ],
    "arduino-mega-2560-r3": [
        v("rail_5v", "5 V rail", "datasheet", "5", None, "V", "+5V power rail"),
        v("rail_3v3", "3.3 V rail", "datasheet", "3.3", None, "V", "+3V3 power rail"),
        _yes("i2c", "I2C", "datasheet", "SDA/SCL on D20/D21"),
        _yes("spi", "SPI", "datasheet", "Controller/peripheral SPI"),
    ],
    "arduino-nano": [
        v("rail_5v", "5 V rail", "datasheet", "5", None, "V", "5 V regulated"),
        v("rail_3v3", "3.3 V rail", "datasheet", "3.3", None, "V", "3.3 V regulated"),
        _yes("i2c", "I2C", "datasheet", "I2C (TWI)"),
        _yes("spi", "SPI", "datasheet", "Master/slave SPI"),
    ],
    "esp32-devkitc-v4-wroom-32e": [
        v("logic_voltage", "Logic level", "module", "3.3", None, "V", "3.3 V"),
        v(
            "gpio",
            "Bidirectional GPIO (module)",
            "module",
            "22",
            None,
            "pins",
            "22, plus 4 input-only",
        ),
        v("rail_5v", "5V header pin", "guide", "5", None, "V", "5V and GND header pins"),
        v("rail_3v3", "3V3 header pin", "guide", "3.3", None, "V", "3V3 and GND header pins"),
        _yes("wifi", "Wi-Fi", "module", "2.4 GHz Wi-Fi"),
        _yes("bluetooth", "Bluetooth", "module", "Bluetooth"),
        _yes("i2c", "I2C", "guide"),
        _yes("spi", "SPI", "guide"),
        _yes("adc", "ADC", "guide"),
        _yes("pwm_available", "PWM", "guide", "Available (channel count not stated)"),
    ],
    "raspberry-pi-pico": [
        v("rail_3v3", "3V3(OUT) pin", "docs", "3.3", None, "V", "3.3 V regulated output"),
        v("rail_5v", "VBUS pin", "docs", "5", None, "V", "5 V, from USB only"),
        v("i2c", "I2C", "datasheet", "1", "2", "buses", "2x I2C"),
        v("spi", "SPI", "datasheet", "1", "2", "buses", "2x SPI"),
        v("adc", "ADC-capable GPIO", "datasheet", "3", None, "pins", "3"),
    ],
}

ADDITIONAL_ITEMS: list[Item] = [
    Item(
        slug="seeed-grove-4-digit-display",
        category="display",
        manufacturer="Seeed Studio",
        model="Grove - 4-Digit Display",
        name="Grove 4-Digit Display (TM1637)",
        description="Four-digit red seven-segment LED display, driven by a TM1637 over two lines.",
        status="verified",
        notes=(
            "Seeed rates this module for 3.3 to 5.5 V, while the TM1637 chip datasheet lists "
            "5 V ±10%. Generic TM1637 modules are different products, so check their own pin "
            "labels and ratings. The two signal lines are not I2C."
        ),
        sources={
            "wiki": (
                "Grove - 4-Digit Display (Seeed Studio wiki)",
                "https://wiki.seeedstudio.com/Grove-4-Digit_Display/",
            ),
            "datasheet": (
                "TM1637 datasheet (Titan Micro, Seeed-hosted copy)",
                "https://files.seeedstudio.com/wiki/Grove-4-Digit_Display/res/TM1637_datasheet.pdf",
            ),
        },
        specs=[
            v("vcc", "Module supply", "wiki", "3.3", "5.5", "V", "3.3 to 5.5 V DC, 5 V typical"),
            v(
                "current",
                "Current (typical to maximum)",
                "wiki",
                "27",
                "80",
                "mA",
                "27 mA typical, 80 mA max",
            ),
            Spec("digits", "Digits", "4", "wiki"),
            Spec("colour", "Display colour", "Red", "wiki"),
            Spec("brightness", "Brightness", "8 adjustable levels", "wiki"),
            Spec("weight", "Net weight", "7 ±1 g", "wiki"),
            Spec("driver", "Driver chip", "TM1637", "wiki"),
            Spec("chip_vdd", "TM1637 logic supply", "5 V ±10%", "datasheet"),
        ],
        pins=[
            ("CLK", "Clock input", "datasheet"),
            ("DIO", "Serial data input and output", "datasheet"),
            ("VCC", "Module supply", "wiki"),
            ("GND", "Ground", "wiki"),
        ],
        dims=("42", "24", "14"),
    ),
    Item(
        slug=ADAFRUIT_OLED,
        category="display",
        manufacturer="Adafruit",
        model="326",
        name='Adafruit 0.96" 128x64 OLED (STEMMA QT)',
        description="Monochrome white OLED breakout on I2C, usable from 3 V or 5 V controllers.",
        status="partial",
        notes=(
            "The supply range is not given as a number: the product page calls the board 5 V-"
            "ready and says it connects directly to 3 V or 5 V controllers. This is a monochrome "
            "display. I2C is the factory configuration; SPI requires cutting jumpers."
        ),
        sources={
            "product": ("Adafruit product 326", "https://www.adafruit.com/product/326"),
            "guide": (
                "Adafruit OLED wiring guide",
                "https://learn.adafruit.com/monochrome-oled-breakouts/wiring-128x64-oleds",
            ),
        },
        specs=[
            Spec("resolution", "Resolution", "128 x 64, white", "product"),
            v("vcc", "Supply and logic", "product", "3", "5", "V", "3 V or 5 V controllers"),
            v("logic_levels", "Logic levels", "product", "3", "5", "V", "3 V or 5 V, no shifter"),
            v("current", "Typical current", "product", "20", None, "mA", "About 20 mA"),
            Spec("interfaces", "Interfaces", "I2C (default) or SPI", "product"),
            v("i2c_address", "I2C address", "product", "60", "61", None, "0x3C or 0x3D"),
            v("weight", "Weight", "product", "4.5", None, "g", "4.5 g"),
        ],
        pins=[
            ("Vin", "Power", "guide"),
            ("GND", "Ground", "guide"),
            ("Data", "I2C data (SDA)", "guide"),
            ("Clk", "I2C clock (SCL)", "guide"),
            ("RST", "Reset, optional", "guide"),
        ],
        dims=("29.2", "26.7", "6.2"),
    ),
    Item(
        slug=ADAFRUIT_TFT,
        category="display",
        manufacturer="Adafruit",
        model="358",
        name='Adafruit 1.8" colour TFT (ST7735R)',
        description="128 x 160 full-colour SPI display breakout with a built-in level shifter.",
        status="verified",
        notes="Header pin order is shown only in images. The microSD slot needs extra pins.",
        sources={
            "product": ("Adafruit product 358", "https://www.adafruit.com/product/358"),
            "guide": (
                "Adafruit 1.8 inch TFT pinouts",
                "https://learn.adafruit.com/1-8-tft-display/pinouts",
            ),
        },
        specs=[
            Spec("controller", "Controller", "ST7735R", "product"),
            Spec("resolution", "Resolution", "128 x 160, 18-bit colour", "product"),
            v("vcc", "Vcc", "guide", "3", "5", "V", "3 to 5 V DC"),
            v("logic_levels", "Logic levels", "product", "3.3", "5", "V", "3.3 V or 5 V"),
            v("current", "Current, full backlight", "product", "50", None, "mA", "About 50 mA"),
            Spec("interfaces", "Interface", "4 or 5 wire SPI", "product"),
        ],
        pins=[
            ("Vcc", "Power, 3 to 5 V DC", "guide"),
            ("GND", "Ground", "guide"),
            ("SCLK", "SPI clock", "guide"),
            ("MOSI", "SPI data to the display", "guide"),
            ("TFT_CS", "Display chip select", "guide"),
            ("D/C", "Data or command select", "guide"),
            ("RST", "Display reset", "guide"),
            ("Lite", "Backlight, connect to 3 to 5 V DC", "guide"),
            ("MISO", "SPI data from the SD card", "guide"),
            ("Card CS", "SD card chip select", "guide"),
        ],
        dims=("56", "34", "6.5"),
    ),
    Item(
        slug="omron-b3f-1000",
        category="input",
        manufacturer="Omron",
        model="B3F-1000",
        name="Omron B3F tactile push button",
        description="6 x 6 mm through-hole momentary push button, normally open.",
        status="verified",
        notes=(
            "Wire between a GPIO pin and ground with a pull-up enabled. The two pin names here "
            "describe that wiring. Bounce is up to 5 ms, so firmware should debounce."
        ),
        sources={
            "datasheet": (
                "Omron B3F datasheet",
                "https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf",
            )
        },
        specs=[
            v("rating_voltage", "Rated voltage", "datasheet", "3", "24", "V", "3 to 24 V DC"),
            Spec("rating_current", "Rated current", "1 to 50 mA, resistive", "datasheet"),
            Spec("contact", "Contact form", "SPST-NO", "datasheet"),
            Spec("bounce", "Bounce time", "5 ms max", "datasheet"),
            Spec("plunger", "Plunger height", "4.3 mm", "datasheet"),
        ],
        pins=[
            ("Signal", "Connect to a GPIO pin", "datasheet"),
            ("Common", "Connect to ground", "datasheet"),
        ],
        dims=("6", "6", None),
    ),
    Item(
        slug="tdk-ps1240-buzzer",
        category="actuator",
        manufacturer="TDK",
        model="PS1240",
        name="PS1240 piezo buzzer",
        description="Passive piezo buzzer driven by a square wave from a GPIO pin.",
        status="partial",
        notes=(
            "Current draw is not stated in the source used. Needs a square wave, so a steady "
            "DC level makes no sound. Figures come from the distributor's product page."
        ),
        sources={
            "product": ("Adafruit product 160 (PS1240)", "https://www.adafruit.com/product/160"),
        },
        specs=[
            v("rating_voltage", "Drive", "product", "3", "30", "V", "3 to 30 V p-p square wave"),
            Spec("frequency", "Useful range", "2 kHz to 10 kHz, loudest near 4 kHz", "product"),
            v("weight", "Weight", "product", "0.7", None, "g", "0.7 g"),
        ],
        pins=[
            ("Signal", "Square wave from a GPIO pin", "product"),
            ("Ground", "Connect to ground", "product"),
        ],
        dims=("11.9", "11.9", "6.53"),
    ),
    Item(
        slug="kingbright-wp7113srd-d",
        category="actuator",
        manufacturer="Kingbright",
        model="WP7113SRD-D",
        name="Kingbright 5 mm red LED",
        description="T-1 3/4 through-hole super bright red LED.",
        status="verified",
        notes="Always needs a series resistor. The catalogue does not list resistors yet.",
        sources={
            "datasheet": (
                "Kingbright WP7113SRD-D datasheet",
                "https://www.kingbrightusa.com/images/catalog/SPEC/WP7113SRD-D.pdf",
            )
        },
        specs=[
            v("forward_voltage", "Forward voltage", "datasheet", "1.85", "2.5", "V", "1.85 typ."),
            v("current", "Test current", "datasheet", "20", None, "mA", "20 mA"),
            v("forward_current_max", "DC forward max", "datasheet", "30", None, "mA", "30 mA"),
            Spec("reverse_voltage", "Reverse voltage", "5 V", "datasheet"),
            Spec("package", "Package", "T-1 3/4 (5 mm)", "datasheet"),
        ],
        pins=[
            ("Anode", "Connect through a resistor to a GPIO pin", "datasheet"),
            ("Cathode", "Connect to ground", "datasheet"),
        ],
    ),
]

# (slug, pin name) -> (electrical kind, optional)
PIN_KINDS: dict[tuple[str, str], tuple[str, bool]] = {
    ("seeed-grove-4-digit-display", "CLK"): ("digital", False),
    ("seeed-grove-4-digit-display", "DIO"): ("digital", False),
    ("seeed-grove-4-digit-display", "VCC"): ("power", False),
    ("seeed-grove-4-digit-display", "GND"): ("ground", False),
    ("aosong-am2302-dht22", "Red"): ("power", False),
    ("aosong-am2302-dht22", "Black"): ("ground", False),
    ("aosong-am2302-dht22", "Yellow"): ("digital", False),
    ("hc-sr04", "Vcc"): ("power", False),
    ("hc-sr04", "Trig"): ("digital", False),
    ("hc-sr04", "Echo"): ("digital", False),
    ("hc-sr04", "GND"): ("ground", False),
    (ADAFRUIT_OLED, "Vin"): ("power", False),
    (ADAFRUIT_OLED, "GND"): ("ground", False),
    (ADAFRUIT_OLED, "Data"): ("i2c_sda", False),
    (ADAFRUIT_OLED, "Clk"): ("i2c_scl", False),
    (ADAFRUIT_OLED, "RST"): ("digital", True),
    (ADAFRUIT_TFT, "Vcc"): ("power", False),
    (ADAFRUIT_TFT, "GND"): ("ground", False),
    (ADAFRUIT_TFT, "SCLK"): ("spi_sck", False),
    (ADAFRUIT_TFT, "MOSI"): ("spi_mosi", False),
    (ADAFRUIT_TFT, "TFT_CS"): ("digital", False),
    (ADAFRUIT_TFT, "D/C"): ("digital", False),
    (ADAFRUIT_TFT, "RST"): ("digital", False),
    (ADAFRUIT_TFT, "Lite"): ("power", True),
    (ADAFRUIT_TFT, "MISO"): ("spi_miso", True),
    (ADAFRUIT_TFT, "Card CS"): ("digital", True),
    ("omron-b3f-1000", "Signal"): ("digital", False),
    ("omron-b3f-1000", "Common"): ("ground", False),
    ("tdk-ps1240-buzzer", "Signal"): ("digital", False),
    ("tdk-ps1240-buzzer", "Ground"): ("ground", False),
    ("kingbright-wp7113srd-d", "Anode"): ("digital", False),
    ("kingbright-wp7113srd-d", "Cathode"): ("ground", False),
}

PIN_KINDS.update(BOARD_PIN_KINDS)

NOT_BUILDABLE = {"solomon-ssd1306"}

# slug -> (path under the web root, credit, licence, source page). Only images verified on
# Wikimedia Commons as showing this product, under a licence that permits reuse.
IMAGES: dict[str, tuple[str, str, str, str]] = {
    "arduino-uno-r3": (
        "images/hardware/arduino-uno-r3.jpg",
        "SparkFun Electronics",
        "CC BY 2.0",
        "https://commons.wikimedia.org/wiki/File:Arduino_Uno_-_R3.jpg",
    ),
    "raspberry-pi-pico": (
        "images/hardware/raspberry-pi-pico.jpg",
        "Phiarc",
        "CC BY-SA 4.0",
        "https://commons.wikimedia.org/wiki/File:Raspberry_Pi_Pico_oblique.jpg",
    ),
    "hc-sr04": (
        "images/hardware/hc-sr04.jpg",
        "SparkFun",
        "CC BY 2.0",
        "https://commons.wikimedia.org/wiki/File:SparkFun_HC-SR04_Ultrasonic-Sensor_13959-01a.jpg",
    ),
    "aosong-am2302-dht22": (
        "images/hardware/aosong-am2302-dht22.jpg",
        "Ubahnverleih",
        "CC0",
        "https://commons.wikimedia.org/wiki/File:DHT22-Temperatur-Sensor.jpg",
    ),
}

# slug -> GLB path under the web root. Sources and accuracy are in ardiground-assets/hardware/.
MODELS: dict[str, str] = {
    "arduino-uno-r3": "models/hardware/arduino-uno-r3.glb",
    "arduino-nano-esp32": "models/hardware/arduino-nano-esp32.glb",
    "arduino-nano-matter": "models/hardware/arduino-nano-matter.glb",
    "arduino-nano-33-ble": "models/hardware/arduino-nano-33-ble.glb",
    "arduino-nano-33-iot": "models/hardware/arduino-nano-33-iot.glb",
    "arduino-nano-every": "models/hardware/arduino-nano-every.glb",
    "arduino-nano-motor-carrier": "models/hardware/arduino-nano-motor-carrier.glb",
    "arduino-modulino-matrix": "models/hardware/arduino-modulino-matrix.glb",
    "arduino-modulino-hub": "models/hardware/arduino-modulino-hub.glb",
    "arduino-modulino-extender": "models/hardware/arduino-modulino-extender.glb",
    "arduino-modulino-latch": "models/hardware/arduino-modulino-latch.glb",
    "arduino-modulino-light": "models/hardware/arduino-modulino-light.glb",
    "arduino-modulino-joystick": "models/hardware/arduino-modulino-joystick.glb",
    "arduino-modulino-vibro": "models/hardware/arduino-modulino-vibro.glb",
    "arduino-modulino-buttons": "models/hardware/arduino-modulino-buttons.glb",
    "arduino-modulino-pixels": "models/hardware/arduino-modulino-pixels.glb",
    "arduino-modulino-buzzer": "models/hardware/arduino-modulino-buzzer.glb",
    "arduino-modulino-knob": "models/hardware/arduino-modulino-knob.glb",
}
