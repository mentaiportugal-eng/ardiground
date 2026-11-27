import { describe, expect, it } from 'vitest';
import { BoardView, PartView } from '../../../core/api';
import { boxAt, boxInside, isSimple, Point, problems, ratsnest, rotate, snap } from './board-geometry';

function part(key: string, x: number, y: number, pads: [string, number, number, string | null][]): PartView {
  return {
    key,
    ref: key,
    value: '',
    group: 'g',
    group_label: 'g',
    x,
    y,
    rotation: 0,
    chosen: false,
    footprint: 'Test:Part',
    box: [-1, -1, 1, 1],
    pads: pads.map(([number, px, py, net]) => ({ number, shape: 'rect', x: px, y: py, width: 1, height: 1, angle: 0, net })),
    silk: [],
  } as PartView;
}

function view(parts: PartView[]): BoardView {
  return { width: 20, height: 20, corner_radius: 1, shape: 'rectangle', outline: [], holes: [], parts, power_nets: [], ground_nets: ['GND'] } as unknown as BoardView;
}

describe('board geometry', () => {
  it('turns points as KiCad does, counter-clockwise on screen', () => {
    // A point to the right of the origin moves above it after a quarter turn.
    expect(rotate(1, 0, 90)).toEqual([0, -1]);
    expect(rotate(1, 0, 180)).toEqual([-1, 0]);
    expect(rotate(0, 1, 270)).toEqual([-1, 0]);
  });

  it('turns the courtyard with the part', () => {
    const p = { ...part('a', 0, 0, []), box: [-2, -1, 2, 1] } as PartView;
    expect(boxAt(p, { x: 10, y: 10, rotation: 0 })).toEqual([8, 9, 12, 11]);
    expect(boxAt(p, { x: 10, y: 10, rotation: 90 })).toEqual([9, 8, 11, 12]);
  });

  it('finds parts that collide or leave the board', () => {
    const v = view([part('a', 5, 5, []), part('b', 5.5, 5.5, []), part('c', 15, 15, []), part('d', 19.5, 10, [])]);
    expect([...problems(v, {})].sort()).toEqual(['a', 'b', 'd']);
  });

  it('joins each net by its shortest tree, leaving out ground', () => {
    const v = view([
      part('a', 0, 0, [['1', 0, 0, 'SIG'], ['2', 0, 1, 'GND']]),
      part('b', 3, 0, [['1', 0, 0, 'SIG']]),
      part('c', 10, 0, [['1', 0, 0, 'SIG'], ['2', 0, 1, 'GND']]),
    ]);
    const lines = ratsnest(v, {});
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => l.net === 'SIG')).toBe(true);
    // a joins b (3 mm), then b joins c (7 mm): never a to c.
    expect(lines.map((l) => [l.x1, l.x2])).toEqual([[0, 3], [3, 10]]);
  });

  it('snaps to a quarter millimetre', () => {
    expect(snap(10.13)).toBe(10.25);
    expect(snap(10.1)).toBe(10);
  });

  it('keeps parts inside a shaped board', () => {
    const l: Point[] = [[0, 0], [70, 0], [70, 40], [120, 40], [120, 100], [0, 100]];
    expect(boxInside([10, 10, 30, 30], l)).toBe(true);
    expect(boxInside([80, 10, 100, 30], l)).toBe(false); // the cut-away corner
    expect(boxInside([60, 30, 80, 50], l)).toBe(false); // across the step
    expect(isSimple(l)).toBe(true);
    expect(isSimple([[0, 0], [10, 10], [10, 0], [0, 10]])).toBe(false);
  });
});
