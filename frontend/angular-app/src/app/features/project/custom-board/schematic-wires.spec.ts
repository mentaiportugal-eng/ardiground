import { describe, expect, it } from 'vitest';
import { SchematicView } from '../../../core/api';
import { arcPath, drawNets } from './schematic-wires';

function sym(key: string, group: string, x: number, y: number, pins: [string, number, number, string | null][]) {
  return {
    key, ref: key, value: '', group, group_label: group, unit: 1, units: 1, x, y, chosen: false, box: [-2, -2, 2, 2], graphics: [],
    pins: pins.map(([number, px, py, net]) => ({ number, name: '', x: px, y: py, body_x: px, body_y: py * 0.5, net })),
  };
}

function view(symbols: ReturnType<typeof sym>[], named: string[] = []): SchematicView {
  return { symbols, named_nets: named, ground_nets: ['GND'], power_nets: [] } as unknown as SchematicView;
}

describe('schematic wires', () => {
  it('wires a net inside a block with right angles and names it', () => {
    const v = view([sym('a', 'g', 0, 0, [['1', 0, 5, 'N1']]), sym('b', 'g', 10, 20, [['1', 0, -5, 'N1']])], ['N1']);
    const d = drawNets(v, {});
    expect(d.wires.map((w) => [w.a, w.b])).toEqual([
      [[0, 5], [10, 5]],
      [[10, 5], [10, 15]],
    ]);
    expect(d.names).toEqual([{ net: 'N1', at: [5, 5] }]);
    expect(d.flags).toEqual([]);
  });

  it('puts a junction dot where a pin meets two wires', () => {
    const v = view([
      sym('a', 'g', 0, 0, [['1', 0, 0, 'N']]),
      sym('b', 'g', 10, 0, [['1', 0, 0, 'N']]),
      sym('c', 'g', 20, 0, [['1', 0, 0, 'N']]),
    ]);
    expect(drawNets(v, {}).dots).toEqual([[10, 0]]);
  });

  it('labels a net that runs between blocks far apart, and draws ground as symbols', () => {
    const v = view([
      sym('a', 'power', 0, 0, [['1', 0, 0, 'SIG'], ['2', 0, 5, 'GND']]),
      sym('b', 'mcu', 200, 0, [['1', 0, 0, 'SIG'], ['2', 0, 5, 'GND']]),
    ]);
    const d = drawNets(v, {});
    expect(d.wires).toEqual([]);
    expect(d.flags.map((f) => f.net)).toEqual(['SIG', 'SIG']);
    expect(d.grounds).toHaveLength(2);
  });

  it('draws a named supply rail as a power symbol at each pin', () => {
    const v = { ...view([sym('a', 'g', 0, 0, [['1', 0, -5, '+5V']]), sym('b', 'g', 10, 0, [['1', 0, -5, '+5V']])], ['+5V']), power_nets: ['+5V'] } as SchematicView;
    const d = drawNets(v, {});
    expect(d.wires).toEqual([]);
    expect(d.rails.map((r) => r.at)).toEqual([[0, -5], [10, -5]]);
  });

  it('follows symbols moved by the person', () => {
    const v = view([sym('a', 'g', 0, 0, [['1', 0, 0, 'N']]), sym('b', 'g', 10, 0, [['1', 0, 0, 'N']])]);
    expect(drawNets(v, { b: { x: 30, y: 0 } }).wires[0].b).toEqual([30, 0]);
  });

  it('draws an arc through its middle point', () => {
    expect(arcPath([0, 0], [1, 1], [2, 0])).toMatch(/^M 0 0 A 1 1 0 0 [01] 2 0$/);
  });
});
