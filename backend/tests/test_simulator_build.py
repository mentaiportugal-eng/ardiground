"""Building sketches for the Playground's Arduino-API simulator (boards like the ESP32)."""

import os
import shutil
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.firmware.services import simulator_build
from app.firmware.services.simulator_build import family_of

builder = simulator_build._builder()
assert builder is not None, "compiler/wasm_build.py should be importable from the repository"

SKETCH = """#include "pins.h"
int count = 0;

void setup() {
  Serial.begin(115200);
  report(count);          // called before it's written: needs a prototype
}

void loop() {
  if (tick()) count++;
}

// A comment with a brace { that mustn't confuse anything.
static void report(int value) {
  Serial.printf("count=%d\\n", value);
}

bool tick() { return millis() % 2 == 0; }

void blink(int times = 1) { while (times--) digitalWrite(4, !digitalRead(4)); }

class Helper {
 public:
  void method() {}
};
"""


def test_functions_used_before_they_are_written_get_prototypes() -> None:
    found = builder.prototypes(SKETCH)
    assert "static void report(int value);" in found
    # Like the Arduino IDE: none for a function with default values (they can be given once).
    assert not any("blink" in p for p in found)
    assert "bool tick();" in found
    assert not any("setup" in p or "loop" in p or "method" in p for p in found)


def test_sketch_source_puts_main_first_with_line_markers() -> None:
    files = [
        {"path": "b_extra.ino", "content": "void extra() {}\n"},
        {"path": "main.ino", "content": "void setup() { extra(); }\nvoid loop() {}\n"},
    ]
    source = builder.sketch_source(files, "main.ino")
    assert source.startswith("#include <Arduino.h>\n")
    assert source.index('#line 1 "main.ino"') < source.index('#line 1 "b_extra.ino"')
    assert "void extra();" in source


def test_prototypes_go_after_the_types_above_the_first_function() -> None:
    # Like the Arduino IDE: a function taking a struct declared above it still compiles.
    sketch = (
        "struct Button { int pin; };\n"
        "Button b = {3};\n"
        "void setup() { check(b); }\n"
        "void loop() {}\n"
        "bool check(Button &button) { return button.pin > 0; }\n"
    )
    source = builder.sketch_source([{"path": "main.ino", "content": sketch}], "main.ino")
    assert source.index("struct Button") < source.index("bool check(Button &button);")
    assert source.index("bool check(Button &button);") < source.index("void setup()")
    # Line numbers in errors still point at the person's own lines.
    assert '#line 3 "main.ino"\nvoid setup()' in source


def test_code_that_reaches_outside_the_project_is_refused() -> None:
    for content in ('#include "/etc/passwd"\n', '#include "../secret.h"\n', '.incbin "x"\n'):
        assert builder.problem([{"path": "a.ino", "content": content}], "a.ino")
    hostile = '__attribute__((import_module("arduino"), import_name("x"))) void f();\n'
    assert builder.problem([{"path": "a.ino", "content": hostile}], "a.ino")
    assert builder.problem([{"path": "../a.ino", "content": ""}], "../a.ino")
    assert builder.problem([{"path": "a.ino", "content": "void setup(){}"}], "a.ino") is None


def test_boards_map_to_families() -> None:
    assert family_of("esp32-devkitc-v4-wroom-32e") == "esp32"
    assert family_of("arduino-uno-r3") == "avr"
    assert family_of("no-such-board") is None


def test_the_endpoint_returns_the_build(
    authed: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: dict[str, Any] = {}

    def fake_build(_settings: object, board: str, files: list[Any]) -> Any:
        seen["board"] = board
        seen["files"] = [f.path for f in files]
        return simulator_build.SimulatorBuild(status="passed", message="ok", wasm="AGFzbQ==")

    monkeypatch.setattr("app.api.v1.workspace.build_for_simulator", fake_build)
    project = authed.post("/api/v1/projects/from-example/blink").json()
    body = authed.post(f"/api/v1/projects/{project['id']}/firmware/simulate").json()
    assert body["status"] == "passed" and body["wasm"] == "AGFzbQ=="
    assert seen["board"] == project["spec"]["board"]["slug"]
    assert seen["files"]


ZIG = os.environ.get("ZIG_PATH") or str(
    Path(__file__).resolve().parents[1]
    / ".tools"
    / "zig"
    / ("zig.exe" if os.name == "nt" else "zig")
)


@pytest.mark.skipif(shutil.which(ZIG) is None, reason="zig isn't installed here")
def test_a_real_esp32_sketch_builds_to_webassembly() -> None:
    settings = get_settings().model_copy(update={"compiler_url": None, "zig_path": ZIG})
    from app.schemas.project_spec import SourceFile

    files = [
        SourceFile(path="main.ino", content=SKETCH),
        SourceFile(path="pins.h", content="#pragma once\n#define LED 4\n"),
    ]
    result = simulator_build.build_for_simulator(settings, "esp32-devkitc-v4-wroom-32e", files)
    assert result.status == "passed", result.output
    assert result.wasm and len(result.wasm) > 100
    broken = [SourceFile(path="main.ino", content="void setup(){ nope(); }\nvoid loop(){}\n")]
    failed = simulator_build.build_for_simulator(settings, "esp32-devkitc-v4-wroom-32e", broken)
    assert failed.status == "failed" and "main.ino:1" in failed.output
