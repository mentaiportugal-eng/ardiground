"""Installs Arduino CLI, board cores and libraries into backend/.tools for local compilation.

Everything stays inside that folder. Then set ARDUINO_CLI_PATH as the script prints.
Usage: python scripts/setup_toolchain.py [--cores avr,esp32,rp2040]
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
ESP32_INDEX = "https://espressif.github.io/arduino-esp32/package_esp32_index.json"
CORES = {"avr": "arduino:avr", "esp32": "esp32:esp32", "rp2040": "arduino:mbed_rp2040"}
LIBRARIES = [
    "Adafruit GFX Library",
    "Adafruit BusIO",
    "Adafruit SSD1306",
    "Adafruit ST7735 and ST7789 Library",
    "DHT sensor library",
    "Adafruit Unified Sensor",
    "TM1637",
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
        "ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS": ESP32_INDEX,
    }
    run(binary, env, "core", "update-index")
    for core in options.cores.split(","):
        run(binary, env, "core", "install", CORES[core])
    run(binary, env, "lib", "update-index")
    run(binary, env, "lib", "install", *LIBRARIES)
    print(f"\nDone. Set ARDUINO_CLI_PATH={binary}")  # noqa: T201


if __name__ == "__main__":
    main()
