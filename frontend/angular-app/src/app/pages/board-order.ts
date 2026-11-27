import type { BoardOrder } from '../core/api';

/** The order form's starting point: the server's defaults (BoardOrder in board_order.py). */
export const DEFAULT_ORDER: BoardOrder = {
  supply_v: 24,
  battery_backup: false,
  controller: 'auto',
  contact_inputs: 0,
  temperature_humidity: 0,
  ultrasonic_level: 0,
  gas_smoke: 0,
  ac_current: 0,
  relays: 0,
  indicator_leds: 0,
  wifi: false,
  ethernet: false,
  gsm: false,
  i2c_header: false,
  width_mm: null,
  height_mm: null,
  copper_layers: 2,
  mounting_hole_mm: 3.2,
  ambient_max_c: 60,
  notes: '',
};

export type CountField = 'contact_inputs' | 'temperature_humidity' | 'ultrasonic_level' | 'gas_smoke' | 'ac_current' | 'relays' | 'indicator_leds';
export type SwitchField = 'battery_backup' | 'wifi' | 'ethernet' | 'gsm' | 'i2c_header';

/** One row of counts on the form, and the controller pins each one takes (from the block's ports). */
export interface CountRow {
  field: CountField;
  label: string;
  hint: string;
  max: number;
  digital: number;
  analog: number;
}

export const INPUTS: CountRow[] = [
  { field: 'contact_inputs', label: 'Contact inputs', hint: 'Switches, door and alarm contacts', max: 8, digital: 1, analog: 0 },
  { field: 'temperature_humidity', label: 'Temperature and humidity', hint: 'DHT22', max: 4, digital: 1, analog: 0 },
  { field: 'ultrasonic_level', label: 'Ultrasonic level', hint: 'HC-SR04, tank or distance', max: 4, digital: 2, analog: 0 },
  { field: 'gas_smoke', label: 'Gas and smoke', hint: 'MQ-2', max: 4, digital: 0, analog: 1 },
  { field: 'ac_current', label: 'AC current', hint: 'SCT-013 clamp', max: 4, digital: 0, analog: 1 },
];

export const OUTPUTS: CountRow[] = [
  { field: 'relays', label: 'Relay outputs', hint: '10 A, G5LE', max: 8, digital: 1, analog: 0 },
  { field: 'indicator_leds', label: 'Indicator LEDs', hint: 'Status lights', max: 8, digital: 1, analog: 0 },
];

/** Controller pins the links take: Ethernet is SPI with interrupt and reset, GSM a serial port and reset. */
const LINK_PINS: Record<SwitchField, { digital: number; analog: number }> = {
  battery_backup: { digital: 0, analog: 2 },
  wifi: { digital: 0, analog: 0 },
  ethernet: { digital: 6, analog: 0 },
  gsm: { digital: 3, analog: 0 },
  i2c_header: { digital: 2, analog: 0 },
};

/** Pins each controller block offers (its digital_io and analog_in ports). */
export const CONTROLLERS = {
  esp32: { label: 'ESP32', digital: 20, analog: 4 },
  atmega328p: { label: 'ATmega328P', digital: 20, analog: 2 },
} as const;

export interface PinUse {
  digital: number;
  analog: number;
}

export function pinsNeeded(order: BoardOrder): PinUse {
  const use = { digital: 0, analog: 0 };
  for (const row of [...INPUTS, ...OUTPUTS]) {
    use.digital += row.digital * order[row.field];
    use.analog += row.analog * order[row.field];
  }
  for (const [field, pins] of Object.entries(LINK_PINS) as [SwitchField, PinUse][]) {
    if (order[field]) {
      use.digital += pins.digital;
      use.analog += pins.analog;
    }
  }
  return use;
}

/** The controller the board will likely have: the one chosen, or the one the needs point to. */
export function likelyController(order: BoardOrder): 'esp32' | 'atmega328p' {
  if (order.controller !== 'auto') return order.controller;
  const need = pinsNeeded(order);
  const small = CONTROLLERS.atmega328p;
  return order.wifi || need.analog > small.analog || need.digital > small.digital ? 'esp32' : 'atmega328p';
}

export interface Advice {
  level: 'error' | 'warn' | 'info';
  text: string;
  params?: Record<string, string | number>;
}

/** What the form can already tell before the AI designs anything. */
export function adviceFor(order: BoardOrder): Advice[] {
  const advice: Advice[] = [];
  const need = pinsNeeded(order);
  const controller = likelyController(order);
  const has = CONTROLLERS[controller];
  const ios = [...INPUTS, ...OUTPUTS].reduce((n, row) => n + order[row.field], 0);
  if (ios === 0 && !order.ethernet && !order.gsm) {
    advice.push({ level: 'info', text: 'Choose at least one input, output or link for the board to do something.' });
  }
  if (order.wifi && controller === 'atmega328p') {
    advice.push({ level: 'error', text: 'Wi-Fi needs the ESP32: the ATmega328P has no radio.' });
  }
  if (need.analog > has.analog) {
    advice.push({
      level: 'error',
      text: 'The {name} has {have} analogue inputs and the order needs {need}. Use fewer gas or current inputs, or no battery backup.',
      params: { name: has.label, have: has.analog, need: need.analog },
    });
  }
  if (need.digital > has.digital) {
    advice.push({
      level: 'warn',
      text: 'The order needs {need} controller pins and the {name} has {have}: the AI adds an I/O expander.',
      params: { name: has.label, have: has.digital, need: need.digital },
    });
  }
  if (order.gsm && !order.battery_backup) {
    advice.push({ level: 'info', text: 'GSM alarms usually need a battery backup, so the board can still send an SMS when the power fails.' });
  }
  if (order.relays > 4 && order.supply_v === 12) {
    advice.push({ level: 'info', text: 'Many relays on 12 V draw a lot of coil current: the AI sizes the supply for them.' });
  }
  return advice;
}

/** The fields the AI changed when it filled in the form. */
export function changedFields(before: BoardOrder, after: BoardOrder): Set<keyof BoardOrder> {
  return new Set((Object.keys(after) as (keyof BoardOrder)[]).filter((k) => before[k] !== after[k]));
}
