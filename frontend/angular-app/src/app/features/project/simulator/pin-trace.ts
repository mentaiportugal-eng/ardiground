import type { SimPinState } from './avr-simulator';

/** One change of a pin's level, at a time inside the emulated chip (seconds). */
export interface PinEdge {
  t: number;
  level: SimPinState;
}

/** What a pin did over a window of time. */
export interface PinMeasure {
  /** Share of the window the pin was driven high, 0 to 1. Null when it never was driven. */
  duty: number | null;
  /** Rising edges per second over the window; null with fewer than two rising edges. */
  frequency: number | null;
  /** The level at the end of the window. */
  level: SimPinState;
}

/** Switching at least this fast reads as an average (PWM); slower is a blink a person sees. */
export const PWM_MIN_HZ = 50;

export function isPwm(m: PinMeasure): boolean {
  return m.frequency !== null && m.frequency >= PWM_MIN_HZ && m.duty !== null && m.duty > 0 && m.duty < 1;
}

/** Enough for a few seconds of a fast PWM pin; the oldest edges go first. */
const MAX_EDGES = 6000;

/**
 * The recent edges of every simulated pin, for the oscilloscope and the pin voltmeter. Only
 * changes are kept, so a pin that sits still costs nothing.
 */
export class PinTraces {
  private readonly edges = new Map<string, PinEdge[]>();

  clear(): void {
    this.edges.clear();
  }

  record(pin: string, t: number, level: SimPinState): void {
    let list = this.edges.get(pin);
    if (!list) {
      list = [];
      this.edges.set(pin, list);
    }
    const last = list[list.length - 1];
    if (last && last.level === level) return;
    list.push({ t, level });
    if (list.length > MAX_EDGES) list.splice(0, list.length - MAX_EDGES);
  }

  /** The level the pin had at time t ('input' before anything was recorded). */
  levelAt(pin: string, t: number): SimPinState {
    const list = this.edges.get(pin);
    if (!list?.length) return 'input';
    let lo = 0;
    let hi = list.length - 1;
    if (list[0].t > t) return 'input';
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid].t <= t) lo = mid;
      else hi = mid - 1;
    }
    return list[lo].level;
  }

  /**
   * The waveform between two times: the level at `from`, then every change up to `to`. Each
   * step holds until the next one, and the last until `to`.
   */
  steps(pin: string, from: number, to: number): PinEdge[] {
    const list = this.edges.get(pin) ?? [];
    const out: PinEdge[] = [{ t: from, level: this.levelAt(pin, from) }];
    for (const edge of list) {
      if (edge.t <= from) continue;
      if (edge.t > to) break;
      out.push(edge);
    }
    return out;
  }

  measure(pin: string, from: number, to: number): PinMeasure {
    const span = to - from;
    const steps = this.steps(pin, from, to);
    let high = 0;
    let driven = false;
    const rises: number[] = [];
    for (let i = 0; i < steps.length; i++) {
      const start = steps[i].t;
      const end = i + 1 < steps.length ? steps[i + 1].t : to;
      if (steps[i].level !== 'input') driven = true;
      if (steps[i].level === 'high') high += end - start;
      if (i > 0 && steps[i].level === 'high' && steps[i - 1].level !== 'high') rises.push(start);
    }
    const frequency = rises.length >= 2 ? (rises.length - 1) / (rises[rises.length - 1] - rises[0]) : null;
    return {
      duty: driven && span > 0 ? high / span : null,
      frequency,
      level: steps[steps.length - 1].level,
    };
  }
}

/** The board's logic voltage from its specifications ("logic_voltage"), or null when unknown. */
export function logicVoltage(specs: readonly { key: string; value: string; numeric_min: string | null; numeric_max: string | null }[] | undefined): number | null {
  const spec = specs?.find((s) => s.key === 'logic_voltage');
  if (!spec) return null;
  const value = Number(spec.numeric_max ?? spec.numeric_min ?? Number.parseFloat(spec.value));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** "5 V", "3.3 V", "2.48 V". */
export function formatVolts(volts: number): string {
  return `${Number(volts.toFixed(2))} V`;
}

/** "490 Hz", "1.02 kHz". */
export function formatHz(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${hz >= 100 ? hz.toFixed(0) : hz.toFixed(1)} Hz`;
}
