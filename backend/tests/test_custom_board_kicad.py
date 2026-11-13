"""KiCad export for custom boards (docs/CUSTOM_BOARDS.md, milestone 4).

The files are read back and their connectivity rebuilt independently of the writer: in the
schematic from pin positions and the labels on them, in the PCB from each pad's net. With
KiCad installed (`kicad-cli` on PATH or KICAD_CLI set), KiCad's own checks run as well.
"""

import hashlib
import io
import json
import os
import shutil
import subprocess
import zipfile
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.custom_board.kicad import parts
from app.custom_board.kicad.export import export_kicad
from app.custom_board.kicad.netlist import ExportError, expand
from app.custom_board.kicad.sexpr import Expr, Sym, child, children, dump, head, parse
from app.custom_board.library import library
from app.schemas.project_spec import CustomBoard
from tests.test_custom_board_checks import _mcu_on_3v3, board, end

Files = dict[str, str]


def exported(document: dict[str, Any] | None = None) -> Files:
    data = export_kicad(CustomBoard.model_validate(document or board()))
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return {Path(n).name: archive.read(n).decode("utf-8") for n in archive.namelist()}


def expected() -> dict[tuple[str, str], str]:
    netlist = expand(CustomBoard.model_validate(board()))
    return {(c.ref, pin): net for c in netlist.components for pin, net in c.pins.items()}


def prop(expr: list[Expr], name: str) -> str:
    return next(str(p[2]) for p in children(expr, "property") if p[1] == name)


# ---- The s-expression reader and writer


def test_sexpr_round_trips_text_and_tokens() -> None:
    original: list[Expr] = [Sym("a"), 'quote " and \\ back', [Sym("at"), Sym("1.27"), Sym("-2")]]
    assert parse(dump(original)) == original
    fp = parts.footprint("Package_QFP:TQFP-32_7x7mm_P0.8mm")
    assert parse(dump(fp)) == fp


# ---- The copied library parts


def test_every_part_a_block_uses_is_copied_unchanged() -> None:
    manifest = parts.manifest()
    files = manifest["files"]
    assert isinstance(files, dict)
    for name, digest in files.items():
        assert hashlib.sha256((parts.PARTS / name).read_bytes()).hexdigest() == digest, name
    for block in library().values():
        for part in block.parts:
            assert parts.has_symbol(part.symbol), part.symbol
            assert parts.has_footprint(part.footprint), part.footprint
    assert (parts.PARTS / "LICENSE.md").is_file()


# ---- The schematic


def _schematic_connections(text: str) -> tuple[dict[tuple[str, str], str], set[tuple[str, str]]]:
    """(ref, pin) -> net from labels on pin ends, and pins carrying a no-connect flag."""
    sch = parse(text)
    library_symbols = {str(s[1]): s for s in children(child(sch, "lib_symbols") or [], "symbol")}
    labels = {
        (round(float(at[1]), 3), round(float(at[2]), 3)): str(label[1])
        for label in children(sch, "global_label")
        if (at := child(label, "at"))
    }
    flags = {
        (round(float(at[1]), 3), round(float(at[2]), 3))
        for nc in children(sch, "no_connect")
        if (at := child(nc, "at"))
    }
    connected: dict[tuple[str, str], str] = {}
    unconnected: set[tuple[str, str]] = set()
    for placed in children(sch, "symbol"):
        lib_id = child(placed, "lib_id")
        at = child(placed, "at")
        assert lib_id is not None and at is not None
        ref = prop(placed, "Reference")
        x, y = float(at[1]), float(at[2])
        unit_no = int(str((child(placed, "unit") or [None, "1"])[1]))
        base = str(lib_id[1]).split(":", 1)[1]
        for unit in children(library_symbols[str(lib_id[1])], "symbol"):
            drawn_unit, style = (int(v) for v in str(unit[1])[len(base) + 1 :].split("_"))
            if (
                style not in (0, 1)
                or drawn_unit not in (unit_no, 0)
                or (drawn_unit == 0 and unit_no != 1)
            ):
                continue
            for pin in children(unit, "pin"):
                assert not any(head(e) == "hide" or e == Sym("hide") for e in pin), (ref, pin)
                pin_at, number = child(pin, "at"), child(pin, "number")
                assert pin_at is not None and number is not None
                point = (round(x + float(pin_at[1]), 3), round(y - float(pin_at[2]), 3))
                if point in labels:
                    connected[(ref, str(number[1]))] = labels[point]
                elif point in flags or pin[1] == Sym("no_connect"):
                    unconnected.add((ref, str(number[1])))
                else:
                    pytest.fail(f"{ref} pin {number[1]} is neither labelled nor flagged")
    return connected, unconnected


