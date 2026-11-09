import { describe, expect, it } from 'vitest';
import { turn } from './circuit-3d';
import { pinLocalMm } from './part-models';

const uno = { art: 'uno', width: 378, height: 294 };

describe('3D circuit positions', () => {
  it('puts Uno pins on the official header positions', () => {
    // D0, D13 and A0 in the footprint; expected values are from Arduino's board file.
    const d0 = pinLocalMm(uno, { x: 352, y: 9 });
    expect(d0.x).toBeCloseTo(63.5 - 34.29, 2);
    expect(d0.z).toBeCloseTo(26.67 - 50.8, 2);
    expect(pinLocalMm(uno, { x: 162, y: 9 }).x).toBeCloseTo(28.956 - 34.29, 2);
    const a0 = pinLocalMm(uno, { x: 244, y: 285 });
    expect(a0.x).toBeCloseTo(50.8 - 34.29, 2);
    expect(a0.z).toBeCloseTo(26.67 - 2.54, 2);
  });

  it('turns clockwise as the canvas does', () => {
    const turned = turn(1, 0, 90);
    expect(turned.x).toBeCloseTo(0, 5);
    expect(turned.z).toBeCloseTo(1, 5);
  });
});
