"""One verdict over wiring, firmware and the last build. A project isn't ready on partial proof."""

from collections.abc import Mapping
from typing import Literal

from pydantic import BaseModel

from app.circuit.schemas.circuit import CircuitReport
from app.circuit.services.circuit_validator import validate_circuit
from app.firmware.schemas.firmware import FirmwareReport
from app.firmware.services.arduino_compiler import source_hash
from app.firmware.services.firmware_validator import validate_firmware
from app.model_3d.schemas.model import ModelResolution
from app.model_3d.services.enclosure_validator import resolve_model
from app.models import FirmwareBuild
from app.schemas.project_spec import EnclosureConfig, ProjectSpec
from app.services.hardware.compatibility import PartFacts

ProjectStatus = Literal["valid", "warning", "error", "requires_confirmation"]
BuildState = Literal["none", "stale", "passed", "failed", "unavailable"]


class BuildSummary(BaseModel):
    state: BuildState
    message: str
    size: str | None = None
    output: str = ""


class ProjectValidation(BaseModel):
    status: ProjectStatus
    ready: bool
    blocking: list[str]
    circuit: CircuitReport
    firmware: FirmwareReport
    build: BuildSummary
    model: ModelResolution


def summarize_build(
    spec: ProjectSpec, latest: FirmwareBuild | None, compile_reason: str | None
) -> BuildSummary:
    if not spec.firmware.files or spec.board is None:
        return BuildSummary(state="none", message="There's no code to compile yet.")
    if latest is not None and latest.source_hash == source_hash(
        spec.board.slug, spec.firmware.files, spec.firmware.libraries
    ):
        state: BuildState = "passed" if latest.status == "passed" else "failed"
        return BuildSummary(
            state=state, message=latest.message, size=latest.size, output=latest.output
        )
    if compile_reason:
        return BuildSummary(state="unavailable", message=compile_reason)
    if latest is not None:
        return BuildSummary(
            state="stale", message="The code or board changed since the last build."
        )
    return BuildSummary(state="none", message="This code hasn't been compiled yet.")


def validate_project(
    spec: ProjectSpec,
    facts: Mapping[str, PartFacts],
    latest: FirmwareBuild | None,
    compile_reason: str | None,
) -> ProjectValidation:
    circuit = validate_circuit(spec, facts)
    firmware = validate_firmware(spec, facts)
    build = summarize_build(spec, latest, compile_reason)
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
    blocking += [c.message for c in firmware.checks if c.severity == "error"]
    if firmware.status == "none":
        blocking.append("The project has no code yet.")
    if build.state == "failed":
        blocking.append("The last build failed.")
    elif build.state in ("none", "stale") and firmware.status != "none":
        blocking.append("The current code hasn't been compiled.")
    unconfirmed = [c for c in circuit.checks if c.needs_confirmation and c.key not in confirmed]

    status: ProjectStatus
    if (
        any(c.severity == "error" for c in circuit.checks)
        or firmware.status == "error"
        or build.state == "failed"
    ):
        status = "error"
    elif unconfirmed:
        status = "requires_confirmation"
    elif blocking or circuit.status == "notes" or firmware.status == "warning":
        status = "warning"
    else:
        status = "valid"
    ready = not blocking and not unconfirmed and build.state in ("passed", "unavailable")
    return ProjectValidation(
        status=status,
        ready=ready and build.state == "passed",
        blocking=[*blocking, *(c.message for c in unconfirmed)],
        circuit=circuit,
        firmware=firmware,
        build=build,
        model=resolve_model(spec.enclosure or EnclosureConfig(), spec, facts),
    )
