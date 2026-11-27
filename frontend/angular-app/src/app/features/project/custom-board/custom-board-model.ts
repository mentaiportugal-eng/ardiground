import type { MonitoringCode, ProjectSpec } from '../../../core/api';
import { BlockDef, CustomBoard, PartDef } from '../../../core/api';

/** One connectable end: a block's port, or a connector's pin. */
export interface End {
  instance_id: string;
  port: string;
}

/** Connectors a person can place outside blocks. The server accepts only these (kicad/parts.py). */
export const CONNECTORS = [
  ...[2, 3, 4].map((n) => ({
    id: `screw-${n}`,
    label: 'Screw terminal, {count} pins',
    count: n,
    symbol: `Connector:Screw_Terminal_01x0${n}`,
    footprint: `TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-${n}_1x0${n}_P5.00mm_Horizontal`,
  })),
  ...[2, 3, 4, 5, 6].map((n) => ({
    id: `header-${n}`,
    label: 'Pin header, {count} pins',
    count: n,
    symbol: `Connector_Generic:Conn_01x0${n}`,
    footprint: `Connector_PinHeader_2.54mm:PinHeader_1x0${n}_P2.54mm_Vertical`,
  })),
] as const;

export type Values = Record<string, number | boolean | string>;

/** A board with nothing on it yet, at the server's defaults (CustomBoard in project_spec.py). */
export const EMPTY_BOARD: CustomBoard = { ambient_max_c: 60 };

export function sameEnd(a: End, b: End): boolean {
  return a.instance_id === b.instance_id && a.port === b.port;
}

/** A block's settings with defaults filled in. */
export function valuesOf(def: BlockDef, chosen: Values | undefined): Values {
  const values: Values = {};
  for (const p of def.parameters ?? []) values[p.name] = chosen?.[p.name] ?? p.default;
  return values;
}

/** The parts a block puts on the board for these settings, as the server's parts_for does. */
export function partsFor(def: BlockDef, values: Values): PartDef[] {
  return def.parts.filter((part) => Object.entries(part.when ?? {}).every(([k, v]) => values[k] === v));
}

/** A connector's pin numbers, from its symbol name (…_01x04 has pins 1 to 4). */
export function connectorPins(symbol: string): string[] {
  const match = /_01x0?(\d+)$/.exec(symbol);
  return match ? Array.from({ length: Number(match[1]) }, (_, i) => String(i + 1)) : [];
}

/** Pin numbers of library parts, by symbol, as the server lists them. */
export type PinMap = Record<string, { number: string; name: string }[]>;

/** Every end on the board, in block and part order. A part's pins come from its symbol,
 * or for a connector not yet looked up, from its name. */
export function allEnds(board: CustomBoard, defs: Record<string, BlockDef>, pins: PinMap = {}): End[] {
  const ends: End[] = [];
  for (const block of board.blocks ?? []) {
    for (const port of defs[block.block]?.ports ?? []) ends.push({ instance_id: block.instance_id, port: port.name });
  }
  for (const part of board.parts ?? []) {
    const numbers = pins[part.symbol]?.map((p) => p.number) ?? connectorPins(part.symbol);
    for (const pin of numbers) ends.push({ instance_id: part.instance_id, port: pin });
  }
  return ends;
}

export function netOf(board: CustomBoard, end: End): string | null {
  return (board.nets ?? []).find((n) => n.members.some((m) => sameEnd(m, end)))?.name ?? null;
}

export function freeEnds(board: CustomBoard, defs: Record<string, BlockDef>, pins: PinMap = {}): End[] {
  return allEnds(board, defs, pins).filter((end) => netOf(board, end) === null);
}

/** An id not yet used by a block or part: the base, then base2, base3… */
export function uniqueId(board: CustomBoard, base: string): string {
  const taken = new Set([...(board.blocks ?? []), ...(board.parts ?? [])].map((x) => x.instance_id));
  const clean = base.replace(/[^a-zA-Z0-9_-]/g, '').replace(/^[^a-zA-Z]+/, '') || 'part';
  if (!taken.has(clean) && clean !== 'board') return clean;
  let n = 2;
  while (taken.has(`${clean}${n}`)) n++;
  return `${clean}${n}`;
}

/** A spec net joins at least two ends; one left with fewer is removed. */
function tidy(board: CustomBoard): CustomBoard {
  return { ...board, nets: (board.nets ?? []).filter((n) => n.members.length >= 2) };
}

