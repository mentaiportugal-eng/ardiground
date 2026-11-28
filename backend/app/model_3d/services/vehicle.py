"""Whether a project describes something that drives on wheels, and on how many.

Used when the AI creates a project: a car or a wheeled robot gets the "vehicle" enclosure style
(a chassis with wheels under the electronics box) instead of a plain box.
"""

import re

# A thing that drives, in English, Portuguese and Spanish.
_VEHICLE = re.compile(
    r"\b(cars?|rc car|robot car|rovers?|vehicles?|buggy|truck|tank|line[- ]follower|"
    r"carro|carrinho|ve[ií]culo|coche|carrito)\b"
    r"|\b(wheels?|wheeled|rodas?|ruedas?)\b",
    re.IGNORECASE,
)
_THREE = re.compile(r"\b(3|three|tr[eê]s)[\s-]*(wheel|wheeled|roda|rueda)", re.IGNORECASE)
_FOUR = re.compile(
    r"\b(4|four|quatro|cuatro)[\s-]*(wheel|wheeled|roda|rueda)|\b4wd\b", re.IGNORECASE
)
# Two driven wheels and a caster: the usual hobby robot, three wheels on the ground.
_CASTER = re.compile(r"\b(caster|castor|ball wheel|roda boba|rodízio|rueda loca)\b", re.IGNORECASE)


def vehicle_wheels(*texts: str | None) -> int | None:
    """3 or 4 when the text describes a wheeled vehicle, None otherwise."""
    text = " ".join(t for t in texts if t)
    if not _VEHICLE.search(text):
        return None
    if _THREE.search(text) or _CASTER.search(text):
        return 3
    if _FOUR.search(text):
        return 4
    return 4
