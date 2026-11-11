/**
 * A model of the Sitronix ST7735 display controller, as on the Adafruit 1.8" colour TFT: it
 * takes the bytes a sketch sends over SPI (with the D/C pin saying command or data) and keeps
 * the picture they draw. Covers what display libraries use: software reset, sleep, display
 * on/off, inversion, the address window (CASET/RASET), memory write (RAMWR) of 16-bit colour,
 * and the memory access control (MADCTL) that sets rotation and mirroring.
 *
 * The picture is 128 × 160 pixels, kept the way the panel shows it when the library's rotation
 * is 0 (Adafruit's driver sets MX|MY there). Other rotations land as they do on the glass.
 */

const SWRESET = 0x01;
const SLPIN = 0x10;
const SLPOUT = 0x11;
const INVOFF = 0x20;
const INVON = 0x21;
const DISPOFF = 0x28;
const DISPON = 0x29;
const CASET = 0x2a;
const RASET = 0x2b;
const RAMWR = 0x2c;
const MADCTL = 0x36;

const MY = 0x80;
const MX = 0x40;
const MV = 0x20;

export class St7735 {
  readonly width: number;
  readonly height: number;
  /** RGB565 colour of each pixel, row by row, as the panel shows it. */
  readonly pixels: Uint16Array;
  /** Bumped on every visible change, so the page knows to redraw. */
  version = 0;

  private command = -1;
  private params: number[] = [];
  private madctl = 0;
  private sleeping = true;
  private on = false;
  private inverted = false;
  private x0 = 0;
  private x1 = 0;
  private y0 = 0;
  private y1 = 0;
  private x = 0;
  private y = 0;
  private high: number | null = null;

  constructor(width = 128, height = 160) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint16Array(width * height);
    this.reset();
  }

  /** The RST pin pulled low, or the SWRESET command. */
  reset(): void {
    this.command = -1;
    this.params = [];
    this.madctl = 0;
    this.sleeping = true;
    this.on = false;
    this.inverted = false;
    this.x0 = this.y0 = 0;
    this.x1 = this.width - 1;
    this.y1 = this.height - 1;
    this.high = null;
    this.version++;
  }

  /** One byte from the bus: a command when D/C is low, data when it's high. */
  write(byte: number, data: boolean): void {
    if (!data) {
      this.begin(byte & 0xff);
      return;
    }
    if (this.command === RAMWR) {
      if (this.high === null) {
        this.high = byte & 0xff;
      } else {
        this.pixel(((this.high << 8) | (byte & 0xff)) & 0xffff);
        this.high = null;
      }
      return;
    }
    this.params.push(byte & 0xff);
    this.apply();
  }

  /** Whether the panel shows anything: awake and switched on. */
  get visible(): boolean {
    return this.on && !this.sleeping;
  }

  /** The picture as RGBA bytes, dark when the panel is off; inversion applied. */
  toRgba(out = new Uint8ClampedArray(this.width * this.height * 4)): Uint8ClampedArray {
    const visible = this.visible;
    for (let i = 0; i < this.pixels.length; i++) {
      let c = visible ? this.pixels[i] : 0;
      if (visible && this.inverted) c ^= 0xffff;
      const r = (c >> 11) & 0x1f;
      const g = (c >> 5) & 0x3f;
      const b = c & 0x1f;
      out[i * 4] = (r << 3) | (r >> 2);
      out[i * 4 + 1] = (g << 2) | (g >> 4);
      out[i * 4 + 2] = (b << 3) | (b >> 2);
      out[i * 4 + 3] = 255;
    }
    return out;
  }

  private begin(command: number): void {
    this.command = command;
    this.params = [];
    this.high = null;
    switch (command) {
      case SWRESET:
        this.reset();
        break;
      case SLPIN:
        this.sleeping = true;
        this.version++;
        break;
      case SLPOUT:
        this.sleeping = false;
        this.version++;
        break;
      case INVOFF:
      case INVON:
        this.inverted = command === INVON;
        this.version++;
        break;
      case DISPOFF:
      case DISPON:
        this.on = command === DISPON;
        this.version++;
        break;
      case RAMWR:
        this.x = this.x0;
        this.y = this.y0;
        break;
    }
  }

  private apply(): void {
    const p = this.params;
    if (this.command === CASET && p.length === 4) {
      this.x0 = (p[0] << 8) | p[1];
      this.x1 = (p[2] << 8) | p[3];
    } else if (this.command === RASET && p.length === 4) {
      this.y0 = (p[0] << 8) | p[1];
      this.y1 = (p[2] << 8) | p[3];
    } else if (this.command === MADCTL && p.length === 1) {
      this.madctl = p[0];
    }
  }

  /** Writes one pixel at the cursor, then moves along the window, row by row. */
  private pixel(colour: number): void {
    const swap = (this.madctl & MV) !== 0;
    // With MV the addressed columns run down the panel and the rows across it.
    const across = swap ? this.y : this.x;
    const down = swap ? this.x : this.y;
    const px = this.madctl & MX ? across : this.width - 1 - across;
    const py = this.madctl & MY ? down : this.height - 1 - down;
    if (px >= 0 && px < this.width && py >= 0 && py < this.height) {
      this.pixels[py * this.width + px] = colour;
      this.version++;
    }
    if (this.x < this.x1) {
      this.x++;
    } else {
      this.x = this.x0;
      this.y = this.y < this.y1 ? this.y + 1 : this.y0;
    }
  }
}
