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

import hashlib
import io
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.core.config import Settings
from app.custom_board.kicad import LIBRARY_TAG
from app.custom_board.kicad.export import NAME, project_files
from app.custom_board.kicad.netlist import ExportError, expand
from app.custom_board.kicad.pcb import (
    CLEARANCE_MM,
    EDGE_CLEARANCE_MM,
    MIN_TRACK_MM,
    ORIGIN,
    parts_off_board,
)
from app.custom_board.outline import inset, outline_polygon
from app.schemas.project_spec import BoardOutline, CustomBoard

BACKEND = Path(__file__).resolve().parents[3]
GERBER_LAYERS = (
    "F.Cu,B.Cu,In1.Cu,In2.Cu,F.Paste,B.Paste,F.Silkscreen,B.Silkscreen,F.Mask,B.Mask,Edge.Cuts"
)
JAVA_HEAP_MB = 512  # plenty for boards of a few hundred parts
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
path, session, grounds, narrowest = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4])
board = pcbnew.LoadBoard(path)
if not pcbnew.ImportSpecctraSES(board, session):
    sys.exit("KiCad couldn't read the autorouter's result.")
# The autorouter narrows a track to squeeze it between pins ("neck down"), sometimes below the
# board's minimum width. Widen those pieces back; the rules check below catches any clash.
for track in board.GetTracks():
    if track.GetClass() == "PCB_TRACK" and track.GetWidth() < pcbnew.FromMM(narrowest):
        track.SetWidth(pcbnew.FromMM(narrowest))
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
    the same shape, smaller. KiCad still checks against the real edge."""
    ox, oy = ORIGIN
    inner = inset(outline_polygon(outline), EDGE_CLEARANCE_MM - CLEARANCE_MM)
    points = [(ox + x, oy + y) for x, y in inner]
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


# Bump when routing changes, so boards routed before are routed again.
ROUTING_VERSION = "7"


def routes_dir() -> Path:
    configured = os.environ.get("ARDIGROUND_ROUTE_CACHE")
    return Path(configured) if configured else Path(tempfile.gettempdir()) / "ardiground-routes"


def board_key(board: CustomBoard) -> str:
    """Identifies a design: the same board always routes to the same result."""
    design = json.dumps(board.model_dump(mode="json"), sort_keys=True, separators=(",", ":"))
    seed = f"{ROUTING_VERSION}|{LIBRARY_TAG}|{design}"
    return hashlib.sha256(seed.encode("utf-8")).hexdigest()[:32]


@dataclass
class Routed:
    """A routed board in its own folder: the KiCad project with tracks and ground planes,
    and KiCad's design rules check of it (drc.json)."""

    key: str
    folder: Path
    report: dict[str, Any]

    @property
    def pcb(self) -> Path:
        return self.folder / f"{NAME}.kicad_pcb"

    @property
    def unrouted(self) -> int:
        return len(self.report["unconnected_items"])

    @property
    def errors(self) -> list[str]:
        found = [v["description"] for v in self.report["violations"] if v["severity"] == "error"]
        return found + [v["description"] for v in self.report["schematic_parity"]]

    @property
    def warnings(self) -> list[str]:
        return sorted(
            {v["description"] for v in self.report["violations"] if v["severity"] != "error"}
        )


