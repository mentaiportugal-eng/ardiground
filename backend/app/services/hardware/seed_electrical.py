"""Machine-readable hardware facts and additional parts used by compatibility validation.

Every value is read from the source named by its key, as in seed.py. Do not add a value
without a source.
"""

from app.services.hardware.seed import Item, Spec, v
from app.services.hardware.seed_batteries import BATTERY_ITEMS, BATTERY_PIN_KINDS
from app.services.hardware.seed_board_pins import BOARD_PIN_KINDS
from app.services.hardware.seed_motion import MOTION_ITEMS, MOTION_PIN_KINDS
from app.services.hardware.seed_passives import PASSIVE_ITEMS, PASSIVE_PIN_KINDS

ADAFRUIT_OLED = "adafruit-oled-128x64-326"
ADAFRUIT_TFT = "adafruit-tft-18-358"
MAUSER_NODEMCU_V3 = "mauser-096-6784-nodemcu-v3"
MAUSER_LED_RED = "mauser-017-0210-led-5mm-red"
HI_LINK_B0524S = "hi-link-b0524s-1wr3"
OMRON_B3F_1025 = "omron-b3f-1025"
MAUSER_OLED = "mauser-096-7806-oled-128x64"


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
        slug=MAUSER_NODEMCU_V3,
        category="board",
        manufacturer=None,
        model="096-6784",
        name="NodeMCU V3 ESP8266 board (ESP-12E, CH340), Mauser 096-6784",
        description="Wi-Fi board with an ESP-12E module, CH340 USB serial and 3.3 V logic.",
        status="partial",
        notes=(
            "Sold by Mauser as a NodeMCU V3; the board is printed LoLin, and no maker publishes "
            "a datasheet for it. Pin labels are read from the seller's photo, their GPIO numbers "
            "come from the ESP8266 Arduino core, and the chip's limits from Espressif. The "
            "board's size, its VIN range and what the VU pin carries aren't documented. Logic is "
            "3.3 V: a 5 V signal can damage a pin. D3, D4 and D8 set the boot mode at reset. "
            "Compiling for ESP8266 isn't set up in Ardiground yet; the Playground runs the "
            "sketch's Arduino calls."
        ),
        sources={
            "product": (
                "Mauser product page 096-6784",
                "https://mauser.pt/096-6784/placa-de-desenvolvimento-wifi-esp8266-esp12e-ch340-"
                "nodemcu-v3-lua",
            ),
            "core": (
                "ESP8266 Arduino core 3.1.2, NodeMCU variant (pins_arduino.h)",
                "https://github.com/esp8266/Arduino/blob/3.1.2/variants/nodemcu/pins_arduino.h",
            ),
            "datasheet": (
                "Espressif ESP8266EX datasheet (version 7.1)",
                "https://www.espressif.com/sites/default/files/documentation/0a-esp8266ex_datasheet_en.pdf",
            ),
        },
        specs=[
            Spec("mcu", "Microcontroller", "ESP8266EX on an ESP-12E module", "product"),
            v(
                "logic_voltage",
                "Logic level",
                "datasheet",
                "3.3",
                None,
                "V",
                "3.3 V; inputs up to 3.6 V, not 5 V tolerant",
            ),
            v("ioh", "Current per GPIO", "datasheet", "12", None, "mA", "12 mA max"),
            v("clock", "CPU clock", "datasheet", "80", "160", "MHz", "Up to 160 MHz"),
            Spec("wifi", "Wi-Fi", "802.11 b/g/n, 2.4 GHz", "datasheet"),
            Spec("adc", "Analog input", "A0, one 10-bit channel", "datasheet"),
            Spec("i2c", "I2C", "D2 (SDA) and D1 (SCL) by default", "core"),
            Spec("spi", "SPI", "D5 SCK, D6 MISO, D7 MOSI, D8 SS", "core"),
            Spec("usb", "USB serial", "CH340", "product"),
            Spec("led", "Built-in LED", "D4 (GPIO2)", "core"),
            v("rail_3v3", "3.3 V rail", "product", "3.3", None, "V", "3V pins"),
            v("gpio", "GPIO on the header", "core", "11", None, "pins", "11 (D0 to D8, RX, TX)"),
        ],
        dims=(None, None, None),
    ),
    Item(
        slug=MAUSER_LED_RED,
        category="actuator",
        manufacturer=None,
        model="017-0210",
        name="5 mm red LED (Mauser 017-0210)",
        description="Through-hole 5 mm red LED with a tinted, diffused lens.",
        status="partial",
        notes=(
            "Sold by Mauser under reference 017-0210; the maker isn't named and there is no "
            "datasheet. The page lists '1.8÷2.4V, 20mA, 20mcd, 30°' without saying what each "
            "is; they are read here by their units as forward voltage, current, brightness and "
            "viewing angle. The maximum current and reverse voltage aren't stated, so stay at "
            "or below 20 mA and use a series resistor. The longer lead is normally the anode, "
            "and the flat on the rim marks the cathode; check yours before soldering. For a "
            "verified 5 mm red LED, use the Kingbright WP7113SRD-D."
        ),
        sources={
            "product": (
                "Mauser product page 017-0210",
                "https://mauser.pt/017-0210/led-5mm-vermelho",
            ),
        },
        specs=[
            v("forward_voltage", "Forward voltage", "product", "1.8", "2.4", "V", "1.8 to 2.4 V"),
            v("current", "Current", "product", "20", None, "mA", "20 mA"),
            v("intensity", "Brightness", "product", "20", None, "mcd", "20 mcd"),
            v("viewing_angle", "Viewing angle", "product", "30", None, "°", "30°"),
            Spec("colour", "Colour", "Red", "product"),
            Spec("package", "Package", "5 mm, through-hole", "product"),
        ],
        pins=[
            ("Anode", "Connect through a resistor to a GPIO pin", "product"),
            ("Cathode", "Connect to ground", "product"),
        ],
        dims=("5", "5", None),
    ),
    Item(
        slug=HI_LINK_B0524S,
        category="power",
        manufacturer="Hi-Link",
        model="B0524S-1WR3",
        name="Hi-Link B0524S-1WR3 isolated DC-DC converter (5 V to 24 V, 1 W)",
        description="1 W isolated, unregulated converter in a 4-pin SIP: 5 V in, 24 V out, 42 mA.",
        status="verified",
        notes=(
            "The output is isolated from the input (1500 V DC) and not regulated: keep the load "
            "between 10% and 100% (4 to 42 mA), or the output voltage rises; add a resistor as a "
            "dummy load if needed. Never wire +Vo or -Vo to an Arduino pin: +Vo is 24 V. The "
            "output has no overload protection. Hi-Link's datasheet covers the whole B_S-1WR3 "
            "series; its package drawing carries another maker's name, and it says the label on "
            "the module takes precedence over the pin table if they differ."
        ),
        sources={
            "datasheet": (
                "Hi-Link HLK-B_S-1WR3 series datasheet (version 2021-4)",
                "https://drive.google.com/file/d/1TDz3Yb5dafMcSw0VfRpwqv0OWeLLOl9f/view",
            ),
            "maker": (
                "Hi-Link 1 W DC-DC product page (B0505S-1WR3 series)",
                "https://www.hlktech.net/index.php?id=140",
            ),
            "product": (
                "Mauser product page 035-4801",
                "https://mauser.pt/035-4801/hi-link-b0524s-1wr3-conversor-dc-dc-galvanicamente-"
                "isolado-5vdc-24vdc-42ma-1w-saida-nao-regulada",
            ),
        },
        specs=[
            v("vcc", "Input voltage", "datasheet", "4.5", "5.5", "V", "5 V nominal (4.5 to 5.5 V)"),
            v("vout", "Output voltage", "datasheet", "24", None, "V", "24 V, unregulated"),
            v("iout", "Output current", "datasheet", "4", "42", "mA", "4 to 42 mA (10% minimum)"),
            v("power", "Output power", "datasheet", "1", None, "W", "1 W"),
            v(
                "current",
                "Input current at full load",
                "datasheet",
                "241",
                None,
                "mA",
                "241 mA typical (5 mA with no load)",
            ),
            Spec("efficiency", "Efficiency at full load", "81% min, 85% typical", "datasheet"),
            Spec("ripple", "Ripple and noise", "50 mVp-p typical, 100 mVp-p max", "datasheet"),
            Spec(
                "load_regulation",
                "Load regulation (10 to 100% load)",
                "5% typical, 10% max",
                "datasheet",
            ),
            Spec("accuracy", "Output voltage accuracy", "±15% max", "datasheet"),
            v(
                "isolation",
                "Isolation voltage",
                "datasheet",
                "1500",
                None,
                "V",
                "1500 V DC for 1 minute",
            ),
            Spec(
                "isolation_resistance",
                "Isolation resistance",
                "1000 MΩ min at 500 V DC",
                "datasheet",
            ),
            Spec("isolation_capacitance", "Isolation capacitance", "20 pF typical", "datasheet"),
            v("cap_load", "Maximum capacitive load", "datasheet", "220", None, "uF", "220 µF"),
            Spec("switching", "Switching frequency", "100 kHz typical", "datasheet"),
            Spec(
                "short_circuit",
                "Output short circuit",
                "1 s max (the first page says continuous)",
                "datasheet",
            ),
            v("temp", "Operating temperature", "datasheet", "-40", "85", "C", "-40 to 85 °C"),
            Spec("mtbf", "MTBF", "3.5 million hours (MIL-HDBK-217F, 25 °C)", "datasheet"),
            Spec("package", "Package", "4-pin SIP, 2.54 mm pitch", "datasheet"),
            Spec("case", "Case", "Black flame-retardant plastic, UL94 V-0", "datasheet"),
        ],
        pins=[
            ("GND", "Input ground", "datasheet"),
            ("+Vin", "Input, 5 V", "datasheet"),
            ("-Vo", "Output ground, isolated from the input", "datasheet"),
            ("+Vo", "Output, 24 V", "datasheet"),
        ],
        dims=("11.5", "6", "10"),
    ),
    Item(
        slug=OMRON_B3F_1025,
        category="input",
        manufacturer="Omron",
        model="B3F-1025",
        name="Omron B3F-1025 tactile switch (5 mm, 2.55 N)",
        description="6 x 6 mm through-hole switch, 5 mm tall, pink plunger, normally open.",
        status="verified",
        notes=(
            "Wire between a GPIO pin and ground with a pull-up enabled. The two pin names here "
            "describe that wiring; the switch has four legs, joined in two pairs. Bounce is up to "
            "5 ms, so firmware should debounce. The firmer 2.55 N action and taller plunger are "
            "what set it apart from the B3F-1000."
        ),
        sources={
            "datasheet": (
                "Omron B3F datasheet",
                "https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf",
            ),
            "product": (
                "Mauser product page 010-0373",
                "https://mauser.pt/010-0373/omron-b3f-1025-botao-miniatura-6x6x5mm-spst-no-24vdc-50ma",
            ),
        },
        specs=[
            v("rating_voltage", "Rated voltage", "datasheet", "3", "24", "V", "3 to 24 V DC"),
            Spec("rating_current", "Rated current", "1 to 50 mA, resistive", "datasheet"),
            Spec("contact", "Contact form", "SPST-NO", "datasheet"),
            Spec("bounce", "Bounce time", "5 ms max", "datasheet"),
            v("force", "Operating force", "datasheet", "2.55", None, "N", "2.55 N (260 gf)"),
            v("plunger", "Height above the board", "datasheet", "5", None, "mm", "5 ± 0.2 mm"),
            Spec("plunger_colour", "Plunger colour", "Pink", "datasheet"),
            v(
                "durability",
                "Durability",
                "datasheet",
                "100000",
                None,
                "operations",
                "100,000 operations min",
            ),
            v("temp", "Operating temperature", "datasheet", "-25", "70", "C", "-25 to 70 °C"),
            Spec("mounting", "Mounting", "Through-hole, 4 legs, 6.5 x 4.5 mm holes", "datasheet"),
        ],
        pins=[
            ("Signal", "Connect to a GPIO pin", "datasheet"),
            ("Common", "Connect to ground", "datasheet"),
        ],
        dims=("6", "6", "5"),
    ),
    Item(
        slug=MAUSER_OLED,
        category="display",
        manufacturer=None,
        model="096-7806",
        name='0.96" 128x64 I2C OLED (Mauser 096-7806)',
        description="Blue and yellow 0.96-inch OLED module with a four-pin I2C header.",
        status="partial",
        notes=(
            "Sold by Mauser under reference 096-7806; the maker isn't named. The seller's page "
            "gives the operating supply as 3 V, yet its own wiring diagram powers the module from "
            "an Arduino Uno's 5 V pin, so the supply range is left unconfirmed. The page also "
            "gives two sizes, 25 x 26 mm and 27 x 27 mm; the first, from the specification "
            "table, is used. The controller chip and I2C address aren't stated. Pin order is "
            "read from the board's printed labels in the seller's photo and wiring diagram."
        ),
        sources={
            "product": (
                "Mauser product page 096-7806",
                "https://mauser.pt/096-7806/ecra-oled-de-0-96-128x64px-com-i2c-compativel-com-arduino",
            ),
        },
        specs=[
            Spec("resolution", "Resolution", "128 x 64", "product"),
            Spec("diagonal", "Size", "0.96 in", "product"),
            Spec("colour", "Colours", "Blue and yellow", "product"),
            Spec("interfaces", "Interface", "I2C", "product"),
            Spec("vcc", "Operating supply", "3 V stated; the seller's diagram uses 5 V", "product"),
            v("logic_levels", "Logic levels", "product", "3.3", "5", "V", "3.3 V and 5 V"),
            Spec("viewing_angle", "Viewing angle", "More than 160°", "product"),
            v("temp", "Operating temperature", "product", "-30", "70", "C", "-30 to 70 °C"),
        ],
        pins=[
            ("GND", "Ground", "product"),
            ("VCC", "Power", "product"),
            ("SCL", "I2C clock (SCL)", "product"),
            ("SDA", "I2C data (SDA)", "product"),
        ],
        dims=("26", "25", None),
    ),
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
        status="verified",
        notes=(
            "Recorded for the STEMMA QT revision (schematic rev A, 2019); older revisions of "
            "product 326 differ. Vin feeds an AP2112K-3.3 regulator, rated for 2.5 to 6.0 V in, "
            "and the panel runs at 3.3 V; the I2C lines are level-shifted with BSS138 "
            "transistors, so 3 V and 5 V controllers both work. I2C is the factory configuration; "
            "SPI requires cutting two jumpers. Adafruit gives the current only as about 20 mA."
        ),
        sources={
            "product": ("Adafruit product 326", "https://www.adafruit.com/product/326"),
            "guide": (
                "Adafruit OLED wiring guide",
                "https://learn.adafruit.com/monochrome-oled-breakouts/wiring-128x64-oleds",
            ),
            "schematic": (
                "Adafruit 0.96in 128x64 OLED STEMMA QT schematic (rev A)",
                "https://cdn-learn.adafruit.com/assets/assets/000/093/884/original/"
                "adafruit_products_0-96in_OLED_sch.png",
            ),
            "fab": (
                "Adafruit 0.96in 128x64 OLED STEMMA QT fabrication print",
                "https://cdn-learn.adafruit.com/assets/assets/000/093/885/original/"
                "adafruit_products_0-96in_OLED_fab_print.png",
            ),
            "datasheet": (
                "UG-2864HSWEG01 OLED panel datasheet (Adafruit-hosted copy)",
                "https://www.adafruit.com/datasheets/UG-2864HSWEG01.pdf",
            ),
            "regulator": (
                "AP2112 regulator datasheet (Diodes Incorporated, DS39724 Rev. 2-2)",
                "https://www.diodes.com/assets/Datasheets/AP2112.pdf",
            ),
            "cad": (
                "Adafruit 0.96in 128x64 OLED STEMMA QT EagleCAD files",
                "https://github.com/adafruit/Adafruit-128x64-Monochrome-OLED-PCB",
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
            Spec("controller", "Controller", "SSD1306", "schematic"),
            Spec("panel", "OLED panel", "UG-2864HSWEG01", "schematic"),
            v(
                "regulator_vin",
                "Regulator input (AP2112K-3.3)",
                "regulator",
                "2.5",
                "6.0",
                "V",
                "2.5 to 6.0 V recommended, 6.5 V absolute maximum",
            ),
            Spec("level_shift", "I2C level shifting", "BSS138 transistors, to 3.3 V", "schematic"),
            Spec("screen", "Screen", "26.6 x 19 mm", "product"),
            Spec("mounting", "Mounting holes", "4, 24 mm apart", "product"),
            Spec("connectors", "Connectors", "Pin header and 2 STEMMA QT (I2C)", "product"),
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
            v(
                "intensity",
                "Brightness at 20 mA",
                "datasheet",
                "120",
                "210",
                "mcd",
                "210 mcd typ., 120 mcd min. (CIE127-2007)",
            ),
            v("viewing_angle", "Viewing angle", "datasheet", "30", None, "°", "30°"),
            Spec("lens", "Lens", "Red diffused", "datasheet"),
            v("wavelength_peak", "Peak wavelength", "datasheet", "655", None, "nm", "655 nm"),
            v(
                "wavelength_dominant",
                "Dominant wavelength",
                "datasheet",
                "640",
                None,
                "nm",
                "640 nm",
            ),
            v("power_dissipation", "Power dissipation", "datasheet", "75", None, "mW", "75 mW"),
            Spec(
                "peak_current",
                "Peak forward current",
                "155 mA (1/10 duty, 0.1 ms pulses)",
                "datasheet",
            ),
            v("temp", "Operating temperature", "datasheet", "-40", "85", "C", "-40 to 85 °C"),
            Spec("leads", "Leads", "0.5 mm square, 2.54 mm apart, 27 mm min.", "datasheet"),
        ],
        pins=[
            ("Anode", "Connect through a resistor to a GPIO pin", "datasheet"),
            ("Cathode", "Connect to ground", "datasheet"),
        ],
        dims=("5.9", "5.9", "8.6"),
    ),
]

