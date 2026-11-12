import { describe, expect, it } from 'vitest';
import { ComponentDetail, ProjectSpec } from '../../../core/api';
import {
  anchorOf,
  autoPositions,
  buildSchematicUnits,
  buildUnits,
  buildWires,
  CircuitUnit,
  hasConnection,
  makeConnection,
  placedBox,
  removeUnit,
  roundedPath,
  simulationLinks,
  unitKey,
  wirePath,
} from './circuit-model';

const pin = (name: string, kind: string) => ({ name, kind, function: name, optional: false });
const printPin = (name: string, x: number, y: number, side: string, primary = true) => ({ name, x, y, side, primary });
const details = {
  uno: {
    slug: 'uno',
    name: 'Uno',
    model: 'UNO',
    category: 'board',
    pins: [pin('GND', 'ground'), pin('D2', 'digital'), pin('5V', 'power_5v')],
    footprint: {
      art: 'uno',
      width: 200,
      height: 100,
      pins: [
        printPin('GND', 20, 9, 'top'),
        printPin('D2', 40, 9, 'top'),
        printPin('5V', 60, 91, 'bottom'),
        printPin('GND', 180, 91, 'bottom', false),
      ],
    },
  },
  btn: {
    slug: 'btn',
    name: 'Button',
    model: 'B3F',
    category: 'input',
    pins: [pin('Signal', 'digital'), pin('Common', 'ground')],
    footprint: {
      art: 'button',
      width: 80,
      height: 40,
      pins: [printPin('Signal', 0, 20, 'left'), printPin('Common', 80, 20, 'right')],
    },
  },
} as unknown as Record<string, ComponentDetail>;

const wire = (part: string, unit: number, partPin: string, boardPin: string) => ({
  source: { instance_id: part, unit, pin: partPin },
  target: { instance_id: 'board', unit: 0, pin: boardPin },
});

const spec = (quantity: number): ProjectSpec =>
  ({
    board: { slug: 'uno' },
    components: [{ instance_id: 'b', slug: 'btn', quantity }],
    connections: [wire('b', 0, 'Signal', 'D2'), wire('b', 1, 'Common', 'GND')],
    circuit_layout: { positions: { 'b:1': { x: 5, y: 6 } } },
  }) as unknown as ProjectSpec;

