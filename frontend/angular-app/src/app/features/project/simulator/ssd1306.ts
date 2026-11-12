/**
 * The SSD1306 OLED controller, as the Playground sees it: the bytes a sketch sends it over I2C,
 * turned into the 128 x 64 picture it would show.
 *
 * Each I2C transmission starts with a control byte: 0x00 means commands follow, 0x40 means
 * picture data follows, and 0x80 means one command then another control byte. Picture data fills
 * the display RAM a byte at a time, each byte a column of 8 pixels in the current page (8 rows),
 * the address moving across and then down, as set by the addressing mode and the column and
 * page ranges. Commands outside what the picture needs (timing, charge pump) are read and ignored.
 */

const WIDTH = 128;
const HEIGHT = 64;
const PAGES = HEIGHT / 8;

/** Arguments each command takes, so they aren't read as commands themselves. */
const ARGUMENTS: Record<number, number> = {
  0x20: 1, 0x21: 2, 0x22: 2, 0x26: 6, 0x27: 6, 0x29: 5, 0x2a: 5, 0x81: 1, 0x8d: 1, 0xa3: 2,
  0xa8: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1,
};

export class Ssd1306 {
  readonly width = WIDTH;
  readonly height = HEIGHT;
  /** Bumped whenever the picture changes, so it's sent only when there's something new. */
  version = 0;
  private readonly ram = new Uint8Array(WIDTH * PAGES);
  private on = false;
  private inverted = false;
  private allOn = false;
  private flipX = false;
  private flipY = false;
  /** 0 horizontal, 1 vertical, 2 page addressing. */
  private mode = 2;
  private column = 0;
  private page = 0;
  private columnStart = 0;
  private columnEnd = WIDTH - 1;
  private pageStart = 0;
  private pageEnd = PAGES - 1;
  private command: number[] = [];

  /** One I2C transmission to the display. */
  receive(bytes: Uint8Array): void {
    let i = 0;
    while (i < bytes.length) {
      const control = bytes[i++];
      const data = (control & 0x40) !== 0;
      const single = (control & 0x80) !== 0;
      if (single) {
        // Co set: one byte, then another control byte.
        if (i < bytes.length) this.byte(bytes[i++], data);
        continue;
      }
      while (i < bytes.length) this.byte(bytes[i++], data);
    }
  }

  private byte(value: number, data: boolean): void {
    if (data) this.write(value);
    else this.commandByte(value);
  }

  private write(value: number): void {
    const index = this.page * WIDTH + this.column;
    if (this.ram[index] !== value) {
      this.ram[index] = value;
      this.version++;
    }
    if (this.mode === 1) {
      if (++this.page > this.pageEnd) {
        this.page = this.pageStart;
        if (++this.column > this.columnEnd) this.column = this.columnStart;
      }
    } else if (++this.column > this.columnEnd) {
      this.column = this.columnStart;
      if (this.mode === 0 && ++this.page > this.pageEnd) this.page = this.pageStart;
    }
  }

  private commandByte(value: number): void {
    this.command.push(value);
    const [code] = this.command;
    if (this.command.length - 1 < (ARGUMENTS[code] ?? 0)) return;
    const args = this.command.slice(1);
    this.command = [];
    this.run(code, args);
  }

  private run(code: number, args: number[]): void {
    const was = [this.on, this.inverted, this.allOn, this.flipX, this.flipY].join();
    if (code === 0xae) this.on = false;
    else if (code === 0xaf) this.on = true;
    else if (code === 0xa6) this.inverted = false;
    else if (code === 0xa7) this.inverted = true;
    else if (code === 0xa4) this.allOn = false;
    else if (code === 0xa5) this.allOn = true;
    else if (code === 0xa0) this.flipX = false;
    else if (code === 0xa1) this.flipX = true;
    else if (code === 0xc0) this.flipY = false;
    else if (code === 0xc8) this.flipY = true;
    else if (code === 0x20) this.mode = args[0] & 0x03;
    else if (code === 0x21) {
      this.columnStart = args[0] & 0x7f;
      this.columnEnd = args[1] & 0x7f;
      this.column = this.columnStart;
    } else if (code === 0x22) {
      this.pageStart = args[0] & 0x07;
      this.pageEnd = args[1] & 0x07;
      this.page = this.pageStart;
    } else if (code >= 0xb0 && code <= 0xb7) this.page = code & 0x07;
    else if (code <= 0x0f) this.column = (this.column & 0xf0) | code;
    else if (code >= 0x10 && code <= 0x1f) this.column = ((code & 0x0f) << 4) | (this.column & 0x0f);
    if ([this.on, this.inverted, this.allOn, this.flipX, this.flipY].join() !== was) this.version++;
  }

  /** Whether the pixel at (x, y) of the glass is lit. */
  lit(x: number, y: number): boolean {
    if (!this.on) return false;
    if (this.allOn) return true;
    // With column remap (A1) and COM scan reversed (C8), as most libraries set, the RAM is
    // shown the right way up; the other settings mirror it.
    const column = this.flipX ? x : WIDTH - 1 - x;
    const row = this.flipY ? y : HEIGHT - 1 - y;
    const bit = (this.ram[(row >> 3) * WIDTH + column] >> (row & 7)) & 1;
    return (bit === 1) !== this.inverted;
  }

  /** The picture, white pixels on black. */
  toRgba(): Uint8ClampedArray {
    const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const at = (y * WIDTH + x) * 4;
        const value = this.lit(x, y) ? 235 : 8;
        pixels[at] = value;
        pixels[at + 1] = value;
        pixels[at + 2] = this.lit(x, y) ? 255 : 12;
        pixels[at + 3] = 255;
      }
    }
    return pixels;
  }
}
