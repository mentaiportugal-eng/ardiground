import { describe, expect, it } from 'vitest';
import { BoardView, PartView } from '../../../core/api';
import { lookOf, padRows } from './board-3d-look';
import { buildBoard3D, THICKNESS } from './board-3d-scene';

describe('what a footprint looks like in 3D', () => {
  it('knows terminal blocks, relays and sockets', () => {
    expect(lookOf('TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal')).toMatchObject({ kind: 'Terminal block', screws: true });
    expect(lookOf('Relay_THT:Relay_SPDT_Omron-G5LE-1')).toMatchObject({ kind: 'Relay', height: 15.7 });
    expect(lookOf('Connector_PinSocket_2.54mm:PinSocket_1x04_P2.54mm_Vertical')).toMatchObject({ kind: 'Socket', rows: true });
    expect(lookOf('Ardiground:ESP32-DevKitC-V4_Socket')).toMatchObject({ module: true, rows: true });
  });

  it('reads heights from the footprint name, and sizes from its family', () => {
    expect(lookOf('Inductor_SMD:L_12x12mm_H8mm').height).toBe(8);
    expect(lookOf('Resistor_SMD:R_0603_1608Metric').height).toBeLessThan(1);
    expect(lookOf('Capacitor_SMD:C_1210_3225Metric').height).toBeGreaterThan(lookOf('Capacitor_SMD:C_0603_1608Metric').height);
    expect(lookOf('Package_SO:SOIC-28W_7.5x17.9mm_P1.27mm').height).toBe(2.65);
    expect(lookOf('Package_TO_SOT_SMD:SOT-23').kind).toBe('Transistor');
  });

  it('falls back on the reference letters when the footprint is not known', () => {
    expect(lookOf(undefined, 'K3').kind).toBe('Relay');
    expect(lookOf('', 'R12').kind).toBe('Resistor');
    expect(lookOf(undefined, 'X1').kind).toBe('Part');
  });
});

describe('the rows of a socket', () => {
  it('makes one body for pads at one pitch and another for a row 25 mm away', () => {
    const row = (y: number) => [0, 1, 2, 3].map((n) => ({ x: n * 2.54, y }));
    expect(padRows(row(0))).toHaveLength(1);
    const two = padRows([...row(0), ...row(25)]);
    expect(two).toHaveLength(2);
    expect(two[0].width).toBeCloseTo(3 * 2.54 + 2.6, 5);
  });
});

function part(overrides: Partial<PartView>): PartView {
  return {
    key: 'k', ref: 'J1', value: 'In', group: 'g', group_label: 'Power in', x: 10, y: 5, rotation: 0, chosen: false,
    footprint: 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2_1x02_P5.00mm_Horizontal',
    box: [-3, -4, 8, 4], pads: [{ number: '1', shape: 'circle', x: 0, y: 0, width: 2, height: 2, angle: 0, drill: 1.2 }, { number: '2', shape: 'circle', x: 5, y: 0, width: 2, height: 2, angle: 0, drill: 1.2 }],
    silk: [{ kind: 'rect', points: [[-3, -4], [8, 4]], width: 0.12 }],
    ...overrides,
  } as PartView;
}

const BOARD: BoardView = {
  width: 40, height: 20, corner_radius: 1, shape: 'rectangle',
  outline: [[0, 0], [40, 0], [40, 20], [0, 20]], holes: [{ x: 3, y: 3, diameter: 3.2 }],
  parts: [part({}), part({ key: 'k2', ref: 'R1', footprint: 'Resistor_SMD:R_0603_1608Metric', x: 20, y: 10, rotation: 90, box: [-1, -0.5, 1, 0.5], pads: [], silk: [] })],
  power_nets: [], ground_nets: [],
} as BoardView;

describe('the 3D board', () => {
  it('is centred, with a body for every part and the board its thickness', () => {
    const board = buildBoard3D(BOARD, null);
    expect(board.root.position.x).toBe(-20);
    expect(board.root.position.z).toBe(-10);
    expect(board.bodies.length).toBeGreaterThanOrEqual(2);
    expect(new Set([...board.partOf.values()].map((p) => p.ref))).toEqual(new Set(['J1', 'R1']));
    expect(THICKNESS).toBe(1.6);
  });

  it('stands a part where the board says, turned the way it says', () => {
    const board = buildBoard3D(BOARD, null);
    const resistor = [...board.partOf.entries()].find(([, p]) => p.ref === 'R1')![0];
    const group = resistor.parent!;
    expect(group.position.x).toBeCloseTo(20);
    expect(group.position.z).toBeCloseTo(10);
    expect(group.position.y).toBeCloseTo(THICKNESS);
    expect(group.rotation.y).toBeCloseTo(Math.PI / 2);
  });

  it('draws the tracks only when the board is routed', () => {
    const plain = buildBoard3D(BOARD, null);
    const routed = buildBoard3D(BOARD, {
      key: 'x', unrouted: 0, errors: [], warnings: [], ok: true,
      tracks: [{ layer: 'F.Cu', width: 0.25, x1: 0, y1: 0, x2: 10, y2: 0, net: 'A' }],
      vias: [{ x: 5, y: 5, size: 0.8, drill: 0.4, net: 'A' }],
      zones: [{ layer: 'B.Cu', net: 'GND', points: [[0, 0], [40, 0], [40, 20]] }],
    } as never);
    expect(routed.layers.copper.children.length).toBeGreaterThan(plain.layers.copper.children.length);
    expect(plain.layers.plane.children).toHaveLength(0);
    expect(routed.layers.plane.children).toHaveLength(1);
  });
});