describe('circuit model', () => {
  const button = (): CircuitUnit => buildUnits(spec(1), details)[1];

  it('gives every unit of a component its own footprint', () => {
    const units = buildUnits(spec(3), details);
    expect(units.map((u) => u.key)).toEqual(['board:0', 'b:0', 'b:1', 'b:2']);
    expect(units[2].title).toBe('B3F #2');
    expect(units[0].art).toBe('uno');
  });

  it('places a wire end on the exact pin', () => {
    const anchor = anchorOf(button(), 'Signal', { x: 100, y: 50 });
    expect(anchor).toEqual({ x: 100, y: 70, dx: -1, dy: 0 });
    expect(anchorOf(button(), 'Nope', { x: 0, y: 0 })).toBeNull();
  });

  it('moves pins and their exit direction when a part rotates', () => {
    expect(anchorOf(button(), 'Signal', { x: 0, y: 0, rotation: 90 })).toEqual({ x: 40, y: -20, dx: 0, dy: -1 });
    expect(anchorOf(button(), 'Signal', { x: 0, y: 0, rotation: 180 })).toEqual({ x: 80, y: 20, dx: 1, dy: 0 });
    expect(placedBox(button(), { x: 0, y: 0, rotation: 90 })).toEqual({ x: 20, y: -20, w: 40, h: 80 });
  });

  it('uses the nearest of several header pins on one net', () => {
    const board = buildUnits(spec(1), details)[0];
    expect(anchorOf(board, 'GND', { x: 0, y: 0 }, { x: 500, y: 200 })?.x).toBe(180);
    expect(anchorOf(board, 'GND', { x: 0, y: 0 }, { x: -50, y: -50 })?.x).toBe(20);
  });

  it('routes with rounded corners and ends exactly on both pins', () => {
    const path = wirePath({ x: 0, y: 0, dx: 1, dy: 0 }, { x: 300, y: 80, dx: -1, dy: 0 });
    expect(path.startsWith('M0 0')).toBe(true);
    expect(path.endsWith('L300 80')).toBe(true);
    expect(path).toContain('Q');
    expect(roundedPath([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toBe('M0 0L10 0');
  });

  it('colours ground and power wires by what they carry', () => {
    const units = buildUnits(spec(2), details);
    const wires = buildWires([wire('b', 1, 'Common', 'GND'), wire('b', 0, 'Signal', '5V')], units);
    expect(wires.map((w) => w.color)).toEqual(['#1c1f22', '#d62828']);
    expect(wires.map((w) => w.rail)).toEqual(['GND', 'VCC_5V']);
  });

  it('prefers the colour stored with the connection', () => {
    const units = buildUnits(spec(1), details);
    const [w] = buildWires([{ ...wire('b', 0, 'Signal', 'D2'), wire_color: '#123456', signal: 'X' }], units);
    expect([w.color, w.label]).toEqual(['#123456', 'X']);
  });

  it('keeps only signal pins on the board in the schematic', () => {
    const units = buildUnits(spec(1), details);
    const wires = buildWires([wire('b', 0, 'Signal', 'D2'), wire('b', 0, 'Common', 'GND')], units);
    const schematic = buildSchematicUnits(units, wires);
    expect(schematic[0].pins.map((p) => p.name)).toEqual(['D2']);
    expect(schematic[1].art).toBe('sym');
  });

  it('always stores the part as the source of a wire', () => {
    const made = makeConnection({ key: 'board:0', pin: 'D2' }, { key: unitKey('b', 1), pin: 'Signal' });
    expect(made).toEqual({
      source: { instance_id: 'b', unit: 1, pin: 'Signal' },
      target: { instance_id: 'board', unit: 0, pin: 'D2' },
    });
  });

  it('refuses a wire within one part', () => {
    expect(typeof makeConnection({ key: 'b:0', pin: 'Signal' }, { key: 'b:0', pin: 'Common' })).toBe('string');
  });

  it('spots the same wire drawn in either direction', () => {
    const existing = [wire('b', 0, 'Signal', 'D2')];
    const reversed = { source: existing[0].target, target: existing[0].source };
    expect(hasConnection(existing, reversed)).toBe(true);
  });

  it('removing a unit drops its wires and renumbers the later ones', () => {
    const after = removeUnit(spec(3), 'b', 0);
    expect(after.components?.[0].quantity).toBe(2);
    expect(after.connections).toEqual([wire('b', 0, 'Common', 'GND')]);
    expect(after.circuit_layout?.positions).toEqual({ 'b:0': { x: 5, y: 6 } });
  });

  it('removing the last unit removes the component', () => {
    expect(removeUnit(spec(1), 'b', 0).components).toEqual([]);
  });

  describe('with more than one board', () => {
    const two = {
      board: { slug: 'uno' },
      boards: [{ instance_id: 'board2', slug: 'uno', label: 'Remote' }],
      components: [{ instance_id: 'b', slug: 'btn', quantity: 1 }],
      connections: [
        { source: { instance_id: 'b', unit: 0, pin: 'Signal' }, target: { instance_id: 'board2', unit: 0, pin: 'D2' } },
        { source: { instance_id: 'b', unit: 0, pin: 'Common' }, target: { instance_id: 'board2', unit: 0, pin: 'GND' } },
      ],
    } as unknown as ProjectSpec;

    it('draws every board, named as the person named it', () => {
      const units = buildUnits(two, details);
      expect(units.map((u) => u.key)).toEqual(['board:0', 'board2:0', 'b:0']);
      expect(units[1].isBoard).toBe(true);
      expect(units[1].title).toBe('Remote');
      expect(units[1].catalogueTitle).toBe('Uno');
    });

    it('stacks other boards below the main one', () => {
      const positions = autoPositions(buildUnits(two, details), {});
      expect(positions['board2:0'].x).toBe(positions['board:0'].x);
      expect(positions['board2:0'].y).toBeGreaterThan(positions['board:0'].y + 100);
    });

    it('links a part to the pin of the board it is wired to, not a same-named pin elsewhere', () => {
      const units = buildUnits(two, details);
      const links = simulationLinks(
        units.map((u) => (u.key === 'b:0' ? { ...u, art: 'button' } : u)),
        buildWires(two.connections ?? [], units),
        [
          { signal: 'MAIN_D2', board_pin: 'D2', arduino_pin: '2', board: 'board' },
          { signal: 'BUTTON_SIGNAL', board_pin: 'D2', arduino_pin: 'board2:2', board: 'board2' },
        ],
      );
      expect(links).toEqual([expect.objectContaining({ key: 'b:0', signal: 'BUTTON_SIGNAL', pin: 'board2:2', grounded: true })]);
    });
  });
});
