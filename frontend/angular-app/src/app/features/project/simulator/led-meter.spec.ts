import { describe, expect, it } from 'vitest';
import { ledReading, specLow } from './led-meter';

const RED = { logic: 5, forward: 2, maxMa: 20, pinLimitMa: 20, ohms: 220 };

describe('ledReading', () => {
  it('works out the current through the series resistor', () => {
    // (5 − 2) / 220 = 13.6 mA
    expect(ledReading(RED, 1)).toEqual({ ma: expect.closeTo(13.64, 2), level: 'ok', text: '14 mA' });
  });

  it('averages a PWM pin by its duty cycle', () => {
    expect(ledReading(RED, 0.25)?.ma).toBeCloseTo(3.41, 2);
    expect(ledReading(RED, 0.25)?.text).toBe('3.4 mA');
    expect(ledReading(RED, 0)?.text).toBe('0 mA');
  });

  it('flags a resistor too small for the LED', () => {
    expect(ledReading({ ...RED, ohms: 100 }, 1)?.level).toBe('over');
  });

  it('warns when the LED is fine but the pin is pushed', () => {
    expect(ledReading({ ...RED, maxMa: 30, ohms: 120 }, 1)?.level).toBe('warn');
  });

  it('flags an LED wired straight to the pin', () => {
    expect(ledReading({ ...RED, ohms: null }, 1)).toEqual({ ma: null, level: 'over', text: 'no resistor' });
  });

  it('does not guess without the voltages', () => {
    expect(ledReading({ ...RED, forward: null }, 1)).toBeNull();
    expect(ledReading({ ...RED, logic: null }, 1)).toBeNull();
  });

  it('knows a pin too low to light the LED', () => {
    expect(ledReading({ ...RED, logic: 1.8 }, 1)?.text).toBe('0 mA');
  });
});

describe('specLow', () => {
  it('reads the lowest stated number', () => {
    const specs = [{ key: 'forward_voltage', value: '1.8 to 2.4 V', numeric_min: '1.8', numeric_max: '2.4' }];
    expect(specLow(specs, 'forward_voltage')).toBe(1.8);
    expect(specLow(specs, 'resistance')).toBeNull();
  });
});
