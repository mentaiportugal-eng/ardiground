"""The safe-to-build verdict: would building this damage real hardware?

It reads the findings of the deterministic checks (the circuit checks for a development-board
project, the board checks for an industrial board) and says, per part, what is at risk. It adds
no judgement of its own: each finding is sorted by its code into

- damage: something in the design can destroy a part (a voltage above a pin's limit, too much
  current from a pin or a rail, a short, a part past its rating);
- malfunction: the design won't work as built, though nothing is damaged (a supply too low);
- wear: it works, but parts run harder than their derated limits, or an LED is dim;
- unverified: a limit the catalogue doesn't record, so nobody checked it.

A clean report is not proof: it only covers the limits recorded for the parts in the project, and
it says so.
"""

from collections.abc import Iterable
from typing import Literal

from pydantic import BaseModel

Kind = Literal["damage", "malfunction", "wear", "unverified"]
Verdict = Literal["damage", "malfunction", "unproven", "clear"]

# An error with one of these codes can destroy hardware.
DAMAGE = {
    "signal_level",  # a part's output above a pin's voltage limit
    "pin_current",  # more current from a pin than it can give
    "rail_short",  # two supplies, or a supply and ground, joined
    "rail_current",  # a supply asked for more current than it is rated for
    "led_current",  # an LED past its maximum current
    "supply_over",  # a supply above what the part accepts
    "module_supply_over",
    "module_signal_level",
    "module_pin_current",
    "overstressed",  # a part past its rating
    "voltage_high",  # a block's input above its range
    "ground_short",
    "outputs_joined",
}
LIMITS = (
    "This covers the voltages, currents, pin roles and ratings recorded for the parts in this "
    "project. It is not a guarantee: a limit that isn't recorded can't be checked. Power a first "
    "build from a bench supply with a current limit."
)

HEADLINES: dict[Verdict, str] = {
    "damage": "Building this would likely damage hardware",
    "malfunction": "This won't work as built",
    "unproven": "No damage found, but not everything is proven",
    "clear": "No damage risks found",
}


class Risk(BaseModel):
    kind: Kind
    # What the finding is about: a part's name, an instance id, a net or a pin.
    where: str | None = None
    message: str
    code: str


class SafetyReport(BaseModel):
    verdict: Verdict
    headline: str
    risks: list[Risk]
    damage: int
    malfunction: int
    wear: int
    unverified: int
    limits: str = LIMITS


def kind_of(severity: str, code: str) -> Kind | None:
    """How a finding counts, or None when it is fine."""
    if severity in ("ok", "pass"):
        return None
    if severity == "unknown":
        return "unverified"
    if severity == "error":
        return "damage" if code in DAMAGE else "malfunction"
    return "wear"


_ORDER: dict[Kind, int] = {"damage": 0, "malfunction": 1, "wear": 2, "unverified": 3}


def build_report(findings: Iterable[tuple[str, str, str, str | None]]) -> SafetyReport:
    """From (severity, code, message, where) of every finding the checks made."""
    risks = [
        Risk(kind=kind, where=where, message=message, code=code)
        for severity, code, message, where in findings
        if (kind := kind_of(severity, code)) is not None
    ]
    risks.sort(key=lambda r: _ORDER[r.kind])
    count = {k: sum(1 for r in risks if r.kind == k) for k in _ORDER}
    verdict: Verdict
    if count["damage"]:
        verdict = "damage"
    elif count["malfunction"]:
        verdict = "malfunction"
    elif count["wear"] or count["unverified"]:
        verdict = "unproven"
    else:
        verdict = "clear"
    return SafetyReport(
        verdict=verdict,
        headline=HEADLINES[verdict],
        risks=risks,
        damage=count["damage"],
        malfunction=count["malfunction"],
        wear=count["wear"],
        unverified=count["unverified"],
    )


def circuit_safety(checks: Iterable[object]) -> SafetyReport:
    """The verdict for a development-board circuit, from its checks."""
    findings: list[tuple[str, str, str, str | None]] = []
    for check in checks:
        severity = str(getattr(check, "severity"))  # noqa: B009
        # A warning that needs a person to confirm it is unverified, not a known problem.
        if severity == "warning" and getattr(check, "needs_confirmation", False):
            severity = "unknown"
        slugs = list(getattr(check, "slugs", []) or [])
        findings.append(
            (
                severity,
                str(getattr(check, "code")),  # noqa: B009
                str(getattr(check, "message")),  # noqa: B009
                ", ".join(slugs) or None,
            )  # noqa: B009
        )
    return build_report(findings)
