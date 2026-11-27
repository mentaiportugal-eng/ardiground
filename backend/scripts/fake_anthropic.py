"""A local stand-in for the Anthropic Messages API, for browser tests only.

Enabled solely by ARDIGROUND_FAKE_AI=1. It returns scripted JSON so the real SDK and app code run
end to end; it says nothing about how a real model behaves. Production settings refuse a
non-default API URL.
"""

import json
import re
from typing import Any

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

app = FastAPI()
# Enough failures to outlast the SDK's retries, so the app sees one failed step.
_overload = {"remaining": 3}

ANALYSIS: dict[str, Any] = {
    "project_name": "Kids Pomodoro Timer",
    "description": "A colourful countdown timer that helps children focus in short sessions.",
    "objective": "Count down focus sessions and signal when each one ends.",
    "functional_requirements": [
        "Show the remaining time in colour",
        "Start and pause with buttons",
        "Play a sound when a session finishes",
    ],
    "inputs": ["Start button", "Pause button"],
    "outputs": ["Colour display", "Sound"],
    "required_capabilities": [],
    "constraints": [],
    "missing_information": [],
    "assumptions": ["Sessions last 25 minutes unless changed in the code."],
    "clarifying_questions": [],
}
QUESTION: dict[str, Any] = {
    "id": "power",
    "question": "Will this run from a wall adapter or a battery?",
    "why_it_matters": "It decides how the device is powered.",
    "suggested_answers": ["Wall adapter", "Battery"],
}


def _text_of(body: dict[str, Any]) -> str:
    content = body["messages"][0]["content"]
    return content if isinstance(content, str) else json.dumps(content)


_ENCLOSURE_FIELDS = (
    "style",
    "case_color",
    "button_color",
    "display_frame_color",
    "accent_color",
    "width_mm",
    "height_mm",
    "depth_mm",
    "wall_mm",
    "clearance_mm",
    "mount_hole_mm",
    "cutouts",
    "base_mm",
    "lid_mm",
    "corner_radius_mm",
    "front_slope_deg",
    "mount_holes",
    "add_features",
    "remove_feature_ids",
    "connector_faces",
)


def _assistant(user: str) -> dict[str, Any]:
    empty: dict[str, Any] = {
        "reply": "",
        "summary": {"hardware": [], "circuit": [], "code": [], "model": [], "documentation": []},
        "board_slug": None,
        "add_components": [],
        "remove_instance_ids": [],
        "quantity_changes": [],
        "add_connections": [],
        "remove_connections": [],
        "firmware_request": None,
        "enclosure": None,
        "documentation_notes": None,
    }
    request = user.split("<user_request>")[-1]
    if "EXPLAIN" in request:
        return {**empty, "reply": "This project counts down sessions and sounds a buzzer."}
    if "enclosure" in request:
        return {
            **empty,
            "reply": "I can add side vents.",
            "summary": {**empty["summary"], "model": ["Add ventilation slots on the sides."]},
            "enclosure": dict.fromkeys(_ENCLOSURE_FIELDS)
            | {
                "ventilation": True,
                "corner_radius_mm": 5.0,
                "add_features": [
                    {
                        "name": "Side slot",
                        "kind": "opening",
                        "body": "case",
                        "operation": "subtract",
                        "shape": "box",
                        "position": [0.0, 12.0, 30.0],
                        "rotation": [0.0, 0.0, 0.0],
                        "size": [12.0, 5.0, 8.0],
                        "opening_kind": "generic",
                        "component": None,
                        "face_point": None,
                        "face_normal": None,
                        "distance": None,
                        "inset": None,
                    }
                ],
            },
        }
    if "code" in request:
        return {
            **empty,
            "reply": "I'll rewrite the code for this wiring.",
            "summary": {**empty["summary"], "code": ["Rewrite the sketch."]},
            "firmware_request": "Write the sketch.",
        }
    return {
        **empty,
        "reply": "I'd add one red LED on IO25.",
        "summary": {
            **empty["summary"],
            "hardware": ["Add one red LED."],
            "circuit": ["Wire the LED to IO25 and ground."],
        },
        "add_components": [
            {
                "instance_id": "ledAdded",
                "slug": "kingbright-wp7113srd-d",
                "quantity": 1,
                "purpose": "Shows the timer state",
            }
        ],
    }


