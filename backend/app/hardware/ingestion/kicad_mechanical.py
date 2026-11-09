"""Board outlines, mounting holes and pad positions from KiCad's footprints.

Writes to the product's own record, so the 3D view and enclosure checks share one definition. A
footprint only counts as verified if its outline matches the size the manufacturer publishes.
"""

import re
import urllib.parse
from collections.abc import Callable, Iterable
from datetime import UTC, datetime
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.hardware.ingestion.base_importer import Importer, RawProduct
from app.models import Component, ImportRun

LICENSE = "CC-BY-SA-4.0"
USER_AGENT = "Ardiground-catalogue-importer"
RAW = "https://gitlab.com/kicad/libraries/kicad-footprints/-/raw/master/Module.pretty/"
BLOB = "https://gitlab.com/kicad/libraries/kicad-footprints/-/blob/master/Module.pretty/"
OUTLINE_TOLERANCE_MM = 1.0
# A line counts as a board edge only if it runs at least this share of the board's width.
MIN_EDGE = 0.25

# Only boards whose footprint is unmistakably that product.
BOARD_FOOTPRINTS = {
    "arduino-uno-r3": "Arduino_UNO_R3_WithMountingHoles",
    "arduino-nano": "Arduino_Nano_WithMountingHoles",
    "raspberry-pi-pico": "RaspberryPi_Pico_Common_THT",
}

Fetch = Callable[[str], str]

_NUMBER = r"(-?\d+(?:\.\d+)?)"
_LAYER = r"\(layer \"([^\"]+)\"\)"
_ENDS = rf"\(start {_NUMBER} {_NUMBER}\)\s+\(end {_NUMBER} {_NUMBER}\)"
_LINE = re.compile(rf"\(fp_line\s+{_ENDS}.*?{_LAYER}", re.DOTALL)
_POLY = re.compile(r"\(fp_poly\s+\(pts(.*?)\)\s*\(stroke.*?\(layer \"([^\"]+)\"\)", re.DOTALL)
_RECT = re.compile(rf"\(fp_rect\s+{_ENDS}.*?{_LAYER}", re.DOTALL)
_XY = re.compile(rf"\(xy {_NUMBER} {_NUMBER}\)")
_PAD = re.compile(
    rf"\(pad \"([^\"]*)\" (\w+) \w+\s+\(at {_NUMBER} {_NUMBER}(?: -?\d+(?:\.\d+)?)?\)"
    rf"\s+\(size {_NUMBER} {_NUMBER}\)\s*(?:\(drill(?: oval)? {_NUMBER})?"
)


def _fab_segments(source: str) -> list[tuple[float, float, float, float]]:
    """Every edge drawn on the fabrication layer."""
    segments: list[tuple[float, float, float, float]] = []
    for match in _LINE.finditer(source):
        if match.group(5) == "F.Fab":
            x1, y1, x2, y2 = (float(match.group(i)) for i in range(1, 5))
            segments.append((x1, y1, x2, y2))
    for match in _RECT.finditer(source):
        if match.group(5) == "F.Fab":
            x1, y1, x2, y2 = (float(match.group(i)) for i in range(1, 5))
            segments += [(x1, y1, x2, y1), (x2, y1, x2, y2), (x2, y2, x1, y2), (x1, y2, x1, y1)]
    for match in _POLY.finditer(source):
        if match.group(2) == "F.Fab":
            points = [(float(x), float(y)) for x, y in _XY.findall(match.group(1))]
            segments += [
                (ax, ay, bx, by)
                for (ax, ay), (bx, by) in zip(points, [*points[1:], points[0]], strict=True)
            ]
    return segments


def _trim_overhang(
    segments: list[tuple[float, float, float, float]],
    long_is_y: bool,
    low: float,
    high: float,
    short_span: float,
    expected_length: float | None,
) -> tuple[float, float]:
    """Connectors stick out past a board. Trim to a real edge at the published length, if any."""
    if expected_length is None or abs(high - low - expected_length) <= OUTLINE_TOLERANCE_MM:
        return low, high
    edges = []
    for x1, y1, x2, y2 in segments:
        along, across = ((y1, y2), (x1, x2)) if long_is_y else ((x1, x2), (y1, y2))
        if abs(along[0] - along[1]) < 0.01 and abs(across[0] - across[1]) >= MIN_EDGE * short_span:
            edges.append(along[0])
    best: tuple[float, float] | None = None
    best_error = OUTLINE_TOLERANCE_MM
    for edge in edges:
        for candidate in ((low, edge), (edge, high)):
            error = abs(candidate[1] - candidate[0] - expected_length)
            if error <= best_error:
                best, best_error = candidate, error
    return best or (low, high)


