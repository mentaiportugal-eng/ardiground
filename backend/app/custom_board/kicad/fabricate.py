"""From a custom board to the files a PCB factory needs, with KiCad and Freerouting.

1. The KiCad project is written as for the plain export (export.py).
2. KiCad's own Python (pcbnew) writes the board as a Specctra DSN for the autorouter.
3. Freerouting routes it, headless, and writes a Specctra session (SES).
4. pcbnew imports the session, pours a ground plane on both sides and saves the board.
5. kicad-cli runs the design rules check with schematic parity. Any error stops here.
6. kicad-cli writes Gerbers, drill files and the pick-and-place file.

KiCad (GPL-3.0) and Freerouting (GPL-3.0) run as separate programs, as Arduino CLI does;
nothing of theirs is linked into Ardiground. See docs/INTEGRATIONS.md.
"""

import io
import json
import math
import os
import shutil
import subprocess
import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path

from app.core.config import Settings
from app.custom_board.kicad.export import NAME, project_files
from app.custom_board.kicad.netlist import ExportError
from app.custom_board.kicad.pcb import CLEARANCE_MM, EDGE_CLEARANCE_MM, ORIGIN
from app.schemas.project_spec import BoardOutline, CustomBoard

BACKEND = Path(__file__).resolve().parents[3]
GERBER_LAYERS = (
    "F.Cu,B.Cu,In1.Cu,In2.Cu,F.Paste,B.Paste,F.Silkscreen,B.Silkscreen,F.Mask,B.Mask,Edge.Cuts"
)
ROUTING_PASSES = 30
PREVIEW_LAYERS = "F.Cu,B.Cu,Edge.Cuts,F.Silkscreen"

# Run by KiCad's Python, which has the pcbnew module. Arguments: board, DSN path.
TO_DSN = """
import sys, pcbnew
board = pcbnew.LoadBoard(sys.argv[1])
if not pcbnew.ExportSpecctraDSN(board, sys.argv[2]):
    sys.exit("KiCad couldn't write the board for the autorouter.")
"""

# Arguments: board, SES path, ground net names separated by commas (may be empty).
FROM_SES = """
import sys, pcbnew
path, session, grounds = sys.argv[1], sys.argv[2], sys.argv[3]
board = pcbnew.LoadBoard(path)
if not pcbnew.ImportSpecctraSES(board, session):
    sys.exit("KiCad couldn't read the autorouter's result.")
box = board.GetBoardEdgesBoundingBox()
corners = ((box.GetLeft(), box.GetTop()), (box.GetRight(), box.GetTop()),
           (box.GetRight(), box.GetBottom()), (box.GetLeft(), box.GetBottom()))
for name in [g for g in grounds.split(",") if g][:1]:
    net = board.FindNet(name)
    for layer in (pcbnew.F_Cu, pcbnew.B_Cu):
        zone = pcbnew.ZONE(board)
        zone.SetLayer(layer)
        zone.SetNet(net)
        # Every pad joins the plane solidly. Thermal relief spokes can end on a cut-off
        # scrap of plane after automatic routing, which fails the rules check; solid
        # connections are normal for factory soldering, though hand soldering a through-hole
        # pad on the plane needs more heat.
        zone.SetPadConnection(pcbnew.ZONE_CONNECTION_FULL)
        outline = zone.Outline()
        outline.NewOutline()
        for x, y in corners:
            outline.Append(x, y)
        board.Add(zone)
pcbnew.ZONE_FILLER(board).Fill(board.Zones())
if not pcbnew.SaveBoard(path, board):
    sys.exit("KiCad couldn't save the routed board.")
"""


class FabricationError(ValueError):
    """The board couldn't be made into factory files; the message says why."""