# (slug, pin name) -> (electrical kind, optional)
PIN_KINDS: dict[tuple[str, str], tuple[str, bool]] = {
    (MAUSER_LED_RED, "Anode"): ("digital", False),
    (MAUSER_LED_RED, "Cathode"): ("ground", False),
    (HI_LINK_B0524S, "GND"): ("ground", False),
    (HI_LINK_B0524S, "+Vin"): ("power", False),
    (HI_LINK_B0524S, "-Vo"): ("ground", False),
    (HI_LINK_B0524S, "+Vo"): ("power_out", False),
    (OMRON_B3F_1025, "Signal"): ("digital", False),
    (OMRON_B3F_1025, "Common"): ("ground", False),
    (MAUSER_OLED, "GND"): ("ground", False),
    (MAUSER_OLED, "VCC"): ("power", False),
    (MAUSER_OLED, "SCL"): ("i2c_scl", False),
    (MAUSER_OLED, "SDA"): ("i2c_sda", False),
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
PIN_KINDS.update(BATTERY_PIN_KINDS)
PIN_KINDS.update(PASSIVE_PIN_KINDS)
PIN_KINDS.update(MOTION_PIN_KINDS)
ADDITIONAL_ITEMS.extend(BATTERY_ITEMS)
ADDITIONAL_ITEMS.extend(PASSIVE_ITEMS)
ADDITIONAL_ITEMS.extend(MOTION_ITEMS)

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

# slug -> (SVG path under the web root, what it was drawn from, that source's URL). Original
# illustrations by Ardiground, shown where no licensed photo is verified, and always captioned as
# illustrations rather than photos. Positions come from the maker's published drawings.
ILLUSTRATIONS: dict[str, tuple[str, str, str]] = {
    MAUSER_NODEMCU_V3: (
        "images/hardware/mauser-096-6784-nodemcu-v3.svg",
        "Ardiground illustration, drawn from the seller's photo",
        "https://mauser.pt/096-6784/placa-de-desenvolvimento-wifi-esp8266-esp12e-ch340-nodemcu-v3-lua",
    ),
    "kingbright-wp7113srd-d": (
        "images/hardware/kingbright-wp7113srd-d.svg",
        "Ardiground illustration, drawn from Kingbright's WP7113SRD/D datasheet",
        "https://www.kingbrightusa.com/images/catalog/SPEC/WP7113SRD-D.pdf",
    ),
    MAUSER_LED_RED: (
        "images/hardware/mauser-017-0210-led-5mm-red.svg",
        "Ardiground illustration of a standard 5 mm LED package, coloured from the seller's photo",
        "https://mauser.pt/017-0210/led-5mm-vermelho",
    ),
    HI_LINK_B0524S: (
        "images/hardware/hi-link-b0524s-1wr3.svg",
        "Ardiground illustration, drawn from Hi-Link's B_S-1WR3 datasheet",
        "https://drive.google.com/file/d/1TDz3Yb5dafMcSw0VfRpwqv0OWeLLOl9f/view",
    ),
    OMRON_B3F_1025: (
        "images/hardware/omron-b3f-1025.svg",
        "Ardiground illustration, drawn from Omron's B3F datasheet",
        "https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf",
    ),
    ADAFRUIT_OLED: (
        "images/hardware/adafruit-oled-128x64-326.svg",
        "Ardiground illustration, drawn from Adafruit's fabrication print",
        "https://cdn-learn.adafruit.com/assets/assets/000/093/885/original/"
        "adafruit_products_0-96in_OLED_fab_print.png",
    ),
}
ILLUSTRATION_NOTE = "not a photo"

# slug -> GLB path under the web root. Sources and accuracy are in ardiground-assets/hardware/.
MODELS: dict[str, str] = {
    "esp32-devkitc-v4-wroom-32e": "models/hardware/esp32-devkitc-v4-wroom-32e.glb",
    MAUSER_NODEMCU_V3: "models/hardware/mauser-096-6784-nodemcu-v3.glb",
    "kingbright-wp7113srd-d": "models/hardware/kingbright-wp7113srd-d.glb",
    MAUSER_LED_RED: "models/hardware/mauser-017-0210-led-5mm-red.glb",
    HI_LINK_B0524S: "models/hardware/hi-link-b0524s-1wr3.glb",
    OMRON_B3F_1025: "models/hardware/omron-b3f-1025.glb",
    MAUSER_OLED: "models/hardware/mauser-096-7806-oled-128x64.glb",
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
