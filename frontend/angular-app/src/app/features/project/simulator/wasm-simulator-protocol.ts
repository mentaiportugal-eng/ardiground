/** Messages between the Playground and the worker running an Arduino-API sketch. */

/** A display on the SPI bus, by the GPIO numbers its pins are wired to (-1 if not wired). */
export interface ScreenConfig {
  name: string;
  chip: 'st7735';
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
