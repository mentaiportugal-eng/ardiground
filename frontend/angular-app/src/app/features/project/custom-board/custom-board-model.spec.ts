import { describe, expect, it } from 'vitest';
import { BlockDef, CustomBoard } from '../../../core/api';
import {
  addBlock,
  addConnector,
  addLibraryPart,
  addNet,
  allEnds,
  nextDesignator,
  connectorPins,
  CONNECTORS,
  disconnect,
  freeEnds,
  newNetProblem,
  partsFor,
  removeInstance,
  renameNet,
  uniqueId,
} from './custom-board-model';

const port = (name: string, kind = 'digital_io') => ({ name, kind, net: name, description: '' });
const MCU = {
  slug: 'mcu-test',
  name: 'Test MCU',
  summary: '',
  category: 'mcu',
  sources: [],
  parameters: [],
  parts: [],
  ports: [port('VCC', 'power_in'), port('GND', 'ground'), port('PB0')],
  mcu: { fqbn: 'x:y:z', clock_hz: 1, arduino_pins: { PB0: '8' }, cite: { source: 's', where: 'w' } },
} as unknown as BlockDef;
const BUCK = {
  ...MCU,
  slug: 'buck-test',
  category: 'power',
  mcu: null,
  parameters: [{ name: 'output_v', label: 'Output', default: 5, options: [] }],
  parts: [
    { ref: 'R2', value: '24.9k', when: { output_v: 5 } },
    { ref: 'R2', value: '43.2k', when: { output_v: 3.3 } },
    { ref: 'C1', value: '22µF', when: {} },
  ],
  ports: [port('VIN', 'power_in'), port('VOUT', 'power_out'), port('GND', 'ground')],
} as unknown as BlockDef;
const DEFS = { 'mcu-test': MCU, 'buck-test': BUCK };

function empty(): CustomBoard {
  return { blocks: [], parts: [], nets: [], mcu: null } as unknown as CustomBoard;
}

describe('custom board editing', () => {
  it('names new blocks uniquely and makes the first microcontroller run the code', () => {
    let board = addBlock(empty(), MCU);
    board = addBlock(board, MCU);
    expect(board.blocks!.map((b) => b.instance_id)).toEqual(['mcu', 'mcu2']);
    expect(board.mcu).toBe('mcu');
    expect(uniqueId(board, 'board')).toBe('board2');
  });

  it('picks the parts a setting selects', () => {
    expect(partsFor(BUCK, { output_v: 3.3 }).map((p) => p.value)).toEqual(['43.2k', '22µF']);
  });

  it('reads connector pins from the symbol name', () => {
    expect(connectorPins(CONNECTORS[0].symbol)).toEqual(['1', '2']);
    expect(connectorPins('Connector_Generic:Conn_01x06')).toHaveLength(6);
  });

  it('keeps every net at two ends or more', () => {
    let board = addConnector(addBlock(empty(), MCU), CONNECTORS[0]);
    board = addNet(board, 'LED', { instance_id: 'mcu', port: 'PB0' }, { instance_id: 'J1', port: '1' });
    expect(freeEnds(board, DEFS).some((e) => e.port === 'PB0')).toBe(false);
    expect(disconnect(board, { instance_id: 'J1', port: '1' }).nets).toEqual([]);
    expect(removeInstance(board, 'mcu').nets).toEqual([]);
    expect(removeInstance(board, 'mcu').mcu).toBeNull();
  });

  it('refuses bad net names and duplicate names', () => {
    let board = addConnector(addBlock(empty(), MCU), CONNECTORS[0]);
    const a = { instance_id: 'mcu', port: 'PB0' };
    const b = { instance_id: 'J1', port: '1' };
    expect(newNetProblem(board, 'has space', a, b)).toContain('net name');
    expect(newNetProblem(board, 'LED', a, a)).toContain('two different');
    board = addNet(board, 'LED', a, b);
    expect(newNetProblem(board, 'LED', a, b)).toContain('already');
    expect(renameNet(board, 'LED', 'bad name').nets![0].name).toBe('LED');
    expect(renameNet(board, 'LED', 'STATUS').nets![0].name).toBe('STATUS');
  });

  it('numbers library parts by their reference prefix and lists their pins', () => {
    let board = addLibraryPart(empty(), { symbol: 'Device:R', footprint: 'Resistor_SMD:R_0603_1608Metric', value: '10k', reference: 'R' });
    board = addLibraryPart(board, { symbol: 'Device:R', footprint: 'Resistor_SMD:R_0603_1608Metric', value: '', reference: 'R' });
    expect(board.parts!.map((p) => [p.instance_id, p.value])).toEqual([
      ['R1', '10k'],
      ['R2', 'R'],
    ]);
    expect(nextDesignator(board, 'R')).toBe('R3');
    const pins = { 'Device:R': [{ number: '1', name: '~' }, { number: '2', name: '~' }] };
    expect(allEnds(board, DEFS, pins).map((e) => `${e.instance_id}.${e.port}`)).toEqual(['R1.1', 'R1.2', 'R2.1', 'R2.2']);
  });
});
