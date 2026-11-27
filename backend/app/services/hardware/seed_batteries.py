"""Batteries, a battery holder and a charger/boost module for portable projects.

Every value is read from the source named by its key, as in seed.py. Do not add a value without a
source. Where a document states a value only in a chart, in other units, or not at all, the spec
is left out or says so.

A battery's output is a `power_out` pin and its minus is `ground`. The pin `vout` spec is the range
the voltage moves through while the battery is used, which the circuit validator compares with
what the other end accepts (`vin` on a board, `supply_in` on a part).
"""

from app.services.hardware.seed import Item, Spec, v

ENERGIZER_522 = "energizer-522-9v"
ADAFRUIT_4XAA = "adafruit-4xaa-holder-830"
ADAFRUIT_LIPO_1200 = "adafruit-lipo-1200mah-258"
SAMSUNG_25R = "samsung-inr18650-25r"
ADAFRUIT_POWERBOOST = "adafruit-powerboost-1000c"

_ENERGIZER_AA = (
    "Energizer E91 (AA alkaline) product datasheet, distributor-hosted copy",
    "https://cdn.connectec.uk/Files/Products/Batteries/energizer_batteries/"
    "e91_aa_battery_datasheet.pdf",
)

BATTERY_ITEMS: list[Item] = [
    Item(
        slug=ENERGIZER_522,
        category="power",
        manufacturer="Energizer",
        model="522",
        name="Energizer 522 9 V alkaline battery",
        description="9 V alkaline battery (6LR61) with a miniature snap terminal.",
        status="partial",
        notes=(
            "The datasheet gives capacity only as discharge curves, and states no maximum "
            "current or internal resistance, so the load it can carry is not checked. A snap "
            "connector with leads is needed to wire it. Its voltage falls from 9 V towards the "
            "4.8 V where the datasheet's curves end."
        ),
        sources={
            "datasheet": (
                "Energizer 522 product datasheet",
                "https://data.energizer.com/pdfs/522.pdf",
            )
        },
        specs=[
            v(
                "vout",
                "Voltage while in use",
                "datasheet",
                "4.8",
                "9",
                "V",
                "9.0 V nominal; the datasheet's continuous discharge curves end at 4.8 V",
            ),
            Spec("chemistry", "Chemistry", "Alkaline, zinc-manganese dioxide", "datasheet"),
            Spec("designation", "Designation", "ANSI 1604A, IEC 6LF22 or 6LR61", "datasheet"),
            v("temp", "Operating temperature", "datasheet", "-18", "55", "C", "-18 to 55 °C"),
            v("weight", "Weight", "datasheet", "45", None, "g", "45 g typical"),
            Spec("terminal", "Terminal", "Miniature snap", "datasheet"),
            Spec("shelf_life", "Shelf life", "5 years at 21 °C", "datasheet"),
        ],
        pins=[
            ("+", "Positive terminal. Wire it to a supply input", "datasheet"),
            ("-", "Negative terminal. Wire it to ground", "datasheet"),
        ],
        dims=("48.5", "26.5", "17.5"),
    ),
    Item(
        slug=ADAFRUIT_4XAA,
        category="power",
        manufacturer="Adafruit",
        model="830",
        name="Adafruit 4 x AA battery holder with on/off switch",
        description="Holder for four AA cells in series, with a switch and header-ended leads.",
        status="partial",
        notes=(
            "The listing is for the holder. It does not say cells are included, so buy AA cells "
            "separately. It doesn't say which lead is positive (no wire colours are given): check "
            "the marking on the holder before connecting. The wire gauge and the maximum current "
            "are not stated. Four fresh alkaline cells give 6.4 V, which is inside the UNO's "
            "6 to 20 V VIN range but below the Nano's 7 to 15 V."
        ),
        sources={
            "product": ("Adafruit product 830", "https://www.adafruit.com/product/830"),
            "cell": _ENERGIZER_AA,
        },
        specs=[
            v(
                "vout",
                "Voltage with alkaline cells",
                "product",
                "4",
                "6.4",
                "V",
                "6 V nominal: 6.4 V fresh, 4 V when dead",
            ),
            Spec(
                "vout_rechargeable",
                "Voltage with rechargeable cells",
                "4.8 V nominal (5.2 V fully charged, 4.4 V discharged)",
                "product",
            ),
            Spec("cells", "Cells", "4 x AA in series", "product"),
            Spec("connector", "Connector", '0.1" headers on the ends of the cables', "product"),
            Spec("switch", "Switch", "On/off switch", "product"),
            v("weight", "Weight", "product", "34.9", None, "g", "34.9 g"),
            Spec(
                "size",
                "Box size",
                "2.5 x 2.75 x 0.75 in, ±0.1 in (about 63.5 x 69.9 x 19.1 mm)",
                "product",
            ),
            Spec(
                "aa_cell",
                "AA alkaline cell (Energizer E91)",
                "1.5 V nominal, 150 to 300 mOhm fresh, -18 to 55 °C",
                "cell",
            ),
        ],
        pins=[
            ("+", "Positive lead. Wire it to a supply input", "product"),
            ("-", "Negative lead. Wire it to ground", "product"),
        ],
        dims=("69.9", "63.5", "19.1"),
    ),
    Item(
        slug=ADAFRUIT_LIPO_1200,
        category="power",
        manufacturer="Adafruit",
        model="258",
        name="Adafruit lithium-ion polymer battery, 3.7 V 1200 mAh",
        description="3.7 V, 1200 mAh LiPo pouch cell with a protection circuit and a JST-PH plug.",
        status="verified",
        notes=(
            "A bare 3.7 V cell cannot power a 5 V board: wire it to a charger and boost module "
            "such as the PowerBoost 1000C. Adafruit says its polarity matches Adafruit LiPoly "
            "chargers and boards, but gives no pin-by-pin mapping: don't plug it into another "
            "maker's board without checking. The datasheet's discharge limit is not read here; "
            "the product page rates only the cables, at 2 A."
        ),
        sources={
            "product": ("Adafruit product 258", "https://www.adafruit.com/product/258"),
            "datasheet": (
                "Li-Polymer 503562 1200 mAh 3.7 V with PCM datasheet (linked from product 258)",
                "https://cdn-shop.adafruit.com/product-files/258/"
                "C101-_Li-Polymer_503562_1200mAh_3.7V_with_PCM_APPROVED_8.18.pdf",
            ),
        },
        specs=[
            v(
                "vout",
                "Voltage while in use",
                "product",
                "3",
                "4.2",
                "V",
                "3.7 V nominal: 4.2 V fully charged; the protection circuit cuts out at 3.0 V",
            ),
            v("capacity", "Capacity", "product", "1200", None, "mAh", "1200 mAh (about 4.5 Wh)"),
            v(
                "charge_current_max",
                "Maximum charge current",
                "product",
                "500",
                None,
                "mA",
                "500 mA or less (about 1/2C)",
            ),
            Spec(
                "protection",
                "Protection circuit",
                "Overcharge, over-discharge and output short protection",
                "product",
            ),
            Spec("connector", "Connector", "Pre-attached 2-pin JST-PH", "product"),
            Spec("cable_rating", "Cable rating", "2 A", "product"),
            v("weight", "Weight", "product", "23", None, "g", "23 g"),
        ],
        pins=[
            (
                "+",
                "Positive. Check the JST polarity against the board before plugging in",
                "product",
            ),
            ("-", "Negative. Wire it to ground", "product"),
        ],
        dims=("62", "34", "5"),
    ),
    Item(
        slug=SAMSUNG_25R,
        category="power",
        manufacturer="Samsung SDI",
        model="INR18650-25R",
        name="Samsung SDI INR18650-25R Li-ion cell (18650, 2500 mAh)",
        description="3.6 V, 2500 mAh cylindrical lithium-ion cell for power tools.",
        status="verified",
        notes=(
            "A bare cell. The specification describes no protection circuit, so it needs a holder "
            "and protection against over-discharge, short circuit and reverse charge. At 3.6 V "
            "nominal it cannot power a 5 V board: pair it with a charger and boost module. "
            "Charge it only with a Li-ion charger: standard charge is constant current, constant "
            "voltage at 1.25 A and 4.20 V."
        ),
        sources={
            "datasheet": (
                "Samsung SDI specification of product INR18650-25R, version 1.0 (Mar. 2014), "
                "copy hosted by mivvyENERGY",
                "https://mivvyenergy.cz/img/cms/INR18650-25R-pdf.pdf",
            )
        },
        specs=[
            v(
                "vout",
                "Voltage while in use",
                "datasheet",
                "2.5",
                "4.2",
                "V",
                "3.6 V nominal: 4.20 V charged, 2.5 V discharge cut-off",
            ),
            v(
                "capacity",
                "Nominal capacity",
                "datasheet",
                "2500",
                None,
                "mAh",
                "2500 mAh (charge 1.25 A, 4.20 V CCCV, 125 mA cut-off; discharge 0.2C to 2.5 V)",
            ),
            v(
                "discharge_current_max",
                "Maximum continuous discharge",
                "datasheet",
                "20",
                None,
                "A",
                "20 A at 25 °C",
            ),
            Spec(
                "charge",
                "Charge",
                "Standard: CCCV 1.25 A, 4.20 ±0.05 V, 125 mA cut-off. "
                "Rapid: CCCV 4 A, 4.20 ±0.05 V, 100 mA cut-off",
                "datasheet",
            ),
            v(
                "temp_discharge",
                "Discharge temperature",
                "datasheet",
                "-20",
                "75",
                "C",
                "-20 to 75 °C (recommended below 60 °C)",
            ),
            v(
                "temp_charge",
                "Charge temperature",
                "datasheet",
                "0",
                "50",
                "C",
                "0 to 50 °C (recommended below 45 °C)",
            ),
            v("weight", "Weight", "datasheet", "45", None, "g", "45.0 g max"),
            Spec("size", "Size", "Diameter 18.33 ±0.07 mm, height 64.85 ±0.15 mm", "datasheet"),
        ],
        pins=[
            (
                "+",
                "Positive terminal. Wire it through a holder to a charger or boost input",
                "datasheet",
            ),
            ("-", "Negative terminal. Wire it to ground", "datasheet"),
        ],
        dims=("64.85", "18.33", "18.33"),
    ),
    Item(
        slug=ADAFRUIT_POWERBOOST,
        category="power",
        manufacturer="Adafruit",
        model="2465",
        name="Adafruit PowerBoost 1000C (LiPo charger and 5 V boost)",
        description="Charges a 3.7 V LiPo or Li-ion cell from USB and boosts it to 5 V.",
        status="partial",
        notes=(
            "Power a 5 V board from a single LiPo or Li-ion cell: the cell goes to BAT (the JST "
            "jack), the 5V output goes to the board's 5 V pin, and the grounds are shared. "
            "Only BAT, GND and 5V are modelled here. The board also has a micro-USB charging "
            "input, an enable pin (EN, grounded to switch the output off) and a low-battery "
            "output (LBO, low under 3.2 V); wire those by hand. The page gives no absolute "
            "maximum ratings and no continuous output current rating: it says 1000 mA or more "
            "is available from a 3.7 V cell. Don't power the board from USB at the same time as "
            "its 5 V pin."
        ),
        sources={
            "product": (
                "Adafruit product 2465",
                "https://www.adafruit.com/product/2465",
            ),
            "guide": (
                "Adafruit PowerBoost 1000C guide, overview and pinouts",
                "https://learn.adafruit.com/adafruit-powerboost-1000c-load-share-usb-charge-boost/pinouts",
            ),
        },
        specs=[
            v(
                "supply_in",
                "Battery input (BAT)",
                "guide",
                "3",
                "4.2",
                "V",
                "3.0 V (near dead) to 4.2 V (fully charged) from one Li cell",
            ),
            v(
                "vout",
                "Output voltage (5V)",
                "guide",
                "5",
                "5.2",
                "V",
                "About 5.2 V while running; may dip to 5 V above roughly 500 mA",
            ),
            Spec(
                "output_current",
                "Output current",
                "1000 mA or more from a 3.7 V cell (2 A internal switch, about 2.5 A peak "
                "limiting); no continuous rating is stated",
                "product",
            ),
            v(
                "charge_current_max",
                "Charge current",
                "guide",
                "1000",
                None,
                "mA",
                "1000 mA maximum (the MCP73871 charger is rated to 1.8 A)",
            ),
            v(
                "usb_in",
                "USB charging input",
                "guide",
                "4.75",
                "5.25",
                "V",
                "4.75 to 5.25 V on the micro-USB jack",
            ),
            v(
                "low_battery",
                "Low-battery threshold",
                "guide",
                "3.2",
                None,
                "V",
                "The LBO output drops to 0 V below 3.2 V",
            ),
            Spec("efficiency", "Efficiency", "90% or more in most cases", "product"),
            Spec(
                "switching", "Switching frequency", "700 kHz (TPS61090 boost converter)", "product"
            ),
            Spec(
                "quiescent",
                "Quiescent current",
                "5 mA enabled with the power LED on; 20 µA disabled",
                "product",
            ),
            v("weight", "Weight", "product", "6", None, "g", "6 g"),
            Spec("size", "Size", "23 x 45 x 10 mm assembled with the USB-A jack", "product"),
        ],
        pins=[
            ("BAT", "Battery input, from a 3.7 V LiPo or Li-ion cell", "guide"),
            ("GND", "Power ground, shared by input and output", "guide"),
            ("5V", "Boosted 5 V output, about 5.2 V", "guide"),
        ],
        dims=("45", "23", "10"),
    ),
]

