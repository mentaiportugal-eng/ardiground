import { describe, expect, it } from 'vitest';
import { adviceFor, changedFields, DEFAULT_ORDER, likelyController, pinsNeeded } from './board-order';

describe('board order', () => {
  it('counts the controller pins each input, output and link takes', () => {
    const order = { ...DEFAULT_ORDER, relays: 4, ultrasonic_level: 2, gas_smoke: 1, ethernet: true, battery_backup: true };
    // 4 relays + 2 sonars x 2 pins + Ethernet's 6; the gas input and the battery's two senses are analogue.
    expect(pinsNeeded(order)).toEqual({ digital: 14, analog: 3 });
  });

  it('picks the ESP32 for Wi-Fi or more analogue inputs than the ATmega328P has', () => {
    expect(likelyController({ ...DEFAULT_ORDER, relays: 2 })).toBe('atmega328p');
    expect(likelyController({ ...DEFAULT_ORDER, wifi: true })).toBe('esp32');
    expect(likelyController({ ...DEFAULT_ORDER, gas_smoke: 3 })).toBe('esp32');
    expect(likelyController({ ...DEFAULT_ORDER, controller: 'atmega328p', wifi: true })).toBe('atmega328p');
  });

  it('stops an order the chosen controller cannot serve', () => {
    const wifi = adviceFor({ ...DEFAULT_ORDER, controller: 'atmega328p', wifi: true, relays: 1 });
    expect(wifi.some((a) => a.level === 'error' && a.text.includes('Wi-Fi'))).toBe(true);
    const analog = adviceFor({ ...DEFAULT_ORDER, controller: 'esp32', gas_smoke: 4, ac_current: 2 });
    expect(analog.find((a) => a.level === 'error')?.params).toMatchObject({ have: 4, need: 6 });
  });

  it('warns, without stopping, when an expander is needed', () => {
    const advice = adviceFor({ ...DEFAULT_ORDER, controller: 'esp32', relays: 8, contact_inputs: 8, ethernet: true });
    expect(advice.some((a) => a.level === 'warn')).toBe(true);
    expect(advice.some((a) => a.level === 'error')).toBe(false);
  });

  it('asks for something to do on an empty order', () => {
    expect(adviceFor(DEFAULT_ORDER).map((a) => a.level)).toEqual(['info']);
  });

  it('lists the fields the AI changed', () => {
    expect([...changedFields(DEFAULT_ORDER, { ...DEFAULT_ORDER, gsm: true, relays: 1 })].sort()).toEqual(['gsm', 'relays']);
  });
});
