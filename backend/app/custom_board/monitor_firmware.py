# ruff: noqa: E501  (the C++ this writes reads best on one line)
"""Monitoring code for a custom board: an ESP32 sketch made from the board's design.

It reads every sensor block wired to the controller (or to an MCP23017 expander), checks
alarm limits, drives the alarm lights and relays, and reports:
- readings and alarms over MQTT, through Wi-Fi, Ethernet (ENC28J60) or GSM (SIM800L);
- alarms by SMS when the board has a GSM module;
- a line of readings over USB, `ARDIGROUND {...}`, for the desktop app.

The sketch uses the pin names in `ardiground_pins.h`, made from the design (firmware.py), so it
follows the wiring. Settings a person must fill in (network, broker, phone numbers) and the
alarm limits are in `config.h`. Libraries come from the Arduino Library Manager at the exact
versions below.
"""

import re
from dataclasses import dataclass, field

from app.custom_board.firmware import mcu_block, pin_assignments
from app.custom_board.library import library
from app.firmware.services.firmware_validator import PIN_HEADER, render_pin_header
from app.schemas.project_spec import CustomBoard, LibraryDependency, ParameterValue, SourceFile

ESP32_BLOCK = "mcu-esp32-devkitc"
EXPANDER = "expander-mcp23017"
LIBRARIES = [
    LibraryDependency(
        name="PubSubClient", version="2.8.0", added=True, includes=["PubSubClient.h"]
    ),
]
GSM_LIBRARY = LibraryDependency(
    name="TinyGSM", version="0.12.0", added=True, includes=["TinyGsmClient.h"]
)
ETHERNET_LIBRARY = LibraryDependency(
    name="EthernetENC", version="2.0.5", added=True, includes=["EthernetENC.h"]
)
EXPANDER_LIBRARY = LibraryDependency(
    name="Adafruit MCP23017 Arduino Library",
    version="2.3.2",
    added=True,
    includes=["Adafruit_MCP23X17.h"],
)
DHT_LIBRARY = LibraryDependency(name="DHT sensor library")


class NotMonitorable(ValueError):
    """The board can't get monitoring code: say why."""


@dataclass
class Pin:
    """Where a block's signal reaches: a controller pin (by its name in ardiground_pins.h) or
    an expander pin (0-15, GPA0 to GPB7)."""

    name: str | None = None
    expander: int | None = None
    # The expander pin's name in the sketch, so no pin is a bare number.
    expander_name: str = ""

    def mode(self, mode: str) -> str:
        if self.name is not None:
            return f"pinMode({self.name}, {mode});"
        return f"expander.pinMode({self.expander_name}, {mode});"

    def write(self, value: str) -> str:
        if self.name is not None:
            return f"digitalWrite({self.name}, {value});"
        return f"expander.digitalWrite({self.expander_name}, {value});"

    def read(self) -> str:
        if self.name is not None:
            return f"digitalRead({self.name})"
        return f"expander.digitalRead({self.expander_name})"


@dataclass
class Device:
    instance_id: str
    block: str
    label: str
    pins: dict[str, Pin]
    parameters: dict[str, ParameterValue] = field(default_factory=dict)

    @property
    def key(self) -> str:
        return re.sub(r"[^a-z0-9]+", "_", self.instance_id.lower()).strip("_") or "device"

    @property
    def macro(self) -> str:
        return self.key.upper()


@dataclass
class Monitoring:
    files: list[SourceFile]
    libraries: list[LibraryDependency]
    notes: list[str]


