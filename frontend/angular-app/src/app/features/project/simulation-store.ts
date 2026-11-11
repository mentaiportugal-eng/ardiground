import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, Build, WorkspaceApi } from '../../core/api';
import { ProjectStore } from './project-store';
import { AvrSimulator, SimPinState } from './simulator/avr-simulator';
import { ScreenConfig, WasmSimulator } from './simulator/wasm-simulator';
import { Tm1637Decoder } from './simulator/tm1637-decoder';

const MAX_SERIAL = 20_000;
const MAX_LOG = 300;
const TICK_MS = 40;
/** More changes than this in one tick is a tone rather than something a person would see blink. */
const TONE_TOGGLES = 3;
const TONE_QUIET_TICKS = 3;
const PARTIAL_LINE_TICKS = 10;
const DISPLAY_SIGNAL = /^(DISPLAY(?:_\d+)?)_(CLK|DIO)$/;
/** Colour TFT displays the simulator draws, by catalogue part, and their pins' names. */
const SCREEN_PARTS: Record<string, { chip: 'st7735'; cs: string; dc: string; rst: string; sclk: string; mosi: string }> = {
  'adafruit-tft-18-358': { chip: 'st7735', cs: 'TFT_CS', dc: 'D/C', rst: 'RST', sclk: 'SCLK', mosi: 'MOSI' },
};

export interface SimRow {
  signal: string;
  pin: string;
  isButton: boolean;
}

export interface DisplayState {
  segments: readonly number[];
  on: boolean;
  brightness: number;
}

interface DisplayLines {
  name: string;
  clk: string;
  dio: string;
  decoder: Tm1637Decoder;
  seen: number;
}

export interface LogLine {
  id: number;
  time: string;
  kind: 'info' | 'pin' | 'serial';
  text: string;
}

/**
 * One simulation for the whole project workspace, shared by the Circuit and Playground tabs.
 * It runs the compiled firmware and reports only what the emulated pins and serial port do.
 */
@Injectable()
export class SimulationStore {
  private readonly store = inject(ProjectStore);
  private readonly api = inject(WorkspaceApi);

  private sim: AvrSimulator | WasmSimulator | null = null;
  /** The sketch built for the Arduino-API simulator, for boards the chip emulator can't run. */
  private wasm: ArrayBuffer | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private snapshot: SimRow[] = [];
  private levels: Record<string, SimPinState> = {};
  private toggles: Record<string, number> = {};
  private quiet: Record<string, number> = {};
  private dirty = false;
  private lineBuffer = '';
  private lineAge = 0;
  private nextId = 0;
  private lastFlushSeconds = 0;
  private displayLines: DisplayLines[] = [];
  /** Pins of the simulated displays' buses: they toggle fast while drawing, which isn't a tone. */
  private busPins = new Set<string>();

  readonly build = signal<Build | null>(null);
  readonly running = signal(false);
  readonly started = signal(false);
  readonly busy = signal(false);
  readonly panelOpen = signal(false);
  readonly problem = signal<string | null>(null);
  readonly serial = signal('');
  readonly log = signal<LogLine[]>([]);
  readonly pins = signal<Record<string, SimPinState>>({});
  readonly sounding = signal<ReadonlySet<string>>(new Set());
  /** The measured pitch of each pin that is currently playing a tone. */
  readonly displays = signal<Readonly<Record<string, DisplayState>>>({});
  readonly toneHz = signal<Readonly<Record<string, number>>>({});
  /** What each simulated display shows, by circuit unit ("instance:unit"), as an image URL. */
  readonly screens = signal<Readonly<Record<string, string>>>({});

  /**
   * How this board runs: 'chip' emulates its ATmega328 and runs the compiled firmware; 'api'
   * runs the sketch's Arduino calls (pins, time, Serial) for boards such as the ESP32.
   */
  readonly engine = computed<'chip' | 'api' | null>(() => {
    const simulation = this.store.capabilities()?.simulation;
    const board = this.store.boardSlug();
    if (simulation?.boards.includes(board)) return 'chip';
    if (simulation?.api_boards?.includes(board)) return 'api';
    return null;
  });
  readonly supported = computed(() => this.engine() !== null);
  /** What the Arduino-API simulator doesn't cover, to say so beside the controls. */
  readonly apiLimits = computed(() => (this.engine() === 'api' ? (this.store.capabilities()?.simulation.api_limits ?? null) : null));
  readonly rows = computed<SimRow[]>(() =>
    (this.store.validation()?.circuit.pin_assignments ?? [])
      .filter((a) => a.arduino_pin !== null)
      .map((a) => ({ signal: a.signal, pin: a.arduino_pin!, isButton: a.signal.startsWith('BUTTON') })),
  );
  /** Reasons that compiling can't fix. */
  private readonly hardBlocker = computed(() => {
    const caps = this.store.capabilities();
    if (!caps) return 'Checking what this server can do…';
    if (!caps.simulation.available) return caps.simulation.reason ?? 'The simulator is unavailable.';
    if (!this.supported()) {
      return `${this.store.boardDetail()?.name ?? 'This board'} can't be simulated yet. The built-in simulator runs ATmega328 boards only, but you can compile its code in the Code tab.`;
    }
    if (this.engine() === 'api' && !this.store.capabilities()?.simulation.api_boards?.length) {
      return 'The simulator for this board is unavailable.';
    }
    return null;
  });
  readonly blocker = computed(() => {
    const hard = this.hardBlocker();
    if (hard) return hard;
    // The Arduino-API simulator builds its own program when it starts (see run()).
    if (this.engine() === 'api') return null;
    return this.build()?.hex ? null : 'Compile the current code first: the simulator runs the compiled firmware.';
  });
  readonly canRun = computed(() => this.blocker() === null);

