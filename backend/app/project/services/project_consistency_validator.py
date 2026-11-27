"""One verdict over wiring, firmware and the last build. A project isn't ready on partial proof."""

from collections.abc import Mapping, Sequence
from typing import Literal

from pydantic import BaseModel

from app.circuit.board_profiles import PROFILES
from app.circuit.schemas.circuit import CircuitReport
from app.circuit.services.circuit_validator import validate_circuit
from app.custom_board.modules import virtual_spec
from app.firmware.schemas.firmware import FirmwareReport
from app.firmware.services.arduino_compiler import source_hash
from app.firmware.services.firmware_validator import validate_firmware
from app.model_3d.schemas.model import ModelResolution
from app.model_3d.services.enclosure_validator import resolve_model
from app.models import FirmwareBuild
from app.safety.verdict import SafetyReport, circuit_safety
from app.schemas.project_spec import BOARD_INSTANCE_ID, EnclosureConfig, ProjectSpec
from app.services.hardware.compatibility import PartFacts

ProjectStatus = Literal["valid", "warning", "error", "requires_confirmation"]
BuildState = Literal["none", "stale", "passed", "failed", "unavailable"]


class BuildSummary(BaseModel):
    state: BuildState
    message: str
    size: str | None = None
    output: str = ""


class BoardValidation(BaseModel):
    """An extra board's code and build. The main board's are on the validation itself."""

    instance_id: str
    name: str
    firmware: FirmwareReport
    build: BuildSummary


class ProjectValidation(BaseModel):
    status: ProjectStatus
    ready: bool
    blocking: list[str]
    circuit: CircuitReport
    firmware: FirmwareReport
    build: BuildSummary
    model: ModelResolution
    boards: list[BoardValidation] = []
    # Would building this damage real hardware? From the circuit checks.
    safety: SafetyReport | None = None


def summarize_build(
    spec: ProjectSpec,
    latest: FirmwareBuild | Sequence[FirmwareBuild] | None,
    compile_reason: str | None,
    board_id: str = BOARD_INSTANCE_ID,
) -> BuildSummary:
    """One board's build: the newest kept build of exactly its current code."""
    slug = spec.board_slug(board_id)
    firmware = spec.firmware_of(board_id)
    if slug is None or firmware is None or not firmware.files:
        return BuildSummary(state="none", message="There's no code to compile yet.")
    # One build (or anything shaped like one, in tests) or the project's kept builds.
    kept: list[FirmwareBuild] = (
        [] if latest is None else list(latest) if isinstance(latest, list | tuple) else [latest]  # type: ignore[list-item]
    )
    digest = source_hash(slug, firmware.files, firmware.libraries)
    found = next((b for b in kept if b.source_hash == digest), None)
    if found is not None:
        state: BuildState = "passed" if found.status == "passed" else "failed"
        return BuildSummary(
            state=state, message=found.message, size=found.size, output=found.output
        )
    if compile_reason:
        return BuildSummary(state="unavailable", message=compile_reason)
    fqbn = PROFILES[slug].fqbn if slug in PROFILES else None
    if any(getattr(b, "fqbn", None) in (None, fqbn) for b in kept):
        return BuildSummary(
            state="stale", message="The code or board changed since the last build."
        )
    return BuildSummary(state="none", message="This code hasn't been compiled yet.")


def _firmware_blocking(firmware: FirmwareReport, build: BuildSummary) -> list[str]:
    blocking = [c.message for c in firmware.checks if c.severity == "error"]
    if firmware.status == "none":
        blocking.append("The project has no code yet.")
    if build.state == "failed":
        blocking.append("The last build failed.")
    elif build.state in ("none", "stale") and firmware.status != "none":
        blocking.append("The current code hasn't been compiled.")
    return blocking


def validate_project(
    spec: ProjectSpec,
    facts: Mapping[str, PartFacts],
    latest: FirmwareBuild | Sequence[FirmwareBuild] | None,
    compile_reason: str | None,
) -> ProjectValidation:
    """`latest` is the project's kept builds (or one build); each board finds its own."""
    # A custom board with library modules is checked as the development-board circuit its
    # controller stands in for; its code and builds stay the custom board's own.
    testable = virtual_spec(spec, facts)
    circuit = validate_circuit(testable or spec, facts)
    firmware = validate_firmware(spec, facts)
    build = summarize_build(spec, latest, compile_reason)
    main_slug = spec.board.slug if spec.board else ""
    main_name = facts[main_slug].name if main_slug in facts else "Main board"
    boards = [
        BoardValidation(
            instance_id=extra.instance_id,
            name=extra.label or (facts[extra.slug].name if extra.slug in facts else extra.slug),
            firmware=validate_firmware(spec, facts, extra.instance_id),
            build=summarize_build(spec, latest, compile_reason, extra.instance_id),
        )
        for extra in spec.boards
    ]
    confirmed = set(spec.confirmed_checks)

    blocking: list[str] = []
    if circuit.status == "no_board":
        blocking.append("No board is selected.")
    blocking += [c.message for c in circuit.checks if c.severity == "error"]
    blocking += [
        c.message
        for c in circuit.checks
        if c.group in ("missing", "ground") and c.severity == "warning"
    ]
    main = _firmware_blocking(firmware, build)
    # With more than one board, each board's problems say which board they are about.
    blocking += [f"{main_name}: {m}" for m in main] if boards else main
    for board in boards:
        blocking += [f"{board.name}: {m}" for m in _firmware_blocking(board.firmware, board.build)]
    unconfirmed = [c for c in circuit.checks if c.needs_confirmation and c.key not in confirmed]

    status: ProjectStatus
    every_firmware = [firmware, *(b.firmware for b in boards)]
    every_build = [build, *(b.build for b in boards)]
    if (
        any(c.severity == "error" for c in circuit.checks)
        or any(f.status == "error" for f in every_firmware)
        or any(b.state == "failed" for b in every_build)
    ):
        status = "error"
    elif unconfirmed:
        status = "requires_confirmation"
    elif (
        blocking or circuit.status == "notes" or any(f.status == "warning" for f in every_firmware)
    ):
        status = "warning"
    else:
        status = "valid"
    ready = not blocking and not unconfirmed and all(b.state == "passed" for b in every_build)
    return ProjectValidation(
        safety=circuit_safety(circuit.checks),
        status=status,
        ready=ready,
        blocking=[*blocking, *(c.message for c in unconfirmed)],
        circuit=circuit,
        firmware=firmware,
        build=build,
        model=resolve_model(spec.enclosure or EnclosureConfig(), spec, facts),
        boards=boards,
    )
