import { St7735 } from './st7735';

/** Sends a command and its data bytes, the way a library does over SPI (D/C low, then high). */
function send(chip: St7735, command: number, ...data: number[]): void {
  chip.write(command, false);
  for (const byte of data) chip.write(byte, true);
}

function wake(chip: St7735, madctl: number): void {
  send(chip, 0x01); // SWRESET
  send(chip, 0x11); // SLPOUT
  send(chip, 0x36, madctl); // MADCTL
  send(chip, 0x29); // DISPON
}

/** Fills a w × h window at (x, y), in the address space the current rotation gives. */
function fill(chip: St7735, x: number, y: number, w: number, h: number, colour: number): void {
  send(chip, 0x2a, 0, x, 0, x + w - 1); // CASET
  send(chip, 0x2b, 0, y, 0, y + h - 1); // RASET
  const pixels: number[] = [];
  for (let i = 0; i < w * h; i++) pixels.push(colour >> 8, colour & 0xff);
  send(chip, 0x2c, ...pixels); // RAMWR
}

const RED = 0xf800;
const at = (chip: St7735, x: number, y: number) => chip.pixels[y * chip.width + x];

describe('St7735', () => {
  it('stays dark until it is woken and switched on', () => {
    const chip = new St7735();
    fill(chip, 0, 0, 2, 2, RED);
    expect(chip.visible).toBe(false);
    expect(chip.toRgba()[0]).toBe(0);
  });

  it('draws a window where rotation 0 puts it (MX|MY, as Adafruit sets it)', () => {
    const chip = new St7735();
    wake(chip, 0xc0);
    fill(chip, 10, 20, 3, 2, RED);
    expect(at(chip, 10, 20)).toBe(RED);
    expect(at(chip, 12, 21)).toBe(RED);
    expect(at(chip, 13, 20)).toBe(0);
    const rgba = chip.toRgba();
    expect([...rgba.slice((20 * 128 + 10) * 4, (20 * 128 + 10) * 4 + 4)]).toEqual([255, 0, 0, 255]);
  });

  it('turns the picture for rotation 2 (no mirroring bits)', () => {
    const chip = new St7735();
    wake(chip, 0x00);
    fill(chip, 0, 0, 1, 1, RED);
    expect(at(chip, 127, 159)).toBe(RED);
  });

  it('inverts colours with INVON, and a reset clears the settings', () => {
    const chip = new St7735();
    wake(chip, 0xc0);
    send(chip, 0x21); // INVON
    expect(chip.toRgba()[0]).toBe(255);
    chip.reset();
    expect(chip.visible).toBe(false);
  });
});