def route_board(board: CustomBoard, settings: Settings) -> Routed:
    """Routes the board, or returns the routing of the same design made before. A result with
    unrouted connections or rule errors is still returned, so it can be looked at."""
    tools = find_tools(settings)
    if isinstance(tools, str):
        raise FabricationError(tools)
    # Before the cache: a board routed with parts off it must not be handed back.
    try:
        netlist = expand(board)
    except ExportError as exc:
        raise FabricationError(str(exc)) from exc
    off = parts_off_board(netlist, board.outline, board.placement)
    if off:
        shown = ", ".join(off[:6]) + (" and more" if len(off) > 6 else "")
        raise FabricationError(
            f"{len(off)} parts don't fit on the board ({shown}). Make the board larger, or "
            "place parts by hand in the Board view: only parts on the board can be routed."
        )
    key = board_key(board)
    folder = routes_dir() / key
    report_path = folder / "drc.json"
    if report_path.is_file():
        return Routed(key, folder, json.loads(report_path.read_text(encoding="utf-8")))
    try:
        project = project_files(board)
    except ExportError as exc:
        raise FabricationError(str(exc)) from exc
    timeout = settings.fabrication_timeout_seconds
    routes_dir().mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=f"{key}-", dir=routes_dir()))
    try:
        for name, text in project.files.items():
            (work / name).parent.mkdir(parents=True, exist_ok=True)
            (work / name).write_text(text, encoding="utf-8", newline="\n")
        pcb, dsn, ses = work / f"{NAME}.kicad_pcb", work / f"{NAME}.dsn", work / f"{NAME}.ses"
        (work / "to_dsn.py").write_text(TO_DSN, encoding="utf-8")
        (work / "from_ses.py").write_text(FROM_SES, encoding="utf-8")
        _run([tools.kicad_python, "to_dsn.py", pcb, dsn], work, timeout, "Preparing for routing")
        keep_off_edge(dsn, board.outline)
        _run(
            # A fixed heap: Java otherwise reserves a quarter of the memory, which fails
            # on a machine whose page file can't grow.
            [tools.java, f"-Xmx{JAVA_HEAP_MB}m", "-jar", tools.freerouting, "-de", dsn, "-do", ses,
             "-mp", str(ROUTING_PASSES), "--gui.enabled=false"],
            work, timeout, "Autorouting",
        )  # fmt: skip
        if not ses.is_file():
            raise FabricationError("The autorouter finished without a result.")
        grounds = ",".join(sorted(project.netlist.ground_nets))
        _run(
            [tools.kicad_python, "from_ses.py", pcb, ses, grounds, str(MIN_TRACK_MM)],
            work,
            timeout,
            "Importing routes",
        )
        _run(
            [tools.kicad_cli, "pcb", "drc", "--format", "json", "--schematic-parity",
             "--severity-all", "-o", work / "drc.json", pcb],
            work, timeout, "The design rules check",
        )  # fmt: skip
        try:
            work.rename(folder)
        except OSError:  # routed meanwhile by another request: keep theirs
            shutil.rmtree(work, ignore_errors=True)
    except BaseException:
        shutil.rmtree(work, ignore_errors=True)
        raise
    return Routed(key, folder, json.loads(report_path.read_text(encoding="utf-8")))


def fabricate(board: CustomBoard, settings: Settings) -> Fabrication:
    routed = route_board(board, settings)
    if routed.unrouted:
        raise FabricationError(
            f"The autorouter left {routed.unrouted} connections unrouted. Move parts to give "
            "the tracks room, make the board larger or use 4 copper layers, or route it in "
            "KiCad from the KiCad project."
        )
    if routed.errors:
        raise FabricationError(
            "The routed board fails KiCad's checks: " + "; ".join(routed.errors[:5])
        )
    project = project_files(board)
    timeout = settings.fabrication_timeout_seconds
    tools = find_tools(settings)
    if isinstance(tools, str):
        raise FabricationError(tools)
    with tempfile.TemporaryDirectory(prefix="ardiground-fab-") as tmp:
        work = Path(tmp)
        pcb = work / f"{NAME}.kicad_pcb"
        shutil.copy(routed.pcb, pcb)
        for name, text in project.files.items():
            if name != f"{NAME}.kicad_pcb":
                (work / name).parent.mkdir(parents=True, exist_ok=True)
                (work / name).write_text(text, encoding="utf-8", newline="\n")
        fab = work / "fabrication"
        fab.mkdir()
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
            _run([tools.kicad_cli, "pcb", "export", *args, pcb], work, timeout, what)

        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            for name in project.files:
                archive.write(work / name, f"{NAME}/kicad/{name}")
            for path in sorted(fab.iterdir()):
                archive.write(path, f"{NAME}/fabrication/{path.name}")
            archive.write(work / "bom.csv", f"{NAME}/fabrication/{NAME}-bom.csv")
            archive.write(work / "preview.svg", f"{NAME}/preview.svg")
            archive.write(routed.folder / "drc.json", f"{NAME}/drc.json")
            archive.writestr(
                f"{NAME}/README.txt", _readme(project.files["README.txt"], routed.warnings)
            )
        return Fabrication(zip=buffer.getvalue(), tracks_routed=True, warnings=routed.warnings)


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
