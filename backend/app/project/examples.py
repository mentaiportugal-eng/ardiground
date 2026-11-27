"""Ready-made projects. Parts come from the catalogue and the wiring from the normal generator.

Only the sketches are written here. They name pins through the generated header, like any other
firmware in Ardiground, so they pass the same checks.
"""

from collections.abc import Mapping
from dataclasses import dataclass

from app.circuit.services.circuit_generator import generate_circuit
from app.firmware.services.dependency_resolver import includes_of, resolve_libraries
from app.firmware.services.firmware_validator import sync_pin_header
from app.model_3d.services.model_generator import with_default_enclosure
from app.schemas.project_spec import Firmware, LibraryDependency, ProjectSpec, SourceFile
from app.services.hardware.compatibility import PartFacts

UNO = "arduino-uno-r3"
LED = "kingbright-wp7113srd-d"
RESISTOR = "generic-resistor"
BUTTON = "omron-b3f-1000"
BUZZER = "tdk-ps1240-buzzer"
SONAR = "hc-sr04"
DIGITS = "seeed-grove-4-digit-display"


@dataclass(frozen=True)
class Part:
    slug: str
    quantity: int
    purpose: str


@dataclass(frozen=True)
class Example:
    id: str
    title: str
    blurb: str
    try_this: str
    parts: tuple[Part, ...]
    sketch: str
    simulates: bool = True
    board: str = UNO


_BLINK = """#include "ardiground_pins.h"

void setup() {
  pinMode(LED_ANODE, OUTPUT);
  Serial.begin(9600);
  Serial.println("Blinking.");
}

void loop() {
  digitalWrite(LED_ANODE, HIGH);
  delay(500);
  digitalWrite(LED_ANODE, LOW);
  delay(500);
}
"""

_TOGGLE = """#include "ardiground_pins.h"

const unsigned long DEBOUNCE_MS = 40;

bool lit = false;
bool wasPressed = false;
unsigned long changedAt = 0;

void setup() {
  pinMode(LED_ANODE, OUTPUT);
  pinMode(BUTTON_SIGNAL, INPUT_PULLUP);
  Serial.begin(9600);
  Serial.println("Press the button.");
}

void loop() {
  // The button pulls the pin LOW while it is held down.
  bool pressed = digitalRead(BUTTON_SIGNAL) == LOW;
  if (pressed != wasPressed && millis() - changedAt > DEBOUNCE_MS) {
    wasPressed = pressed;
    changedAt = millis();
    if (pressed) {
      lit = !lit;
      digitalWrite(LED_ANODE, lit ? HIGH : LOW);
      Serial.println(lit ? "Light on" : "Light off");
    }
  }
}
"""

_DOORBELL = """#include "ardiground_pins.h"

void setup() {
  pinMode(BUTTON_SIGNAL, INPUT_PULLUP);
  pinMode(BUZZER_SIGNAL, OUTPUT);
  pinMode(LED_ANODE, OUTPUT);
  Serial.begin(9600);
  Serial.println("Waiting for a visitor.");
}

void ring() {
  Serial.println("Ding dong!");
  digitalWrite(LED_ANODE, HIGH);
  tone(BUZZER_SIGNAL, 880, 250);
  delay(300);
  digitalWrite(LED_ANODE, LOW);
  tone(BUZZER_SIGNAL, 660, 400);
  delay(450);
}

void loop() {
  if (digitalRead(BUTTON_SIGNAL) == LOW) {
    ring();
    // Don't ring again until the button has been let go.
    while (digitalRead(BUTTON_SIGNAL) == LOW) {
      delay(10);
    }
  }
}
"""

_CHASER = """#include "ardiground_pins.h"

const unsigned long STEP_MS = 200;

void setup() {
  pinMode(LED_1_ANODE, OUTPUT);
  pinMode(LED_2_ANODE, OUTPUT);
  pinMode(LED_3_ANODE, OUTPUT);
  Serial.begin(9600);
  Serial.println("Chasing.");
}

void loop() {
  digitalWrite(LED_1_ANODE, HIGH);
  delay(STEP_MS);
  digitalWrite(LED_1_ANODE, LOW);

  digitalWrite(LED_2_ANODE, HIGH);
  delay(STEP_MS);
  digitalWrite(LED_2_ANODE, LOW);

  digitalWrite(LED_3_ANODE, HIGH);
  delay(STEP_MS);
  digitalWrite(LED_3_ANODE, LOW);
}
"""

