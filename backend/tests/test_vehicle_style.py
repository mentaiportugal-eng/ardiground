"""Projects that drive on wheels get a chassis in the 3D model instead of a plain box."""

import pytest

from app.model_3d.services.vehicle import vehicle_wheels
from app.schemas.project_spec import EnclosureConfig


@pytest.mark.parametrize(
    ("text", "wheels"),
    [
        ("create a remote controled car, the car should have 3 wheels", 3),
        ("A three-wheeled robot that follows a line", 3),
        ("a robot car with two motors and a caster", 3),
        ("Carrinho com 3 rodas e sensor de distância", 3),
        ("A 4WD rover that climbs small steps", 4),
        ("an RC car", 4),
        ("Coche teledirigido de cuatro ruedas", 4),
    ],
)
def test_wheeled_projects_are_vehicles(text: str, wheels: int) -> None:
    assert vehicle_wheels(text) == wheels


@pytest.mark.parametrize(
    "text",
    [
        "A kids pomodoro timer with a buzzer",
        "Greenhouse monitor",
        "A desk clock that shows the weather",
    ],
)
def test_other_projects_keep_the_box(text: str) -> None:
    assert vehicle_wheels(text) is None


def test_the_vehicle_style_is_part_of_the_spec() -> None:
    config = EnclosureConfig(style="vehicle", wheels=3)
    assert config.model_dump()["wheels"] == 3
    with pytest.raises(ValueError):
        EnclosureConfig(style="vehicle", wheels=6)
