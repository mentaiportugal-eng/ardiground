/**
 * An HC-SR04 ultrasonic module as the simulator sees it. The module's datasheet: a 10 µs pulse
 * on Trig makes it send eight 40 kHz bursts, then Echo goes high for as long as the sound took
 * to go out and come back, and "µs / 58 = centimetres". Its range is 2 cm to 4 m.
 *
 * Only what the datasheet states is modelled. An object outside the range, or no object, gives
 * no Echo pulse at all, so a sketch's pulseIn() times out; real modules differ in what they do
 * then, and the datasheet doesn't say.
 */

export const SONAR_MIN_CM = 2;
export const SONAR_MAX_CM = 400;
/** Eight bursts at 40 kHz, between the end of the trigger and the start of the echo. */
export const SONAR_BURST_US = 200;
/** Echo's width per centimetre of distance (the datasheet's divisor). */
export const SONAR_US_PER_CM = 58;

/** The distance of the object, in centimetres, or null for none. Anything out of range is none. */
export type SonarDistance = number | null;

/** How long after Trig falls Echo rises, and how long it stays high; null when nothing echoes. */
export function echoTiming(cm: SonarDistance): { delayUs: number; widthUs: number } | null {
  if (cm === null || !Number.isFinite(cm) || cm < SONAR_MIN_CM || cm > SONAR_MAX_CM) return null;
  return { delayUs: SONAR_BURST_US, widthUs: Math.round(cm * SONAR_US_PER_CM) };
}

/** What a sketch computes from the echo's width. */
export function centimetresFromEcho(widthUs: number): number {
  return widthUs / SONAR_US_PER_CM;
}