def _devices(board: CustomBoard) -> tuple[list[Device], list[str]]:
    """Each block wired to the controller or an expander, with its signal pins."""
    blocks = library()
    assignments = pin_assignments(board)
    # pin_assignments walks the nets in order; the same walk gives each signal's net.
    signal_of: dict[tuple[str, str], str] = {}
    queue = list(assignments)
    for board_net in board.nets:
        for member in board_net.members:
            if member.instance_id == board.mcu and queue and queue[0].part_pin == member.port:
                signal_of[(board_net.name, member.port)] = queue.pop(0).signal
    expanders = {b.instance_id for b in board.blocks if b.block == EXPANDER}
    notes: list[str] = []
    devices = []
    for instance in board.blocks:
        if instance.instance_id == board.mcu:
            continue
        definition = blocks.get(instance.block)
        if definition is None:
            continue
        pins: dict[str, Pin] = {}
        for port in definition.ports:
            if port.kind not in ("digital_io", "analog_in"):
                continue
            net = next(
                (
                    n
                    for n in board.nets
                    if any(
                        m.instance_id == instance.instance_id and m.port == port.name
                        for m in n.members
                    )
                ),
                None,
            )
            if net is None:
                continue
            for m in net.members:
                if m.instance_id == board.mcu and (net.name, m.port) in signal_of:
                    pins[port.name] = Pin(name=signal_of[(net.name, m.port)])
                elif m.instance_id in expanders and re.fullmatch(r"GP[AB][0-7]", m.port):
                    bank, n = m.port[2], int(m.port[3])
                    macro = re.sub(r"[^A-Z0-9]+", "_", instance.instance_id.upper()).strip("_")
                    pins[port.name] = Pin(
                        expander=n + (8 if bank == "B" else 0),
                        expander_name=f"{macro}_{port.name}_EXPANDER",
                    )
        devices.append(
            Device(
                instance.instance_id,
                instance.block,
                instance.label or instance.instance_id,
                pins,
                dict(definition.parameter_values(instance.parameters)[0]),
            )
        )
    if sum(1 for d in devices if d.block == EXPANDER) > 1:
        notes.append("Only the first I/O expander is driven by the generated code.")
    return devices, notes


def _burden(device: Device) -> float:
    part = next(p for p in library()["input-sct013"].parts_for(device.parameters) if p.ref == "R1")
    return float(part.value.split()[0])


def monitoring_firmware(board: CustomBoard) -> Monitoring:
    """Raises NotMonitorable when the board has no ESP32 or isn't wired for it."""
    block = mcu_block(board)
    instance = next((b for b in board.blocks if b.instance_id == board.mcu), None)
    if block is None or instance is None or instance.block != ESP32_BLOCK:
        raise NotMonitorable(
            "Monitoring code is made for the ESP32 DevKitC controller block: set it as the "
            "board's microcontroller."
        )
    devices, notes = _devices(board)
    by = {kind: [d for d in devices if d.block == kind] for kind in {d.block for d in devices}}

    def wired(d: Device, *ports: str) -> bool:
        missing = [p for p in ports if p not in d.pins]
        if missing:
            notes.append(f"{d.label}: {', '.join(missing)} isn't wired to the controller, so "
                         "the code leaves it out.")  # fmt: skip
        return not missing

    dht = [d for d in by.get("input-dht22", []) if wired(d, "DATA") and d.pins["DATA"].name]
    sonar = [d for d in by.get("input-hcsr04", []) if wired(d, "TRIG", "ECHO")]
    contacts = [d for d in by.get("input-contact", []) if wired(d, "OUT")]
    gases = [d for d in by.get("input-mq2", []) if wired(d, "OUT") and d.pins["OUT"].name]
    clamps = [d for d in by.get("input-sct013", []) if wired(d, "OUT") and d.pins["OUT"].name]
    backups = [
        d
        for d in by.get("battery-backup-12v", [])
        if wired(d, "SUPPLY_SENSE", "BATTERY_SENSE")
        and d.pins["SUPPLY_SENSE"].name
        and d.pins["BATTERY_SENSE"].name
    ]
    relays = [d for d in by.get("relay-g5le", []) if wired(d, "IN")]
    leds = [d for d in by.get("indicator-led", []) if wired(d, "IN")]
    gsm = next(iter(by.get("gsm-sim800l", [])), None)
    if gsm is not None and not wired(gsm, "TX", "RX"):
        gsm = None
    if gsm is not None and (gsm.pins["TX"].name is None or gsm.pins["RX"].name is None):
        gsm = None
    ethernet = next(iter(by.get("ethernet-enc28j60", [])), None)
    if ethernet is not None and not (wired(ethernet, "CS") and ethernet.pins["CS"].name):
        ethernet = None
    expander_block = next(iter(by.get(EXPANDER, [])), None)
    on_expander = [
        d
        for d in [*sonar, *contacts, *relays, *leds]
        if any(p.expander is not None for p in d.pins.values())
    ]
    if on_expander and expander_block is None:
        on_expander = []
    sonar = [d for d in sonar if all(p.name for p in d.pins.values())]
    alarm_relays = [d for d in relays if re.search(r"alarm|siren|buzzer", d.label, re.I)]
    switched = [d for d in relays if d not in alarm_relays]

    files = [
        SourceFile(path=PIN_HEADER, content=render_pin_header(pin_assignments(board))),
        SourceFile(
            path="config.h",
            content=_config(dht, sonar, contacts, gases, clamps, gsm, ethernet, backups),
        ),
        SourceFile(
            path="main.ino",
            content=_sketch(
                dht,
                sonar,
                contacts,
                gases,
                clamps,
                alarm_relays,
                switched,
                leds,
                gsm,
                ethernet,
                expander_block if on_expander else None,
                [*by.get(EXPANDER, []), *by.get("i2c-header", [])],
                backups,
            ),
        ),  # fmt: skip
    ]
    libraries = list(LIBRARIES)
    if dht:
        libraries.append(DHT_LIBRARY)
    if gsm is not None:
        libraries.append(GSM_LIBRARY)
    if ethernet is not None:
        libraries.append(ETHERNET_LIBRARY)
    if on_expander:
        libraries.append(EXPANDER_LIBRARY)
    if by.get("i2c-header"):
        notes.append("The I2C header's display isn't driven: add its library and code.")
    if not alarm_relays and relays:
        notes.append(
            "No relay is named for alarms (a label with alarm, siren or buzzer): every relay is "
            "switched over MQTT."
        )
    return Monitoring(files=files, libraries=libraries, notes=notes)


