"""Installs Arduino CLI, board cores and libraries into backend/.tools for local compilation.

Everything stays inside that folder. Then set ARDUINO_CLI_PATH as the script prints.
Usage: python scripts/setup_toolchain.py [--cores avr,esp32,rp2040,stm32,rp2040_generic]

`stm32` and `rp2040_generic` are for custom boards with a bare chip (docs/CUSTOM_BOARDS.md).
"""

import argparse
import hashlib
import io
import os
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

BASE = "https://downloads.arduino.cc/arduino-cli"
ROOT = Path(__file__).resolve().parents[1] / ".tools" / "arduino"
BOARD_INDEXES = [
    "https://espressif.github.io/arduino-esp32/package_esp32_index.json",
    "https://github.com/stm32duino/BoardManagerFiles/raw/main/package_stmicroelectronics_index.json",
    "https://github.com/earlephilhower/arduino-pico/releases/download/global/package_rp2040_index.json",
]
# Exact versions, the same as the compile service and the desktop app (tests/test_library_pins.py).
CORES = {
    "avr": "arduino:avr@1.8.8",
    "esp32": "esp32:esp32@3.3.12",
    "rp2040": "arduino:mbed_rp2040",
    # Custom boards: STM32duino has generic targets per chip family, and Earle Philhower's
    # core has a generic RP2040 target, which Arduino's mbed core (only the Pico) lacks.
    "stm32": "STMicroelectronics:stm32@3.0.0",
    "rp2040_generic": "rp2040:rp2040@6.3.1",
}
# Exact versions, the same as every other compiler (app/firmware/services/dependency_resolver.py).
LIBRARIES = [
    "Adafruit BusIO@1.17.4",
    "Adafruit GFX Library@1.13.0",
    "Adafruit SSD1306@2.5.17",
    "Adafruit ST7735 and ST7789 Library@1.12.0",
    "Adafruit seesaw Library@1.7.9",
    "SD@1.3.0",
    "DHT sensor library@1.4.7",
    "Adafruit Unified Sensor@1.1.15",
    "TM1637@1.2.0",
]


def install_cli() -> Path:
    binary = ROOT / "arduino-cli.exe"
    if binary.exists():
        return binary
    if sys.platform != "win32":
        raise SystemExit(f"Install Arduino CLI from {BASE} and set ARDUINO_CLI_PATH.")
    name = "arduino-cli_latest_Windows_64bit.zip"
    with urllib.request.urlopen(f"{BASE}/{name}") as response:  # noqa: S310  # fixed https URL
        archive = response.read()
    digest = hashlib.sha256(archive).hexdigest()
    print(f"downloaded {name}, sha256 {digest}")  # noqa: T201
    ROOT.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
        bundle.extract("arduino-cli.exe", ROOT)
    return binary


def run(binary: Path, env: dict[str, str], *args: str) -> None:
    print("arduino-cli", *args, flush=True)  # noqa: T201
    subprocess.run([str(binary), *args], check=True, env=env)  # noqa: S603


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cores", default="avr,esp32")
    options = parser.parse_args()
    binary = install_cli()
    env = {
        **os.environ,
        "ARDUINO_DIRECTORIES_DATA": str(ROOT / "data"),
        "ARDUINO_DIRECTORIES_DOWNLOADS": str(ROOT / "downloads"),
        "ARDUINO_DIRECTORIES_USER": str(ROOT / "user"),
        # arduino-cli reads a list from an environment variable as space-separated values.
        "ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS": " ".join(BOARD_INDEXES),
    }
    run(binary, env, "core", "update-index")
    for core in options.cores.split(","):
        run(binary, env, "core", "install", CORES[core])
    run(binary, env, "lib", "update-index")
    run(binary, env, "lib", "install", "--no-deps", *LIBRARIES)
    print(f"\nDone. Set ARDUINO_CLI_PATH={binary}")  # noqa: T201


if __name__ == "__main__":
    main()
