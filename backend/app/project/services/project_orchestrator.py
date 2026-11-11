"""Coordinates hardware, circuit and firmware so they all come from one specification."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from app.ai.providers.base import AIError
from app.ai.services.metering import MeteredLLM
from app.circuit.services.circuit_generator import generate_circuit
from app.core.config import Settings
from app.firmware.schemas.firmware import CompileResult
from app.firmware.services.arduino_compiler import compile_firmware
from app.firmware.services.firmware_generator import Compiler, generate_firmware
from app.model_3d.services.model_generator import with_default_enclosure
from app.schemas.project_spec import LibraryDependency, ProjectSpec, ShortText, SourceFile
from app.services.hardware.compatibility import PartFacts


@dataclass
class GeneratedProject:
    spec: ProjectSpec
    build: CompileResult | None
    problems: list[ShortText]


def compiler_for(settings: Settings) -> Compiler:
    def compile_with(
        board_slug: str,
        files: Sequence[SourceFile],
        libraries: Sequence[LibraryDependency] = (),
    ) -> CompileResult:
        return compile_firmware(settings, board_slug, files, libraries)

    return compile_with


def build_project(
    llm: MeteredLLM | None,
    settings: Settings,
    spec: ProjectSpec,
    facts: Mapping[str, PartFacts],
    project_name: str,
) -> GeneratedProject:
    """Wire the hardware, then write firmware for that exact wiring.

    A model failure doesn't lose the project: the circuit needs no model, and the caller records
    the reason so the user can regenerate the code later.
    """
    wired, problems = generate_circuit(with_default_enclosure(spec), facts)
    if llm is None:
        return GeneratedProject(
            wired, None, [*problems, "Code wasn't generated: AI isn't configured."]
        )
    if problems:
        return GeneratedProject(
            wired, None, [*problems, "Code wasn't generated: the circuit is incomplete."]
        )
    try:
        outcome = generate_firmware(
            llm,
            project_name=project_name,
            spec=wired,
            facts=facts,
            request=None,
            compiler=compiler_for(settings),
            attempts=settings.ai_max_validation_attempts,
        )
    except AIError as error:
        return GeneratedProject(wired, None, [f"Code wasn't generated: {error.message}"])
    notes: list[str] = []
    if not outcome.accepted:
        notes.append("The generated code didn't pass every check. Review it on the Code tab.")
    return GeneratedProject(outcome.spec, outcome.compile, notes)
