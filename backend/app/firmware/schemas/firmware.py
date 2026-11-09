from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.services.hardware.compatibility import Severity

FirmwareStatus = Literal["valid", "warning", "error", "none"]
CompileStatus = Literal["passed", "failed", "unavailable"]


class FirmwareFile(BaseModel):
    model_config = ConfigDict(extra="forbid")
    path: str
    content: str


class GeneratedFirmware(BaseModel):
    """What the model returns. The pin header is never among these: the server writes it."""

    model_config = ConfigDict(extra="forbid")
    files: list[FirmwareFile]
    setup_instructions: list[str]
    notes: str


class FirmwareCheck(BaseModel):
    code: str
    severity: Severity
    message: str
    file: str | None = None


class FirmwareReport(BaseModel):
    status: FirmwareStatus
    checks: list[FirmwareCheck]
    libraries: list[str] = []


class CompileResult(BaseModel):
    status: CompileStatus
    message: str
    output: str = ""
    size: str | None = None
    fqbn: str | None = None
    source_hash: str | None = None
    hex: str | None = None
