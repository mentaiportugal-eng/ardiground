/// <reference lib="webworker" />
// Runs a sketch built against Ardiground's Arduino API (compiler/arduino-api) as WebAssembly.
//
// It lives in a worker, so a sketch stuck in a loop can't freeze the page, and Stop can always
// end it. delay() pauses the WebAssembly with JavaScript Promise Integration (JSPI): the worker
// is then free to receive button presses and Serial input, and resumes the sketch afterwards.

import { Ssd1306 } from './ssd1306';
import { echoTiming } from './ultrasonic';
import { St7735 } from './st7735';
import type { ScreenConfig, WorkerCommand, WorkerEvent } from './wasm-simulator-protocol';

interface Jspi {
  Suspending: new (fn: (...args: never[]) => Promise<unknown>) => unknown;
  promising: (fn: unknown) => (...args: unknown[]) => Promise<unknown>;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;
const jspi = WebAssembly as unknown as Partial<Jspi>;

const OUTPUT = 1;
const INPUT_PULLUP = 2;
const INPUT_PULLDOWN = 3;

let memory: WebAssembly.Memory | null = null;
/** Levels the outside world drives (buttons), by GPIO number. */
const inputs = new Map<number, boolean>();
const modes = new Map<number, number>();
const levels = new Map<number, boolean>();
const serialIn: number[] = [];
/** Ultrasonic modules by their Echo GPIO: the Trig GPIO, the object's distance, and the echo in progress. */
const sonars = new Map<number, { trig: number; cm: number | null; from: number; until: number }>();
let started = 0;
let pausedAt: number | null = null;
let pausedTotal = 0;
let resume: (() => void) | null = null;
let pendingSerial = '';
let flushQueued = false;
const decoder = new TextDecoder();

/** A simulated display: its controller model, and the bits arriving on software SPI. */
interface Screen {
  config: ScreenConfig;
  chip: St7735 | Ssd1306;
  sent: number;
  bits: number;
  byte: number;
}
let screens: Screen[] = [];
const FRAME_MS = 50;

/** Displays on the SPI bus, the ones the SPI and pin traffic reach. */
function spiScreens(): (Screen & { chip: St7735 })[] {
  return screens.filter((s): s is Screen & { chip: St7735 } => s.chip instanceof St7735);
}

/** One I2C transmission: the display at that address takes it and acknowledges. */
function i2cWrite(address: number, data: Uint8Array): boolean {
  const screen = screens.find((s) => s.chip instanceof Ssd1306 && (s.config.addresses ?? []).includes(address));
  if (!screen) return false;
  (screen.chip as Ssd1306).receive(data);
  return true;
}

function selected(screen: Screen): boolean {
  // A display whose chip-select isn't wired listens all the time.
  return screen.config.cs < 0 || !(levels.get(screen.config.cs) ?? true);
}

function dataMode(screen: Screen): boolean {
  return screen.config.dc < 0 || (levels.get(screen.config.dc) ?? false);
}

function spiBytes(data: Uint8Array): void {
  for (const screen of spiScreens()) {
    if (!selected(screen)) continue;
    const isData = dataMode(screen);
    for (const byte of data) screen.chip.write(byte, isData);
  }
}

/** Pin changes the displays care about: reset, and software SPI's clock and data. */
function screenPins(pin: number, high: boolean, was: boolean | undefined): void {
  for (const screen of spiScreens()) {
    const { rst, sclk, mosi } = screen.config;
    if (pin === rst && !high && was !== false) screen.chip.reset();
    if (pin === sclk && sclk >= 0 && mosi >= 0 && high && was === false && selected(screen)) {
      // Software SPI: the data line is read on each rising clock edge, most significant bit first.
      screen.byte = ((screen.byte << 1) | ((levels.get(mosi) ?? false) ? 1 : 0)) & 0xff;
      if (++screen.bits === 8) {
        screen.chip.write(screen.byte, dataMode(screen));
        screen.bits = 0;
        screen.byte = 0;
      }
    }
    if (pin === screen.config.cs && high) screen.bits = 0;
  }
}

/** Sends each display's picture when it has changed, at most every FRAME_MS. */
function sendFrames(): void {
  for (const screen of screens) {
    if (screen.chip.version === screen.sent) continue;
    screen.sent = screen.chip.version;
    const pixels = screen.chip.toRgba();
    scope.postMessage(
      { type: 'screen', name: screen.config.name, width: screen.chip.width, height: screen.chip.height, pixels } satisfies WorkerEvent,
      [pixels.buffer],
    );
  }
}

function now(): number {
  const at = pausedAt ?? performance.now();
  return at - started - pausedTotal;
}

function send(event: WorkerEvent): void {
  scope.postMessage(event);
}

/** Serial output is sent in batches, so a chatty sketch doesn't flood the page with messages. */
function serialOut(text: string): void {
  pendingSerial += text;
  if (flushQueued) return;
  flushQueued = true;
  setTimeout(() => {
    flushQueued = false;
    if (pendingSerial) send({ type: 'serial', text: pendingSerial, at: now() });
    pendingSerial = '';
  }, 30);
}

function setLevel(pin: number, high: boolean): void {
  const was = levels.get(pin);
  if (was === high) return;
  levels.set(pin, high);
  if (was === true && !high) triggerSonars(pin);
  if (screens.length) screenPins(pin, high, was);
  send({ type: 'pin', pin, state: high ? 'high' : 'low', at: now() });
}

/** A trigger pulse ended on `pin`: each module on it starts an echo, unless one is under way. */
function triggerSonars(pin: number): void {
  const at = now();
  for (const sonar of sonars.values()) {
    if (sonar.trig !== pin || at < sonar.until) continue;
    const timing = echoTiming(sonar.cm);
    if (!timing) continue;
    sonar.from = at + timing.delayUs / 1000;
    sonar.until = sonar.from + timing.widthUs / 1000;
  }
}

function readPin(pin: number): boolean {
  const sonar = sonars.get(pin);
  if (sonar) {
    // Echo is high while the sound is out and back, by the sketch's own clock.
    const at = now();
    return at >= sonar.from && at < sonar.until;
  }
  const mode = modes.get(pin) ?? 0;
  if (mode === OUTPUT) return levels.get(pin) ?? false;
  const driven = inputs.get(pin);
  if (driven !== undefined) return driven;
  if (mode === INPUT_PULLUP) return true;
  if (mode === INPUT_PULLDOWN) return false;
  return false;
}

function bytes(pointer: number, length: number): Uint8Array {
  return new Uint8Array(memory!.buffer, pointer, length);
}

/** Waits `ms` of sketch time; while paused, the clock and the wait both stand still. */
async function sleep(ms: number): Promise<void> {
  const until = now() + ms;
  for (;;) {
    if (pausedAt !== null) {
      await new Promise<void>((done) => (resume = done));
      continue;
    }
    const left = until - now();
    await new Promise((done) => setTimeout(done, Math.max(0, left)));
    if (pausedAt === null && now() >= until) return;
  }
}

function hostImports(): WebAssembly.Imports {
  const arduino = {
    pin_mode: (pin: number, mode: number) => {
      modes.set(pin, mode);
      if (mode !== OUTPUT) {
        levels.delete(pin);
        send({ type: 'pin', pin, state: 'input', at: now() });
      }
    },
    digital_write: (pin: number, value: number) => {
      // Arduino lets a sketch write to a pin it never set to OUTPUT; it still drives it here.
      if (!modes.has(pin)) modes.set(pin, OUTPUT);
      setLevel(pin, value !== 0);
    },
    digital_read: (pin: number) => (readPin(pin) ? 1 : 0),
    analog_read: (pin: number) => (readPin(pin) ? 1023 : 0),
    analog_write: (pin: number, duty: number) => {
      modes.set(pin, OUTPUT);
      send({ type: 'pwm', pin, duty, at: now() });
      setLevel(pin, duty > 0);
    },
    tone: (pin: number, frequency: number, duration: number) => {
      send({ type: 'tone', pin, frequency, at: now() });
      if (duration > 0) setTimeout(() => send({ type: 'tone', pin, frequency: 0, at: now() }), duration);
    },
    no_tone: (pin: number) => send({ type: 'tone', pin, frequency: 0, at: now() }),
    now: () => now(),
    // JSPI's Suspending isn't in TypeScript's types yet; to WebAssembly it's an import like any other.
    sleep: new jspi.Suspending!(sleep as (...args: never[]) => Promise<unknown>) as WebAssembly.ImportValue,
    serial_write: (pointer: number, length: number) => serialOut(decoder.decode(bytes(pointer, length).slice())),
    serial_read: () => serialIn.shift() ?? -1,
    serial_available: () => serialIn.length,
    random: () => (Math.random() * 0x100000000) >>> 0,
    spi_transfer: (byte: number) => {
      spiBytes(new Uint8Array([byte]));
      return 0;
    },
    spi_write: (pointer: number, length: number) => spiBytes(bytes(pointer, length)),
    i2c_write: (_bus: number, address: number, pointer: number, length: number) =>
      i2cWrite(address, bytes(pointer, length).slice()) ? 1 : 0,
  };
  return { arduino };
}

/** The few C library calls the program can make: stdout goes to Serial, the rest is refused. */
function systemImports(module: WebAssembly.Module): Record<string, (...args: number[]) => number> {
  const system: Record<string, (...args: number[]) => number> = {};
  for (const item of WebAssembly.Module.imports(module)) {
    if (item.module === 'wasi_snapshot_preview1') system[item.name] = () => 52; // ENOSYS
  }
  system['fd_write'] = (fd, iovs, count, written) => {
    const view = new DataView(memory!.buffer);
    let total = 0;
    for (let i = 0; i < count; i++) {
      const pointer = view.getUint32(iovs + i * 8, true);
      const length = view.getUint32(iovs + i * 8 + 4, true);
      if (fd === 1 || fd === 2) serialOut(decoder.decode(bytes(pointer, length).slice()));
      total += length;
    }
    view.setUint32(written, total, true);
    return 0;
  };
  return system;
}

async function start(wasm: ArrayBuffer, initial: Record<number, boolean>, displays: ScreenConfig[]): Promise<void> {
  if (!jspi.Suspending || !jspi.promising) {
    send({
      type: 'error',
      message: "This browser can't run the simulator yet. Use Chrome or Edge, or the Ardiground desktop app.",
    });
    return;
  }
  for (const [pin, high] of Object.entries(initial)) inputs.set(Number(pin), high);
  screens = displays.map((config) => ({
    config,
    chip: config.chip === 'ssd1306' ? new Ssd1306() : new St7735(),
    sent: -1,
    bits: 0,
    byte: 0,
  }));
  if (screens.length) setInterval(sendFrames, FRAME_MS);
  try {
    const module = await WebAssembly.compile(wasm);
    const instance = await WebAssembly.instantiate(module, {
      ...hostImports(),
      wasi_snapshot_preview1: systemImports(module),
    });
    memory = instance.exports['memory'] as WebAssembly.Memory;
    (instance.exports['_initialize'] as (() => void) | undefined)?.();
    started = performance.now();
    send({ type: 'started' });
    const run = jspi.promising(instance.exports['arduino_run']);
    await run();
    send({ type: 'error', message: 'The sketch stopped.' });
  } catch (error) {
    // A trap, such as reading past the end of an array, ends the sketch the way a crash would.
    send({ type: 'error', message: `The sketch crashed: ${(error as Error).message}` });
  }
}

scope.onmessage = (event: MessageEvent<WorkerCommand>) => {
  const command = event.data;
  switch (command.type) {
    case 'start':
      void start(command.wasm, command.inputs, command.screens ?? []);
      break;
    case 'input':
      inputs.set(command.pin, command.high);
      break;
    case 'ultrasonic': {
      const was = sonars.get(command.echo);
      sonars.set(command.echo, { trig: command.trig, cm: command.cm, from: was?.from ?? 0, until: was?.until ?? 0 });
      break;
    }
    case 'serial':
      for (const byte of new TextEncoder().encode(command.text)) serialIn.push(byte);
      break;
    case 'pause':
      if (pausedAt === null) pausedAt = performance.now();
      break;
    case 'resume':
      if (pausedAt !== null) {
        pausedTotal += performance.now() - pausedAt;
        pausedAt = null;
        const wake = resume;
        resume = null;
        wake?.();
      }
      break;
  }
};
