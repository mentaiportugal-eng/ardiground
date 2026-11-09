import { describe, expect, it } from 'vitest';
import { AvrSimulator, parseIntelHex } from './avr-simulator';

/** Builds a valid Intel HEX record holding 16-bit AVR opcodes. */
export function hexOf(words: number[]): string {
  const bytes = words.flatMap((w) => [w & 0xff, w >> 8]);
  const sum = bytes.reduce((a, b) => a + b, bytes.length);
  const checksum = (256 - (sum & 0xff)) & 0xff;
  const body = [bytes.length, 0, 0, 0, ...bytes, checksum].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `:${body}\n:00000001FF\n`;
}

// Hand-assembled: PB5 (Arduino 13) high, enable the USART transmitter, send 'A', then spin.
const PROGRAM = hexOf([
  0xe200, // ldi r16, 0x20
  0xb904, // out DDRB, r16
  0xb905, // out PORTB, r16
  0xe018, // ldi r17, 0x08
  0x9310, 0x00c1, // sts UCSR0B, r17
  0xe421, // ldi r18, 'A'
  0x9320, 0x00c6, // sts UDR0, r18
  0xcfff, // rjmp .
]);

describe('AVR simulator', () => {
  it('reads Intel HEX into flash', () => {
    const flash = parseIntelHex(hexOf([0xe200]));
    expect([flash[0], flash[1]]).toEqual([0x00, 0xe2]);
  });

  it('executes machine code and exposes pins and serial', () => {
    let serial = '';
    const sim = new AvrSimulator(PROGRAM, (c) => (serial += c), () => undefined);
    expect(sim.pinState('13')).toBe('input');
    sim.runCycles(5000);
    expect(sim.pinState('13')).toBe('high');
    expect(serial).toBe('A');
  });

  it('reports other pins as inputs', () => {
    const sim = new AvrSimulator(PROGRAM, () => undefined, () => undefined);
    sim.runCycles(5000);
    expect(sim.pinState('A0')).toBe('input');
    expect(sim.pinState('nonsense')).toBe('input');
  });
});