def test_the_schematic_connects_exactly_the_board_nets() -> None:
    connected, _ = _schematic_connections(exported()["board.kicad_sch"])
    parts_only = {k: v for k, v in connected.items() if not k[0].startswith("#FLG")}
    assert parts_only == expected()


def test_supplies_from_off_the_board_carry_a_power_flag() -> None:
    connected, _ = _schematic_connections(exported()["board.kicad_sch"])
    flagged = {net for (ref, _), net in connected.items() if ref.startswith("#FLG")}
    # +5V comes through an inductor and GND from a connector: no output pin drives them.
    assert {"GND", "+5V"} <= flagged
    # The regulator's output pin drives +3V3.
    assert "+3V3" not in flagged


def test_each_symbol_records_its_source() -> None:
    sch = parse(exported()["board.kicad_sch"])
    placed = [s for s in children(sch, "symbol") if not prop(s, "Reference").startswith("#")]
    by_ref = {prop(s, "Reference"): s for s in placed}
    assert "Microchip" in prop(by_ref["U3"], "Source")
    assert prop(by_ref["U1"], "MPN") == "LMR36510ADDAR"
    assert prop(by_ref["U1"], "Ardiground") == "buck U1"


# ---- The PCB


def test_the_pcb_pads_carry_the_board_nets() -> None:
    pcb = parse(exported()["board.kicad_pcb"])
    declared = {str(n[2]) for n in children(pcb, "net")}
    found: dict[tuple[str, str], str] = {}
    for fp in children(pcb, "footprint"):
        ref = prop(fp, "Reference")
        for pad in children(fp, "pad"):
            net = child(pad, "net")
            if net is not None:
                assert str(net[2]) in declared
                if not str(net[2]).startswith("unconnected-("):
                    found[(ref, str(pad[1]))] = str(net[2])
    assert found == expected()


def test_the_pcb_has_an_outline_holes_and_links_to_the_schematic() -> None:
    files = exported()
    pcb, sch = parse(files["board.kicad_pcb"]), parse(files["board.kicad_sch"])
    edges = [
        e
        for e in children(pcb, "gr_line") + children(pcb, "gr_arc")
        if child(e, "layer") == [Sym("layer"), "Edge.Cuts"]
    ]
    assert len(edges) == 8  # four sides and four rounded corners
    holes = [fp for fp in children(pcb, "footprint") if prop(fp, "Reference").startswith("H")]
    assert len(holes) == 4
    assert all(Sym("board_only") in (child(fp, "attr") or []) for fp in holes)
    symbols = {
        prop(s, "Reference"): str(child(s, "uuid")[1])  # type: ignore[index]
        for s in children(sch, "symbol")
    }
    for fp in children(pcb, "footprint"):
        path = child(fp, "path")
        if path is not None:
            assert path[1] == f"/{symbols[prop(fp, 'Reference')]}"
    groups = {str(g[1]) for g in children(pcb, "group")}
    assert {"power", "buck", "ldo", "Controller", "Connectors"} <= groups
    uuids = [str(u[1]) for u in _all(pcb, "uuid")]
    assert len(uuids) == len(set(uuids)), "every item needs its own uuid"


def _all(expr: Expr, name: str) -> list[list[Expr]]:
    if not isinstance(expr, list):
        return []
    found = [expr] if head(expr) == name else []
    for e in expr:
        found += _all(e, name)
    return found


