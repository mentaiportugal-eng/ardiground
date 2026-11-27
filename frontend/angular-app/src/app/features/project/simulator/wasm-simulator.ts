import type { SimPinState } from './avr-simulator';
import type { ScreenConfig, WorkerCommand, WorkerEvent } from './wasm-simulator-protocol';
import type { SonarDistance } from './ultrasonic';

export type { ScreenConfig } from './wasm-simulator-protocol';

/**
 * Runs a sketch built for Ardiground's Arduino-API simulator (boards the chip emulator can't
 * run, such as the ESP32). It offers what AvrSimulator does, so the Playground treats both alike.
 * The sketch itself runs in a worker (wasm-simulator.worker.ts).
 */
export class WasmSimulator {
  private worker: Worker | null = null;
  private readonly states = new Map<number, SimPinState>();
  private readonly pending: Record<number, boolean> = {};
  /** When the sketch started, and how long it has been paused since, for its clock. */
  private startedAt: number | null = null;
  private pausedAt: number | null = null;
  private pausedFor = 0;
  private running = false;
  private launched = false;
  /** Pins playing a tone, and the pitch. */
  readonly tones = new Map<number, number>();
  /** PWM duty per pin, 0..1000. */
  readonly pwm = new Map<number, number>();

  constructor(
    private readonly wasm: ArrayBuffer,
    private readonly onSerial: (char: string) => void,
    private readonly onPins: () => void,
    private readonly onProblem: (message: string) => void,
    /** Displays on the SPI bus, and where their pictures go. */
    private readonly screens: ScreenConfig[] = [],
    private readonly onScreen: (name: string, width: number, height: number, pixels: Uint8ClampedArray) => void = () => {},
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    if (!this.launched) {
      this.launched = true;
      this.worker = new Worker(new URL('./wasm-simulator.worker', import.meta.url), { type: 'module' });
      this.worker.onmessage = (event: MessageEvent<WorkerEvent>) => this.receive(event.data);
      this.worker.onerror = (event) => this.onProblem(`The simulator stopped: ${event.message}`);
      this.post({ type: 'start', wasm: this.wasm, inputs: { ...this.pending }, screens: this.screens });
      for (const [echo, sonar] of this.sonars) this.post({ type: 'ultrasonic', trig: sonar.trig, echo, cm: sonar.cm });
    } else {
      if (this.pausedAt !== null) this.pausedFor += performance.now() - this.pausedAt;
      this.pausedAt = null;
      this.post({ type: 'resume' });
    }
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.pausedAt = performance.now();
    this.post({ type: 'pause' });
  }

  /** Ends the sketch for good. */
  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.running = false;
  }

  /** The sketch's clock: time it has been running, not counting pauses. */
  seconds(): number {
    if (this.startedAt === null) return 0;
    const now = this.pausedAt ?? performance.now();
    return (now - this.startedAt - this.pausedFor) / 1000;
  }

  pinState(pin: string): SimPinState {
    const gpio = Number(pin);
    return Number.isInteger(gpio) ? (this.states.get(gpio) ?? 'input') : 'input';
  }

  setInput(pin: string, high: boolean): void {
    const gpio = Number(pin);
    if (!Number.isInteger(gpio)) return;
    this.pending[gpio] = high;
    this.post({ type: 'input', pin: gpio, high });
  }

  private readonly sonars = new Map<number, { trig: number; cm: number | null }>();

  /** An ultrasonic module on these GPIOs (Arduino pin numbers); `distance` is read when it changes. */
  attachUltrasonic(trig: string, echo: string, distance: () => SonarDistance): void {
    const t = Number(trig);
    const e = Number(echo);
    if (!Number.isInteger(t) || !Number.isInteger(e)) return;
    this.sonars.set(e, { trig: t, cm: distance() });
    this.post({ type: 'ultrasonic', trig: t, echo: e, cm: distance() });
  }

  /** Tells the module the object moved. */
  moveObject(echo: string, cm: SonarDistance): void {
    const e = Number(echo);
    const sonar = this.sonars.get(e);
    if (!sonar) return;
    sonar.cm = cm;
    this.post({ type: 'ultrasonic', trig: sonar.trig, echo: e, cm });
  }

  /** Text typed into the Serial monitor, for Serial.read(). */
  type(text: string): void {
    this.post({ type: 'serial', text });
  }

  private post(command: WorkerCommand): void {
    if (!this.worker) return;
    // The program's bytes are copied for the worker, so a restart can start it again.
    this.worker.postMessage(command.type === 'start' ? { ...command, wasm: command.wasm.slice(0) } : command);
  }

  private receive(event: WorkerEvent): void {
    switch (event.type) {
      case 'started':
        this.startedAt = performance.now();
        break;
      case 'pin':
        this.states.set(event.pin, event.state);
        this.onPins();
        break;
      case 'pwm':
        this.pwm.set(event.pin, event.duty);
        break;
      case 'tone':
        if (event.frequency > 0) this.tones.set(event.pin, event.frequency);
        else this.tones.delete(event.pin);
        break;
      case 'serial':
        for (const char of event.text) this.onSerial(char);
        break;
      case 'screen':
        this.onScreen(event.name, event.width, event.height, event.pixels);
        break;
      case 'error':
        this.onProblem(event.message);
        break;
    }
  }
}
