"""Parts that make a project move or take commands from afar: a hobby gear motor, a dual motor
driver, and a Bluetooth serial module.

Every value is read from the source named by its key, as in seed.py. Do not add a value without a
source. Where a document gives only a measurement and not a rating (the motor's stall current),
the spec says so.

A motor's leads are `motor` pins: they belong on a driver's `motor_out` pins, never on a board pin,
which can't supply a motor's current. The circuit validator checks that, and compares the motor's
stall current with what the driver delivers.
"""

from app.services.hardware.seed import Item, Spec, v

ADAFRUIT_TT_MOTOR = "adafruit-tt-motor-3777"
ADAFRUIT_DRV8833 = "adafruit-drv8833-3297"
HC05 = "hc-05"

_TT_PAGE = (
    'Adafruit product 3777, DC Gearbox Motor "TT Motor" 200RPM 3 to 6VDC',
    "https://www.adafruit.com/product/3777",
)
_DRV_PAGE = (
    "Adafruit product 3297, DRV8833 DC/Stepper Motor Driver Breakout Board",
    "https://www.adafruit.com/product/3297",
)
_DRV_PINOUT = (
    "Adafruit DRV8833 breakout guide, Pinouts",
    "https://learn.adafruit.com/adafruit-drv8833-dc-stepper-motor-driver-breakout-board/pinouts",
)
_TI_DRV8833 = (
    "Texas Instruments DRV8833 datasheet, SLVSAR1E (July 2015)",
    "https://www.ti.com/lit/ds/symlink/drv8833.pdf",
)
_HC05_PAGE = (
    "components101: HC-05 Bluetooth module, specifications and pinout",
    "https://components101.com/wireless/hc-05-bluetooth-module",
)

MOTION_ITEMS: list[Item] = [
    Item(
        slug=ADAFRUIT_TT_MOTOR,
        category="actuator",
        manufacturer="Adafruit",
        model="3777",
        name='DC gearbox "TT" motor, 200 RPM, 3 to 6 V',
        description=(
            "The yellow 1:48 gear motor of hobby robot cars. Two leads: swapping them reverses it."
        ),
        status="verified",
        notes=(
            "The product page gives the rated voltage, no-load current, minimum speeds, stall "
            "torque, gear ratio and size. Its stall current is only Adafruit's bench measurement "
            "of one motor (1.1 A at 3 V to 1.5 A at 6 V), and the page says motors vary, so the "
            "stall figure is a measurement, not a rating. The leads aren't named on the page: "
            "which one is + only decides the direction of turn. Drive it from a motor driver, "
            "never straight from a board pin."
        ),
        sources={"product": _TT_PAGE},
        specs=[
            v("rated_voltage", "Rated voltage", "product", "3", "6", "V", "3 to 6 V"),
            v(
                "no_load_current",
                "Continuous no-load current",
                "product",
                "135",
                "165",
                "mA",
                "150 mA ± 10 %",
            ),
            v(
                "stall_current",
                "Stall current (Adafruit bench measurement, one motor)",
                "product",
                "1.1",
                "1.5",
                "A",
                "1.1 A at 3 V, 1.2 A at 4.5 V, 1.5 A at 6 V (measured)",
            ),
            v(
                "speed",
                "Minimum speed",
                "product",
                "90",
                "200",
                "rpm",
                "90 rpm at 3 V, 200 rpm at 6 V (± 10 %)",
            ),
            Spec("stall_torque", "Stall torque", "0.4 kg·cm at 3 V, 0.8 kg·cm at 6 V", "product"),
            Spec("gear_ratio", "Gear ratio", "1:48", "product"),
            v("weight", "Weight", "product", "30.6", None, "g", "30.6 g"),
        ],
        pins=[
            (
                "M+",
                "Motor lead. With the other lead swapped, the motor turns the other way",
                "product",
            ),
            ("M-", "Motor lead", "product"),
        ],
        dims=("70", "22", "18"),
    ),
    Item(
        slug=ADAFRUIT_DRV8833,
        category="motor_driver",
        manufacturer="Adafruit",
        model="3297",
        name="DRV8833 dual motor driver breakout",
        description=(
            "Two H-bridges for two DC motors (or one stepper), 2.7 to 10.8 V motor supply, "
            "speed by PWM on the inputs."
        ),
        status="verified",
        notes=(
            "Each motor has two inputs (AIN1/AIN2, BIN1/BIN2). From TI's truth table: 1/0 runs it "
            "forward, 0/1 in reverse, 0/0 lets it coast and 1/1 brakes; for speed, PWM one input "
            "while the other is held low. SLP is pulled low on the board, so the driver stays off "
            "until SLP is driven high. The board limits each motor to about 1 A with its sense "
            "resistors (the chip's own rating is 1.5 A RMS at 5 V). Motor supply goes to Vmotor, "
            "which has polarity protection; logic inputs accept 2.7 V or higher, up to 5.75 V."
        ),
        sources={"product": _DRV_PAGE, "pinout": _DRV_PINOUT, "datasheet": _TI_DRV8833},
        specs=[
            v("supply_in", "Motor supply (Vmotor)", "pinout", "2.7", "10.8", "V", "2.7 to 10.8 V"),
            v(
                "vm_abs_max",
                "Motor supply, absolute maximum",
                "datasheet",
                "11.8",
                None,
                "V",
                "11.8 V",
            ),
            v(
                "logic_in",
                "Logic input voltage",
                "datasheet",
                "-0.3",
                "5.75",
                "V",
                "up to 5.75 V (high from 2 V, low below 0.7 V)",
            ),
            v(
                "output_current",
                "Output current per motor (board current limit)",
                "pinout",
                "1",
                None,
                "A",
                "1 A per motor with the fitted 0.2 ohm sense resistors",
            ),
            v(
                "output_current_chip",
                "Output current per H-bridge (chip, RTY package, VM = 5 V)",
                "datasheet",
                "1.5",
                None,
                "A",
                "1.5 A RMS, 2 A peak",
            ),
            Spec(
                "protection",
                "Protection",
                "Overcurrent, thermal shutdown, undervoltage; kick-back diodes built in",
                "datasheet",
            ),
            v("weight", "Weight", "product", "1.5", None, "g", "1.5 g"),
        ],
        pins=[
            ("Vmotor", "Motor supply, 2.7 to 10.8 V, polarity protected", "pinout"),
            ("GND", "Shared logic and motor ground", "pinout"),
            ("AIN1", "Motor A input 1 (PWM it for speed)", "pinout"),
            ("AIN2", "Motor A input 2", "pinout"),
            ("BIN1", "Motor B input 1 (PWM it for speed)", "pinout"),
            ("BIN2", "Motor B input 2", "pinout"),
            ("SLP", "Sleep: pulled low on the board, drive it high to enable the driver", "pinout"),
            (
                "FLT",
                "Fault: open-drain, goes low on overcurrent or overheating; needs a pull-up",
                "pinout",
            ),
            ("AOUT1", "Motor A output 1", "datasheet"),
            ("AOUT2", "Motor A output 2", "datasheet"),
            ("BOUT1", "Motor B output 1", "datasheet"),
            ("BOUT2", "Motor B output 2", "datasheet"),
        ],
        dims=("26", "18", "3"),
    ),
    Item(
        slug=HC05,
        category="communication",
        manufacturer=None,
        model="HC-05",
        name="HC-05 Bluetooth serial module",
        description=(
            "Bluetooth Classic (SPP) serial link: what a phone sends arrives on TXD as serial data."
        ),
        status="partial",
        notes=(
            "A generic module with many makers; the source is a component reference page, not a "
            "maker's datasheet. It runs from 4 to 6 V (typically 5 V) and talks plain serial at "
            "9600 baud in data mode. Cross the lines: the module's TXD goes to the board's RX and "
            "its RXD to the board's TX. The source doesn't state the RXD input's logic level, so "
            "check it for your module before wiring a 5 V TX to it; many builds add a divider."
        ),
        sources={"reference": _HC05_PAGE},
        specs=[
            v(
                "supply_in",
                "Operating voltage",
                "reference",
                "4",
                "6",
                "V",
                "4 to 6 V (typically 5 V)",
            ),
            v("current", "Operating current", "reference", "30", None, "mA", "30 mA"),
            Spec(
                "baud", "Baud rate", "9600, 8N1 in data mode; 38400 in AT command mode", "reference"
            ),
            Spec("range", "Range", "under 100 m", "reference"),
            Spec("profile", "Bluetooth profile", "Serial Port Profile (SPP)", "reference"),
            Spec(
                "bluetooth", "Bluetooth", "Bluetooth Classic, IEEE 802.15.1", "reference", "1", "1"
            ),
        ],
        pins=[
            (
                "EN",
                "Enable/Key: low (default) for data mode, high for AT command mode",
                "reference",
            ),
            ("VCC", "Supply, 4 to 6 V", "reference"),
            ("GND", "Ground", "reference"),
            ("TXD", "Serial output: what arrives over Bluetooth comes out here", "reference"),
            ("RXD", "Serial input: what comes in here is sent over Bluetooth", "reference"),
            ("STATE", "Connection status (follows the on-board LED)", "reference"),
        ],
    ),
]

