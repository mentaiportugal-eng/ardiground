/** Messages between the Playground and the worker running an Arduino-API sketch. */

/**
 * A simulated display. An SPI one (ST7735) is found by the GPIO numbers its pins are wired to
 * (-1 if not wired); an I2C one (SSD1306) by its bus address.
 */
export interface ScreenConfig {
  name: string;
  chip: 'st7735' | 'ssd1306';
  /** I2C addresses the display answers at. */
  addresses?: number[];
  cs: number;
  dc: number;
  rst: number;
  sclk: number;
  mosi: number;
}

export type WorkerCommand =
  | { type: 'start'; wasm: ArrayBuffer; inputs: Record<number, boolean>; screens: ScreenConfig[] }
  | { type: 'input'; pin: number; high: boolean }
  | { type: 'serial'; text: string }
  /** An ultrasonic module on these GPIOs; `cm` is the object's distance, null for none. */
  | { type: 'ultrasonic'; trig: number; echo: number; cm: number | null }
  | { type: 'pause' }
  | { type: 'resume' };

export type WorkerEvent =
  | { type: 'started' }
  | { type: 'pin'; pin: number; state: 'high' | 'low' | 'input'; at: number }
  | { type: 'pwm'; pin: number; duty: number; at: number }
  | { type: 'tone'; pin: number; frequency: number; at: number }
  | { type: 'serial'; text: string; at: number }
  | { type: 'screen'; name: string; width: number; height: number; pixels: Uint8ClampedArray }
  | { type: 'error'; message: string };
