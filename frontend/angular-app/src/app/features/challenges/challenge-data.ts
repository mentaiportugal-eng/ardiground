import { ledReading } from '../project/simulator/led-meter';

/** A control the person moves: a slider over a range, or a pick from a list of values. */
export interface ChallengeParam {
  id: string;
  label: string;
  unit: string;
  initial: number;
  /** A slider from min to max. */
  range?: { min: number; max: number; step: number };
  /** Or one of these values (standard resistors, battery sizes). */
  options?: readonly number[];
}

/** One computed value, shown on the drawing and in the readouts. */
export interface Reading {
  label: string;
  value: number | null;
  unit: string;
  /** Shown red when true: past a part's limit. */
  danger?: boolean;
}

export interface Mission {
  text: string;
  done(readings: Record<string, Reading>, values: Record<string, number>): boolean;
}

export type ChallengeTrack = 'basics' | 'arduino';

export interface Challenge {
  id: string;
  track: ChallengeTrack;
  title: string;
  summary: string;
  level: 'beginner' | 'intermediate';
  minutes: number;
  /** What the person reads first: the idea and the formula. */
  brief: string;
  formula: string;
  params: ChallengeParam[];
  compute(values: Record<string, number>): Record<string, Reading>;
  missions: Mission[];
}

/** The E12 series, 100 Ω to 10 kΩ, the resistors in a starter kit. */
export const E12 = [100, 120, 150, 180, 220, 270, 330, 390, 470, 560, 680, 820, 1000, 1200, 1500, 1800, 2200, 2700, 3300, 3900, 4700, 5600, 6800, 8200, 10000];
const E12_DIVIDER = [...E12, 12000, 15000, 18000, 22000, 27000, 33000, 39000, 47000];

const value = (r: Reading | undefined) => r?.value ?? Number.NaN;

/** A typical red 5 mm LED: 1.8 V forward, 20 mA maximum. */
const RED_LED = { forward: 1.8, maxMa: 20 };
/** An Uno pin: 5 V, and 20 mA is the recommended most per pin. */
const UNO_PIN = { logic: 5, pinLimitMa: 20 };

