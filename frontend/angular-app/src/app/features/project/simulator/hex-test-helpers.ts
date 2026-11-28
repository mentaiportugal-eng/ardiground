/**
 * Helpers for the simulator tests. Kept out of the .spec files: a spec that another spec imports
 * registers its tests only once, so one of the two files can end up with none (as happened in CI).
 */

/** Builds a valid Intel HEX record holding 16-bit AVR opcodes. */
export function hexOf(words: number[]): string {
  const bytes = words.flatMap((w) => [w & 0xff, w >> 8]);
  const sum = bytes.reduce((a, b) => a + b, bytes.length);
  const checksum = (256 - (sum & 0xff)) & 0xff;
  const body = [bytes.length, 0, 0, 0, ...bytes, checksum].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `:${body}\n:00000001FF\n`;
}