# ---- config.h


def _config(
    dht: list[Device],
    sonar: list[Device],
    contacts: list[Device],
    gases: list[Device],
    clamps: list[Device],
    gsm: Device | None,
    ethernet: Device | None,
    backups: list[Device],
) -> str:
    network = "NETWORK_ETHERNET" if ethernet else "NETWORK_WIFI"
    lines = [
        "// Settings for this board's monitoring code. Fill in your network and broker.",
        "// Keep this file private: it holds passwords.",
        "#pragma once",
        "",
        "#define NETWORK_WIFI 1",
        "#define NETWORK_ETHERNET 2",
        "#define NETWORK_GSM 3",
        f"#define NETWORK {network}  // how readings reach the MQTT broker",
        "",
        '#define WIFI_SSID "your-network"',
        '#define WIFI_PASSWORD "your-password"',
        "",
        '#define MQTT_HOST "broker.example.com"',
        "#define MQTT_PORT 1883",
        '#define MQTT_USER ""',
        '#define MQTT_PASSWORD ""',
        '#define DEVICE_ID "monitor-1"  // topics start with ardiground/<DEVICE_ID>/',
        "",
        "#define SAMPLE_SECONDS 5     // how often sensors are read",
        "#define PUBLISH_SECONDS 30   // how often readings are sent",
        "#define ALARM_CONFIRM 3      // readings in a row before an alarm starts or clears",
    ]
    if gsm is not None:
        lines += [
            "",
            '#define GSM_APN "internet"  // your mobile operator\'s APN',
            '#define GSM_USER ""',
            '#define GSM_PASSWORD ""',
            '#define GSM_SIM_PIN ""',
            "// Phone numbers for alarm SMS, international format, separated by commas.",
            '#define SMS_NUMBERS ""',
        ]
    if ethernet is not None:
        lines += ["", "// A locally administered MAC address for the Ethernet module.",
                  "#define ETHERNET_MAC { 0x02, 0x41, 0x52, 0x44, 0x47, 0x01 }"]  # fmt: skip
    lines += ["", "// Alarm limits. 0 turns a limit off."]
    for d in dht:
        lines += [
            f"#define {d.macro}_TEMPERATURE_MAX_C 45.0",
            f"#define {d.macro}_HUMIDITY_MAX 90.0",
        ]
    for d in sonar:
        lines += [f"#define {d.macro}_DISTANCE_MAX_CM 0  // e.g. a tank's level too low"]
    for d in contacts:
        lines += [f"#define {d.macro}_ALARM_WHEN_CLOSED 1  // 0: alarm when open"]
    for d in gases:
        lines += [f"#define {d.macro}_GAS_MAX_MV 1500  // calibrate in clean air after 48 h"]
    for d in clamps:
        lines += [
            f"#define {d.macro}_CURRENT_MAX_A {float(d.parameters.get('full_scale_a', 100.0)) * 0.8:g}",
            f"#define {d.macro}_MAINS_HZ 50",
        ]
    for d in backups:
        lines += [
            f"#define {d.macro}_SUPPLY_MIN_V 18.0  // below this the supply has failed",
            f"#define {d.macro}_BATTERY_LOW_V 11.8  // the battery ends at 10.5 V (1.75 V/cell)",
        ]
    return "\n".join(lines) + "\n"


