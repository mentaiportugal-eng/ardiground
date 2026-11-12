import { describe, expect, it } from 'vitest';
import { Ssd1306 } from './ssd1306';

/** What Adafruit_SSD1306 sends for a 128 x 64 display: its setup, then a whole frame. */
function adafruitInit(display: Ssd1306): void {
  display.receive(
    new Uint8Array([0x00, 0xae, 0xd5, 0x80, 0xa8, 0x3f, 0xd3, 0x00, 0x40, 0x8d, 0x14, 0x20, 0x00, 0xa1, 0xc8]),
  );
  display.receive(new Uint8Array([0x00, 0xda, 0x12, 0x81, 0xcf, 0xd9, 0xf1, 0xdb, 0x40, 0xa4, 0xa6, 0x2e, 0xaf]));
}

function frame(display: Ssd1306, ram: Uint8Array): void {
  display.receive(new Uint8Array([0x00, 0x22, 0x00, 0xff, 0x21, 0x00]));
  display.receive(new Uint8Array([0x00, 0x7f]));
  // The library sends the picture in chunks of 31 bytes after each 0x40.
  for (let i = 0; i < ram.length; i += 31) display.receive(new Uint8Array([0x40, ...ram.slice(i, i + 31)]));
}

describe('SSD1306 model', () => {
  it('shows nothing until the display is switched on', () => {
    const display = new Ssd1306();
    display.receive(new Uint8Array([0x40, 0xff]));
    expect(display.lit(0, 0)).toBe(false);
  });

  it('draws a frame the way Adafruit_SSD1306 sends it, the right way up', () => {
    const display = new Ssd1306();
    adafruitInit(display);
    const ram = new Uint8Array(128 * 8);
    // Pixel (0, 0): column 0, page 0, bit 0. Pixel (127, 63): column 127, page 7, bit 7.
    ram[0] = 0x01;
    ram[7 * 128 + 127] = 0x80;
    frame(display, ram);
    expect(display.lit(0, 0)).toBe(true);
    expect(display.lit(127, 63)).toBe(true);
    expect(display.lit(1, 0)).toBe(false);
    expect(display.lit(0, 1)).toBe(false);
  });

  it('inverts the picture on command', () => {
    const display = new Ssd1306();
    adafruitInit(display);
    display.receive(new Uint8Array([0x00, 0xa7]));
    expect(display.lit(5, 5)).toBe(true);
  });
});