def test_four_layers_and_the_bom() -> None:
    document = board()
    document["outline"] = {"copper_layers": 4}
    files = exported(document)
    assert '"In1.Cu"' in files["board.kicad_pcb"]
    bom = files["bom.csv"].splitlines()
    assert bom[0].startswith("Reference,Value,Footprint,MPN")
    assert any(line.startswith("U1,LMR36510ADDA,") for line in bom)
    assert "choose a product" in files["README.txt"]


def test_the_same_board_exports_the_same_files() -> None:
    assert exported() == exported()


# ---- Refusals


def test_a_board_with_errors_is_not_exported() -> None:
    document = board()
    _mcu_on_3v3(document)
    with pytest.raises(ExportError, match="4.5–5.5 V"):
        export_kicad(CustomBoard.model_validate(document))


@pytest.mark.parametrize(
    ("change", "words"),
    [
        (lambda b: b["parts"][0].update(symbol="Device:NoSuchPart"), "symbol Device:NoSuchPart"),
        (lambda b: b["parts"][0].update(footprint="Resistor_SMD:R_9999"), "footprint"),
        (
            lambda b: b["nets"][0]["members"].__setitem__(0, {"instance_id": "J1", "port": "7"}),
            "no pin 7",
        ),
        (lambda b: b.update(outline={"mounting_hole_mm": 5.0}), "Mounting holes"),
    ],
)
def test_parts_that_cant_be_drawn_are_refused(change: Any, words: str) -> None:
    document = board()
    change(document)
    with pytest.raises(ExportError, match=words):
        export_kicad(CustomBoard.model_validate(document))


def test_the_api_returns_a_zip(authed: TestClient) -> None:
    response = authed.post("/api/v1/custom-board/kicad", json=board())
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/zip"
    assert zipfile.ZipFile(io.BytesIO(response.content)).testzip() is None
    document = board()
    _mcu_on_3v3(document)
    refused = authed.post("/api/v1/custom-board/kicad", json=document)
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "board_not_exportable"


# ---- KiCad's own checks, when KiCad is installed


def _kicad_cli() -> str | None:
    found = os.environ.get("KICAD_CLI") or shutil.which("kicad-cli")
    if found:
        return found
    installed = sorted(Path("C:/Program Files/KiCad").glob("*/bin/kicad-cli.exe"))
    return str(installed[-1]) if installed else None


