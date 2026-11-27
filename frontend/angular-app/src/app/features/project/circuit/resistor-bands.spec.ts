import { describe, expect, it } from 'vitest';
import { resistorBands } from './part-models';

describe('resistorBands', () => {
  it('colours a resistor from its value', () => {
    // red red brown gold
    expect(resistorBands(220)).toEqual(['#c62828', '#c62828', '#7a4a1e', '#c9a227']);
    // yellow violet red gold
    expect(resistorBands(4700)).toEqual(['#f9c80e', '#7b1fa2', '#c62828', '#c9a227']);
    // brown black black gold
    expect(resistorBands(10)).toEqual(['#7a4a1e', '#1b1b1b', '#1b1b1b', '#c9a227']);
  });

  it('draws no bands it cannot be sure of', () => {
    expect(resistorBands(null)).toBeNull();
    expect(resistorBands(4.7)).toBeNull();
  });
});