_REACTION = """#include "ardiground_pins.h"

unsigned long best = 0;

bool pressed() {
  return digitalRead(BUTTON_SIGNAL) == LOW;
}

void setup() {
  pinMode(LED_ANODE, OUTPUT);
  pinMode(BUTTON_SIGNAL, INPUT_PULLUP);
  Serial.begin(9600);
  Serial.println("Press the button as soon as the light comes on.");
}

void loop() {
  unsigned long waitUntil = millis() + random(1500, 4000);
  while (millis() < waitUntil) {
    if (pressed()) {
      Serial.println("Too soon! Try again.");
      while (pressed()) {
        delay(10);
      }
      return;
    }
  }

  digitalWrite(LED_ANODE, HIGH);
  unsigned long start = millis();
  while (!pressed()) {
  }
  unsigned long reaction = millis() - start;
  digitalWrite(LED_ANODE, LOW);

  if (best == 0 || reaction < best) {
    best = reaction;
  }
  Serial.print("Time: ");
  Serial.print(reaction);
  Serial.print(" ms, best: ");
  Serial.print(best);
  Serial.println(" ms");

  while (pressed()) {
    delay(10);
  }
  delay(500);
}
"""

_PARKING = """#include "ardiground_pins.h"

const unsigned long ECHO_TIMEOUT_US = 30000;
const long STOP_CM = 30;

// Returns -1 when no echo comes back in time.
long readDistanceCm() {
  digitalWrite(SONAR_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(SONAR_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(SONAR_TRIG, LOW);
  unsigned long echo = pulseIn(SONAR_ECHO, HIGH, ECHO_TIMEOUT_US);
  return echo == 0 ? -1 : (long)(echo / 58);
}

void setup() {
  pinMode(SONAR_TRIG, OUTPUT);
  pinMode(SONAR_ECHO, INPUT);
  pinMode(BUZZER_SIGNAL, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  long distance = readDistanceCm();
  if (distance < 0) {
    Serial.println("No echo");
  } else {
    Serial.print(distance);
    Serial.println(" cm");
    if (distance < STOP_CM) {
      tone(BUZZER_SIGNAL, 1000, 100);
    }
  }
  delay(250);
}
"""

_POMODORO = """#include <TM1637Display.h>
#include "ardiground_pins.h"

const unsigned long FOCUS_SECONDS = 25UL * 60;
const unsigned long BREAK_SECONDS = 5UL * 60;
const unsigned long DEBOUNCE_MS = 40;
const unsigned long BLINK_MS = 500;
const unsigned long REPORT_EVERY_SECONDS = 10;
const uint8_t COLON = 0b01000000;
const uint8_t BRIGHTNESS = 5;

TM1637Display display(DISPLAY_CLK, DISPLAY_DIO);

struct Debounce {
  bool wasDown;
  unsigned long changedAt;
};

Debounce startButton = {false, 0};
Debounce skipButton = {false, 0};

bool focusing = true;
bool running = false;
unsigned long remaining = FOCUS_SECONDS;
unsigned long lastSecond = 0;

// True once for each press.
bool pressedNow(Debounce &button, bool down) {
  if (down == button.wasDown || millis() - button.changedAt < DEBOUNCE_MS) {
    return false;
  }
  button.wasDown = down;
  button.changedAt = millis();
  return down;
}

void printTime() {
  unsigned long minutes = remaining / 60;
  unsigned long seconds = remaining % 60;
  Serial.print(focusing ? "Focus " : "Break ");
  if (minutes < 10) Serial.print('0');
  Serial.print(minutes);
  Serial.print(':');
  if (seconds < 10) Serial.print('0');
  Serial.println(seconds);
}

void showTime() {
  display.showNumberDecEx((remaining / 60) * 100 + remaining % 60, COLON, true);
}

void chime() {
  tone(BUZZER_SIGNAL, 880, 200);
  delay(250);
  tone(BUZZER_SIGNAL, 1175, 300);
  delay(350);
}

void nextPhase() {
  focusing = !focusing;
  remaining = focusing ? FOCUS_SECONDS : BREAK_SECONDS;
  lastSecond = millis();
  Serial.println(focusing ? "Back to focus!" : "Break time!");
  showTime();
  chime();
  printTime();
}

void updateLights() {
  // A paused timer blinks its light, so it's clear nothing is counting.
  bool on = running || (millis() / BLINK_MS) % 2 == 0;
  digitalWrite(LED_1_ANODE, focusing && on ? HIGH : LOW);
  digitalWrite(LED_2_ANODE, !focusing && on ? HIGH : LOW);
}

void setup() {
  pinMode(BUTTON_1_SIGNAL, INPUT_PULLUP);
  pinMode(BUTTON_2_SIGNAL, INPUT_PULLUP);
  pinMode(BUZZER_SIGNAL, OUTPUT);
  pinMode(LED_1_ANODE, OUTPUT);
  pinMode(LED_2_ANODE, OUTPUT);
  Serial.begin(9600);
  display.setBrightness(BRIGHTNESS);
  showTime();
  Serial.println("Pomodoro ready. Button 1: start or pause. Button 2: skip.");
  printTime();
}

void loop() {
  if (pressedNow(startButton, digitalRead(BUTTON_1_SIGNAL) == LOW)) {
    running = !running;
    lastSecond = millis();
    Serial.println(running ? "Started" : "Paused");
    printTime();
  }
  if (pressedNow(skipButton, digitalRead(BUTTON_2_SIGNAL) == LOW)) {
    nextPhase();
  }

  if (running && millis() - lastSecond >= 1000) {
    lastSecond += 1000;
    remaining--;
    if (remaining == 0) {
      nextPhase();
    } else {
      showTime();
      if (remaining % REPORT_EVERY_SECONDS == 0) {
        printTime();
      }
    }
  }
  updateLights();
}
"""

