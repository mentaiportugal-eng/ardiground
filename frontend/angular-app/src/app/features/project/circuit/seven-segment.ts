/** Geometry shared by the drawn display and the lit segments on top of it. */
export const DIGIT_X = [34, 78, 131, 175];
export const DIGIT_Y = 24;
export const COLON_X = 122.5;

/** Segments a to g, in the order of the TM1637's data bits. */
export const SEGMENT_PATHS = [
  'M5 0H31L27 6H9Z',
  'M36 3V28L30 25V8Z',
  'M36 34V59L30 54V37Z',
  'M5 62H31L27 56H9Z',
  'M0 34V59L6 54V37Z',
  'M0 3V28L6 25V8Z',
  'M5 31L9 27.5H27L31 31L27 34.5H9Z',
];

const COLON_BIT = 0x80;
const GLYPHS: Record<number, string> = {
  0x00: ' ',
  0x3f: '0',
  0x06: '1',
  0x5b: '2',
  0x4f: '3',
  0x66: '4',
  0x6d: '5',
  0x7d: '6',
  0x07: '7',
  0x7f: '8',
  0x6f: '9',
};

export function colonOn(segments: readonly number[]): boolean {
  return (segments[1] & COLON_BIT) !== 0;
}

/** What the digits read, for assistive text and tests. An unknown pattern shows as "?". */
export function segmentsToText(segments: readonly number[]): string {
  const characters = segments.map((value) => GLYPHS[value & ~COLON_BIT] ?? '?');
  if (colonOn(segments)) characters.splice(2, 0, ':');
  return characters.join('');
}
