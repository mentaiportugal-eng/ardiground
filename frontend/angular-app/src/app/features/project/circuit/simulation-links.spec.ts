import { describe, expect, it } from 'vitest';
import { CircuitUnit, CircuitWire, simulationLinks } from './circuit-model';

const unit = (key: string, art: string, isBoard = false) => ({ key, art, isBoard }) as CircuitUnit;
const wire = (from: [string, string], to: [string, string], rail: CircuitWire['rail'] = null): CircuitWire => ({
  index: 0,
  from: { key: from[0], pin: from[1] },
  to: { key: to[0], pin: to[1] },
  color: '#fff',
  label: '',
  rail,
});
const ASSIGNMENTS = [{ signal: 'LED_ANODE', board_pin: 'D3', arduino_pin: '3' }];

describe('simulationLinks', () => {
  it('connects an LED to the pin driving its anode', () => {
    const units = [unit('board:0', 'uno', true), unit('p:0', 'led')];
    const wires = [wire(['p:0', 'Anode'], ['board:0', 'D3']), wire(['p:0', 'Cathode'], ['board:0', 'GND'], 'GND')];
    expect(simulationLinks(units, wires, ASSIGNMENTS)).toEqual([
      { key: 'p:0', art: 'led', signal: 'LED_ANODE', pin: '3', grounded: true },
    ]);
  });

  it('reports a missing ground, so the LED stays dark', () => {
    const units = [unit('p:0', 'led')];
    const wires = [wire(['p:0', 'Anode'], ['board:0', 'D3'])];
    expect(simulationLinks(units, wires, ASSIGNMENTS)[0].grounded).toBe(false);
  });

  it('ignores parts with no signal wire', () => {
    const units = [unit('p:0', 'led')];
    const wires = [wire(['p:0', 'Cathode'], ['board:0', 'GND'], 'GND')];
    expect(simulationLinks(units, wires, ASSIGNMENTS)).toEqual([]);
  });
});
