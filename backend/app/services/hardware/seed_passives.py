"""Generic parts whose value the person sets: a resistor and an adjustable power source.

They have no maker and no datasheet, so they carry no datasheet values. Their one number
(resistance, volts) is set per project (`ComponentInstance.value`) within the range in the part's
`settable` spec, and the circuit checks read it like any other recorded value. What they don't
model is said in each part's notes.
"""

from app.services.hardware.seed import Item, Spec, v

RESISTOR = "generic-resistor"
SUPPLY = "generic-adjustable-supply"

_GENERIC = (
    "Generic part: no maker and no datasheet. Its value is the one you set.",
    "",
)

PASSIVE_ITEMS: list[Item] = [
    Item(
        slug=RESISTOR,
        category="passive",
        manufacturer=None,
        model="Generic",
        name="Resistor (you set the value)",
        description="A resistor of any value from 1 ohm to 10 megohms. You set it per project.",
        status="partial",
        notes=(
            "A generic part: Ardiground models only its resistance. Its power rating and "
            "tolerance are not modelled, so choose a real resistor rated for the power the "
            "circuit puts across it (V squared over R). In series with an LED it sets the LED's "
            "current, which the circuit check reads against the LED's maximum."
        ),
        sources={"generic": _GENERIC},
        specs=[
            v(
                "resistance",
                "Resistance",
                "generic",
                "220",
                None,
                "ohm",
                "220 ohm unless you set it",
            ),
            Spec("settable", "Value you set", "resistance", "generic", "1", "10000000", "ohm"),
            Spec("default_value", "Default value", "220", "generic", "220", "220", "ohm"),
        ],
        pins=[
            ("A", "Terminal A. A resistor has no polarity", "generic"),
            ("B", "Terminal B", "generic"),
        ],
    ),
    Item(
        slug=SUPPLY,
        category="power",
        manufacturer=None,
        model="Generic",
        name="Adjustable power source (you set the voltage)",
        description="An ideal DC source from 0.5 V to 48 V, to try a circuit at other voltages.",
        status="partial",
        notes=(
            "A generic ideal source: it gives the voltage you set, and as much current as the "
            "circuit asks, so current limits and ripple are not checked. Set the voltage and the "
            "circuit checks it against every pin and part it powers, and warns when one cannot "
            "take it. Wire its plus to the board's VIN pin (or 5 V pin) and its minus to ground."
        ),
        sources={"generic": _GENERIC},
        specs=[
            v("vout", "Output voltage", "generic", "9", None, "V", "9 V unless you set it"),
            Spec("settable", "Value you set", "vout", "generic", "0.5", "48", "V"),
            Spec("default_value", "Default value", "9", "generic", "9", "9", "V"),
        ],
        pins=[
            ("+", "Positive output. Wire it to a supply input", "generic"),
            ("-", "Negative output. Wire it to ground", "generic"),
        ],
    ),
]

PASSIVE_PIN_KINDS: dict[tuple[str, str], tuple[str, bool]] = {
    (RESISTOR, "A"): ("passive", False),
    (RESISTOR, "B"): ("passive", False),
    (SUPPLY, "+"): ("power_out", False),
    (SUPPLY, "-"): ("ground", False),
}

PASSIVE_SUBCATEGORIES: dict[str, tuple[str, str | None, str | None]] = {
    RESISTOR: ("part-resistor", None, None),
    SUPPLY: ("power-supply", None, None),
}
