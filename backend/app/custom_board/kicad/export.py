"""The KiCad project for a custom board, as one ZIP: project, schematic, PCB, BOM and notes."""

import csv
import io
import zipfile
from dataclasses import dataclass

from app.custom_board.checks import BoardCheck, check_board
from app.custom_board.kicad import LIBRARY_TAG
from app.custom_board.kicad.netlist import ExportError, Netlist, expand
from app.custom_board.kicad.parts import OWN_LIBRARY, footprint_path
from app.custom_board.kicad.pcb import write_pcb, write_project
from app.custom_board.kicad.schematic import write_schematic
from app.schemas.project_spec import CustomBoard

NAME = "board"


def _bom(rows: list[list[str]]) -> str:
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(["Reference", "Value", "Footprint", "MPN", "Block", "Source", "Note"])
    writer.writerows(rows)
    return out.getvalue()


def _readme(check: BoardCheck) -> str:
    open_items = [f"- {f.message}" for f in check.findings if f.severity == "unknown"]
    lines = [
        "Ardiground custom board: KiCad project",
        "",
        "Open board.kicad_pro in KiCad 8 or later. The schematic connects parts with net",
        "labels; the PCB has the outline, mounting holes and every footprint placed in its",
        "block's group, with nothing routed. Arrange the parts, route the board, and run the",
        "design rules check before ordering.",
        "",
        "This is a design to review, not a manufacturing-ready board. Thermal, EMC and",
        "safety checks are not done.",
        "",
        "Still to confirm (from Ardiground's checks):",
        *(open_items or ["- Nothing."]),
        "",
        f"Symbols and footprints come from the KiCad libraries, tag {LIBRARY_TAG}",
        "(CC BY-SA 4.0 with an exception for designs made with them). Every block part",
        "lists its datasheet source in bom.csv and in the symbol's Source field.",
    ]
    return "\n".join(lines) + "\n"


OWN_LIBRARY_TABLE = (
    "(fp_lib_table\n"
    "  (version 7)\n"
    f'  (lib (name "{OWN_LIBRARY}")(type "KiCad")(uri "${{KIPRJMOD}}/{OWN_LIBRARY}.pretty")'
    '(options "")(descr "Footprints made by Ardiground"))\n'
    ")\n"
)


def export_kicad(board: CustomBoard, draft: bool = False) -> bytes:
    """The ZIP. Raises ExportError when the board has errors or can't be drawn, unless `draft`
    is set: then a board with check errors is exported anyway, with a note listing them."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        made = project_files(board, allow_errors=draft)
        for name, text in made.files.items():
            archive.writestr(f"{NAME}/{name}", text)
        errors = [f.message for f in made.check.findings if f.severity == "error"]
        if errors:
            lines = [f"- {e}" for e in errors]
            note = (
                "DRAFT: the checks found errors in this design. Do not order or build it "
                "until they are fixed.\n\n" + "\n".join(lines) + "\n"
            )
            archive.writestr(f"{NAME}/DRAFT-ERRORS.txt", note)
    return buffer.getvalue()


@dataclass
class Project:
    files: dict[str, str]  # file name -> text
    netlist: Netlist
    check: BoardCheck


def project_files(board: CustomBoard, allow_errors: bool = False) -> Project:
    """The KiCad project's files, after the board's checks pass (or whatever they find, with
    `allow_errors`, for a draft)."""
    check = check_board(board)
    errors = [f.message for f in check.findings if f.severity == "error"]
    if errors and not allow_errors:
        raise ExportError("Fix the board first: " + " ".join(errors))
    netlist = expand(board)
    try:
        schematic, symbols = write_schematic(netlist, NAME, board.schematic)
    except ValueError as exc:
        raise ExportError(
            "Two symbols on the schematic touch, so their pins would join different nets "
            f"({exc}). Move them apart in the Schematic view."
        ) from exc
    try:
        pcb = write_pcb(netlist, board.outline, symbols, board.placement)
    except ValueError as exc:
        raise ExportError(str(exc)) from exc
    rows = [
        [
            c.ref,
            c.value,
            c.footprint,
            c.mpn or "",
            f"{c.group_label} {c.local_ref}",
            c.cite or "",
            c.note or "",
        ]
        for c in netlist.components
    ]
    own = sorted(
        {c.footprint for c in netlist.components if c.footprint.startswith(f"{OWN_LIBRARY}:")}
    )
    files = {
        f"{NAME}.kicad_pro": write_project(NAME, netlist),
        f"{NAME}.kicad_sch": schematic,
        f"{NAME}.kicad_pcb": pcb,
        "bom.csv": _bom(rows),
        "README.txt": _readme(check),
    }
    if own:
        # Ardiground's own footprints travel with the project, in a project library.
        files["fp-lib-table"] = OWN_LIBRARY_TABLE
        for lib_id in own:
            files[f"{OWN_LIBRARY}.pretty/{lib_id.split(':', 1)[1]}.kicad_mod"] = footprint_path(
                lib_id
            ).read_text(encoding="utf-8")
    return Project(files=files, netlist=netlist, check=check)
