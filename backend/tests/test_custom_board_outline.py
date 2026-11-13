"""Board shapes: the outline model, its geometry, and outlines read from DXF drawings."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.custom_board.dxf import DxfError, outline_from_dxf
from app.custom_board.outline import box_inside, hole_positions, inset, outline_polygon
from app.schemas.project_spec import BoardOutline

L_SHAPE = [(0, 0), (70, 0), (70, 40), (120, 40), (120, 100), (0, 100)]


def dxf(entities: str, units: int = 4) -> str:
    return (
        f"0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n{units}\n0\nENDSEC\n"
        f"0\nSECTION\n2\nENTITIES\n{entities}0\nENDSEC\n0\nEOF\n"
    )


def entity(kind: str, **codes: Any) -> str:
    body = "".join(
        f"{c}\n{v}\n"
        for c, values in codes.items()
        for v in (values if isinstance(values, list) else [values])
    )
    return f"0\n{kind}\n8\n0\n" + body.replace("c", "")


# ---- The model


@pytest.mark.parametrize(
    "outline",
    [
        {"shape": "circle", "width_mm": 80, "height_mm": 60},  # a circle's width is its height
        {"shape": "polygon", "points": [(0, 0), (10, 0)]},  # too few points
        {
            "shape": "polygon",
            "width_mm": 10,
            "height_mm": 10,
            "points": [(0, 0), (10, 10), (10, 0), (0, 10)],
        },
        {
            "shape": "polygon",
            "width_mm": 50,
            "height_mm": 50,
            "points": [(0, 0), (60, 0), (60, 50)],
        },
        {"shape": "rectangle", "points": [(0, 0), (1, 0), (0, 1)]},
    ],
    ids=[
        "circle-not-round",
        "too-few",
        "crosses-itself",
        "outside-its-size",
        "points-on-a-rectangle",
    ],
)
def test_bad_outlines_are_refused(outline: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        BoardOutline.model_validate(outline)


def test_shapes_become_polygons_with_holes_inside() -> None:
    rounded = outline_polygon(BoardOutline(width_mm=100, height_mm=80, corner_radius_mm=5))
    assert min(p[0] for p in rounded) == pytest.approx(0) and max(
        p[1] for p in rounded
    ) == pytest.approx(80)
    for outline in (
        BoardOutline(shape="circle", width_mm=80, height_mm=80),
        BoardOutline(shape="polygon", width_mm=120, height_mm=100, points=L_SHAPE),
    ):
        polygon = outline_polygon(outline)
        holes = hole_positions(outline)
        assert len(holes) == 4
        for x, y in holes:
            assert box_inside((x - 2.6, y - 2.6, x + 2.6, y + 2.6), polygon), (x, y)


def test_the_inset_outline_follows_the_shape() -> None:
    inner = inset([(float(x), float(y)) for x, y in L_SHAPE], 0.3)
    assert inner[3] == pytest.approx((119.7, 40.3))  # the step moves in and down with it
    assert inner[2] == pytest.approx((69.7, 40.3))


def test_a_notch_keeps_parts_out() -> None:
    polygon = [(float(x), float(y)) for x, y in L_SHAPE]
    assert box_inside((10, 10, 30, 30), polygon)
    assert not box_inside((80, 10, 100, 30), polygon)  # in the cut-away corner
    assert not box_inside((60, 30, 80, 50), polygon)  # across the step


# ---- DXF


def test_a_closed_polyline_in_inches_with_a_rounded_corner() -> None:
    # 4 x 3 inches, the last corner rounded by a quarter circle (bulge tan(90/4)).
    text = dxf(
        entity(
            "LWPOLYLINE",
            c90=5,
            c70=1,
            c10=[0, 4, 4, 0.5, 0],
            c20=[0, 0, 3, 3, 2.5],
            c42=[0, 0, 0, 0.41421356, 0],
        ),
        units=1,
    )
    outline = outline_from_dxf(text)
    assert outline.shape == "polygon"
    assert outline.width_mm == pytest.approx(101.6) and outline.height_mm == pytest.approx(76.2)
    assert len(outline.points) > 6  # the arc became several points


def test_lines_and_an_arc_that_join_up() -> None:
    lines = [
        ((0, 0), (70, 0)),
        ((70, 0), (70, 40)),
        ((70, 40), (110, 40)),
        ((120, 50), (120, 100)),
        ((120, 100), (0, 100)),
        ((0, 100), (0, 0)),
    ]
    body = "".join(entity("LINE", c10=a[0], c20=a[1], c11=b[0], c21=b[1]) for a, b in lines)
    body += entity("ARC", c10=110, c20=50, c40=10, c50=270, c51=360)  # joins (110, 40) to (120, 50)
    outline = outline_from_dxf(dxf(body))
    assert outline.width_mm == pytest.approx(120) and outline.height_mm == pytest.approx(100)
    # DXF's y points up; the board's points down from its top edge.
    assert (0.0, 0.0) in [(round(x, 3), round(y, 3)) for x, y in outline.points]


def test_a_circle() -> None:
    outline = outline_from_dxf(dxf(entity("CIRCLE", c10=50, c20=50, c40=30)))
    assert outline.width_mm == pytest.approx(60, abs=0.05)


@pytest.mark.parametrize(
    "text",
    [dxf(entity("LINE", c10=0, c20=0, c11=10, c21=0)), "not a drawing\n"],
    ids=["open", "garbage"],
)
def test_drawings_without_an_outline_are_refused(text: str) -> None:
    with pytest.raises(DxfError):
        outline_from_dxf(text)


def test_the_api_reads_a_dxf(authed: TestClient) -> None:
    files = {"file": ("case.dxf", dxf(entity("CIRCLE", c10=0, c20=0, c40=40)), "application/dxf")}
    response = authed.post("/api/v1/custom-board/outline/dxf", files=files)
    assert response.status_code == 200, response.text
    assert response.json()["shape"] == "polygon"
    bad = authed.post(
        "/api/v1/custom-board/outline/dxf", files={"file": ("x.dxf", "nope\n", "application/dxf")}
    )
    assert bad.status_code == 422