def parse_footprint(source: str, expected_length: float | None = None) -> dict[str, Any] | None:
    """Positions in millimetres from the board's corner, with the long side along x."""
    segments = _fab_segments(source)
    if not segments:
        return None
    xs = [v for s in segments for v in (s[0], s[2])]
    ys = [v for s in segments for v in (s[1], s[3])]
    left, right, top, bottom = min(xs), max(xs), min(ys), max(ys)
    turned = bottom - top > right - left
    if turned:
        top, bottom = _trim_overhang(segments, True, top, bottom, right - left, expected_length)
    else:
        left, right = _trim_overhang(segments, False, left, right, bottom - top, expected_length)
    span_x, span_y = right - left, bottom - top

    def place(x: float, y: float) -> tuple[float, float]:
        local_x, local_y = x - left, y - top
        return (
            (round(local_y, 3), round(span_x - local_x, 3))
            if turned
            else (round(local_x, 3), round(local_y, 3))
        )

    holes: list[dict[str, float]] = []
    pads: list[dict[str, Any]] = []
    for number, kind, x, y, size_x, _size_y, drill in _PAD.findall(source):
        at_x, at_y = place(float(x), float(y))
        if kind == "np_thru_hole":
            holes.append({"x": at_x, "y": at_y, "diameter": float(drill or size_x)})
        elif number:
            pads.append({"number": number, "x": at_x, "y": at_y, "through": kind == "thru_hole"})
    return {
        "length_mm": round(max(span_x, span_y), 3),
        "width_mm": round(min(span_x, span_y), 3),
        "holes": holes,
        "pads": pads,
    }


def matches_recorded(shape: dict[str, Any], component: Component) -> bool:
    if component.length_mm is None or component.width_mm is None:
        return False
    return bool(
        abs(float(component.length_mm) - shape["length_mm"]) <= OUTLINE_TOLERANCE_MM
        and abs(float(component.width_mm) - shape["width_mm"]) <= OUTLINE_TOLERANCE_MM
    )


class KiCadBoardShapes(Importer):
    """Updates existing boards rather than creating products, so it has its own run step."""

    name = "kicad-footprints"
    license = LICENSE

    def __init__(self, fetch: Fetch | None = None) -> None:
        self._fetch = fetch or self._get

    @staticmethod
    def _get(url: str) -> str:
        response = httpx.get(
            url, timeout=60, follow_redirects=True, headers={"User-Agent": USER_AGENT}
        )
        response.raise_for_status()
        return response.text

    def products(self) -> Iterable[RawProduct]:
        return ()

    def run(self, db: Session) -> ImportRun:
        run = ImportRun(source=self.name, license=self.license, status="running")
        db.add(run)
        db.commit()
        errors: list[str] = []
        for slug, footprint in BOARD_FOOTPRINTS.items():
            component = db.scalar(select(Component).where(Component.slug == slug))
            if component is None:
                continue
            file_name = urllib.parse.quote(f"{footprint}.kicad_mod")
            try:
                expected = float(component.length_mm) if component.length_mm else None
                shape = parse_footprint(self._fetch(RAW + file_name), expected)
            except httpx.HTTPError as error:
                run.rejected += 1
                errors.append(f"{slug}: {type(error).__name__}")
                continue
            if shape is None:
                run.rejected += 1
                errors.append(f"{slug}: no outline found")
                continue
            verified = matches_recorded(shape, component)
            mechanical = {
                **shape,
                "source_url": BLOB + file_name,
                "source_title": f"KiCad footprint: {footprint}",
                "license": LICENSE,
                "outline_matches_manufacturer_size": verified,
            }
            if component.mechanical == mechanical:
                run.unchanged += 1
                continue
            component.mechanical = mechanical
            if component.asset_status != "official":
                component.asset_status = "verified_recreated" if verified else "approximate"
            run.updated += 1
        run.errors = errors
        run.status = "finished"
        run.finished_at = datetime.now(UTC)
        db.commit()
        return run