export function addBlock(board: CustomBoard, def: BlockDef): CustomBoard {
  const instance_id = uniqueId(board, def.slug.split('-')[0]);
  const next: CustomBoard = { ...board, blocks: [...(board.blocks ?? []), { instance_id, block: def.slug, parameters: {} }] };
  if (def.mcu && !board.mcu) next.mcu = instance_id;
  return next;
}

/** The next free designator for a prefix: R1, R2… */
export function nextDesignator(board: CustomBoard, prefix: string): string {
  const clean = prefix.replace(/[^A-Za-z]/g, '').toUpperCase() || 'U';
  const taken = new Set([...(board.blocks ?? []), ...(board.parts ?? [])].map((x) => x.instance_id));
  let n = 1;
  while (taken.has(`${clean}${n}`)) n++;
  return `${clean}${n}`;
}

/** Places a part from KiCad's library on the board. */
export function addLibraryPart(
  board: CustomBoard,
  part: { symbol: string; footprint: string; value: string; reference: string },
): CustomBoard {
  const instance_id = nextDesignator(board, part.reference);
  const value = part.value.trim() || part.symbol.split(':')[1];
  return { ...board, parts: [...(board.parts ?? []), { instance_id, symbol: part.symbol, footprint: part.footprint, value }] };
}

export function addConnector(board: CustomBoard, kind: (typeof CONNECTORS)[number]): CustomBoard {
  const instance_id = nextDesignator(board, 'J');
  return { ...board, parts: [...(board.parts ?? []), { instance_id, symbol: kind.symbol, footprint: kind.footprint, value: kind.label.replace('{count}', String(kind.count)) }] };
}

/** Removes a block or connector, and its ends from every net. */
export function removeInstance(board: CustomBoard, id: string): CustomBoard {
  return tidy({
    ...board,
    mcu: board.mcu === id ? null : board.mcu,
    blocks: (board.blocks ?? []).filter((b) => b.instance_id !== id),
    parts: (board.parts ?? []).filter((p) => p.instance_id !== id),
    nets: (board.nets ?? []).map((n) => ({ ...n, members: n.members.filter((m) => m.instance_id !== id) })),
  });
}

export function connect(board: CustomBoard, net: string, end: End): CustomBoard {
  return {
    ...board,
    nets: (board.nets ?? []).map((n) => (n.name === net ? { ...n, members: [...n.members, end] } : n)),
  };
}

export function disconnect(board: CustomBoard, end: End): CustomBoard {
  return tidy({
    ...board,
    nets: (board.nets ?? []).map((n) => ({ ...n, members: n.members.filter((m) => !sameEnd(m, end)) })),
  });
}

export const NET_NAME = /^[A-Za-z0-9_+./~-]{1,40}$/;

/** Why a new net can't be made, or null. */
export function newNetProblem(board: CustomBoard, name: string, a: End | null, b: End | null): string | null {
  if (!NET_NAME.test(name)) return 'Use up to 40 letters, digits and + - _ . / ~ for the net name.';
  if ((board.nets ?? []).some((n) => n.name === name)) return 'There is already a net with that name.';
  if (!a || !b || sameEnd(a, b)) return 'Choose two different ends to connect.';
  return null;
}

export function addNet(board: CustomBoard, name: string, a: End, b: End): CustomBoard {
  return { ...board, nets: [...(board.nets ?? []), { name, members: [a, b] }] };
}

export function renameNet(board: CustomBoard, from: string, to: string): CustomBoard {
  if (!NET_NAME.test(to) || (board.nets ?? []).some((n) => n.name === to)) return board;
  return { ...board, nets: (board.nets ?? []).map((n) => (n.name === from ? { ...n, name: to } : n)) };
}

export function setParameter(board: CustomBoard, id: string, name: string, value: number | boolean | string): CustomBoard {
  return {
    ...board,
    blocks: (board.blocks ?? []).map((b) => (b.instance_id === id ? { ...b, parameters: { ...(b.parameters ?? {}), [name]: value } } : b)),
  };
}

/** The project's code replaced by generated monitoring code, keeping libraries it doesn't name. */
export function withMonitoringCode(spec: ProjectSpec, made: MonitoringCode): ProjectSpec {
  const names = new Set(made.libraries.map((l) => l.name.toLowerCase()));
  return {
    ...spec,
    firmware: {
      ...spec.firmware,
      files: made.files,
      libraries: [...made.libraries, ...(spec.firmware?.libraries ?? []).filter((l) => !names.has(l.name.toLowerCase()))],
    },
  };
}