export const CHALLENGES: readonly Challenge[] = [
  {
    id: 'led-resistor',
    track: 'basics',
    title: 'The LED resistor',
    summary: 'Pick the resistor that keeps an LED bright and safe on an Arduino pin.',
    level: 'beginner',
    minutes: 4,
    brief:
      'An LED drops about the same voltage whatever the current, so something else has to limit the current: the resistor in series. Whatever the pin gives above the LED\'s forward voltage is across the resistor.',
    formula: 'I = (V pin − V LED) ÷ R',
    params: [
      { id: 'ohms', label: 'Resistor', unit: 'Ω', initial: 100, options: E12 },
      { id: 'pin', label: 'Pin voltage', unit: 'V', initial: 5, options: [3.3, 5] },
    ],
    compute: (v) => {
      const reading = ledReading({ logic: v['pin'], forward: RED_LED.forward, maxMa: RED_LED.maxMa, pinLimitMa: UNO_PIN.pinLimitMa, ohms: v['ohms'] }, 1);
      const ma = reading?.ma ?? 0;
      return {
        current: { label: 'LED current', value: ma, unit: 'mA', danger: reading?.level === 'over' },
        resistorV: { label: 'Across the resistor', value: Math.max(0, v['pin'] - RED_LED.forward), unit: 'V' },
        power: { label: 'Resistor heat', value: (ma / 1000) ** 2 * v['ohms'] * 1000, unit: 'mW' },
      };
    },
    missions: [
      { text: 'Keep the LED under its 20 mA maximum.', done: (r) => value(r['current']) > 0 && value(r['current']) <= 20 },
      { text: 'Make it bright: between 12 and 16 mA.', done: (r) => value(r['current']) >= 12 && value(r['current']) <= 16 },
      { text: 'On a 3.3 V board, still get at least 5 mA.', done: (r, v) => v['pin'] === 3.3 && value(r['current']) >= 5 && value(r['current']) <= 20 },
    ],
  },
  {
    id: 'pwm-brightness',
    track: 'arduino',
    title: 'PWM brightness',
    summary: 'Dim an LED the way analogWrite() does: by switching it on and off fast.',
    level: 'beginner',
    minutes: 4,
    brief:
      'A digital pin is only ever 0 V or 5 V. analogWrite() switches it about 490 times a second; the share of time it is on, the duty cycle, sets the average voltage and so how bright the LED looks.',
    formula: 'duty = value ÷ 255 · V average = duty × 5 V',
    params: [
      { id: 'value', label: 'analogWrite value', unit: '', initial: 255, range: { min: 0, max: 255, step: 1 } },
      { id: 'ohms', label: 'Resistor', unit: 'Ω', initial: 220, options: E12 },
    ],
    compute: (v) => {
      const duty = v['value'] / 255;
      const reading = ledReading({ logic: 5, forward: RED_LED.forward, maxMa: RED_LED.maxMa, pinLimitMa: UNO_PIN.pinLimitMa, ohms: v['ohms'] }, duty);
      return {
        duty: { label: 'Duty cycle', value: duty * 100, unit: '%' },
        average: { label: 'Average voltage', value: duty * 5, unit: 'V' },
        current: { label: 'Average LED current', value: reading?.ma ?? 0, unit: 'mA', danger: reading?.level === 'over' },
      };
    },
    missions: [
      { text: 'Set the pin to an average of 2.5 V.', done: (r) => Math.abs(value(r['average']) - 2.5) <= 0.03 },
      { text: 'Give the LED an average of 3 mA (± 0.3 mA).', done: (r) => Math.abs(value(r['current']) - 3) <= 0.3 },
      { text: 'Turn it fully off without changing the resistor to nothing.', done: (r, v) => v['value'] === 0 },
    ],
  },
  {
    id: 'voltage-divider',
    track: 'basics',
    title: 'Voltage divider',
    summary: 'Bring a 5 V signal down to what a 3.3 V board can read.',
    level: 'intermediate',
    minutes: 6,
    brief:
      'Two resistors in series share the voltage in proportion to their values. Taking the output between them gives a fixed fraction of the input: the usual way to read a 5 V sensor on an ESP32.',
    formula: 'V out = V in × R2 ÷ (R1 + R2)',
    params: [
      { id: 'r1', label: 'R1 (top)', unit: 'Ω', initial: 1000, options: E12_DIVIDER },
      { id: 'r2', label: 'R2 (bottom)', unit: 'Ω', initial: 4700, options: E12_DIVIDER },
    ],
    compute: (v) => {
      const vout = (5 * v['r2']) / (v['r1'] + v['r2']);
      const ma = (5 / (v['r1'] + v['r2'])) * 1000;
      return {
        vout: { label: 'Output', value: vout, unit: 'V', danger: vout > 3.6 },
        current: { label: 'Current through both', value: ma, unit: 'mA' },
        ratio: { label: 'Ratio', value: v['r2'] / (v['r1'] + v['r2']), unit: '' },
      };
    },
    missions: [
      { text: 'Get the output between 3.0 V and 3.3 V.', done: (r) => value(r['vout']) >= 3.0 && value(r['vout']) <= 3.3 },
      { text: 'Do it wasting less than 0.5 mA.', done: (r) => value(r['vout']) >= 3.0 && value(r['vout']) <= 3.3 && value(r['current']) < 0.5 },
      { text: 'Make exactly half the input (2.5 V).', done: (r) => Math.abs(value(r['vout']) - 2.5) < 0.005 },
    ],
  },
  {
    id: 'battery-life',
    track: 'arduino',
    title: 'Battery life',
    summary: 'How long a battery runs a project, and what sleep mode buys you.',
    level: 'intermediate',
    minutes: 5,
    brief:
      'A battery\'s capacity in mAh is roughly how many hours it can give one milliamp. A project that sleeps most of the time draws a weighted average of its awake and asleep currents.',
    formula: 'hours ≈ capacity ÷ (awake × share + asleep × (1 − share))',
    params: [
      { id: 'capacity', label: 'Battery', unit: 'mAh', initial: 500, options: [500, 1000, 1200, 2000, 2500, 3000] },
      { id: 'awake', label: 'Current awake', unit: 'mA', initial: 45, range: { min: 5, max: 200, step: 1 } },
      { id: 'share', label: 'Time awake', unit: '%', initial: 100, range: { min: 1, max: 100, step: 1 } },
      { id: 'asleep', label: 'Current asleep', unit: 'mA', initial: 0.5, options: [0.01, 0.05, 0.1, 0.5, 1, 5] },
    ],
    compute: (v) => {
      const share = v['share'] / 100;
      const average = v['awake'] * share + v['asleep'] * (1 - share);
      const hours = v['capacity'] / average;
      return {
        average: { label: 'Average current', value: average, unit: 'mA' },
        hours: { label: 'Runs for', value: hours, unit: 'h' },
        days: { label: 'That is', value: hours / 24, unit: 'days' },
      };
    },
    missions: [
      { text: 'Make it run a full day (24 h).', done: (r) => value(r['hours']) >= 24 },
      { text: 'Run a week while awake at least 40 mA.', done: (r, v) => v['awake'] >= 40 && value(r['days']) >= 7 },
      { text: 'Reach a month on a 1000 mAh battery.', done: (r, v) => v['capacity'] === 1000 && value(r['days']) >= 30 },
    ],
  },
];

export function initialValues(challenge: Challenge): Record<string, number> {
  return Object.fromEntries(challenge.params.map((p) => [p.id, p.initial]));
}

// ---- Progress, kept in this browser.

const KEY = 'ardiground.challenges';

/** Which missions of each challenge are done, by challenge id: mission indexes. */
export type Progress = Record<string, number[]>;

export function readProgress(): Progress {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Progress) : {};
  } catch {
    return {};
  }
}

export function saveProgress(progress: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(progress));
  } catch {
    // Without storage, progress lasts for this visit.
  }
}

/** Adds the missions done now to those done before; a mission stays done. */
export function markDone(progress: Progress, challenge: Challenge, values: Record<string, number>): Progress {
  const readings = challenge.compute(values);
  const before = new Set(progress[challenge.id] ?? []);
  challenge.missions.forEach((m, i) => {
    if (m.done(readings, values)) before.add(i);
  });
  const done = [...before].sort((a, b) => a - b);
  return done.length === (progress[challenge.id] ?? []).length ? progress : { ...progress, [challenge.id]: done };
}
