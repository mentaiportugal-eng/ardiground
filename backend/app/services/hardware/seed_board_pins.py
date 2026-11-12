"""Header pins of the catalogue's development boards.

Each table was read on the verification date from the manufacturer document named by its source
key. Where a document does not label a pin's bus role (ESP32-DevKitC, Pico and Nano list no
default I2C or SPI header pins in these tables) the pin stays a plain signal pin, and the circuit
validator reports the bus use as unconfirmed rather than guessing.

Duplicate header pins that share one net, such as the several GND pins, are one entry.
"""

BoardPin = tuple[str, str, str, str]  # name, function, source key, kind


def _digital(numbers: range, source: str, label: str = "Digital/GPIO") -> list[BoardPin]:
    return [(f"D{n}", f"{label} {n}", source, "digital") for n in numbers]


def _analog(numbers: range, source: str) -> list[BoardPin]:
    return [(f"A{n}", f"Analog input {n} / GPIO", source, "analog") for n in numbers]


_UNO: list[BoardPin] = [
    ("IOREF", "Reference for digital logic voltage", "datasheet", "reference"),
    ("Reset", "Reset", "datasheet", "reset"),
    ("+3V3", "+3V3 power rail", "datasheet", "power_3v3"),
    ("+5V", "+5V power rail", "datasheet", "power_5v"),
    ("GND", "Ground", "datasheet", "ground"),
    ("VIN", "Voltage input", "datasheet", "power_in"),
    *_analog(range(4), "datasheet"),
    ("A4/SDA", "Analog input 4 / I2C data line", "datasheet", "i2c_sda"),
    ("A5/SCL", "Analog input 5 / I2C clock line", "datasheet", "i2c_scl"),
    *_digital(range(10), "datasheet"),
    ("D10/SS", "SPI chip select", "datasheet", "spi_ss"),
    ("D11/MOSI", "SPI main out, secondary in", "datasheet", "spi_mosi"),
    ("D12/MISO", "SPI main in, secondary out", "datasheet", "spi_miso"),
    ("D13/SCK", "SPI serial clock output", "datasheet", "spi_sck"),
    ("AREF", "Analog reference voltage", "datasheet", "reference"),
]

_NANO: list[BoardPin] = [
    (
        "+3V3",
        "Power (the datasheet's table describes this pin as 5V USB power)",
        "datasheet",
        "power_3v3",
    ),
    *_analog(range(8), "datasheet"),
    ("+5V", "+5V power rail", "datasheet", "power_5v"),
    ("Reset", "Reset", "datasheet", "reset"),
    ("GND", "Ground", "datasheet", "ground"),
    ("VIN", "Voltage input", "datasheet", "power_in"),
    ("D1/TX1", "Digital input 1 / GPIO", "datasheet", "digital"),
    ("D0/RX0", "Digital input 0 / GPIO", "datasheet", "digital"),
    *_digital(range(2, 14), "datasheet", "Digital input"),
]

_MEGA: list[BoardPin] = [
    ("IOREF", "Reference for digital logic voltage", "datasheet", "reference"),
    ("Reset", "Reset", "datasheet", "reset"),
    ("+3V3", "+3V3 power rail", "datasheet", "power_3v3"),
    ("+5V", "+5V power rail", "datasheet", "power_5v"),
    ("GND", "Ground", "datasheet", "ground"),
    ("VIN", "Voltage input", "datasheet", "power_in"),
    *_analog(range(16), "datasheet"),
    ("AREF", "Analog reference voltage", "datasheet", "reference"),
    *_digital(range(20), "datasheet"),
    ("D20/SDA", "Digital 20 / I2C data line", "datasheet", "i2c_sda"),
    ("D21/SCL", "Digital 21 / I2C clock line", "datasheet", "i2c_scl"),
    *_digital(range(22, 54), "datasheet"),
]

_FLASH_NOTE = "Used internally for SPI flash; the guide says to avoid it"

