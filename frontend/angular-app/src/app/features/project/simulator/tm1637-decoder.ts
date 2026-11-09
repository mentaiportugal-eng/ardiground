const DIGITS = 6;

/**
 * Reads the TM1637's two-wire protocol from the emulated pins, as the real chip would: a start is
 * DIO falling while CLK is high, a stop is DIO rising while CLK is high, and bits are taken least
 * significant first on each rising CLK edge. The ninth clock of every byte is the acknowledge.
 */
export class Tm1637Decoder {
  readonly segments = new Array<number>(DIGITS).fill(0);
  on = false;
  brightness = 0;
  /** Goes up whenever the display's contents change. */
  version = 0;

  private clk = true;
  private dio = true;
  private active = false;
  private first = false;
  private writing = false;
  private autoIncrement = true;
  private address = 0;
  private bits = 0;
  private byte = 0;

  feed(clk: boolean, dio: boolean): void {
    if (clk && this.clk && dio !== this.dio) {
      if (dio) this.endFrame();
      else this.beginFrame();
    } else if (clk && !this.clk && this.active) {
      this.clockBit(dio);
    }
    this.clk = clk;
    this.dio = dio;
  }

  private beginFrame(): void {
    this.active = true;
    this.first = true;
    this.writing = false;
    this.bits = 0;
    this.byte = 0;
  }

  private endFrame(): void {
    this.active = false;
    this.writing = false;
  }

  private clockBit(dio: boolean): void {
    if (this.bits === 8) {
      this.bits = 0;
      this.byte = 0;
      return;
    }
    if (dio) this.byte |= 1 << this.bits;
    this.bits++;
    if (this.bits === 8) this.onByte(this.byte);
  }

  private onByte(value: number): void {
    if (!this.first) {
      if (!this.writing || this.address >= DIGITS) return;
      this.segments[this.address] = value;
      if (this.autoIncrement) this.address++;
      this.version++;
      return;
    }
    this.first = false;
    switch (value & 0xc0) {
      case 0x40:
        this.autoIncrement = (value & 0x04) === 0;
        break;
      case 0xc0:
        this.address = value & 0x07;
        this.writing = true;
        break;
      case 0x80:
        this.on = (value & 0x08) !== 0;
        this.brightness = value & 0x07;
        this.version++;
        break;
    }
  }
}
