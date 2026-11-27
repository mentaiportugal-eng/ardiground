"""How each catalogue board behaves under its Arduino core.

Sources: `pins_arduino.h` of ArduinoCore-avr (standard, mega), arduino-esp32 (esp32) and
ArduinoCore-mbed (RASPBERRY_PI_PICO) for default buses and PWM; the ESP32-WROOM-32E datasheet,
section 4, for strapping pins; the catalogue's board documents for pin names.
"""

import re
from dataclasses import dataclass, field

from app.custom_board.library import library

_UART_NOTE = "Shared with USB serial, which is used for uploading and the serial monitor."
_STRAP = "A strapping pin: what it reads at reset affects how the chip boots."
_BOOT_8266 = (
    "Selects the boot mode at reset (GPIO0, GPIO2 and GPIO15), so wiring can stop it booting."
)


@dataclass(frozen=True)
class BoardProfile:
    fqbn: str
    i2c: dict[str, str] = field(default_factory=dict)  # part pin kind -> board pin name
    spi: dict[str, str] = field(default_factory=dict)
    avoid: dict[str, str] = field(default_factory=dict)  # board pin name -> why
    pwm: frozenset[str] | None = None  # None means the core does not limit PWM to specific pins
    analog: frozenset[str] | None = None  # None means pins of kind "analog"
    simulator: str | None = None  # the browser simulator's model, if it runs this board
    # General pins on the header that faces the parts on the canvas, so wires stay short.
    preferred: tuple[str, ...] = ()

    @property
    def bus_pins(self) -> set[str]:
        return {*self.i2c.values(), *self.spi.values()}


_AVR_PWM = frozenset({"D3", "D5", "D6", "D9", "D10/SS", "D11/MOSI"})

PROFILES: dict[str, BoardProfile] = {
    "arduino-uno-r3": BoardProfile(
        fqbn="arduino:avr:uno",
        i2c={"i2c_sda": "A4/SDA", "i2c_scl": "A5/SCL"},
        spi={
            "spi_sck": "D13/SCK",
            "spi_mosi": "D11/MOSI",
            "spi_miso": "D12/MISO",
            "spi_ss": "D10/SS",
        },
        avoid={"D0": _UART_NOTE, "D1": _UART_NOTE},
        pwm=_AVR_PWM,
        simulator="atmega328p",
    ),
    "arduino-nano": BoardProfile(
        fqbn="arduino:avr:nano:cpu=atmega328",
        i2c={"i2c_sda": "A4", "i2c_scl": "A5"},
        spi={"spi_sck": "D13", "spi_mosi": "D11", "spi_miso": "D12", "spi_ss": "D10"},
        avoid={"D0/RX0": _UART_NOTE, "D1/TX1": _UART_NOTE},
        pwm=frozenset({"D3", "D5", "D6", "D9", "D10", "D11"}),
        simulator="atmega328p",
    ),
    "arduino-mega-2560-r3": BoardProfile(
        fqbn="arduino:avr:mega:cpu=atmega2560",
        i2c={"i2c_sda": "D20/SDA", "i2c_scl": "D21/SCL"},
        spi={"spi_sck": "D52", "spi_mosi": "D51", "spi_miso": "D50", "spi_ss": "D53"},
        avoid={"D0": _UART_NOTE, "D1": _UART_NOTE},
        pwm=frozenset({*(f"D{n}" for n in range(2, 14)), "D44", "D45", "D46"}),
    ),
    "esp32-devkitc-v4-wroom-32e": BoardProfile(
        fqbn="esp32:esp32:esp32",
        i2c={"i2c_sda": "IO21", "i2c_scl": "IO22"},
        spi={"spi_sck": "IO18", "spi_mosi": "IO23", "spi_miso": "IO19", "spi_ss": "IO5"},
        avoid={
            "TX": _UART_NOTE,
            "RX": _UART_NOTE,
            "IO0": _STRAP,
            "IO2": _STRAP,
            "IO5": _STRAP,
            "IO12": _STRAP,
            "IO15": _STRAP,
        },
        # ADC1 channels; the guide's pin table lists these for ADC1.
        analog=frozenset({"VP", "VN", "IO34", "IO35", "IO32", "IO33"}),
        preferred=("IO17", "IO16", "IO4"),
    ),
    # ESP8266 Arduino core 3.1.2, variants/nodemcu and generic/common.h; boot pins from the
    # ESP8266EX datasheet, section 2.
    "mauser-096-6784-nodemcu-v3": BoardProfile(
        fqbn="esp8266:esp8266:nodemcuv2",
        i2c={"i2c_sda": "D2", "i2c_scl": "D1"},
        spi={"spi_sck": "D5", "spi_mosi": "D7", "spi_miso": "D6", "spi_ss": "D8"},
        avoid={
            "TX": _UART_NOTE + " It must not be pulled low at power-up.",
            "RX": _UART_NOTE,
            "D3": _BOOT_8266,
            "D4": _BOOT_8266,
            "D8": _BOOT_8266,
        },
        analog=frozenset({"A0"}),
    ),
    "raspberry-pi-pico": BoardProfile(
        fqbn="arduino:mbed_rp2040:pico",
        i2c={"i2c_sda": "GP4", "i2c_scl": "GP5"},
        spi={"spi_sck": "GP18", "spi_mosi": "GP19", "spi_miso": "GP16", "spi_ss": "GP17"},
    ),
}

# Custom boards compile for their microcontroller block, keyed by the block's slug.
PROFILES.update(
    {
        slug: BoardProfile(
            fqbn=block.mcu.fqbn,
            # A controller that is an UNO's chip runs in the browser simulator the UNO does.
            simulator=PROFILES["arduino-uno-r3"].simulator
            if block.mcu.fqbn == PROFILES["arduino-uno-r3"].fqbn
            else None,
        )
        for slug, block in library().items()
        if block.mcu is not None
    }
)

_ESP32_NAMED = {"VP": "36", "VN": "39", "TX": "1", "RX": "3"}
# The NodeMCU's printed pins as GPIO numbers (A0 is PIN_A0, 17, in the core).
_NODEMCU = {
    "D0": "16",
    "D1": "5",
    "D2": "4",
    "D3": "0",
    "D4": "2",
    "D5": "14",
    "D6": "12",
    "D7": "13",
    "D8": "15",
    "TX": "1",
    "RX": "3",
    "A0": "17",
}


def arduino_pin(board_slug: str, pin_name: str) -> str | None:
    """The value Arduino code uses for a header pin, or None if it is not addressable."""
    head = pin_name.split("/")[0]
    if board_slug == "mauser-096-6784-nodemcu-v3":
        return _NODEMCU.get(head)
    if board_slug == "esp32-devkitc-v4-wroom-32e":
        if head in _ESP32_NAMED:
            return _ESP32_NAMED[head]
        match = re.fullmatch(r"IO(\d+)", head)
    elif board_slug == "raspberry-pi-pico":
        match = re.fullmatch(r"GP(\d+)", head)
    else:
        if re.fullmatch(r"A\d+", head):
            return head
        match = re.fullmatch(r"D(\d+)", head)
    return match.group(1) if match else None
