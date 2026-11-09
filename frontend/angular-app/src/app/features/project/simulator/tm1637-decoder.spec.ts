import { describe, expect, it } from 'vitest';
import { Tm1637Decoder } from './tm1637-decoder';
import { segmentsToText } from '../circuit/seven-segment';

function start(d: Tm1637Decoder): void {
  d.feed(true, true);
  d.feed(true, false);
}

function stop(d: Tm1637Decoder): void {
  d.feed(false, false);
  d.feed(true, false);
  d.feed(true, true);
}

function write(d: Tm1637Decoder, value: number): void {
  for (let bit = 0; bit < 8; bit++) {
    const high = ((value >> bit) & 1) === 1;
    d.feed(false, high);
    d.feed(true, high);
  }
  d.feed(false, true);
  d.feed(true, true);
  d.feed(false, true);
}

function send(d: Tm1637Decoder, ...bytes: number[]): void {
  start(d);
  for (const value of bytes) write(d, value);
  stop(d);
}

describe('Tm1637Decoder', () => {
  it('stores digits written with auto-increment', () => {
    const d = new Tm1637Decoder();
    send(d, 0x40);
    send(d, 0xc0, 0x5b, 0xed, 0x3f, 0x3f); // "25:00", the colon is bit 7 of the second digit
    send(d, 0x8d);
    expect(segmentsToText(d.segments.slice(0, 4))).toBe('25:00');
    expect(d.on).toBe(true);
    expect(d.brightness).toBe(5);
  });

  it('honours fixed addressing', () => {
    const d = new Tm1637Decoder();
    send(d, 0x44);
    send(d, 0xc2, 0x06);
    expect(d.segments.slice(0, 4)).toEqual([0, 0, 0x06, 0]);
  });

  it('turns the display off', () => {
    const d = new Tm1637Decoder();
    send(d, 0x8f);
    send(d, 0x80);
    expect(d.on).toBe(false);
  });

  it('ignores clocks outside a frame', () => {
    const d = new Tm1637Decoder();
    write(d, 0x40);
    expect(d.version).toBe(0);
  });
});
