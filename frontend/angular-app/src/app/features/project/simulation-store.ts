import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, Build, MAIN_BOARD, WorkspaceApi } from '../../core/api';
import { I18n } from '../../core/i18n';
import { ProjectStore } from './project-store';
import { AvrSimulator, SimPinState } from './simulator/avr-simulator';
import { PinTraces } from './simulator/pin-trace';
import { ScreenConfig, WasmSimulator } from './simulator/wasm-simulator';
import { Tm1637Decoder } from './simulator/tm1637-decoder';
import { SonarDistance } from './simulator/ultrasonic';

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
/**
 * I2C displays the simulator draws, by catalogue part: the controller and the addresses it can
 * be set to (Adafruit's schematic: SSD1306, 0x3C or 0x3D by its address jumper).
 */
const I2C_SCREEN_PARTS: Record<string, { chip: 'ssd1306'; addresses: number[] }> = {
  'adafruit-oled-128x64-326': { chip: 'ssd1306', addresses: [0x3c, 0x3d] },
};
/**
 * The Arduino pins of each board's first serial port (Serial), by board family. Neither simulator
 * drives these pins while sending, so a wire from one board's TX to another's RX carries the
 * bytes themselves.
 */
const SERIAL_PINS: { match: RegExp; tx: string; rx: string }[] = [
  { match: /^esp32/, tx: '1', rx: '3' },
  { match: /nodemcu/, tx: '1', rx: '3' },
  { match: /^arduino-(uno|nano|mega)/, tx: '1', rx: '0' },
];

export interface SimRow {
  signal: string;
  /** The pin's key in `pins`: the Arduino pin on the main board, "board2:13" on another board. */
  pin: string;
  isButton: boolean;
  /** Which board the pin is on. */
  board: string;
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

/** An ultrasonic distance module wired to the board, which the person can bring an object to. */
export interface SonarLink {
  /** Identifies the module: its board, part and unit. */
  key: string;
  name: string;
  board: string;
  /** The board's own pins (Arduino numbering). */
  trig: string;
  echo: string;
}

export const FIRMWARE_BLOCKER = "The firmware has errors, so the circuit can't run until they're fixed.";

/** One reason the firmware stops the circuit from running. */
export interface FirmwareProblem {
  /** Which board, when the project has more than one. */
  board: string | null;
  message: string;
  /** The compiler's output, for a failed build. */
  output: string | null;
}

/** A fault forced on a pin: shorted to ground, or to the supply. */
export type PinFault = 'ground' | 'supply';

/** What a real board would have suffered from a fault, found while the code ran. */
export interface DamageEvent {
  pin: string;
  signal: string;
  message: string;
  time: string;
}

/** Where the object starts, in centimetres. */
export const DEFAULT_OBJECT_CM = 100;

export interface LogLine {
  id: number;
  time: string;
  kind: 'info' | 'pin' | 'serial';
  text: string;
}

/** A pin assignment the simulator can follow, keyed by board. */
export interface SimAssignment {
  signal: string;
  board_pin: string;
  arduino_pin: string | null;
  board: string;
  instance_id: string;
  unit?: number;
  part_pin: string;
}

/**
 * One H-bridge of a motor driver and the motor on it, for driving the car in 3D. The wheel's
 * speed is read from the two inputs' PWM, as the DRV8833's truth table has it.
 */
export interface MotorDrive {
  /** The driver's channel: "A" or "B". */
  channel: string;
  /** The board pins (Arduino numbering, as keys in `pins` and the traces) on IN1 and IN2. */
  in1: string;
  in2: string;
  /** The motor on the channel's outputs, "instance:unit", or null if none is wired. */
  motor: string | null;
}

/** Motor drivers whose inputs and outputs work as the DRV8833's: xIN1/xIN2, xOUT1/xOUT2. */
const MOTOR_DRIVERS = new Set(['adafruit-drv8833-3297']);
const MOTORS = new Set(['adafruit-tt-motor-3777']);

/** One board while it runs. */
interface BoardRun {
  id: string;
  name: string;
  engine: 'chip' | 'api';
  sim: AvrSimulator | WasmSimulator | null;
  rows: SimRow[];
  lineBuffer: string;
  lineAge: number;
}

/** A wire between two boards' pins: what one drives, the other reads. */
interface PinBridge {
  from: { board: string; pin: string };
  to: { board: string; pin: string };
  last: SimPinState | null;
}

/** A wire from one board's TX to another's RX: the bytes go across. */
interface SerialBridge {
  from: string;
  to: string;
}

/** A board's pin key, as `pins` and the rows use it. The main board's keys are bare pins. */
export function pinKey(board: string, pin: string): string {
  return board === MAIN_BOARD ? pin : `${board}:${pin}`;
}

/**
 * One simulation for the whole project workspace, shared by the Circuit and Playground tabs.
 * Every board runs its own compiled code; wires between boards carry pin levels and serial
 * bytes. It reports only what the emulated pins and serial ports do.
 */
@Injectable()
export class SimulationStore {
  private readonly store = inject(ProjectStore);
  private readonly i18n = inject(I18n);
  private readonly api = inject(WorkspaceApi);