# (slug, pin) -> (electrical kind, optional)
MOTION_PIN_KINDS: dict[tuple[str, str], tuple[str, bool]] = {
    (ADAFRUIT_TT_MOTOR, "M+"): ("motor", False),
    (ADAFRUIT_TT_MOTOR, "M-"): ("motor", False),
    (ADAFRUIT_DRV8833, "Vmotor"): ("power", False),
    (ADAFRUIT_DRV8833, "GND"): ("ground", False),
    (ADAFRUIT_DRV8833, "AIN1"): ("digital", True),
    (ADAFRUIT_DRV8833, "AIN2"): ("digital", True),
    (ADAFRUIT_DRV8833, "BIN1"): ("digital", True),
    (ADAFRUIT_DRV8833, "BIN2"): ("digital", True),
    (ADAFRUIT_DRV8833, "SLP"): ("digital", False),
    (ADAFRUIT_DRV8833, "FLT"): ("digital", True),
    (ADAFRUIT_DRV8833, "AOUT1"): ("motor_out", True),
    (ADAFRUIT_DRV8833, "AOUT2"): ("motor_out", True),
    (ADAFRUIT_DRV8833, "BOUT1"): ("motor_out", True),
    (ADAFRUIT_DRV8833, "BOUT2"): ("motor_out", True),
    (HC05, "EN"): ("digital", True),
    (HC05, "VCC"): ("power", False),
    (HC05, "GND"): ("ground", False),
    (HC05, "TXD"): ("digital", False),
    (HC05, "RXD"): ("digital", False),
    (HC05, "STATE"): ("digital", True),
}

MOTION_SUBCATEGORIES: dict[str, tuple[str, str | None, str | None]] = {
    ADAFRUIT_TT_MOTOR: ("actuator-dc-motor", None, None),
    ADAFRUIT_DRV8833: ("motor_driver", None, None),
    HC05: ("comm-bluetooth", None, None),
}
