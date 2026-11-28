import { CylinderGeometry, SphereGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { VEHICLE_COLOURS, vehicleParts } from './vehicle-geometry';

const BOX = { width: 76.8, depth: 132.3 };
const tyres = (parts: ReturnType<typeof vehicleParts>) =>
  parts.decorations.filter((d) => d.color === VEHICLE_COLOURS.tyre && d.geometry instanceof CylinderGeometry).length;

describe('vehicle style', () => {
  it('three wheels: two driven wheels and a ball caster', () => {
    const car = vehicleParts(BOX, 3, false);
    expect(tyres(car)).toBe(2);
    expect(car.decorations.some((d) => d.geometry instanceof SphereGeometry)).toBe(true);
  });

  it('four wheels: two pairs and no caster', () => {
    const car = vehicleParts(BOX, 4, false);
    expect(tyres(car)).toBe(4);
    expect(car.decorations.some((d) => d.geometry instanceof SphereGeometry)).toBe(false);
  });

  it('stands on its wheels, below the box', () => {
    const car = vehicleParts(BOX, 3, false);
    expect(car.groundY).toBeLessThan(-30);
    // The caster ball touches the same floor as the wheels.
    const ball = car.decorations.find((d) => d.geometry instanceof SphereGeometry)!;
    expect(ball.y - 9).toBeCloseTo(car.groundY, 5);
  });

  it('shows the distance sensor on the nose only when the project has one', () => {
    const sensor = (on: boolean) => vehicleParts(BOX, 3, on).decorations.filter((d) => d.color === VEHICLE_COLOURS.sensor).length;
    expect(sensor(true)).toBe(1);
    expect(sensor(false)).toBe(0);
  });
});
