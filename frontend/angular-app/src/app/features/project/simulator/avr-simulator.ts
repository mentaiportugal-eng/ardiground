import {
  avrInstruction,
  AVRIOPort,
  AVRTimer,
  AVRUSART,
  CPU,
  PinState,
  portBConfig,
  portCConfig,
  portDConfig,
  timer0Config,
  timer1Config,
  timer2Config,
  usart0Config,
} from 'avr8js';
import { echoTiming, SonarDistance } from './ultrasonic';

const CLOCK_HZ = 16_000_000;
const FLASH_BYTES = 0x8000;
const SLICE_MS = 12;
const CHECK_EVERY_CYCLES = 20_000;
const CYCLES_PER_MS = CLOCK_HZ / 1000;
/** Further behind than this and the browser can't keep up, so stop trying to catch up. */
const MAX_LAG_CYCLES = CYCLES_PER_MS * 200;
const CYCLES_PER_US = CLOCK_HZ / 1_000_000;

export type SimPinState = 'high' | 'low' | 'input';

/** Reads Intel HEX, the output of the AVR toolchain, into flash memory. */
export function parseIntelHex(text: string): Uint8Array {
  const flash = new Uint8Array(FLASH_BYTES);
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith(':') || line.slice(7, 9) !== '00') continue;
    const count = parseInt(line.slice(1, 3), 16);
    const address = parseInt(line.slice(3, 7), 16);
    for (let i = 0; i < count; i++) {
      flash[address + i] = parseInt(line.slice(9 + i * 2, 11 + i * 2), 16);
    }
  }
  return flash;
}

/** Arduino pin (2, "A0") on an ATmega328 to its port and bit. */
function locate(pin: string): { port: 'b' | 'c' | 'd'; bit: number } | null {
  if (/^A[0-5]$/.test(pin)) return { port: 'c', bit: Number(pin.slice(1)) };
  const n = Number(pin);
  if (!Number.isInteger(n)) return null;
  if (n >= 0 && n <= 7) return { port: 'd', bit: n };
  if (n >= 8 && n <= 13) return { port: 'b', bit: n - 8 };
  if (n >= 14 && n <= 19) return { port: 'c', bit: n - 14 };
  return null;
}

/**
 * Executes real compiled ATmega328 machine code. CPU, GPIO, timers and USART are emulated;
 * nothing attached to the pins is, so the page can only report what the pins do.
 */
export class AvrSimulator {
  private readonly cpu: CPU;
  private readonly ports: Record<'b' | 'c' | 'd', AVRIOPort>;
  private readonly usart: AVRUSART;
  private readonly incoming: number[] = [];
  private handle: ReturnType<typeof setTimeout> | null = null;

  constructor(
    hex: string,
    private readonly onSerial: (char: string) => void,
    private readonly onPins: () => void,
  ) {
    this.cpu = new CPU(new Uint16Array(parseIntelHex(hex).buffer));
    new AVRTimer(this.cpu, timer0Config);
    new AVRTimer(this.cpu, timer1Config);
    new AVRTimer(this.cpu, timer2Config);
    const usart = new AVRUSART(this.cpu, usart0Config, CLOCK_HZ);
    usart.onByteTransmit = (value) => this.onSerial(String.fromCharCode(value));
    // Received bytes go in one at a time, each when the chip has taken the one before.
    usart.onRxComplete = () => this.receiveNext();
    this.usart = usart;
    this.ports = {
      b: new AVRIOPort(this.cpu, portBConfig),
      c: new AVRIOPort(this.cpu, portCConfig),
      d: new AVRIOPort(this.cpu, portDConfig),
    };
    for (const port of Object.values(this.ports)) port.addListener(() => this.onPins());
  }

  /** Runs a fixed number of cycles synchronously. For tests. */
  runCycles(cycles: number): void {
    const end = this.cpu.cycles + cycles;
    while (this.cpu.cycles < end) this.step();
  }

  start(): void {
    if (this.handle !== null) return;
    // Paced against the clock, so delay(500) takes half a second however fast the computer is.
    let wall = performance.now();
    let base = this.cpu.cycles;
    const slice = () => {
      const now = performance.now();
      const target = base + (now - wall) * CYCLES_PER_MS;
      while (this.cpu.cycles < target && performance.now() - now < SLICE_MS) {
        const end = this.cpu.cycles + CHECK_EVERY_CYCLES;
        while (this.cpu.cycles < end) this.step();
      }
      if (target - this.cpu.cycles > MAX_LAG_CYCLES) {
        wall = performance.now();
        base = this.cpu.cycles;
      }
      this.handle = setTimeout(slice, 0);
    };
    this.handle = setTimeout(slice, 0);
  }

  stop(): void {
    if (this.handle !== null) clearTimeout(this.handle);
    this.handle = null;
  }

  /** Time inside the emulated chip. */
  seconds(): number {
    return this.cpu.cycles / CLOCK_HZ;
  }

  pinState(pin: string): SimPinState {
    const at = locate(pin);
    if (!at) return 'input';
    const state = this.ports[at.port].pinState(at.bit);
    if (state === PinState.High) return 'high';
    if (state === PinState.Low) return 'low';
    return 'input';
  }

  /** Drives an input pin from outside, the way a button or sensor would. */
  setInput(pin: string, high: boolean): void {
    const at = locate(pin);
    if (at) this.ports[at.port].setPin(at.bit, high);
  }

  /**
   * An ultrasonic module wired to `trig` and `echo` (Arduino pins). When the sketch ends a
   * trigger pulse, Echo rises after the module's bursts and stays high for the object's
   * distance, in the chip's own time. `distance` is read at each trigger, so it can change
   * while running. A trigger during a measurement is ignored, as the module does.
   */
  attachUltrasonic(trig: string, echo: string, distance: () => SonarDistance): void {
    const from = locate(trig);
    const to = locate(echo);
    if (!from || !to) return;
    const mask = 1 << from.bit;
    let measuring = false;
    this.ports[from.port].addListener((value, old) => {
      if (!(old & mask) || value & mask || measuring) return;
      const timing = echoTiming(distance());
      if (!timing) return;
      measuring = true;
      const port = this.ports[to.port];
      this.cpu.addClockEvent(() => {
        port.setPin(to.bit, true);
        this.cpu.addClockEvent(() => {
          port.setPin(to.bit, false);
          measuring = false;
        }, Math.round(timing.widthUs * CYCLES_PER_US));
      }, Math.round(timing.delayUs * CYCLES_PER_US));
    });
  }

  /** Bytes arriving on the chip's serial port (RX), such as another board's output. */
  type(text: string): void {
    const idle = this.incoming.length === 0;
    for (let i = 0; i < text.length; i++) this.incoming.push(text.charCodeAt(i) & 0xff);
    if (idle) this.receiveNext();
  }

  private receiveNext(): void {
    const next = this.incoming[0];
    if (next === undefined || this.usart.rxBusy) return;
    // Refused while the sketch hasn't started its Serial port yet; then the byte is dropped,
    // as on the real chip.
    this.usart.writeByte(next);
    this.incoming.shift();
  }

  private step(): void {
    avrInstruction(this.cpu);
    this.cpu.tick();
  }
}