_ESP32: list[BoardPin] = [
    ("3V3", "3.3 V power supply", "guide", "power_3v3"),
    ("5V", "5 V power supply", "guide", "power_5v"),
    ("GND", "Ground", "guide", "ground"),
    ("EN", "CHIP_PU, reset", "guide", "reset"),
    ("VP", "GPIO36, ADC1_CH0 (input type)", "guide", "input_only"),
    ("VN", "GPIO39, ADC1_CH3 (input type)", "guide", "input_only"),
    ("IO34", "GPIO34, ADC1_CH6 (input type)", "guide", "input_only"),
    ("IO35", "GPIO35, ADC1_CH7 (input type)", "guide", "input_only"),
    ("IO32", "GPIO32, ADC1_CH4, TOUCH_CH9", "guide", "digital"),
    ("IO33", "GPIO33, ADC1_CH5, TOUCH_CH8", "guide", "digital"),
    ("IO25", "GPIO25, ADC2_CH8, DAC_1", "guide", "digital"),
    ("IO26", "GPIO26, ADC2_CH9, DAC_2", "guide", "digital"),
    ("IO27", "GPIO27, ADC2_CH7, TOUCH_CH7", "guide", "digital"),
    ("IO14", "GPIO14, ADC2_CH6, TOUCH_CH6, MTMS", "guide", "digital"),
    ("IO12", "GPIO12, ADC2_CH5, TOUCH_CH5, MTDI", "guide", "digital"),
    ("IO13", "GPIO13, ADC2_CH4, TOUCH_CH4, MTCK", "guide", "digital"),
    ("IO23", "GPIO23", "guide", "digital"),
    ("IO22", "GPIO22", "guide", "digital"),
    ("TX", "GPIO1, U0TXD", "guide", "digital"),
    ("RX", "GPIO3, U0RXD", "guide", "digital"),
    ("IO21", "GPIO21", "guide", "digital"),
    ("IO19", "GPIO19", "guide", "digital"),
    ("IO18", "GPIO18", "guide", "digital"),
    ("IO5", "GPIO5", "guide", "digital"),
    ("IO17", "GPIO17 (WROOM and SOLO-1 boards only)", "guide", "digital"),
    ("IO16", "GPIO16 (WROOM and SOLO-1 boards only)", "guide", "digital"),
    ("IO4", "GPIO4, ADC2_CH0, TOUCH_CH0", "guide", "digital"),
    ("IO0", "GPIO0, ADC2_CH1, TOUCH_CH1, Boot", "guide", "digital"),
    ("IO2", "GPIO2, ADC2_CH2, TOUCH_CH2", "guide", "digital"),
    ("IO15", "GPIO15, ADC2_CH3, TOUCH_CH3, MTDO", "guide", "digital"),
    ("D0", f"GPIO7. {_FLASH_NOTE}", "guide", "flash_reserved"),
    ("D1", f"GPIO8. {_FLASH_NOTE}", "guide", "flash_reserved"),
    ("D2", f"GPIO9. {_FLASH_NOTE}", "guide", "flash_reserved"),
    ("D3", f"GPIO10. {_FLASH_NOTE}", "guide", "flash_reserved"),
    ("CMD", f"GPIO11. {_FLASH_NOTE}", "guide", "flash_reserved"),
    ("CLK", f"GPIO6. {_FLASH_NOTE}", "guide", "flash_reserved"),
]

_PICO: list[BoardPin] = [
    ("VBUS", "Micro-USB input voltage, nominally 5 V", "datasheet", "power_5v"),
    ("VSYS", "Main system input, 1.8 V to 5.5 V", "datasheet", "power_in"),
    ("3V3", "3.3 V output from the on-board regulator", "datasheet", "power_3v3"),
    ("3V3_EN", "Regulator enable, pulled high", "datasheet", "reference"),
    ("ADC_VREF", "ADC reference voltage", "datasheet", "reference"),
    ("AGND", "Ground reference for GPIO26 to 29", "datasheet", "ground"),
    ("GND", "Ground", "datasheet", "ground"),
    ("RUN", "RP2040 enable; short low to reset", "datasheet", "reset"),
    *[(f"GP{n}", f"GPIO{n}", "datasheet", "digital") for n in range(23)],
    *[(f"GP{n}", f"GPIO{n}, ADC-capable", "datasheet", "analog") for n in range(26, 29)],
]

_FLASH = "Wired to the module's flash chip"

# NodeMCU V3 (LoLin), sold by Mauser as 096-6784. Labels are as printed on the board; the GPIO
# behind each D pin and the default bus pins are from the ESP8266 Arduino core's NodeMCU variant
# ("core"); limits are from Espressif's ESP8266EX datasheet ("datasheet"). "3V" and "G" on the
# board are listed as 3V3 and GND.
_NODEMCU_V3: list[BoardPin] = [
    ("3V3", "3.3 V rail (printed 3V)", "product", "power_3v3"),
    ("GND", "Ground (printed G)", "product", "ground"),
    ("TX", "GPIO1, serial TX", "core", "digital"),
    ("RX", "GPIO3, serial RX", "core", "digital"),
    ("D8", "GPIO15; SPI SS", "core", "spi_ss"),
    ("D7", "GPIO13; SPI MOSI", "core", "spi_mosi"),
    ("D6", "GPIO12; SPI MISO", "core", "spi_miso"),
    ("D5", "GPIO14; SPI SCK", "core", "spi_sck"),
    ("D4", "GPIO2; the built-in LED", "core", "digital"),
    ("D3", "GPIO0", "core", "digital"),
    ("D2", "GPIO4; I2C SDA", "core", "i2c_sda"),
    ("D1", "GPIO5; I2C SCL", "core", "i2c_scl"),
    ("D0", "GPIO16", "core", "digital"),
    ("A0", "Analog input (the chip's 10-bit ADC)", "datasheet", "analog"),
    ("VIN", "Voltage input; its range isn't documented", "product", "power_in"),
    ("VU", "Printed VU; no source says what it carries", "product", "undocumented"),
    ("EN", "Chip enable", "datasheet", "reset"),
    ("RST", "Reset", "product", "reset"),
    ("SK", _FLASH, "core", "flash_reserved"),
    ("SO", _FLASH, "core", "flash_reserved"),
    ("SC", _FLASH, "core", "flash_reserved"),
    ("S1", _FLASH, "core", "flash_reserved"),
    ("S2", _FLASH, "core", "flash_reserved"),
    ("S3", _FLASH, "core", "flash_reserved"),
]

BOARD_PINS: dict[str, list[BoardPin]] = {
    "arduino-uno-r3": _UNO,
    "arduino-nano": _NANO,
    "arduino-mega-2560-r3": _MEGA,
    "esp32-devkitc-v4-wroom-32e": _ESP32,
    "raspberry-pi-pico": _PICO,
    "mauser-096-6784-nodemcu-v3": _NODEMCU_V3,
}

BOARD_PIN_KINDS: dict[tuple[str, str], tuple[str, bool]] = {
    (slug, name): (kind, True) for slug, pins in BOARD_PINS.items() for name, _, _, kind in pins
}