# (slug, pin name) -> (electrical kind, optional)
BATTERY_PIN_KINDS: dict[tuple[str, str], tuple[str, bool]] = {
    (ENERGIZER_522, "+"): ("power_out", False),
    (ENERGIZER_522, "-"): ("ground", False),
    (ADAFRUIT_4XAA, "+"): ("power_out", False),
    (ADAFRUIT_4XAA, "-"): ("ground", False),
    (ADAFRUIT_LIPO_1200, "+"): ("power_out", False),
    (ADAFRUIT_LIPO_1200, "-"): ("ground", False),
    (SAMSUNG_25R, "+"): ("power_out", False),
    (SAMSUNG_25R, "-"): ("ground", False),
    (ADAFRUIT_POWERBOOST, "BAT"): ("power", False),
    (ADAFRUIT_POWERBOOST, "GND"): ("ground", False),
    (ADAFRUIT_POWERBOOST, "5V"): ("power_out", False),
}

BATTERY_SUBCATEGORIES: dict[str, tuple[str, str | None, str | None]] = {
    ENERGIZER_522: ("power-battery", None, None),
    ADAFRUIT_4XAA: ("power-battery", None, None),
    ADAFRUIT_LIPO_1200: ("power-battery", None, None),
    SAMSUNG_25R: ("power-battery", None, None),
    ADAFRUIT_POWERBOOST: ("power-battery", None, None),
}