def keep_off_edge(dsn: Path, outline: BoardOutline) -> None:
    """Freerouting keeps only the track clearance from the board outline, but KiCad's rules
    want EDGE_CLEARANCE_MM. So the outline the router sees is moved in by the difference:
    the same rounded rectangle, smaller. KiCad still checks against the real edge."""
    inset = EDGE_CLEARANCE_MM - CLEARANCE_MM
    ox, oy = ORIGIN
    left, top = ox + inset, oy + inset
    right, bottom = ox + outline.width_mm - inset, oy + outline.height_mm - inset
    r = max(outline.corner_radius_mm - inset, 0.0)
    points: list[tuple[float, float]] = []
    corners = (
        (right - r, top + r, 90),
        (left + r, top + r, 180),
        (left + r, bottom - r, 270),
        (right - r, bottom - r, 0),
    )
    for cx, cy, start in corners:
        for step in range(9 if r else 1):
            a = math.radians(start + step * 10) if r else 0.0
            points.append((cx + r * math.cos(a), cy - r * math.sin(a)))
    points.append(points[0])
    # Specctra here: micrometres, y up.
    path = "  ".join(f"{round(x * 1000)} {round(-y * 1000)}" for x, y in points)
    text = dsn.read_text(encoding="utf-8")
    start = text.find("(boundary")
    if start < 0:
        raise FabricationError("The board for the autorouter has no outline.")
    depth, end = 0, start
    for end in range(start, len(text)):
        depth += {"(": 1, ")": -1}.get(text[end], 0)
        if depth == 0:
            break
    dsn.write_text(
        text[:start] + f"(boundary (path pcb 0  {path}))" + text[end + 1 :], encoding="utf-8"
    )


@dataclass(frozen=True)
class Tools:
    kicad_cli: Path
    kicad_python: Path
    java: Path
    freerouting: Path


def _first(*candidates: str | Path | None) -> Path | None:
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return Path(candidate)
    return None


def find_tools(settings: Settings) -> Tools | str:
    """The tools, or why fabrication isn't available on this server."""
    if settings.environment == "production" and not settings.compile_sandboxed:
        return "Fabrication is off until this server runs its tools in an isolated environment."
    installed = sorted(Path(os.environ.get("PROGRAMFILES", "C:/Program Files")).glob("KiCad/*/bin"))
    cli = _first(
        settings.kicad_cli_path,
        shutil.which("kicad-cli"),
        *(d / "kicad-cli.exe" for d in reversed(installed)),
    )
    if cli is None:
        return "KiCad isn't installed on this server. Set KICAD_CLI_PATH."
    # KiCad's Python sits next to kicad-cli on Windows and macOS builds.
    python = _first(cli.parent / "python.exe", cli.parent / "python3", cli.parent / "python")
    if python is None:
        return "KiCad's Python (with pcbnew) wasn't found next to kicad-cli."
    java = _first(settings.java_path, shutil.which("java"))
    if java is None:
        return "Java isn't installed on this server, so the autorouter can't run. Set JAVA_PATH."
    jars = sorted((BACKEND / ".tools" / "freerouting").glob("freerouting-*.jar"))
    jar = _first(settings.freerouting_jar, *reversed(jars))
    if jar is None:
        return "The Freerouting autorouter isn't installed. Set FREEROUTING_JAR."
    return Tools(kicad_cli=cli, kicad_python=python, java=java, freerouting=jar)


def fabrication_reason(settings: Settings) -> str | None:
    found = find_tools(settings)
    return found if isinstance(found, str) else None


