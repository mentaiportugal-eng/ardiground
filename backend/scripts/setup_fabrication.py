"""Installs the Freerouting autorouter into backend/.tools for custom-board fabrication.

Fabrication also needs KiCad 8 or later (kicad-cli and its Python, which ships with it) and
Java 21 or later; install those from their own sites. See docs/CUSTOM_BOARDS.md.
Usage: python scripts/setup_fabrication.py
"""

import hashlib
import os
import shutil
import sys
import urllib.request
from pathlib import Path

VERSION = "2.5.0"
URL = f"https://github.com/freerouting/freerouting/releases/download/v{VERSION}/freerouting-{VERSION}.jar"
# Recorded when this version was first downloaded (2026-11-13); the release lists no checksum
# for the jar itself.
SHA256 = "f6f51bb02245e8e717f9359bd260cc9c5c0b1bc0acc8b7cb2cd5b8ffeb5de3c7"
TARGET = (
    Path(__file__).resolve().parents[1] / ".tools" / "freerouting" / f"freerouting-{VERSION}.jar"
)


def main() -> None:
    if TARGET.is_file() and hashlib.sha256(TARGET.read_bytes()).hexdigest() == SHA256:
        print(f"Freerouting {VERSION} is already installed: {TARGET}")  # noqa: T201
    else:
        with urllib.request.urlopen(URL) as response:  # noqa: S310  # fixed https URL
            data: bytes = response.read()
        if hashlib.sha256(data).hexdigest() != SHA256:
            raise SystemExit("The downloaded Freerouting jar doesn't match its recorded SHA-256.")
        TARGET.parent.mkdir(parents=True, exist_ok=True)
        TARGET.write_bytes(data)
        print(f"Installed Freerouting {VERSION}: {TARGET}")  # noqa: T201
    if shutil.which("java") is None:
        print("Java isn't on PATH. Install Java 21 or later, or set JAVA_PATH.")  # noqa: T201
    installed = list(Path(os.environ.get("PROGRAMFILES", "C:/Program Files")).glob("KiCad/*/bin"))
    if shutil.which("kicad-cli") is None and not installed:
        print("KiCad isn't installed. Install KiCad 8 or later, or set KICAD_CLI_PATH.")  # noqa: T201
    sys.exit(0)


if __name__ == "__main__":
    main()
