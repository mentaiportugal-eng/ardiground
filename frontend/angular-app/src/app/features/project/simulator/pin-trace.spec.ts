import { describe, expect, it } from 'vitest';
import { formatHz, formatVolts, isPwm, logicVoltage, PinTraces } from './pin-trace';

describe('PinTraces', () => {
  it('measures a PWM-like square wave', () => {
    const traces = new PinTraces();
    // 1 kHz, 25 % duty: high for 0.25 ms of every 1 ms, for 10 ms.
    for (let i = 0; i < 10; i++) {
      traces.record('9', i / 1000, 'high');
      traces.record('9', i / 1000 + 0.00025, 'low');
    }
    const m = traces.measure('9', 0, 0.01);
    expect(m.duty).toBeCloseTo(0.25, 5);
    expect(m.frequency).toBeCloseTo(1000, 3);
    expect(m.level).toBe('low');
  });

  it('holds the level from before the window', () => {
    const traces = new PinTraces();
    traces.record('13', 0, 'high');
    expect(traces.levelAt('13', 5)).toBe('high');
    expect(traces.measure('13', 4, 5)).toEqual({ duty: 1, frequency: null, level: 'high' });
    expect(traces.steps('13', 4, 5)).toEqual([{ t: 4, level: 'high' }]);
  });

  it('knows nothing about a pin that never changed', () => {
    const traces = new PinTraces();
    expect(traces.levelAt('2', 1)).toBe('input');
    expect(traces.measure('2', 0, 1).duty).toBeNull();
  });

  it('keeps only changes', () => {
    const traces = new PinTraces();
    traces.record('5', 0, 'low');
    traces.record('5', 1, 'low');
    traces.record('5', 2, 'high');
    expect(traces.steps('5', 0, 3).map((s) => s.t)).toEqual([0, 2]);
  });
});

describe('logicVoltage', () => {
  it('reads the board logic voltage from its specifications', () => {
    expect(logicVoltage([{ key: 'logic_voltage', value: '5 V', numeric_min: '5', numeric_max: '5' }])).toBe(5);
    expect(logicVoltage([{ key: 'logic_voltage', value: '3.3 V', numeric_min: null, numeric_max: null }])).toBe(3.3);
  });

  it('says it does not know rather than guessing', () => {
    expect(logicVoltage([])).toBeNull();
    expect(logicVoltage(undefined)).toBeNull();
  });
});

describe('formatting', () => {
  it('writes volts and hertz briefly', () => {
    expect(formatVolts(5)).toBe('5 V');
    expect(formatVolts(1.25)).toBe('1.25 V');
    expect(formatVolts(0)).toBe('0 V');
    expect(formatHz(490.2)).toBe('490 Hz');
    expect(formatHz(1020)).toBe('1.02 kHz');
    expect(formatHz(2.5)).toBe('2.5 Hz');
  });
});

describe('isPwm', () => {
  it('tells PWM from a blink a person can see', () => {
    expect(isPwm({ duty: 0.25, frequency: 490, level: 'low' })).toBe(true);
    expect(isPwm({ duty: 0.5, frequency: 2, level: 'high' })).toBe(false);
    expect(isPwm({ duty: 1, frequency: null, level: 'high' })).toBe(false);
  });
});