EXAMPLES: tuple[Example, ...] = (
    Example(
        id="blink",
        title="Blink an LED",
        blurb="The classic first program: one LED, on and off every half second.",
        try_this="Press Start and watch the LED's pin change.",
        parts=(
            Part(LED, 1, "The light that blinks"),
            Part(RESISTOR, 1, "Limits the LED current"),
        ),
        sketch=_BLINK,
    ),
    Example(
        id="push-button-light",
        title="Push-button light",
        blurb="Each press of a button switches an LED on or off.",
        try_this="Press Start, then use Hold on the button.",
        parts=(
            Part(LED, 1, "The light"),
            Part(RESISTOR, 1, "Limits the LED current"),
            Part(BUTTON, 1, "Switches the light"),
        ),
        sketch=_TOGGLE,
    ),
    Example(
        id="doorbell",
        title="Doorbell with a light",
        blurb="A button plays a two-note chime and flashes a light.",
        try_this="Press Start, then use Hold on the button and read the serial output.",
        parts=(
            Part(BUTTON, 1, "The doorbell button"),
            Part(BUZZER, 1, "Plays the chime"),
            Part(LED, 1, "Flashes with the chime"),
            Part(RESISTOR, 1, "Limits the LED current"),
        ),
        sketch=_DOORBELL,
    ),
    Example(
        id="led-chaser",
        title="Three-LED chaser",
        blurb="Three LEDs light one after another in a loop.",
        try_this="Press Start and watch the three pins take turns.",
        parts=(
            Part(LED, 3, "The chasing lights"),
            Part(RESISTOR, 3, "Limits the LED current"),
        ),
        sketch=_CHASER,
    ),
    Example(
        id="reaction-timer",
        title="Reaction timer",
        blurb="Wait for the light, press the button, and see your time and best score.",
        try_this="Press Start, wait for the LED pin to go high, then use Hold on the button.",
        parts=(
            Part(LED, 1, "Tells you when to press"),
            Part(RESISTOR, 1, "Limits the LED current"),
            Part(BUTTON, 1, "Stops the clock"),
        ),
        sketch=_REACTION,
    ),
    Example(
        id="pomodoro",
        title="Pomodoro timer",
        blurb="25 minutes of focus, then a 5-minute break, on a four-digit LED display.",
        try_this="Press Run, press button 1 to start, and press button 2 to skip ahead.",
        parts=(
            Part(DIGITS, 1, "Shows the minutes and seconds left"),
            Part(BUTTON, 2, "Start or pause, and skip"),
            Part(LED, 2, "Focus light and break light"),
            Part(RESISTOR, 2, "Limits the LED current"),
            Part(BUZZER, 1, "Chimes when a session ends"),
        ),
        sketch=_POMODORO,
    ),
    Example(
        id="parking-sensor",
        title="Parking distance sensor",
        blurb="An ultrasonic sensor measures the gap and beeps when you're too close.",
        try_this="Compile it, then build it. The simulator can't answer the sensor's echo pin.",
        parts=(Part(SONAR, 1, "Measures the distance"), Part(BUZZER, 1, "Warns when close")),
        sketch=_PARKING,
        simulates=False,
    ),
)

SETUP_NOTES = ["Check the Circuit tab before building: some parts list notes such as a resistor."]


def example_by_id(example_id: str) -> Example | None:
    return next((e for e in EXAMPLES if e.id == example_id), None)


def examples_using(slug: str | None) -> list[Example]:
    if slug is None:
        return list(EXAMPLES)
    return [e for e in EXAMPLES if slug == e.board or any(p.slug == slug for p in e.parts)]


def slugs_of(example: Example) -> list[str]:
    return [example.board, *(p.slug for p in example.parts)]


def build_example_spec(
    example: Example, facts: Mapping[str, PartFacts]
) -> tuple[ProjectSpec, list[str]]:
    """The finished specification, and anything the circuit generator couldn't complete."""
    spec = ProjectSpec.model_validate(
        {
            "board": {"slug": example.board},
            "components": [
                {
                    "instance_id": f"part{index}",
                    "slug": part.slug,
                    "quantity": part.quantity,
                    "purpose": part.purpose,
                }
                for index, part in enumerate(example.parts, start=1)
            ],
        }
    )
    wired, problems = generate_circuit(with_default_enclosure(spec), facts)
    firmware = Firmware(
        files=[SourceFile(path="main.ino", content=example.sketch)],
        libraries=[
            LibraryDependency(name=name)
            for name in resolve_libraries(includes_of([example.sketch]))
        ],
        setup_instructions=SETUP_NOTES,
    )
    return sync_pin_header(wired.model_copy(update={"firmware": firmware}), facts), list(problems)