  private runs: BoardRun[] = [];
  /** Sketches built for the Arduino-API simulator, by board, for boards the chip emulator can't run. */
  private wasm: Record<string, ArrayBuffer> = {};
  private pinBridges: PinBridge[] = [];
  private serialBridges: SerialBridge[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private levels: Record<string, SimPinState> = {};
  private toggles: Record<string, number> = {};
  private quiet: Record<string, number> = {};
  private dirty = false;
  private nextId = 0;
  private lastFlushSeconds = 0;
  private displayLines: DisplayLines[] = [];
  /** Pins of the simulated displays' buses: they toggle fast while drawing, which isn't a tone. */
  private busPins = new Set<string>();

  /** The latest build of each board's code, by board id. */
  readonly builds = signal<Readonly<Record<string, Build | null>>>({});
  /** The main board's build. */
  readonly build = computed(() => this.builds()[MAIN_BOARD] ?? null);
  readonly running = signal(false);
  readonly started = signal(false);
  readonly busy = signal(false);
  readonly panelOpen = signal(false);
  readonly problem = signal<string | null>(null);
  readonly serial = signal('');
  readonly log = signal<LogLine[]>([]);
  readonly pins = signal<Record<string, SimPinState>>({});
  /** Every pin's recent edges, for the oscilloscope and the pin voltmeter. */
  readonly traces = new PinTraces();
  /** Time inside the main board's chip, updated with each refresh while running. */
  readonly simSeconds = signal(0);
  readonly sounding = signal<ReadonlySet<string>>(new Set());
  readonly displays = signal<Readonly<Record<string, DisplayState>>>({});
  /** The measured pitch of each pin that is currently playing a tone. */
  readonly toneHz = signal<Readonly<Record<string, number>>>({});
  /** What each simulated display shows, by circuit unit ("instance:unit"), as an image URL. */
  readonly screens = signal<Readonly<Record<string, string>>>({});

  /** How each board runs: 'chip' emulates its ATmega328; 'api' runs the sketch's Arduino calls. */
  readonly engines = computed<Record<string, 'chip' | 'api' | null>>(() => {
    const simulation = this.store.capabilities()?.simulation;
    return Object.fromEntries(
      this.store.testBoards().map((board) => {
        if (simulation?.boards.includes(board.slug)) return [board.id, 'chip'];
        if (simulation?.api_boards?.includes(board.slug)) return [board.id, 'api'];
        return [board.id, null];
      }),
    );
  });
  /** How the main board runs. */
  readonly engine = computed(() => this.engines()[MAIN_BOARD] ?? null);
  readonly multiBoard = computed(() => this.store.testBoards().length > 1);
  readonly supported = computed(() => {
    const engines = Object.values(this.engines());
    return engines.length > 0 && engines.every((e) => e !== null);
  });
  /** What the Arduino-API simulator doesn't cover, to say so beside the controls. */
  readonly apiLimits = computed(() =>
    Object.values(this.engines()).includes('api') ? (this.store.capabilities()?.simulation.api_limits ?? null) : null,
  );
  /** Every board's pin assignments, each tagged with its board, pins keyed as in `pins`. */
  readonly assignments = computed<SimAssignment[]>(() => {
    const circuit = this.store.validation()?.circuit;
    if (!circuit) return [];
    const tag = (board: string, list: typeof circuit.pin_assignments) =>
      (list ?? []).map((a) => ({
        signal: a.signal,
        board_pin: a.board_pin,
        arduino_pin: a.arduino_pin === null || a.arduino_pin === undefined ? null : pinKey(board, a.arduino_pin),
        board,
        instance_id: a.instance_id,
        unit: a.unit,
        part_pin: a.part_pin,
      }));
    return [
      ...tag(MAIN_BOARD, circuit.pin_assignments),
      ...(circuit.boards ?? []).flatMap((b) => tag(b.instance_id, b.pin_assignments)),
    ];
  });
  readonly rows = computed<SimRow[]>(() =>
    this.assignments()
      .filter((a) => a.arduino_pin !== null)
      .map((a) => ({ signal: a.signal, pin: a.arduino_pin!, isButton: a.signal.startsWith('BUTTON'), board: a.board })),
  );
  /** Ultrasonic modules in the circuit, found by their Trig and Echo wires. */
  /** Each wired H-bridge of the main board's motor drivers, and its motor. */
  readonly motorDrives = computed<MotorDrive[]>(() => {
    const spec = this.store.spec();
    if (!spec) return [];
    const parts = this.store.parts();
    const pinOf = (instance: string, pin: string) =>
      this.assignments().find((a) => a.board === MAIN_BOARD && a.instance_id === instance && a.part_pin === pin)?.arduino_pin ?? null;
    return parts.flatMap((driver) => {
      if (!MOTOR_DRIVERS.has(driver.slug)) return [];
      return ['A', 'B'].flatMap((channel) => {
        const in1 = pinOf(driver.instance_id, `${channel}IN1`);
        const in2 = pinOf(driver.instance_id, `${channel}IN2`);
        if (!in1 || !in2) return [];
        const wire = (spec.connections ?? []).find((c) =>
          [c.source, c.target].some((e) => e.instance_id === driver.instance_id && e.pin.startsWith(`${channel}OUT`)) &&
          [c.source, c.target].some((e) => MOTORS.has(parts.find((p) => p.instance_id === e.instance_id)?.slug ?? '')),
        );
        const end = wire && [wire.source, wire.target].find((e) => e.instance_id !== driver.instance_id);
        return [{ channel, in1, in2, motor: end ? `${end.instance_id}:${end.unit ?? 0}` : null }];
      });
    });
  });

  /**
   * How hard a motor is driven now, from -1 (full reverse) to 1 (full forward): the share of the
   * last few milliseconds each input was high, IN1 forward and IN2 reverse (DRV8833, fast decay).
   */
  wheelSpeed(drive: MotorDrive, windowSeconds = 0.03): number {
    const now = this.simSeconds();
    const from = Math.max(0, now - windowSeconds);
    const share = (pin: string) => {
      const m = this.traces.measure(pin, from, now);
      return m.duty ?? (m.level === 'high' ? 1 : 0);
    };
    return Math.max(-1, Math.min(1, share(drive.in1) - share(drive.in2)));
  }

  /** Text arriving on a board's serial port, as from a Bluetooth module or a USB terminal. */
  sendSerial(text: string, board: string = MAIN_BOARD): void {
    if (!this.running()) return;
    this.runs.find((r) => r.id === board)?.sim?.type(text);
  }

  readonly sonars = computed<SonarLink[]>(() => {
    const parts = [...this.store.parts(), ...this.store.customModules()];
    const all = this.assignments().filter((a) => a.arduino_pin !== null);
    return all.flatMap((trig) => {
      const part = parts.find((p) => p.instance_id === trig.instance_id);
      if (trig.part_pin !== 'Trig' || part?.slug !== 'hc-sr04') return [];
      const echo = all.find(
        (a) => a.board === trig.board && a.instance_id === trig.instance_id && (a.unit ?? 0) === (trig.unit ?? 0) && a.part_pin === 'Echo',
      );
      if (!echo) return [];
      const unit = trig.unit ?? 0;
      return [
        {
          key: `${trig.board}|${trig.instance_id}|${unit}`,
          name: this.store.partTitle(part) + (part.quantity > 1 ? ` #${unit + 1}` : ''),
          board: trig.board,
          trig: trig.arduino_pin!,
          echo: echo.arduino_pin!,
        },
      ];
    });
  });
  /** Faults forced on pins, by pin key: what the person is trying on the circuit. */
  readonly faults = signal<Readonly<Record<string, PinFault>>>({});
  /** What a real board would have suffered from them, once the code has run into one. */
  readonly damage = signal<DamageEvent[]>([]);
  private readonly damaged = new Set<string>();
  /** How far the object is from each module, by module key. Null is no object. */
  readonly distances = signal<Readonly<Record<string, SonarDistance>>>({});
  /**
   * Errors in the code that stop the circuit from running: a build that failed, and the
   * validator's errors about the code (no sketch, a missing library, a pin that doesn't match
   * the wiring). Warnings don't stop it.
   */
  readonly firmwareProblems = computed<FirmwareProblem[]>(() => {
    const validation = this.store.validation();
    if (!validation) return [];
    const multi = this.store.multiBoard();
    const boards = this.store.testBoards();
    const reports = [
      { id: MAIN_BOARD, firmware: validation.firmware, build: validation.build },
      ...(validation.boards ?? []).map((b) => ({ id: b.instance_id, firmware: b.firmware, build: b.build })),
    ];
    return reports.flatMap((report) => {
      const board = multi ? (boards.find((b) => b.id === report.id)?.title ?? null) : null;
      const found: FirmwareProblem[] = [];
      if (report.build.state === 'failed') {
        found.push({ board, message: report.build.message || 'The code did not compile.', output: report.build.output || null });
      }
      for (const check of report.firmware.checks) {
        if (check.severity === 'error') found.push({ board, message: check.file ? `${check.file}: ${check.message}` : check.message, output: null });
      }
      return found;
    });
  });
  /** What to tell Ask Ardiground so it can fix the firmware: every error, with the compiler's output. */
  readonly firmwareFixRequest = computed(() => {
    const lines = this.firmwareProblems().map((p) => {
      const head = `- ${p.board ? `${p.board}: ` : ''}${p.message}`;
      return p.output ? `${head}\n${p.output.trim().slice(0, 3000)}` : head;
    });
    return (
      "The firmware has errors, so the circuit can't run. Fix the code so it compiles and matches the circuit's wiring. " +
      `Change only what the errors need.\n\nErrors:\n${lines.join('\n')}`
    );
  });
  /** Reasons that compiling can't fix. */
  private readonly hardBlocker = computed(() => {
    const caps = this.store.capabilities();
    if (!caps) return 'Checking what this server can do…';
    if (!caps.simulation.available) return caps.simulation.reason ?? 'The simulator is unavailable.';
    const engines = this.engines();
    const blocked = this.store.testBoards().find((b) => engines[b.id] === null);
    if (blocked) {
      return `${this.store.details()[blocked.slug]?.name ?? 'This board'} can't be simulated yet. The built-in simulator runs ATmega328 boards only, but you can compile its code in the Code tab.`;
    }
    if (Object.values(engines).includes('api') && !caps.simulation.api_boards?.length) {
      return 'The simulator for this board is unavailable.';
    }
    return null;
  });
  readonly blocker = computed(() => {
    const hard = this.hardBlocker();
    if (hard) return hard;
    if (this.firmwareProblems().length) return FIRMWARE_BLOCKER;
    // The Arduino-API simulator builds its own program when it starts (see run()).
    const engines = this.engines();
    const builds = this.builds();
    const missing = this.store.testBoards().filter((b) => engines[b.id] === 'chip' && !builds[b.id]?.hex);
    if (!missing.length) return null;
    return this.multiBoard()
      ? 'Compile the code of every board first: the simulator runs the compiled firmware.'
      : 'Compile the current code first: the simulator runs the compiled firmware.';
  });
  readonly canRun = computed(() => this.blocker() === null);

  /** What the firmware depends on. Moving a part on the canvas doesn't change it. */
  private readonly circuitKey = computed(() => {
    const spec = this.store.spec();
    return JSON.stringify([spec?.board?.slug, spec?.boards, spec?.components, spec?.connections, spec?.firmware?.files]);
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
        this.dropSims();
        this.wasm = {};
        this.builds.set({});
      });
    });
  }

  stateOf(pin: string): SimPinState {
    return this.pins()[pin] ?? 'input';
  }

  async loadBuild(): Promise<void> {
    const project = this.store.project();
    if (!project) return;
    const boards = this.store.testBoards();
    const found = await Promise.all(boards.map((b) => firstValueFrom(this.api.latestBuild(project.id, b.id))));
    this.builds.set(Object.fromEntries(boards.map((b, i) => [b.id, found[i]])));
  }

  /** One-click run: saves, compiles each board whose code changed, then starts them all from reset. */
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
    if (this.firmwareProblems().length) {
      this.problem.set(FIRMWARE_BLOCKER);
      return;
    }
    const boards = this.store.testBoards();
    const empty = boards.find((b) => !this.store.firmwareOf(b.id).files?.length);
    if (empty) {
      this.problem.set(
        this.multiBoard()
          ? `${empty.title} has no code yet. Write it on the Code tab.`
          : "There's no code to run yet. Write it on the Code tab, or generate it with AI.",
      );
      return;
    }
    this.busy.set(true);
    try {
      if (!(await this.store.settled())) {
        this.problem.set('Your latest edits are not saved yet.');
        return;
      }
      const engines = this.engines();
      const builds: Record<string, Build | null> = {};
      for (const board of boards) {
        if (engines[board.id] === 'api') {
          if (!(await this.buildForApi(project.id, board.id, board.title))) return;
          continue;
        }
        let build = await firstValueFrom(this.api.latestBuild(project.id, board.id));
        if (!build?.hex) build = await this.store.compile(board.id);
        if (!build?.hex) {
          const why = this.store.compileError() ?? build?.message ?? 'The code did not produce firmware to run.';
          this.problem.set(this.multiBoard() ? `${board.title}: ${why}` : why);
          return;
        }
        builds[board.id] = build;
      }
      this.builds.set(builds);
      this.restart();
    } catch (error) {
      this.problem.set(apiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  start(): void {
    if (this.running()) return;
    const boards = this.store.testBoards();
    const engines = this.engines();
    if (boards.some((b) => engines[b.id] === 'api' && !this.wasm[b.id])) {
      // Nothing built yet: build it, then start (run() comes back here).
      void this.run();
      return;
    }
    if (boards.some((b) => engines[b.id] === 'chip' && !this.builds()[b.id]?.hex)) return;
    if (!this.runs.length) {
      this.traces.clear();
      this.simSeconds.set(0);
      const rows = this.rows();
      this.runs = boards.map((board) => {
        const run: BoardRun = {
          id: board.id,
          name: board.title,
          engine: engines[board.id]!,
          sim: null,
          rows: rows.filter((r) => r.board === board.id),
          lineBuffer: '',
          lineAge: 0,
        };
        run.sim = this.makeSim(run);
        return run;
      });
      this.connectBoards();
      for (const run of this.runs) {
        // Idle buttons read high through the pull-up, matching how they are wired.
        for (const row of run.rows) if (row.isButton) run.sim!.setInput(this.gpio(row.pin), true);
      }
      this.attachSonars();
      this.damaged.clear();
      this.damage.set([]);
      for (const [pin, fault] of Object.entries(this.faults())) this.inputAt(pin, fault === 'supply');
      this.displayLines = this.findDisplays();
      // The module's pull-ups hold both lines high whenever the firmware lets go of them.
      for (const lines of this.displayLines) {
        this.inputAt(lines.clk, true);
        this.inputAt(lines.dio, true);
      }
      const main = this.runs[0];
      this.addLog(
        'info',
        this.multiBoard()
          ? `${this.runs.length} boards started.`
          : main.engine === 'api'
            ? 'Sketch started (Arduino API simulation).'
            : 'Firmware started.',
      );
    }
    for (const run of this.runs) run.sim?.start();
    this.panelOpen.set(true);
    this.running.set(true);
    this.started.set(true);
    this.timer = setInterval(() => this.flush(), TICK_MS);
  }

  stop(): void {
    for (const run of this.runs) run.sim?.stop();
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    if (!this.running()) return;
    this.flush();
    for (const run of this.runs) this.flushLine(run);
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

  /** Forces a fault on a pin, or clears it. A pin the code drives against its fault is damage. */
  setFault(row: Pick<SimRow, 'pin' | 'signal'>, fault: PinFault | null): void {
    this.faults.update((all) => {
      const next = { ...all };
      if (fault) next[row.pin] = fault;
      else delete next[row.pin];
      return next;
    });
    this.damaged.delete(row.pin);
    if (this.running()) {
      if (fault) this.inputAt(row.pin, fault === 'supply');
      else if (this.rows().find((r) => r.pin === row.pin)?.isButton) this.inputAt(row.pin, true);
      this.addLog('pin', fault ? `${row.signal} shorted to ${fault === 'ground' ? 'ground' : 'the supply'}` : `${row.signal} fault cleared`);
    }
  }

  /** The code drives a pin against the fault on it: on a real board that is a short circuit. */
  private checkFaults(): void {
    for (const [pin, fault] of Object.entries(this.faults())) {
      if (this.damaged.has(pin)) continue;
      const level = this.levels[pin];
      const against = fault === 'ground' ? level === 'high' : level === 'low';
      if (!against) continue;
      this.damaged.add(pin);
      const signal = this.rows().find((r) => r.pin === pin)?.signal ?? pin;
      const message = this.i18n.t(
        fault === 'ground'
          ? '{signal} is driven HIGH while shorted to ground. A real pin would try to push its full output current into the short, and that can destroy the pin or the board.'
          : '{signal} is driven LOW while shorted to the supply. A real pin would have to sink the whole supply into itself, and that can destroy the pin or the board.',
        { signal },
      );
      this.damage.update((all) => [...all, { pin, signal, message, time: `${(this.runs[0]?.sim?.seconds() ?? 0).toFixed(3)}s` }]);
      this.addLog('info', `Would damage hardware: ${signal}`);
    }
  }

  distanceOf(key: string): SonarDistance {
    const set = this.distances();
    return key in set ? set[key] : DEFAULT_OBJECT_CM;
  }

  /** Moves the object in front of a module. While running, the sketch sees it at its next trigger. */
  setDistance(sonar: SonarLink, cm: SonarDistance, log = false): void {
    this.distances.update((d) => ({ ...d, [sonar.key]: cm }));
    const sim = this.runs.find((r) => r.id === sonar.board)?.sim;
    if (sim instanceof WasmSimulator) sim.moveObject(sonar.echo, cm);
    if (log && this.running()) this.addLog('pin', cm === null ? `${sonar.name}: no object` : `${sonar.name}: object at ${cm} cm`);
  }

  private attachSonars(): void {
    for (const sonar of this.sonars()) {
      this.runs
        .find((r) => r.id === sonar.board)
        ?.sim?.attachUltrasonic(sonar.trig, sonar.echo, () => this.distanceOf(sonar.key));
    }
  }

  press(row: Pick<SimRow, 'pin' | 'signal'>, down: boolean): void {
    if (!this.running()) return;
    this.inputAt(row.pin, !down);
    this.addLog('pin', `${row.signal} ${down ? 'pressed' : 'released'}`);
  }

  /** Forget everything, because a different project is opening. */
  reset(): void {
    this.stop();
    this.clearOutput();
    this.wasm = {};
    this.builds.set({});
    this.started.set(false);
    this.panelOpen.set(false);
    this.problem.set(null);
  }

  private makeSim(run: BoardRun): AvrSimulator | WasmSimulator {
    if (run.engine === 'api') {
      return new WasmSimulator(
        this.wasm[run.id],
        (char) => this.onSerial(run, char),
        () => this.onPins(run),
        (message) => this.onProblem(message),
        this.screensFor(run.id),
        (name, width, height, pixels) => this.onScreen(name, width, height, pixels),
      );
    }
    return new AvrSimulator(
      atob(this.builds()[run.id]!.hex!),
      (char) => this.onSerial(run, char),
      () => this.onPins(run),
    );
  }

  /** The wires between boards: serial lines (TX to RX) and plain pins. */
  private connectBoards(): void {
    this.pinBridges = [];
    this.serialBridges = [];
    const ids = new Set(this.runs.map((r) => r.id));
    const all = this.assignments();
    const slugs = Object.fromEntries(this.store.testBoards().map((b) => [b.id, b.slug]));
    const serialOf = (board: string) => SERIAL_PINS.find((s) => s.match.test(slugs[board] ?? ''));
    for (const here of all) {
      // A wire from a pin on this board to a pin on another board, seen from this board.
      if (!ids.has(here.instance_id) || here.arduino_pin === null) continue;
      const there = all.find((a) => a.board === here.instance_id && a.instance_id === here.board && a.board_pin === here.part_pin);
      if (!there || there.arduino_pin === null) continue;
      const fromPin = this.gpio(here.arduino_pin);
      const toPin = this.gpio(there.arduino_pin);
      const fromSerial = serialOf(here.board);
      const toSerial = serialOf(there.board);
      if (fromSerial && toSerial && fromPin === fromSerial.tx && toPin === toSerial.rx) {
        this.serialBridges.push({ from: here.board, to: there.board });
      } else if (!(fromSerial && fromPin === fromSerial.rx)) {
        // Each wire appears from both ends, so one direction each time covers both.
        this.pinBridges.push({ from: { board: here.board, pin: fromPin }, to: { board: there.board, pin: toPin }, last: null });
      }
    }
  }

  /** The board's own pin from a pin key. */
  private gpio(key: string): string {
    const at = key.lastIndexOf(':');
    return at < 0 ? key : key.slice(at + 1);
  }

  private runOf(key: string): BoardRun | undefined {
    const at = key.lastIndexOf(':');
    const board = at < 0 ? MAIN_BOARD : key.slice(0, at);
    return this.runs.find((r) => r.id === board);
  }

  /** Drives a pin from outside (a button, a display's pull-up), by its pin key. */
  private inputAt(key: string, high: boolean): void {
    this.runOf(key)?.sim?.setInput(this.gpio(key), high);
  }

  /** Builds a board's sketch for the Arduino-API simulator. False (with the reason shown) if it didn't. */
  private async buildForApi(projectId: string, board: string, title: string): Promise<boolean> {
    const result = await firstValueFrom(this.api.simulate(projectId, board));
    if (result.status !== 'passed' || !result.wasm) {
      const detail = result.output?.trim().split('\n').slice(0, 6).join('\n');
      const message = this.multiBoard() ? `${title}: ${result.message}` : result.message;
      this.problem.set(detail ? `${message}\n${detail}` : message);
      return false;
    }
    const raw = atob(result.wasm);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    this.wasm[board] = bytes.buffer;
    return true;
  }

  private screensFor(board: string): ScreenConfig[] {
    const screens = this.findScreens(board);
    for (const screen of screens) {
      for (const pin of [screen.cs, screen.dc, screen.rst, screen.sclk, screen.mosi]) {
        if (pin >= 0) this.busPins.add(pinKey(board, String(pin)));
      }
    }
    return screens;
  }

  /** The displays wired to one board, by the GPIO numbers of their pins. */
  private findScreens(board: string): ScreenConfig[] {
    const spec = this.store.spec();
    const circuit = this.store.validation()?.circuit;
    const assignments =
      board === MAIN_BOARD ? (circuit?.pin_assignments ?? []) : (circuit?.boards?.find((b) => b.instance_id === board)?.pin_assignments ?? []);
    const screens: ScreenConfig[] = [];
    for (const part of spec?.components ?? []) {
      const i2c = I2C_SCREEN_PARTS[part.slug];
      // An I2C display wired to this board's data line.
      if (i2c && assignments.some((a) => a.instance_id === part.instance_id && a.signal_type === 'i2c')) {
        for (let unit = 0; unit < (part.quantity ?? 1); unit++) {
          screens.push({ name: `${part.instance_id}:${unit}`, chip: i2c.chip, addresses: i2c.addresses, cs: -1, dc: -1, rst: -1, sclk: -1, mosi: -1 });
        }
        continue;
      }
      const pins = SCREEN_PARTS[part.slug];
      if (!pins) continue;
      for (let unit = 0; unit < (part.quantity ?? 1); unit++) {
        const gpio = (name: string): number => {
          const found = assignments.find((a) => a.instance_id === part.instance_id && (a.unit ?? 0) === unit && a.part_pin === name);
          const value = Number(found?.arduino_pin);
          return found && Number.isInteger(value) ? value : -1;
        };
        const screen: ScreenConfig = {
          name: `${part.instance_id}:${unit}`,
          chip: pins.chip,
          cs: gpio(pins.cs),
          dc: gpio(pins.dc),
          rst: gpio(pins.rst),
          sclk: gpio(pins.sclk),
          mosi: gpio(pins.mosi),
        };
        // Only a display wired to this board.
        if (screen.cs >= 0 || screen.sclk >= 0 || screen.mosi >= 0) screens.push(screen);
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
    // A landscape panel (the 128 x 64 OLED) sits on its breakout as it is drawn; the TFT's
    // portrait panel is turned a quarter.
    if (width > height) {
      this.screens.update((all) => ({ ...all, [name]: source.toDataURL() }));
      return;
    }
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

  private dropSims(): void {
    for (const run of this.runs) if (run.sim instanceof WasmSimulator) run.sim.dispose();
    this.runs = [];
    this.pinBridges = [];
    this.serialBridges = [];
  }

  private clearOutput(): void {
    this.dropSims();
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
  }

  private onSerial(run: BoardRun, char: string): void {
    // Wired to another board's RX, the byte goes there too.
    for (const bridge of this.serialBridges) {
      if (bridge.from === run.id) this.runs.find((r) => r.id === bridge.to)?.sim?.type(char);
    }
    // With one board the monitor shows its output as it comes; with several, whole lines, each
    // with its board's name.
    if (!this.multiBoard()) this.serial.update((text) => (text + char).slice(-MAX_SERIAL));
    if (char === '\n') {
      this.flushLine(run);
    } else if (char !== '\r') {
      run.lineBuffer += char;
      run.lineAge = 0;
    }
  }

  private flushLine(run: BoardRun): void {
    if (run.lineBuffer) {
      if (this.multiBoard()) {
        this.serial.update((text) => `${text}[${run.name}] ${run.lineBuffer}\n`.slice(-MAX_SERIAL));
        this.addLog('serial', `${run.name}: ${run.lineBuffer}`);
      } else {
        this.addLog('serial', run.lineBuffer);
      }
    }
    run.lineBuffer = '';
    run.lineAge = 0;
  }

  /** Runs on every port write, which can be thousands of times a second, so it only counts. */
  private onPins(run: BoardRun): void {
    const sim = run.sim;
    if (!sim) return;
    for (const row of run.rows) {
      const gpio = this.gpio(row.pin);
      const now = sim.pinState(gpio);
      const last = this.levels[row.pin];
      if (now === last) continue;
      this.levels[row.pin] = now;
      this.traces.record(row.pin, sim.seconds(), now);
      this.dirty = true;
      if (DISPLAY_SIGNAL.test(row.signal) || this.busPins.has(row.pin)) continue;
      if ((now === 'high' || now === 'low') && (last === 'high' || last === 'low')) {
        this.toggles[row.pin] = (this.toggles[row.pin] ?? 0) + 1;
      }
    }
    // A level this board drives reaches the board wired to that pin.
    for (const bridge of this.pinBridges) {
      if (bridge.from.board !== run.id) continue;
      const now = sim.pinState(bridge.from.pin);
      if (now === bridge.last || now === 'input') continue;
      bridge.last = now;
      this.runs.find((r) => r.id === bridge.to.board)?.sim?.setInput(bridge.to.pin, now === 'high');
    }
    // Anything but a driven low reads high, because of those pull-ups.
    for (const lines of this.displayLines) {
      lines.decoder.feed(this.levels[lines.clk] !== 'low', this.levels[lines.dio] !== 'low');
    }
  }

  private findDisplays(): DisplayLines[] {
    const pinsByName = new Map<string, { clk?: string; dio?: string }>();
    for (const row of this.runs.flatMap((r) => r.rows)) {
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
    for (const run of this.runs) if (run.lineBuffer && ++run.lineAge >= PARTIAL_LINE_TICKS) this.flushLine(run);
    const sounding = new Set(this.sounding());
    let soundChanged = false;
    const nowSeconds = this.runs[0]?.sim?.seconds() ?? 0;
    const elapsed = nowSeconds - this.lastFlushSeconds;
    this.lastFlushSeconds = nowSeconds;
    const pitches: Record<string, number> = { ...this.toneHz() };
    for (const run of this.runs) {
      for (const row of run.rows) {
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
      if (run.sim instanceof WasmSimulator) {
        for (const row of run.rows) {
          const hz = run.sim.tones.get(Number(this.gpio(row.pin)));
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
    }
    this.checkFaults();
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
    this.simSeconds.set(nowSeconds);
    if (this.dirty) {
      this.dirty = false;
      this.pins.set({ ...this.levels });
    }
  }

  private addLog(kind: LogLine['kind'], text: string): void {
    const time = `${(this.runs[0]?.sim?.seconds() ?? 0).toFixed(3)}s`;
    this.log.update((lines) => [...lines, { id: this.nextId++, time, kind, text }].slice(-MAX_LOG));
  }
}