@pytest.mark.skipif(_kicad_cli() is None, reason="KiCad isn't installed")
def test_kicad_finds_no_errors(tmp_path: Path) -> None:
    cli = _kicad_cli()
    assert cli is not None
    for name, text in exported().items():
        (tmp_path / name).write_text(text, encoding="utf-8")
    erc = subprocess.run(  # noqa: S603
        [
            cli,
            "sch",
            "erc",
            "--severity-error",
            "--exit-code-violations",
            "-o",
            str(tmp_path / "erc.rpt"),
            str(tmp_path / "board.kicad_sch"),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert erc.returncode == 0, (tmp_path / "erc.rpt").read_text(encoding="utf-8")
    report = kicad_drc(cli, tmp_path / "board.kicad_pcb")
    # Errors only: warnings are about this computer's KiCad libraries, which can differ
    # from the copies the files embed. Unrouted connections are expected before routing.
    assert [v for v in report["violations"] if v["severity"] == "error"] == []
    # Schematic parity: every footprint matches its symbol, pad by pad and net by net.
    assert report["schematic_parity"] == []
    assert report["unconnected_items"], "nothing is routed yet"


def kicad_drc(cli: str, pcb: Path) -> dict[str, Any]:
    out = pcb.with_suffix(".drc.json")
    subprocess.run(  # noqa: S603
        [
            cli,
            "pcb",
            "drc",
            "--format",
            "json",
            "--schematic-parity",
            "--severity-all",
            "-o",
            str(out),
            str(pcb),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    loaded: dict[str, Any] = json.loads(out.read_text(encoding="utf-8"))
    return loaded


def test_footprints_start_on_the_board_without_overlapping() -> None:
    from app.custom_board.kicad.pcb import ORIGIN, bounds

    pcb = parse(exported()["board.kicad_pcb"])
    width, height = 100.0, 80.0  # the default outline
    boxes = []
    for fp in children(pcb, "footprint"):
        at = child(fp, "at")
        assert at is not None
        left, top, right, bottom = bounds(str(fp[1]))
        x, y = float(at[1]), float(at[2])
        boxes.append((prop(fp, "Reference"), x + left, y + top, x + right, y + bottom))
    for ref, x0, y0, x1, y1 in boxes:
        assert ORIGIN[0] <= x0 and x1 <= ORIGIN[0] + width, ref
        assert ORIGIN[1] <= y0 and y1 <= ORIGIN[1] + height, ref
    for i, a in enumerate(boxes):
        for b in boxes[i + 1 :]:
            assert not (a[1] < b[3] and b[1] < a[3] and a[2] < b[4] and b[2] < a[4]), (a[0], b[0])


# ---- Placement chosen by the person

TURNED = {
    "buck/U1": {"x_mm": 40.0, "y_mm": 30.0, "rotation": 90},
    "mcu/U1": {"x_mm": 62.0, "y_mm": 52.0, "rotation": 270},
    "power/D1": {"x_mm": 20.0, "y_mm": 60.0, "rotation": 180},
}
PAD_DUMP = """
import sys, pcbnew
board = pcbnew.LoadBoard(sys.argv[1])
for fp in board.GetFootprints():
    for pad in fp.Pads():
        p = pad.GetPosition()
        print(fp.GetReference(), pad.GetNumber(), pcbnew.ToMM(p.x), pcbnew.ToMM(p.y), sep="|")
"""


def test_chosen_places_and_turns_are_used() -> None:
    from app.custom_board.kicad.pcb import ORIGIN

    document = board()
    document["placement"] = TURNED
    pcb = parse(exported(document)["board.kicad_pcb"])
    by_ref = {prop(fp, "Reference"): fp for fp in children(pcb, "footprint")}
    at = child(by_ref["U1"], "at")  # the buck converter is U1
    assert at == [Sym("at"), Sym("140"), Sym("130"), Sym("90")]
    assert ORIGIN == (100.0, 100.0)


@pytest.mark.skipif(_kicad_cli() is None, reason="KiCad isn't installed")
def test_turned_pads_land_where_kicad_puts_them(tmp_path: Path) -> None:
    """The board view draws pads with rotate(); KiCad must agree to the micrometre."""
    from app.custom_board.kicad.pcb import ORIGIN, rotate

    cli = _kicad_cli()
    assert cli is not None
    document = board()
    document["placement"] = TURNED
    files = exported(document)
    for name, text in files.items():
        (tmp_path / name).write_text(text, encoding="utf-8")
    (tmp_path / "pads.py").write_text(PAD_DUMP, encoding="utf-8")
    python = Path(cli).parent / "python.exe"
    out = subprocess.run(  # noqa: S603
        [str(python), "pads.py", "board.kicad_pcb"],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    # Thermal pads repeat one number at many positions, so compare lists per number.
    kicad: dict[tuple[str, str], list[tuple[float, float]]] = {}
    for line in out.splitlines():
        r, n, x, y = line.split("|")
        kicad.setdefault((r, n), []).append((float(x), float(y)))
    pcb = parse(files["board.kicad_pcb"])
    checked = 0
    for fp in children(pcb, "footprint"):
        ref, at = prop(fp, "Reference"), child(fp, "at")
        assert at is not None
        turn = int(float(at[3])) if len(at) > 3 else 0
        if not turn:
            continue
        ours: dict[str, list[tuple[float, float]]] = {}
        for pad in children(parts.footprint(str(fp[1])), "pad"):
            pad_at = child(pad, "at")
            assert pad_at is not None
            dx, dy = rotate(float(pad_at[1]), float(pad_at[2]), turn)
            ours.setdefault(str(pad[1]), []).append((float(at[1]) + dx, float(at[2]) + dy))
        for number, points in ours.items():
            got = [c for point in sorted(kicad[(ref, number)]) for c in point]
            want = [c for point in sorted(points) for c in point]
            assert got == pytest.approx(want, abs=1e-3), (ref, number)
            checked += len(points)
    assert checked > 40
    report = kicad_drc(cli, tmp_path / "board.kicad_pcb")
    assert [v for v in report["violations"] if v["severity"] == "error"] == []
    assert report["schematic_parity"] == []
    assert ORIGIN


def test_the_board_view_matches_the_pcb(authed: TestClient) -> None:
    from app.custom_board.kicad.pcb import ORIGIN

    document = board()
    document["placement"] = TURNED
    response = authed.post("/api/v1/custom-board/layout", json=document)
    assert response.status_code == 200, response.text
    view = response.json()
    parts_by_key = {p["key"]: p for p in view["parts"]}
    buck = parts_by_key["buck/U1"]
    assert (buck["x"], buck["y"], buck["rotation"], buck["chosen"]) == (40.0, 30.0, 90, True)
    assert not parts_by_key["buck/C1"]["chosen"]
    assert {p["net"] for p in buck["pads"]} >= {"+24V", "GND"}
    assert view["holes"][0] == {"x": 4.0, "y": 4.0, "diameter": 3.2}
    # Every part sits where the PCB file puts it.
    pcb = parse(exported(document)["board.kicad_pcb"])
    for fp in children(pcb, "footprint"):
        ref = prop(fp, "Reference")
        if ref.startswith("H"):
            continue
        at = child(fp, "at")
        assert at is not None
        part = next(p for p in view["parts"] if p["ref"] == ref)
        assert (float(at[1]) - ORIGIN[0], float(at[2]) - ORIGIN[1]) == pytest.approx(
            (part["x"], part["y"]), abs=1e-3
        )


# ---- Any KiCad part


def with_library_parts() -> dict[str, Any]:
    """The reference board plus parts from KiCad's library outside any block: a dual op-amp
    (three units, one unused) buffering a divider into an analog pin, an LED with its
    resistor, and a D-sub connector."""
    document = board()

    def part(instance_id: str, symbol: str, footprint: str, value: str) -> None:
        document["parts"].append(
            {"instance_id": instance_id, "symbol": symbol, "footprint": footprint, "value": value}
        )

    part("AMP1", "Amplifier_Operational:LM358", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "LM358")
    part("R1", "Device:R", "Resistor_SMD:R_0603_1608Metric", "10k")
    part("R2", "Device:R", "Resistor_SMD:R_0603_1608Metric", "10k")
    part("R3", "Device:R", "Resistor_SMD:R_0603_1608Metric", "1k")
    part("D1", "Device:LED", "LED_SMD:LED_0603_1608Metric", "green")
    part(
        "J9",
        "Connector:DE9_Receptacle",
        "Connector_Dsub:DSUB-9_Female_Horizontal_P2.77x2.84mm_EdgePinOffset9.40mm",
        "RS-232",
    )
    nets = {n["name"]: n["members"] for n in document["nets"]}
    nets["+5V"] += [end("AMP1", "8"), end("R1", "1")]
    nets["GND"] += [end("AMP1", "4"), end("R2", "2"), end("D1", "1"), end("J9", "5")]
    document["nets"] += [
        {"name": "DIV", "members": [end("R1", "2"), end("R2", "1"), end("AMP1", "3")]},
        {"name": "SENSE", "members": [end("AMP1", "1"), end("AMP1", "2"), end("mcu", "ADC6")]},
        {"name": "LED_DRIVE", "members": [end("mcu", "PB5"), end("R3", "1")]},
        {"name": "LED_A", "members": [end("R3", "2"), end("D1", "2")]},
        {"name": "RXD", "members": [end("J9", "2"), end("mcu", "PD0")]},
        {"name": "TXD", "members": [end("J9", "3"), end("mcu", "PD1")]},
    ]
    return document


def test_library_parts_are_drawn_with_every_unit() -> None:
    files = exported(with_library_parts())
    sch = parse(files["board.kicad_sch"])
    units = sorted(
        str(child(s, "unit")[1])  # type: ignore[index]
        for s in children(sch, "symbol")
        if prop(s, "Reference") == "U4"
    )
    assert units == ["1", "2", "3"]  # the LM358: two amplifiers and its power unit
    connected, _ = _schematic_connections(files["board.kicad_sch"])
    assert connected[("U4", "8")] == "+5V" and connected[("U4", "3")] == "DIV"


@pytest.mark.skipif(_kicad_cli() is None, reason="KiCad isn't installed")
def test_kicad_accepts_library_parts(tmp_path: Path) -> None:
    cli = _kicad_cli()
    assert cli is not None
    for name, text in exported(with_library_parts()).items():
        (tmp_path / name).write_text(text, encoding="utf-8")
    erc = subprocess.run(  # noqa: S603
        [cli, "sch", "erc", "--severity-error", "--exit-code-violations",
         "-o", str(tmp_path / "erc.rpt"), str(tmp_path / "board.kicad_sch")],
        capture_output=True, text=True, check=False,
    )  # fmt: skip
    assert erc.returncode == 0, (tmp_path / "erc.rpt").read_text(encoding="utf-8")
    report = kicad_drc(cli, tmp_path / "board.kicad_pcb")
    assert [v for v in report["violations"] if v["severity"] == "error"] == []
    assert report["schematic_parity"] == []


def test_the_library_can_be_searched(authed: TestClient) -> None:
    found = authed.get("/api/v1/custom-board/library/symbols", params={"q": "10k resistor"}).json()
    assert found[0]["lib_id"] == "Device:R" and found[0]["footprint_filters"] == "R_*"
    footprints = authed.get(
        "/api/v1/custom-board/library/footprints", params={"filters": "R_*", "pads": 2, "q": "0603"}
    ).json()
    assert "Resistor_SMD:R_0603_1608Metric" in [f["lib_id"] for f in footprints]
    pins = authed.get(
        "/api/v1/custom-board/library/pins", params={"symbol": "Amplifier_Operational:LM358"}
    ).json()
    assert {p["number"] for p in pins} == {str(n) for n in range(1, 9)}
    assert {p["unit"] for p in pins} == {1, 2, 3}
    missing = authed.get("/api/v1/custom-board/library/pins", params={"symbol": "Device:Nope"})
    assert missing.status_code == 404


# ---- The schematic view


def test_the_schematic_view_draws_symbols_and_follows_moves(authed: TestClient) -> None:
    document = board()
    document["schematic"] = {"buck/U1": {"x_mm": 300.0, "y_mm": 40.0}}
    response = authed.post("/api/v1/custom-board/schematic", json=document)
    assert response.status_code == 200, response.text
    view = response.json()
    by_key = {s["key"]: s for s in view["symbols"]}
    buck = by_key["buck/U1"]
    assert buck["chosen"] is True
    # Snapped to KiCad's 1.27 mm grid.
    assert (buck["x"], buck["y"]) == pytest.approx((299.72, 39.37))
    assert {p["net"] for p in buck["pins"]} >= {"+24V", "GND"}
    # Resistors drawn US-style: a zigzag polyline, not a rectangle.
    resistor = by_key["buck/R1"]
    assert resistor["graphics"] and all(g["kind"] == "polyline" for g in resistor["graphics"])
    assert "GND" in view["ground_nets"] and "+5V" in view["named_nets"]
    # The KiCad schematic puts the symbol at the same place.
    sch = parse(exported(document)["board.kicad_sch"])
    placed = next(s for s in children(sch, "symbol") if prop(s, "Ardiground") == "buck U1")
    assert [float(v) for v in child(placed, "at")[1:3]] == pytest.approx([299.72, 39.37])  # type: ignore[index]


def test_touching_symbols_are_refused_with_a_reason() -> None:
    document = board()
    # Two capacitors on different nets (VCC and BOOT) at one spot: their pins would touch.
    document["schematic"] = {
        "buck/C3": {"x_mm": 100.0, "y_mm": 100.0},
        "buck/C4": {"x_mm": 100.0, "y_mm": 100.0},
    }
    with pytest.raises(ExportError, match="Move them apart"):
        export_kicad(CustomBoard.model_validate(document))
