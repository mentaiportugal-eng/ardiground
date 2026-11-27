/** A specification's lowest stated number, the way the circuit checks read it. */
export function specLow(
  specs: readonly { key: string; value: string; numeric_min: string | null; numeric_max: string | null }[] | undefined,
  key: string,
): number | null {
  const spec = specs?.find((s) => s.key === key);
  if (!spec) return null;
  const value = Number(spec.numeric_min ?? spec.numeric_max ?? Number.parseFloat(spec.value));
  return Number.isFinite(value) ? value : null;
}

export interface LedFacts {
  /** The board pin's high level (V). */
  logic: number | null;
  /** The LED's forward voltage (V). */
  forward: number | null;
  /** The LED's maximum forward current (mA). */
  maxMa: number | null;
  /** What one board pin may source (mA). */
  pinLimitMa: number | null;
  /** The series resistor (ohms); null when the LED is wired straight to the pin. */
  ohms: number | null;
}

export interface LedReading {
  /** Average current over the window (mA), or null when it can't be known. */
  ma: number | null;
  level: 'ok' | 'warn' | 'over';
  text: string;
}

function ma(value: number): string {
  if (value === 0) return '0 mA';
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} mA`;
}

/**
 * The current through an LED driven by a pin that is high for `duty` of the time:
 * (logic − forward) / R while on, so duty × that on average. The same rule as the circuit
 * checks; null when a value it needs isn't recorded, rather than a guess.
 */
export function ledReading(facts: LedFacts, duty: number): LedReading | null {
  const { logic, forward, maxMa, pinLimitMa, ohms } = facts;
  if (logic === null || forward === null) return null;
  if (ohms === null) {
    // Nothing limits the current but the pin itself: a real LED or pin would be damaged.
    return duty > 0 ? { ma: null, level: 'over', text: 'no resistor' } : { ma: 0, level: 'warn', text: 'no resistor' };
  }
  if (ohms <= 0) return null;
  if (logic <= forward) return { ma: 0, level: 'warn', text: '0 mA' };
  const peak = ((logic - forward) / ohms) * 1000;
  const average = peak * duty;
  const level = maxMa !== null && peak > maxMa ? 'over' : pinLimitMa !== null && peak > pinLimitMa ? 'warn' : 'ok';
  return { ma: average, level, text: ma(average) };
}
