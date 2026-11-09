from typing import Literal

from pydantic import BaseModel

DimensionSource = Literal["recorded", "user", "estimated"]
CaseFace = Literal["front", "back", "left", "right"]


class Connector(BaseModel):
    """Where a cable plugs in. Catalogue documents name the connector but not its exact place."""

    kind: str
    face: CaseFace
    x: float
    y: float
    z: float
    width: float
    height: float
    confirmed: bool = False


class MechanicalHole(BaseModel):
    x: float
    y: float
    diameter: float


class MechanicalPad(BaseModel):
    number: str
    x: float
    y: float
    through: bool


class BoardMechanical(BaseModel):
    """Real board geometry from the product's record, in mm from the board's corner."""

    length_mm: float
    width_mm: float
    holes: list[MechanicalHole] = []
    pads: list[MechanicalPad] = []


class PlacedComponent(BaseModel):
    key: str
    instance_id: str
    unit: int
    slug: str
    name: str
    category: str
    mount: Literal["floor", "lid"]
    x: float
    y: float
    z: float
    length: float
    width: float
    height: float
    dims_source: DimensionSource
    height_known: bool
    opening: bool
    connectors: list[Connector] = []
    mechanical: BoardMechanical | None = None
    model_url: str | None = None
