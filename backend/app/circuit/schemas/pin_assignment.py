from pydantic import BaseModel

from app.schemas.project_spec import SignalType


class PinAssignment(BaseModel):
    """One signal's place on the board: the single fact firmware and circuit must agree on."""

    signal: str
    instance_id: str
    unit: int
    part_pin: str
    board_pin: str
    arduino_pin: str | None
    signal_type: SignalType
    voltage: float | None
