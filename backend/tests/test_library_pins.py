"""Every compiler installs the same libraries at the same versions."""

import re
from pathlib import Path

from app.firmware.services.dependency_resolver import _LIBRARIES, PINNED_LIBRARIES

REPO = Path(__file__).resolve().parents[2]
PINNED = {f"{name}@{version}" for name, version in PINNED_LIBRARIES.items()}
SPEC = re.compile(r"""["']([A-Za-z0-9][^"'@\n]*@\d+\.\d+\.\d+)["']""")


def specs_in(relative: str) -> set[str]:
    found = SPEC.findall((REPO / relative).read_text(encoding="utf-8"))
    # Board cores ("arduino:avr@1.8.8") are pinned the same way; they're checked separately.
    return {spec for spec in found if ":" not in spec}


def test_every_known_header_has_a_pinned_library() -> None:
    assert {name for name, _parts in _LIBRARIES.values()} <= set(PINNED_LIBRARIES)


def test_compile_service_image_installs_the_pins() -> None:
    dockerfile = specs_in("compiler/Dockerfile.vercel")
    assert dockerfile >= PINNED
    assert "lib install --no-deps" in (REPO / "compiler/Dockerfile.vercel").read_text()


def test_desktop_compiler_installs_the_pins() -> None:
    assert specs_in("desktop/src/compiler.js") == PINNED


def test_local_toolchain_installs_the_pins() -> None:
    assert specs_in("backend/scripts/setup_toolchain.py") == PINNED


CORE_VERSIONS = {"AVR": "1.8.8", "ESP32": "3.3.12"}


def test_every_compiler_uses_the_same_core_versions() -> None:
    dockerfile = (REPO / "compiler/Dockerfile.vercel").read_text(encoding="utf-8")
    desktop = (REPO / "desktop/src/compiler.js").read_text(encoding="utf-8")
    script = (REPO / "backend/scripts/setup_toolchain.py").read_text(encoding="utf-8")
    for family, version in CORE_VERSIONS.items():
        assert f"ARG {family}_CORE_VERSION={version}" in dockerfile
        assert f"const {family}_CORE_VERSION = '{version}';" in desktop
    assert '"arduino:avr@1.8.8"' in script and '"esp32:esp32@3.3.12"' in script


def test_the_compile_service_knows_every_board_it_can_build() -> None:
    from app.circuit.board_profiles import PROFILES

    service = (REPO / "compiler/service.py").read_text(encoding="utf-8")
    desktop = (REPO / "desktop/src/compiler.js").read_text(encoding="utf-8")
    for slug in ("arduino-uno-r3", "esp32-devkitc-v4-wroom-32e"):
        fqbn = PROFILES[slug].fqbn
        assert f'"{fqbn}"' in service, fqbn
        assert f"'{fqbn}'" in desktop, fqbn
