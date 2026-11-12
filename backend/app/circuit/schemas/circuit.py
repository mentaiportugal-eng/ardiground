from typing import Literal

from pydantic import BaseModel, computed_field

from app.circuit.schemas.connection import Net
from app.circuit.schemas.pin_assignment import PinAssignment
from app.services.hardware.compatibility import Severity

CheckGroup = Literal["pins", "voltage", "gpio", "power", "ground", "missing"]
CircuitStatus = Literal["ok", "notes", "errors", "no_board"]


class CircuitCheck(BaseModel):
    group: CheckGroup
    severity: Severity
    message: str
    slugs: list[str] = []
    connection: int | None = None
    code: str = ""
    # The circuit is usable only if a person accepts this, such as adding a resistor by hand.
    needs_confirmation: bool = False

    @computed_field  # type: ignore[prop-decorator]
    @property
    def key(self) -> str:
        return f"{self.code}:{','.join(sorted(self.slugs))}"


class PowerSummary(BaseModel):
    rails: list[str]
    known_current_ma: float
    unknown_parts: list[str]


class BoardWiring(BaseModel):
    """What one extra board's code needs from the wiring. The main board's is on the report."""

    instance_id: str
    pin_assignments: list[PinAssignment] = []
    nets: list[Net] = []


class CircuitReport(BaseModel):
    status: CircuitStatus
    checks: list[CircuitCheck]
    connection_count: int
    component_count: int
    nets: list[Net] = []
    pin_assignments: list[PinAssignment] = []
    # The same for each extra board, in the project's order.
    boards: list[BoardWiring] = []
    protocols: list[str] = []
    power: PowerSummary | None = None
