"""The electrical nets a circuit forms. Both canvas views and the wiring documents read these."""

from pydantic import BaseModel

from app.schemas.project_spec import SignalType


class NetMember(BaseModel):
    instance_id: str
    unit: int
    pin: str


class Net(BaseModel):
    name: str
    signal_type: SignalType
    voltage: float | None
    color: str
    members: list[NetMember]