  /** What the firmware depends on. Moving a part on the canvas doesn't change it. */
  private readonly circuitKey = computed(() => {
    const spec = this.store.spec();
    return JSON.stringify([spec?.board?.slug, spec?.components, spec?.connections, spec?.firmware?.files]);
  });

  constructor() {
    let seen: string | null = null;
    effect(() => {
      const key = this.circuitKey();
      const changed = seen !== null && seen !== key;
      seen = key;
      if (!changed) return;
      untracked(() => {
        if (this.running()) {
          this.stop();
          this.addLog('info', 'Stopped: the circuit or code changed. Press Run to compile and start again.');
        }
        this.dropSim();
        this.wasm = null;
        this.build.set(null);
      });
    });
  }

  stateOf(pin: string): SimPinState {
    return this.pins()[pin] ?? 'input';
  }

  async loadBuild(): Promise<void> {
    const project = this.store.project();
    if (project) this.build.set(await firstValueFrom(this.api.latestBuild(project.id)));
  }

  /** One-click run: saves, compiles if the code has changed, then starts from reset. */
  async run(): Promise<void> {
    if (this.busy() || this.running()) return;
    const project = this.store.project();
    if (!project) return;
    this.panelOpen.set(true);
    this.problem.set(null);
    const hard = this.hardBlocker();
    if (hard) {
      this.problem.set(hard);
      return;
    }
    if (!this.store.spec()?.firmware?.files?.length) {
      this.problem.set("There's no code to run yet. Write it on the Code tab, or generate it with AI.");
      return;
    }
    this.busy.set(true);
    try {
      if (!(await this.store.settled())) {
        this.problem.set('Your latest edits are not saved yet.');
        return;
      }
      if (this.engine() === 'api') {
        if (await this.buildForApi(project.id)) this.restart();
        return;
      }
      let build = await firstValueFrom(this.api.latestBuild(project.id));
      if (!build?.hex) {
        await this.store.compile();
        build = this.store.build();
      }
      if (!build?.hex) {
        this.problem.set(this.store.compileError() ?? build?.message ?? 'The code did not produce firmware to run.');
        return;
      }
      this.build.set(build);
      this.restart();
    } catch (error) {
      this.problem.set(apiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  start(): void {
    if (this.running()) return;
    if (this.engine() === 'api' && !this.wasm) {
      // Nothing built yet: build it, then start (run() comes back here).
      void this.run();
      return;
    }
    const hex = this.build()?.hex;
    if (this.engine() !== 'api' && !hex) return;
    if (!this.sim) {
      this.sim =
        this.engine() === 'api'
          ? new WasmSimulator(
              this.wasm!,
              (char) => this.onSerial(char),
              () => this.onPins(),
              (message) => this.onProblem(message),
              this.screensFor(),
              (name, width, height, pixels) => this.onScreen(name, width, height, pixels),
            )
          : new AvrSimulator(
              atob(hex!),
              (char) => this.onSerial(char),
              () => this.onPins(),
            );
      this.snapshot = this.rows();
      // Idle buttons read high through the pull-up, matching how they are wired.
      for (const row of this.snapshot) if (row.isButton) this.sim.setInput(row.pin, true);
      this.displayLines = this.findDisplays();
      // The module's pull-ups hold both lines high whenever the firmware lets go of them.
      for (const lines of this.displayLines) {
        this.sim.setInput(lines.clk, true);
        this.sim.setInput(lines.dio, true);
      }
      this.addLog('info', this.engine() === 'api' ? 'Sketch started (Arduino API simulation).' : 'Firmware started.');
    }
    this.sim.start();
    this.panelOpen.set(true);
    this.running.set(true);
    this.started.set(true);
    this.timer = setInterval(() => this.flush(), TICK_MS);
  }

  stop(): void {
    this.sim?.stop();
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    if (!this.running()) return;
    this.flush();
    this.flushLine();
    this.running.set(false);
    this.sounding.set(new Set());
    this.toneHz.set({});
    this.addLog('info', 'Stopped.');
  }

  restart(): void {
    this.stop();
    this.clearOutput();
    this.start();
  }

  /** Hides the panel. Output stays in the Playground until the next run. */
  closePanel(): void {
    this.stop();
    this.panelOpen.set(false);
    this.problem.set(null);
  }

  press(row: Pick<SimRow, 'pin' | 'signal'>, down: boolean): void {
    if (!this.running() || !this.sim) return;
    this.sim.setInput(row.pin, !down);
    this.addLog('pin', `${row.signal} ${down ? 'pressed' : 'released'}`);
  }

  /** Forget everything, because a different project is opening. */
  reset(): void {
    this.stop();
    this.clearOutput();
    this.wasm = null;
    this.build.set(null);
    this.started.set(false);
    this.panelOpen.set(false);
    this.problem.set(null);
  }

  /** Builds the sketch for the Arduino-API simulator. False (with the reason shown) if it didn't. */
  private async buildForApi(projectId: string): Promise<boolean> {
    const result = await firstValueFrom(this.api.simulate(projectId));
    if (result.status !== 'passed' || !result.wasm) {
      const detail = result.output?.trim().split('\n').slice(0, 6).join('\n');
      this.problem.set(detail ? `${result.message}\n${detail}` : result.message);
      return false;
    }
    const raw = atob(result.wasm);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    this.wasm = bytes.buffer;
    return true;
  }

  private screensFor(): ScreenConfig[] {
    const screens = this.findScreens();
    this.busPins = new Set(
      screens.flatMap((s) => [s.cs, s.dc, s.rst, s.sclk, s.mosi]).filter((pin) => pin >= 0).map(String),
    );
    return screens;
  }

  /** The displays wired to the board, by the GPIO numbers of their pins. */
  private findScreens(): ScreenConfig[] {
    const spec = this.store.spec();
    const assignments = this.store.validation()?.circuit.pin_assignments ?? [];
    const screens: ScreenConfig[] = [];
    for (const part of spec?.components ?? []) {
      const pins = SCREEN_PARTS[part.slug];
      if (!pins) continue;
      for (let unit = 0; unit < (part.quantity ?? 1); unit++) {
        const gpio = (name: string): number => {
          const found = assignments.find((a) => a.instance_id === part.instance_id && (a.unit ?? 0) === unit && a.part_pin === name);
          const value = Number(found?.arduino_pin);
          return found && Number.isInteger(value) ? value : -1;
        };
        screens.push({
          name: `${part.instance_id}:${unit}`,
          chip: pins.chip,
          cs: gpio(pins.cs),
          dc: gpio(pins.dc),
          rst: gpio(pins.rst),
          sclk: gpio(pins.sclk),
          mosi: gpio(pins.mosi),
        });
      }
    }
    return screens;
  }

  /** Draws a display's picture turned a quarter left, the way the breakout sits in the circuit. */
  private onScreen(name: string, width: number, height: number, pixels: Uint8ClampedArray): void {
    const source = document.createElement('canvas');
    source.width = width;
    source.height = height;
    source.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
    const turned = document.createElement('canvas');
    turned.width = height;
    turned.height = width;
    const context = turned.getContext('2d')!;
    context.translate(0, width);
    context.rotate(-Math.PI / 2);
    context.drawImage(source, 0, 0);
    this.screens.update((all) => ({ ...all, [name]: turned.toDataURL() }));
  }

  private onProblem(message: string): void {
    this.problem.set(message);
    this.addLog('info', message);
    this.stop();
  }

  private dropSim(): void {
    if (this.sim instanceof WasmSimulator) this.sim.dispose();
    this.sim = null;
  }

  private clearOutput(): void {
    this.dropSim();
    this.serial.set('');
    this.log.set([]);
    this.pins.set({});
    this.sounding.set(new Set());
    this.toneHz.set({});
    this.displays.set({});
    this.screens.set({});
    this.busPins = new Set();
    this.displayLines = [];
    this.lastFlushSeconds = 0;
    this.levels = {};
    this.toggles = {};
    this.quiet = {};
    this.lineBuffer = '';
    this.lineAge = 0;
  }

  private onSerial(char: string): void {
    this.serial.update((text) => (text + char).slice(-MAX_SERIAL));
    if (char === '\n') {
      this.flushLine();
    } else if (char !== '\r') {
      this.lineBuffer += char;
      this.lineAge = 0;
    }
  }

  private flushLine(): void {
    if (this.lineBuffer) this.addLog('serial', this.lineBuffer);
    this.lineBuffer = '';
    this.lineAge = 0;
  }

  /** Runs on every port write, which can be thousands of times a second, so it only counts. */
  private onPins(): void {
    const sim = this.sim;
    if (!sim) return;
    for (const row of this.snapshot) {
      const now = sim.pinState(row.pin);
      const last = this.levels[row.pin];
      if (now === last) continue;
      this.levels[row.pin] = now;
      this.dirty = true;
      if (DISPLAY_SIGNAL.test(row.signal) || this.busPins.has(row.pin)) continue;
      if ((now === 'high' || now === 'low') && (last === 'high' || last === 'low')) {
        this.toggles[row.pin] = (this.toggles[row.pin] ?? 0) + 1;
      }
    }
    // Anything but a driven low reads high, because of those pull-ups.
    for (const lines of this.displayLines) {
      lines.decoder.feed(this.levels[lines.clk] !== 'low', this.levels[lines.dio] !== 'low');
    }
  }

  private findDisplays(): DisplayLines[] {
    const pinsByName = new Map<string, { clk?: string; dio?: string }>();
    for (const row of this.snapshot) {
      const match = DISPLAY_SIGNAL.exec(row.signal);
      if (!match) continue;
      const lines = pinsByName.get(match[1]) ?? {};
      if (match[2] === 'CLK') lines.clk = row.pin;
      else lines.dio = row.pin;
      pinsByName.set(match[1], lines);
    }
    return [...pinsByName].flatMap(([name, { clk, dio }]) =>
      clk && dio ? [{ name, clk, dio, decoder: new Tm1637Decoder(), seen: 0 }] : [],
    );
  }

  private flush(): void {
    if (this.lineBuffer && ++this.lineAge >= PARTIAL_LINE_TICKS) this.flushLine();
    const sounding = new Set(this.sounding());
    let soundChanged = false;
    const nowSeconds = this.sim?.seconds() ?? 0;
    const elapsed = nowSeconds - this.lastFlushSeconds;
    this.lastFlushSeconds = nowSeconds;
    const pitches: Record<string, number> = { ...this.toneHz() };
    for (const row of this.snapshot) {
      const count = this.toggles[row.pin] ?? 0;
      this.toggles[row.pin] = 0;
      if (count >= TONE_TOGGLES) {
        this.quiet[row.pin] = 0;
        // Two pin changes make one cycle of the wave.
        if (elapsed > 0) pitches[row.pin] = Math.round(count / 2 / elapsed / 10) * 10;
        if (!sounding.has(row.pin)) {
          sounding.add(row.pin);
          soundChanged = true;
          this.addLog('pin', `${row.signal} tone started`);
        }
      } else if (sounding.has(row.pin)) {
        this.quiet[row.pin] = (this.quiet[row.pin] ?? 0) + 1;
        if (this.quiet[row.pin] >= TONE_QUIET_TICKS) {
          sounding.delete(row.pin);
          delete pitches[row.pin];
          soundChanged = true;
          this.addLog('pin', `${row.signal} tone stopped`);
        }
      } else if (count > 0) {
        this.addLog('pin', `${row.signal} ${this.levels[row.pin].toUpperCase()}`);
      }
    }
    // The Arduino-API simulator says which pins play a tone(), and at what pitch.
    if (this.sim instanceof WasmSimulator) {
      for (const row of this.snapshot) {
        const hz = this.sim.tones.get(Number(row.pin));
        if (hz && !sounding.has(row.pin)) {
          sounding.add(row.pin);
          soundChanged = true;
          this.addLog('pin', `${row.signal} tone started`);
        } else if (!hz && sounding.has(row.pin) && !(this.toggles[row.pin] ?? 0)) {
          sounding.delete(row.pin);
          soundChanged = true;
          this.addLog('pin', `${row.signal} tone stopped`);
        }
        if (hz) pitches[row.pin] = hz;
        else if (!sounding.has(row.pin)) delete pitches[row.pin];
      }
    }
    if (soundChanged) this.sounding.set(sounding);
    if (this.displayLines.some((l) => l.decoder.version !== l.seen)) {
      for (const lines of this.displayLines) lines.seen = lines.decoder.version;
      this.displays.set(
        Object.fromEntries(
          this.displayLines.map(({ name, decoder }) => [
            name,
            { segments: [...decoder.segments], on: decoder.on, brightness: decoder.brightness },
          ]),
        ),
      );
    }
    this.toneHz.set(pitches);
    if (this.dirty) {
      this.dirty = false;
      this.pins.set({ ...this.levels });
    }
  }

  private addLog(kind: LogLine['kind'], text: string): void {
    const time = `${(this.sim?.seconds() ?? 0).toFixed(3)}s`;
    this.log.update((lines) => [...lines, { id: this.nextId++, time, kind, text }].slice(-MAX_LOG));
  }
}