def _firmware(user: str) -> dict[str, Any]:
    names = re.findall(r"const uint8_t (\w+) =", user)
    button = next((n for n in names if n.startswith("BUTTON")), None)
    buzzer = next((n for n in names if n.startswith("BUZZER")), None)
    setup = ["  Serial.begin(9600);", '  Serial.println("READY");']
    loop: list[str] = []
    if button:
        setup.append(f"  pinMode({button}, INPUT_PULLUP);")
        loop += [
            f"  if (digitalRead({button}) == LOW) {{",
            '    Serial.println("PRESSED");',
            "    delay(200);",
            "  }",
        ]
    if buzzer:
        setup.append(f"  pinMode({buzzer}, OUTPUT);")
        loop.append(f"  digitalWrite({buzzer}, millis() % 1000 < 500 ? HIGH : LOW);")
    code = "\n".join(
        [
            '#include "ardiground_pins.h"',
            "",
            "void setup() {",
            *setup,
            "}",
            "",
            "void loop() {",
            *loop,
            "}",
            "",
        ]
    )
    return {
        "files": [{"path": "main.ino", "content": code}],
        "setup_instructions": ["Wire the parts as shown, then upload main.ino."],
        "notes": "",
    }


def _board_design() -> dict[str, Any]:
    """The monitoring starter, as the board designer's model would return it."""
    from app.custom_board.starter import monitoring_board

    board = monitoring_board()
    return {
        "project_name": "Monitoring box",
        "description": "Temperature, a siren relay and GSM alarms on a 24 V board.",
        "mcu": board.mcu,
        "width_mm": 200,
        "height_mm": 140,
        "blocks": [
            {
                "instance_id": b.instance_id,
                "block": b.block,
                "label": b.label or b.instance_id,
                "parameters": [
                    {"name": k, "value": str(v).lower()} for k, v in b.parameters.items()
                ],
            }
            for b in board.blocks
        ],
        "terminals": [],
        "nets": [
            {"name": n.name, "members": [m.model_dump() for m in n.members]} for n in board.nets
        ],
        "assumptions": ["The supply is 24 V."],
        "catalogue_gaps": [],
    }


def _order() -> dict[str, Any]:
    """The order form as the model fills it in from a monitoring-box description."""
    return {
        "order": {
            "supply_v": 24,
            "controller": "esp32",
            "temperature_humidity": 1,
            "contact_inputs": 1,
            "relays": 1,
            "gsm": True,
            "ambient_max_c": 60,
            "notes": "",
        },
        "reasons": ["An ESP32 because the board sends alarms.", "GSM for the SMS alarms."],
        "unsupported": [],
    }


def _reply(body: dict[str, Any]) -> dict[str, Any]:
    system = str(body.get("system"))
    user = _text_of(body)
    if "board order form" in system:
        return _order()
    if "industrial electronics board" in system:
        return _board_design()
    if "project assistant" in system:
        return _assistant(user)
    if "Arduino firmware" in system:
        return _firmware(user)
    if "structured requirements" in system:
        result = dict(ANALYSIS)
        if "ASK_QUESTION" in user and "earlier questions" not in user:
            result["clarifying_questions"] = [QUESTION]
        return result
    if "development board for an electronics project" in system:
        return {
            "board_slug": "esp32-devkitc-v4-wroom-32e",
            "reason": "It has enough pins for a display, buttons and a buzzer.",
        }
    quantity = 3 if "three buttons" in user else 2
    return {
        "components": [
            {
                "slug": "adafruit-tft-18-358",
                "quantity": 1,
                "purpose": "Shows the time in colour",
                "reason": "It is a full-colour display with a level shifter.",
            },
            {
                "slug": "omron-b3f-1000",
                "quantity": quantity,
                "purpose": "Start and pause",
                "reason": "Simple momentary buttons suit small hands.",
            },
            {
                "slug": "tdk-ps1240-buzzer",
                "quantity": 1,
                "purpose": "Session-end sound",
                "reason": "It plays tones from a single pin.",
            },
        ],
        "catalogue_gaps": [],
        "assumptions": [],
    }


@app.post("/v1/messages", response_model=None)
async def messages(request: Request) -> dict[str, Any] | JSONResponse:
    body = await request.json()
    if "SIMULATE_OVERLOAD" in _text_of(body) and _overload["remaining"] > 0:
        _overload["remaining"] -= 1
        return JSONResponse(
            status_code=503,
            content={
                "type": "error",
                "error": {"type": "api_error", "message": "simulated outage"},
            },
        )
    return {
        "id": "msg_local_stand_in",
        "type": "message",
        "role": "assistant",
        "model": body["model"],
        "content": [{"type": "text", "text": json.dumps(_reply(body))}],
        "stop_reason": "end_turn",
        "stop_sequence": None,
        "usage": {"input_tokens": 100, "output_tokens": 100},
    }


def serve(port: int) -> None:
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    serve(8101)
