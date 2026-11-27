import { describe, expect, it } from 'vitest';
import { AvrSimulator } from './avr-simulator';
import { hexOf } from './avr-simulator.spec';
import { centimetresFromEcho, echoTiming } from './ultrasonic';

// Hand-assembled: PB1 (Arduino 9) is Trig, PB2 (10) is Echo, PB5 (13) mirrors Echo.
// Trig goes high, then low; then the program copies Echo to pin 13 forever.
const PROGRAM = hexOf([
  0xe202, // ldi r16, 0x22
  0xb904, // out DDRB, r16
  0xe002, // ldi r16, 0x02
  0xb905, // out PORTB, r16   (Trig high)
  0xe000, // ldi r16, 0x00
  0xb905, // out PORTB, r16   (Trig low: the pulse ends)
  0xb123, // in r18, PINB
  0x7024, // andi r18, 0x04
  0x0f22, // lsl r18
  0x0f22, // lsl r18
  0x0f22, // lsl r18
  0xb925, // out PORTB, r18
  0xcff9, // rjmp back to the 'in'
]);

const CYCLES_PER_US = 16;

describe('ultrasonic module timing', () => {
  it('follows the datasheet: 58 µs per centimetre, nothing out of range', () => {
    expect(echoTiming(100)).toEqual({ delayUs: 200, widthUs: 5800 });
    expect(echoTiming(2)).not.toBeNull();
    expect(echoTiming(400)).not.toBeNull();
    expect(echoTiming(1.5)).toBeNull();
    expect(echoTiming(401)).toBeNull();
    expect(echoTiming(null)).toBeNull();
    expect(centimetresFromEcho(5800)).toBe(100);
  });
});

describe('ultrasonic module on the AVR simulator', () => {
  it('raises Echo after the bursts and holds it for the object distance', () => {
    const sim = new AvrSimulator(PROGRAM, () => undefined, () => undefined);
    sim.attachUltrasonic('9', '10', () => 50);
    sim.runCycles(100 * CYCLES_PER_US); // 100 µs: still in the bursts
    expect(sim.pinState('13')).toBe('low');
    sim.runCycles(300 * CYCLES_PER_US); // 400 µs: the echo has started
    expect(sim.pinState('13')).toBe('high');
    sim.runCycles(2000 * CYCLES_PER_US); // 2.4 ms: 50 cm lasts 2.9 ms
    expect(sim.pinState('13')).toBe('high');
    sim.runCycles(1000 * CYCLES_PER_US); // 3.4 ms: over
    expect(sim.pinState('13')).toBe('low');
  });

  it('gives no echo when nothing is in range', () => {
    const sim = new AvrSimulator(PROGRAM, () => undefined, () => undefined);
    sim.attachUltrasonic('9', '10', () => null);
    sim.runCycles(10_000 * CYCLES_PER_US);
    expect(sim.pinState('13')).toBe('low');
  });
});