# ---- main.ino


def _sketch(
    dht: list[Device],
    sonar: list[Device],
    contacts: list[Device],
    gases: list[Device],
    clamps: list[Device],
    alarm_relays: list[Device],
    switched: list[Device],
    leds: list[Device],
    gsm: Device | None,
    ethernet: Device | None,
    expander: Device | None,
    i2c_devices: list[Device],
    backups: list[Device],
) -> str:
    alarms: list[tuple[str, str, str]] = []  # (name, condition, value expression)
    out: list[str] = [
        "// Monitoring code generated by Ardiground from this board's design.",
        "// Pins are in ardiground_pins.h (from the wiring); settings and alarm limits in config.h.",
        "#include <Arduino.h>",
        f'#include "{PIN_HEADER}"',
        '#include "config.h"',
        "#include <esp_system.h>",
        "#include <PubSubClient.h>",
        "#include <WiFi.h>",
    ]
    if dht:
        out.append("#include <DHT.h>")
    if expander is not None:
        out += ["#include <Wire.h>", "#include <Adafruit_MCP23X17.h>"]
    if ethernet is not None:
        out += ["#include <SPI.h>", "#include <EthernetENC.h>"]
    if gsm is not None:
        out += ["#define TINY_GSM_MODEM_SIM800", "#include <TinyGsmClient.h>"]
    out.append("")

    # Network clients.
    if gsm is not None:
        out += [
            "HardwareSerial gsmSerial(2);",
            "TinyGsm modem(gsmSerial);",
            "TinyGsmClient gsmClient(modem);",
        ]
    if ethernet is not None:
        out.append("EthernetClient ethernetClient;")
    out += [
        "WiFiClient wifiClient;",
        "#if NETWORK == NETWORK_ETHERNET",
        "PubSubClient mqtt(ethernetClient);" if ethernet else
        '#error "This board has no Ethernet module: choose NETWORK_WIFI in config.h"',
        "#elif NETWORK == NETWORK_GSM",
        "PubSubClient mqtt(gsmClient);" if gsm else
        '#error "This board has no GSM module: choose NETWORK_WIFI in config.h"',
        "#else",
        "PubSubClient mqtt(wifiClient);",
        "#endif",
        "",
    ]  # fmt: skip
    if expander is not None:
        address = int(float(expander.parameters.get("address", 32.0)))
        out += ["Adafruit_MCP23X17 expander;", f"const uint8_t EXPANDER_ADDRESS = 0x{address:02X};"]
    for d in [*sonar, *contacts, *alarm_relays, *switched, *leds]:
        for p in d.pins.values():
            if p.expander is not None:
                bank = "A" if p.expander < 8 else "B"
                out.append(
                    f"const uint8_t {p.expander_name} = {p.expander};  // GP{bank}{p.expander % 8}"
                )
    for d in dht:
        out.append(f"DHT {d.key}({d.pins['DATA'].name}, DHT22);")

    # Readings.
    for d in dht:
        out += [f"float {d.key}_temperature = NAN;", f"float {d.key}_humidity = NAN;"]
        alarms.append((f"{d.key}_temperature_high",
                       f"{d.macro}_TEMPERATURE_MAX_C > 0 && {d.key}_temperature > {d.macro}_TEMPERATURE_MAX_C",
                       f"{d.key}_temperature"))  # fmt: skip
        alarms.append((f"{d.key}_humidity_high",
                       f"{d.macro}_HUMIDITY_MAX > 0 && {d.key}_humidity > {d.macro}_HUMIDITY_MAX",
                       f"{d.key}_humidity"))  # fmt: skip
    for d in sonar:
        out.append(f"float {d.key}_distance_cm = NAN;")
        alarms.append((f"{d.key}_distance_high",
                       f"{d.macro}_DISTANCE_MAX_CM > 0 && {d.key}_distance_cm > {d.macro}_DISTANCE_MAX_CM",
                       f"{d.key}_distance_cm"))  # fmt: skip
    for d in contacts:
        out.append(f"bool {d.key}_closed = false;")
        alarms.append((f"{d.key}_contact",
                       f"{d.key}_closed == ({d.macro}_ALARM_WHEN_CLOSED != 0)",
                       f"{d.key}_closed ? 1.0f : 0.0f"))  # fmt: skip
    for d in gases:
        out.append(f"float {d.key}_gas_mv = NAN;")
        alarms.append((f"{d.key}_gas_high",
                       f"{d.macro}_GAS_MAX_MV > 0 && {d.key}_gas_mv > {d.macro}_GAS_MAX_MV",
                       f"{d.key}_gas_mv"))  # fmt: skip
    for d in clamps:
        out.append(f"float {d.key}_current_a = NAN;")
        alarms.append((f"{d.key}_current_high",
                       f"{d.macro}_CURRENT_MAX_A > 0 && {d.key}_current_a > {d.macro}_CURRENT_MAX_A",
                       f"{d.key}_current_a"))  # fmt: skip
    for d in backups:
        out += [f"float {d.key}_supply_v = NAN;", f"float {d.key}_battery_v = NAN;"]
        alarms.append((f"{d.key}_mains_lost",
                       f"{d.key}_supply_v < {d.macro}_SUPPLY_MIN_V",
                       f"{d.key}_supply_v"))  # fmt: skip
        alarms.append((f"{d.key}_battery_low",
                       f"{d.key}_battery_v < {d.macro}_BATTERY_LOW_V",
                       f"{d.key}_battery_v"))  # fmt: skip
    out += [
        "",
        "struct Alarm {",
        "  const char* name;",
        "  bool active;",
        "  uint8_t streak;  // readings in a row that disagree with `active`",
        "};",
        "Alarm alarms[] = {",
        *[f'  {{"{name}", false, 0}},' for name, _, _ in alarms],
        '  {"controller_reset", false, 0},',
        "};",
        "const size_t ALARM_COUNT = sizeof(alarms) / sizeof(alarms[0]);",
        "unsigned long lastSample = 0;",
        "unsigned long lastPublish = 0;",
        "",
    ]

    # Outputs.
    out += ["void setAlarmOutputs(bool on) {"]
    for d in [*alarm_relays, *leds]:
        out.append("  " + d.pins["IN"].write("on ? HIGH : LOW"))
    out += ["}", ""]
    if switched:
        out += ["void switchRelay(const char* name, bool on) {"]
        for d in switched:
            out += [f'  if (strcmp(name, "{d.key}") == 0) {d.pins["IN"].write("on ? HIGH : LOW")}']
        out += ["}", ""]

    # Reporting.
    out += [
        "String topic(const char* leaf) {",
        '  return String("ardiground/") + DEVICE_ID + "/" + leaf;',
        "}",
        "",
    ]
    if gsm is not None:
        out += [
            "void sendSms(const String& text) {",
            "  String numbers = SMS_NUMBERS;",
            "  while (numbers.length() > 0) {",
            "    int comma = numbers.indexOf(',');",
            "    String number = comma < 0 ? numbers : numbers.substring(0, comma);",
            "    numbers = comma < 0 ? String() : numbers.substring(comma + 1);",
            "    number.trim();",
            "    if (number.length() > 0) modem.sendSMS(number, text);",
            "  }",
            "}",
            "",
        ]
    out += [
        "void reportAlarm(const Alarm& alarm, float value) {",
        '  String json = String("{\\"alarm\\":\\"") + alarm.name + "\\",\\"active\\":" +',
        '                (alarm.active ? "true" : "false") + ",\\"value\\":" + String(value, 2) + "}";',
        '  Serial.println("ARDIGROUND_ALARM " + json);',
        '  if (mqtt.connected()) mqtt.publish(topic("alarm").c_str(), json.c_str(), true);',
    ]
    if gsm is not None:
        out += [
            '  sendSms(String(DEVICE_ID) + ": " + alarm.name + (alarm.active ? " ALARM " : " cleared ") +',
            "          String(value, 2));",
        ]
    out += ["}", ""]
    out += [
        "void checkAlarm(size_t i, bool now, float value) {",
        "  Alarm& alarm = alarms[i];",
        "  alarm.streak = now == alarm.active ? 0 : alarm.streak + 1;",
        "  if (alarm.streak < ALARM_CONFIRM) return;",
        "  alarm.active = now;",
        "  alarm.streak = 0;",
        "  reportAlarm(alarm, value);",
        "}",
        "",
        "bool anyAlarm() {",
        "  for (size_t i = 0; i < ALARM_COUNT; i++)",
        "    if (alarms[i].active) return true;",
        "  return false;",
        "}",
        "",
    ]

    # Sensor reading.
    out += ["void readSensors() {"]
    for d in dht:
        out += [f"  {d.key}_temperature = {d.key}.readTemperature();",
                f"  {d.key}_humidity = {d.key}.readHumidity();"]  # fmt: skip
    for d in sonar:
        trig, echo = d.pins["TRIG"].name, d.pins["ECHO"].name
        out += [
            f"  digitalWrite({trig}, LOW);",
            "  delayMicroseconds(2);",
            f"  digitalWrite({trig}, HIGH);",
            "  delayMicroseconds(10);",
            f"  digitalWrite({trig}, LOW);",
            f"  unsigned long {d.key}_us = pulseIn({echo}, HIGH, 30000);",
            f"  {d.key}_distance_cm = {d.key}_us ? {d.key}_us / 58.0f : NAN;  // HC-SR04: us / 58",
        ]
    for d in contacts:
        out.append(f"  {d.key}_closed = {d.pins['OUT'].read()} == LOW;")
    for d in gases:
        out.append(f"  {d.key}_gas_mv = analogReadMilliVolts({d.pins['OUT'].name});")
    for d in clamps:
        burden = _burden(d)
        pin = d.pins["OUT"].name
        out += [
            "  {",
            f"    // RMS over five mains cycles; the clamp gives 1 A per 2000 A through {burden:g} ohm.",
            f"    unsigned long until = millis() + 5000 / {d.macro}_MAINS_HZ;",
            "    double sum = 0, squares = 0;",
            "    unsigned long n = 0;",
            "    while (millis() < until) {",
            f"      double mv = analogReadMilliVolts({pin});",
            "      sum += mv;",
            "      squares += mv * mv;",
            "      n++;",
            "    }",
            "    double mean = n ? sum / n : 0;",
            "    double rms_mv = n ? sqrt(max(0.0, squares / n - mean * mean)) : 0;",
            f"    {d.key}_current_a = rms_mv / 1000.0 / {burden:g} * 2000.0;",
            "  }",
        ]
    for d in backups:
        out += [
            "  // The block divides both voltages by 16 (150k / 10k).",
            f"  {d.key}_supply_v = analogReadMilliVolts({d.pins['SUPPLY_SENSE'].name}) * 16 / 1000.0f;",
            f"  {d.key}_battery_v = analogReadMilliVolts({d.pins['BATTERY_SENSE'].name}) * 16 / 1000.0f;",
        ]
    for i, (_, condition, value) in enumerate(alarms):
        out.append(f"  checkAlarm({i}, {condition}, {value});")
    out += ["}", ""]

    # Readings as JSON.
    fields = []
    for d in dht:
        fields += [
            (f"{d.key}_temperature_c", f"{d.key}_temperature"),
            (f"{d.key}_humidity", f"{d.key}_humidity"),
        ]
    for d in sonar:
        fields.append((f"{d.key}_distance_cm", f"{d.key}_distance_cm"))
    for d in contacts:
        fields.append((f"{d.key}_closed", f"{d.key}_closed ? 1.0f : 0.0f"))
    for d in gases:
        fields.append((f"{d.key}_gas_mv", f"{d.key}_gas_mv"))
    for d in clamps:
        fields.append((f"{d.key}_current_a", f"{d.key}_current_a"))
    for d in backups:
        fields += [
            (f"{d.key}_supply_v", f"{d.key}_supply_v"),
            (f"{d.key}_battery_v", f"{d.key}_battery_v"),
        ]
    out += [
        "String readingsJson() {",
        '  String json = "{";',
    ]
    for i, (name, expr) in enumerate(fields):
        comma = "," if i else ""
        out.append(
            f'  json += "{comma}\\"{name}\\":" + (isnan({expr}) ? String("null") : String({expr}, 2));'
        )
    sep = "," if fields else ""
    out += [
        f'  json += "{sep}\\"alarm\\":" + String(anyAlarm() ? "true" : "false") + "}}";',
        "  return json;",
        "}",
        "",
    ]

    # MQTT commands.
    out += ["void onMessage(char* topicName, byte* payload, unsigned int length) {"]
    if switched:
        out += [
            "  String t(topicName);",
            '  String prefix = topic("relay/");',
            '  if (!t.startsWith(prefix) || !t.endsWith("/set")) return;',
            "  String name = t.substring(prefix.length(), t.length() - 4);",
            "  String value;",
            "  for (unsigned int i = 0; i < length; i++) value += (char)payload[i];",
            '  switchRelay(name.c_str(), value == "on" || value == "1");',
        ]
    else:
        out += ["  (void)topicName;", "  (void)payload;", "  (void)length;"]
    out += ["}", ""]

    # Network.
    out += [
        "void connectNetwork() {",
        "#if NETWORK == NETWORK_WIFI",
        "  if (WiFi.status() == WL_CONNECTED) return;",
        "  WiFi.mode(WIFI_STA);",
        "  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);",
        "  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) delay(250);",
    ]
    if ethernet is not None:
        out += [
            "#elif NETWORK == NETWORK_ETHERNET",
            "  if (Ethernet.linkStatus() == LinkON && Ethernet.localIP() != IPAddress(0, 0, 0, 0)) return;",
            "  byte mac[] = ETHERNET_MAC;",
            "  Ethernet.begin(mac);",
        ]
    if gsm is not None:
        out += [
            "#elif NETWORK == NETWORK_GSM",
            "  if (modem.isGprsConnected()) return;",
            "  modem.waitForNetwork(60000L);",
            "  modem.gprsConnect(GSM_APN, GSM_USER, GSM_PASSWORD);",
        ]
    out += [
        "#endif",
        "}",
        "",
        "void connectMqtt() {",
        "  if (mqtt.connected()) return;",
        "  connectNetwork();",
        "  mqtt.setServer(MQTT_HOST, MQTT_PORT);",
        "  mqtt.setCallback(onMessage);",
        '  String will = topic("online");',
        '  if (mqtt.connect(DEVICE_ID, MQTT_USER, MQTT_PASSWORD, will.c_str(), 1, true, "false")) {',
        '    mqtt.publish(will.c_str(), "true", true);',
        '    mqtt.subscribe(topic("relay/+/set").c_str());',
        "  }",
        "}",
        "",
    ]

    # Setup and loop.
    out += ["void setup() {", "  Serial.begin(115200);", "  analogSetAttenuation(ADC_11db);"]
    i2c = next(
        (
            d
            for d in [expander, *i2c_devices]
            if d is not None
            and d.pins.get("SDA")
            and d.pins.get("SCL")
            and d.pins["SDA"].name
            and d.pins["SCL"].name
        ),
        None,
    )
    if i2c is not None:
        out.append(f"  Wire.begin({i2c.pins['SDA'].name}, {i2c.pins['SCL'].name});")
    if expander is not None:
        out += [
            "  if (!expander.begin_I2C(EXPANDER_ADDRESS)) {",
            '    Serial.println("ARDIGROUND_ERROR the I/O expander doesn\'t answer");',
            "  }",
        ]
    for d in dht:
        out.append(f"  {d.key}.begin();")
    for d in sonar:
        out += [f"  {d.pins['TRIG'].mode('OUTPUT')}", f"  {d.pins['ECHO'].mode('INPUT')}"]
    for d in contacts:
        out.append(f"  {d.pins['OUT'].mode('INPUT')}")
    for d in [*alarm_relays, *switched, *leds]:
        out += [f"  {d.pins['IN'].mode('OUTPUT')}", f"  {d.pins['IN'].write('LOW')}"]
    if gsm is not None:
        out.append(
            f"  gsmSerial.begin(9600, SERIAL_8N1, {gsm.pins['RX'].name}, {gsm.pins['TX'].name});"
        )
        reset = gsm.pins.get("RESET")
        if reset is not None and reset.name is not None:
            out += [
                f"  {reset.mode('OUTPUT')}",
                f"  {reset.write('LOW')}  // SIM800L: low for at least 105 ms resets it",
                "  delay(200);",
                f"  {reset.write('HIGH')}",
                "  delay(3000);",
            ]
        out += [
            "  modem.restart();",
            "  if (strlen(GSM_SIM_PIN) > 0) modem.simUnlock(GSM_SIM_PIN);",
        ]
    if ethernet is not None:
        spi = [ethernet.pins.get(p) for p in ("SCK", "MISO", "MOSI")]
        names = [p.name for p in spi if p is not None and p.name]
        if len(names) == len(spi):
            out.append(f"  SPI.begin({', '.join(names)}, {ethernet.pins['CS'].name});")
        out.append(f"  Ethernet.init({ethernet.pins['CS'].name});")
    out += [
        "  // A reset by brown-out, watchdog or crash is itself an alarm: the controller failed.",
        "  esp_reset_reason_t reason = esp_reset_reason();",
        "  if (reason == ESP_RST_BROWNOUT || reason == ESP_RST_TASK_WDT || reason == ESP_RST_INT_WDT ||",
        "      reason == ESP_RST_WDT || reason == ESP_RST_PANIC) {",
        "    alarms[ALARM_COUNT - 1].active = true;",
        "    reportAlarm(alarms[ALARM_COUNT - 1], (float)reason);",
        "  }",
        "  connectMqtt();",
        "}",
        "",
        "void loop() {",
        "  connectMqtt();",
        "  mqtt.loop();",
        "  unsigned long now = millis();",
        "  if (now - lastSample >= SAMPLE_SECONDS * 1000UL || lastSample == 0) {",
        "    lastSample = now;",
        "    readSensors();",
        "    setAlarmOutputs(anyAlarm());",
        '    Serial.println("ARDIGROUND " + readingsJson());',
        "  }",
        "  if (now - lastPublish >= PUBLISH_SECONDS * 1000UL || lastPublish == 0) {",
        "    lastPublish = now;",
        '    if (mqtt.connected()) mqtt.publish(topic("state").c_str(), readingsJson().c_str());',
        "  }",
        "}",
    ]
    return "\n".join(out) + "\n"