def _run(args: list[str | Path], cwd: Path, timeout: int, what: str) -> str:
    try:
        done = subprocess.run(  # noqa: S603  # fixed tools, arguments are our own paths
            [str(a) for a in args],
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise FabricationError(f"{what} took longer than {timeout} seconds.") from exc
    if done.returncode != 0:
        detail = (done.stderr or done.stdout).strip().splitlines()[-3:]
        raise FabricationError(f"{what} failed: {' '.join(detail)}")
    return done.stdout


@dataclass
class Fabrication:
    zip: bytes
    tracks_routed: bool
    warnings: list[str]


def fabricate(board: CustomBoard, settings: Settings) -> Fabrication:
    tools = find_tools(settings)
    if isinstance(tools, str):
        raise FabricationError(tools)
    try:
        project = project_files(board)
    except ExportError as exc:
        raise FabricationError(str(exc)) from exc
    timeout = settings.fabrication_timeout_seconds
    with tempfile.TemporaryDirectory(prefix="ardiground-fab-") as tmp:
        work = Path(tmp)
        for name, text in project.files.items():
            (work / name).write_text(text, encoding="utf-8", newline="\n")
        pcb, dsn, ses = work / f"{NAME}.kicad_pcb", work / f"{NAME}.dsn", work / f"{NAME}.ses"
        (work / "to_dsn.py").write_text(TO_DSN, encoding="utf-8")
        (work / "from_ses.py").write_text(FROM_SES, encoding="utf-8")

        _run([tools.kicad_python, "to_dsn.py", pcb, dsn], work, timeout, "Preparing for routing")
        keep_off_edge(dsn, board.outline)
        _run(
            [tools.java, "-jar", tools.freerouting, "-de", dsn, "-do", ses,
             "-mp", str(ROUTING_PASSES), "--gui.enabled=false"],
            work, timeout, "Autorouting",
        )  # fmt: skip
        if not ses.is_file():
            raise FabricationError("The autorouter finished without a result.")
        grounds = ",".join(sorted(project.netlist.ground_nets))
        _run(
            [tools.kicad_python, "from_ses.py", pcb, ses, grounds],
            work,
            timeout,
            "Importing routes",
        )

        report_path = work / "drc.json"
        _run(
            [tools.kicad_cli, "pcb", "drc", "--format", "json", "--schematic-parity",
             "--severity-all", "-o", report_path, pcb],
            work, timeout, "The design rules check",
        )  # fmt: skip
        report = json.loads(report_path.read_text(encoding="utf-8"))
        errors = [v["description"] for v in report["violations"] if v["severity"] == "error"]
        unrouted = len(report["unconnected_items"])
        parity = [v["description"] for v in report["schematic_parity"]]
        if unrouted:
            raise FabricationError(
                f"The autorouter left {unrouted} connections unrouted. Make the board larger "
                "or use 4 copper layers, or route it in KiCad from the KiCad project."
            )
        if errors or parity:
            raise FabricationError(
                "The routed board fails KiCad's checks: " + "; ".join((errors + parity)[:5])
            )
        warnings = sorted({v["description"] for v in report["violations"]})

        fab = work / "fabrication"
        fab.mkdir()
        cli = tools.kicad_cli
        exports: list[tuple[str, list[str | Path]]] = [
            ("Writing Gerbers", ["gerbers", "--layers", GERBER_LAYERS, "-o", fab]),
            (
                "Writing drill files",
                ["drill", "--format", "excellon", "--excellon-separate-th", "--generate-map",
                 "--map-format", "gerberx2", "-o", fab],
            ),
            (
                "Writing the pick-and-place file",
                ["pos", "--format", "csv", "--units", "mm", "--side", "both", "--smd-only",
                 "-o", fab / f"{NAME}-pos.csv"],
            ),
            (
                "Drawing the preview",
                ["svg", "--layers", PREVIEW_LAYERS, "--mode-single", "--exclude-drawing-sheet",
                 "-o", work / "preview.svg"],
            ),
        ]  # fmt: skip
        for what, args in exports:
            _run([cli, "pcb", "export", *args, pcb], work, timeout, what)

        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            for name in project.files:
                if name != f"{NAME}.kicad_pcb":
                    archive.write(work / name, f"{NAME}/kicad/{name}")
            archive.write(pcb, f"{NAME}/kicad/{NAME}.kicad_pcb")
            for path in sorted(fab.iterdir()):
                archive.write(path, f"{NAME}/fabrication/{path.name}")
            archive.write(work / "bom.csv", f"{NAME}/fabrication/{NAME}-bom.csv")
            archive.write(work / "preview.svg", f"{NAME}/preview.svg")
            archive.write(report_path, f"{NAME}/drc.json")
            archive.writestr(f"{NAME}/README.txt", _readme(project.files["README.txt"], warnings))
        return Fabrication(zip=buffer.getvalue(), tracks_routed=True, warnings=warnings)


def _readme(base: str, warnings: list[str]) -> str:
    lines = [
        "Ardiground custom board: factory files",
        "",
        "fabrication/  Gerbers, drill files (plated and non-plated), the pick-and-place file",
        "              and the bill of materials. Upload them to your PCB maker.",
        "kicad/        The routed KiCad project, to review or change in KiCad 8 or later.",
        "preview.svg   The routed board, copper and silkscreen.",
        "drc.json      KiCad's design rules check of the routed board: no errors, every",
        "              connection routed, and the board matches the schematic.",
        "",
        "Routed automatically by Freerouting, with a ground plane on both sides that pads join",
        "solidly (no thermal relief). Parts were",
        "placed automatically in groups, not by an engineer: review the placement against",
        "each block's layout notes (User.Comments layer), above all the switching regulator's",
        "input capacitors and loop, before ordering.",
        "",
    ]
    if warnings:
        lines += ["KiCad's warnings (not errors):", *[f"- {w}" for w in warnings], ""]
    return "\n".join(lines) + "\n" + base
