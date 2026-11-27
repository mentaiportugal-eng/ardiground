import { ComponentDetail, Connection, ProjectSpec } from '../../../core/api';

export const BOARD_ID = 'board';

export interface Pos {
  x: number;
  y: number;
}

export interface Placement extends Pos {
  rotation?: number;
}

export type PinSide = 'top' | 'bottom' | 'left' | 'right';

/** A pin at its position on the unrotated part, in canvas units. */
export interface UnitPin {
  name: string;
  kind: string | null;
  fn: string;
  x: number;
  y: number;
  side: PinSide;
  primary: boolean;
}

/** One physical thing on the canvas: the board, or a single unit of a component. */
export interface CircuitUnit {
  key: string;
  instanceId: string;
  unit: number;
  slug: string;
  title: string;
  /** The catalogue part, when the person has named it: shown on hover so it's never lost. */
  catalogueTitle?: string;
  isBoard: boolean;
  category: string;
  art: string;
  width: number;
  height: number;
  pins: UnitPin[];
}

export interface PinEnd {
  key: string;
  pin: string;
}

export type Rail = 'GND' | 'VCC_3V3' | 'VCC_5V';

export interface CircuitWire {
  index: number;
  from: PinEnd;
  to: PinEnd;
  color: string;
  label: string;
  rail: Rail | null;
}

/** A point on the canvas and the direction a wire leaves it. */
export interface Anchor extends Pos {
  dx: number;
  dy: number;
}

/** The colours a person can give a wire, like the jumper wires on a bench. */
export const WIRE_COLORS: { name: string; hex: string }[] = [
  { name: 'Black', hex: '#1c1f22' },
  { name: 'Red', hex: '#d62828' },
  { name: 'Orange', hex: '#f77f00' },
  { name: 'Yellow', hex: '#fcbf49' },
  { name: 'Green', hex: '#22c55e' },
  { name: 'Blue', hex: '#38bdf8' },
  { name: 'Violet', hex: '#a78bfa' },
  { name: 'Brown', hex: '#8b5a2b' },
  { name: 'White', hex: '#f1f5f9' },
];

const SIGNAL_COLORS = ['#f77f00', '#22c55e', '#38bdf8'];
const COLOR_POWER = '#d62828';
const COLOR_GROUND = '#1c1f22';
const CORNER = 8;
const CHANNEL = 190;
const STEP_DIRECTION: Record<PinSide, [number, number]> = {
  top: [0, -1],
  bottom: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

export const unitKey = (instanceId: string, unit: number) => `${instanceId}:${unit}`;

/** Some catalogue models are bare numbers, which mean nothing on a diagram. */
export function shortTitle(detail: ComponentDetail): string {
  if (detail.model && /[a-z]/i.test(detail.model)) return detail.model;
  return detail.name.length > 22 ? `${detail.name.slice(0, 21)}…` : detail.name;
}

function pinsOf(detail: ComponentDetail): UnitPin[] {
  const facts = new Map(detail.pins.map((p) => [p.name, p]));
  return detail.footprint.pins.map((p) => ({
    name: p.name,
    x: p.x,
    y: p.y,
    side: p.side,
    primary: p.primary ?? true,
    kind: facts.get(p.name)?.kind ?? null,
    fn: facts.get(p.name)?.function ?? '',
  }));
}

function boardUnit(instanceId: string, board: ComponentDetail, label?: string | null): CircuitUnit {
  return {
    key: unitKey(instanceId, 0),
    instanceId,
    unit: 0,
    slug: board.slug,
    title: label || shortTitle(board),
    catalogueTitle: label ? board.name : undefined,
    isBoard: true,
    category: 'board',
    art: board.footprint.art,
    width: board.footprint.width,
    height: board.footprint.height,
    pins: pinsOf(board),
  };
}

export function buildUnits(spec: ProjectSpec, details: Record<string, ComponentDetail>): CircuitUnit[] {
  const units: CircuitUnit[] = [];
  const board = spec.board ? details[spec.board.slug] : undefined;
  if (spec.board && board) units.push(boardUnit(BOARD_ID, board));
  // Every other board, each with its own code, drawn like the main one.
  for (const extra of spec.boards ?? []) {
    const detail = details[extra.slug];
    if (detail) units.push(boardUnit(extra.instance_id, detail, extra.label));
  }
  for (const component of spec.components ?? []) {
    const detail = details[component.slug];
    if (!detail) continue;
    const quantity = component.quantity ?? 1;
    for (let unit = 0; unit < quantity; unit++) {
      // The person's own name, when given, captions the part; the catalogue name stays in the tooltip.
      const base = component.label || shortTitle(detail);
      units.push({
        key: unitKey(component.instance_id, unit),
        instanceId: component.instance_id,
        unit,
        slug: component.slug,
        title: quantity > 1 ? `${base} #${unit + 1}` : base,
        catalogueTitle: component.label ? detail.name : undefined,
        isBoard: false,
        category: detail.category,
        art: detail.footprint.art,
        width: detail.footprint.width,
        height: detail.footprint.height,
        pins: pinsOf(detail),
      });
    }
  }
  return units;
}

/** Keeps saved places; anything new goes in the column beside the board, below what is there. */
export function autoPositions(units: CircuitUnit[], saved: Record<string, Placement>): Record<string, Placement> {
  const board = units.find((u) => u.isBoard);
  const positions: Record<string, Placement> = {};
  if (board) positions[board.key] = saved[board.key] ?? { x: 60, y: 80 };
  // Other boards stack below the main one, in the same column.
  let boardY = (positions[board?.key ?? '']?.y ?? 80) + (board?.height ?? 0) + 120;
  for (const other of units) {
    if (!other.isBoard || other === board) continue;
    positions[other.key] = saved[other.key] ?? { x: positions[board!.key].x, y: boardY };
    boardY = Math.max(boardY, positions[other.key].y + other.height + 120);
  }
  const column = (positions[board?.key ?? '']?.x ?? 60) + (board?.width ?? 150) + CHANNEL;
  let nextY = 80;
  for (const unit of units) {
    const place = saved[unit.key];
    if (place) {
      positions[unit.key] = place;
      nextY = Math.max(nextY, place.y + unit.height + 100);
    }
  }
  for (const unit of units) {
    if (!positions[unit.key]) {
      positions[unit.key] = { x: column, y: nextY };
      nextY += unit.height + 100;
    }
  }
  return positions;
}

function rotatePoint(x: number, y: number, unit: CircuitUnit, rotation: number): Pos {
  const cx = unit.width / 2;
  const cy = unit.height / 2;
  const dx = x - cx;
  const dy = y - cy;
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { x: cx - dy, y: cy + dx };
    case 180:
      return { x: cx - dx, y: cy - dy };
    case 270:
      return { x: cx + dy, y: cy - dx };
    default:
      return { x, y };
  }
}

function direction(side: PinSide, rotation: number): [number, number] {
  const [dx, dy] = STEP_DIRECTION[side];
  const normal = (n: number) => (n === 0 ? 0 : n);
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return [normal(-dy), normal(dx)];
    case 180:
      return [normal(-dx), normal(-dy)];
    case 270:
      return [normal(dy), normal(-dx)];
    default:
      return [dx, dy];
  }
}

function anchorFor(unit: CircuitUnit, pin: UnitPin, place: Placement): Anchor {
  const rotation = place.rotation ?? 0;
  const point = rotatePoint(pin.x, pin.y, unit, rotation);
  const [dx, dy] = direction(pin.side, rotation);
  return { x: place.x + point.x, y: place.y + point.y, dx, dy };
}

/** A net can reach several header pins, such as GND; a wire uses the one nearest its other end. */
export function anchorOf(unit: CircuitUnit, pin: string, place: Placement, toward?: Pos): Anchor | null {
  const options = unit.pins.filter((p) => p.name === pin).map((p) => anchorFor(unit, p, place));
  if (!options.length) return null;
  if (!toward) return options[0];
  const distance = (a: Anchor) => Math.abs(a.x - toward.x) + Math.abs(a.y - toward.y);
  return options.reduce((best, a) => (distance(a) < distance(best) ? a : best));
}

export function primaryAnchors(unit: CircuitUnit, place: Placement): { pin: UnitPin; anchor: Anchor }[] {
  return unit.pins.filter((p) => p.primary).map((pin) => ({ pin, anchor: anchorFor(unit, pin, place) }));
}

export function unitCenter(unit: CircuitUnit, place: Placement): Pos {
  return { x: place.x + unit.width / 2, y: place.y + unit.height / 2 };
}

/** The unit's bounding box on the canvas after rotation. */
export function placedBox(unit: CircuitUnit, place: Placement): { x: number; y: number; w: number; h: number } {
  const turned = ((place.rotation ?? 0) % 180) !== 0;
  const w = turned ? unit.height : unit.width;
  const h = turned ? unit.width : unit.height;
  const center = unitCenter(unit, place);
  return { x: center.x - w / 2, y: center.y - h / 2, w, h };
}

/** Turns a corner-to-corner route into an SVG path with rounded bends. */
export function roundedPath(points: Pos[]): string {
  const clean = points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
  let path = `M${clean[0].x} ${clean[0].y}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const before = clean[i - 1];
    const corner = clean[i];
    const after = clean[i + 1];
    const inLength = Math.hypot(corner.x - before.x, corner.y - before.y);
    const outLength = Math.hypot(after.x - corner.x, after.y - corner.y);
    const radius = Math.min(CORNER, inLength / 2, outLength / 2);
    const startX = corner.x + ((before.x - corner.x) / inLength) * radius;
    const startY = corner.y + ((before.y - corner.y) / inLength) * radius;
    const endX = corner.x + ((after.x - corner.x) / outLength) * radius;
    const endY = corner.y + ((after.y - corner.y) / outLength) * radius;
    path += `L${startX} ${startY}Q${corner.x} ${corner.y} ${endX} ${endY}`;
  }
  const last = clean[clean.length - 1];
  return `${path}L${last.x} ${last.y}`;
}

/**
 * An orthogonal route. `lane` spreads parallel wires so each stays visible. `clearTop` is the
 * top of the board: runs that would otherwise cross it pass above instead.
 */
export function wirePath(a: Anchor, b: Anchor, lane = 0, clearTop?: number): string {
  const gap = 16 + (lane % 9) * 5;
  const offset = ((lane % 9) - 4) * 6;
  const out = { x: a.x + a.dx * gap, y: a.y + a.dy * gap };
  const into = { x: b.x + b.dx * gap, y: b.y + b.dy * gap };
  const above = clearTop === undefined ? null : clearTop - gap;
  const route: Pos[] = [a, out];
  if (a.dx !== 0 && b.dx !== 0) {
    if (a.dx === b.dx && above !== null) {
      route.push({ x: out.x, y: above }, { x: into.x, y: above });
    } else {
      const x = (out.x + into.x) / 2 + offset;
      route.push({ x, y: out.y }, { x, y: into.y });
    }
  } else if (a.dy !== 0 && b.dy !== 0) {
    const y = (out.y + into.y) / 2 + offset;
    route.push({ x: out.x, y }, { x: into.x, y });
  } else if (a.dx !== 0) {
    // Turn in the free channel beside the source, so the run reaches the far pin from outside.
    route.push({ x: out.x, y: into.y });
  } else {
    const y = above !== null && a.dy < 0 ? Math.min(out.y, above) : out.y;
    route.push({ x: out.x, y }, { x: into.x, y });
  }
  route.push(into, b);
  return roundedPath(route);
}

export function railPath(a: Anchor, railY: number, lane = 0): string {
  const gap = 12 + (lane % 7) * 5;
  const out = { x: a.x + a.dx * gap, y: a.y + a.dy * gap };
  return roundedPath([a, out, { x: out.x, y: railY }]);
}

const RAIL_OF_KIND: Record<string, Rail> = { ground: 'GND', power_3v3: 'VCC_3V3', power_5v: 'VCC_5V' };

export function buildWires(connections: Connection[], units: CircuitUnit[]): CircuitWire[] {
  const kindOf = (key: string, pin: string) =>
    units.find((u) => u.key === key)?.pins.find((p) => p.name === pin)?.kind ?? null;
  let signal = 0;
  return connections.map((connection, index) => {
    const from = { key: unitKey(connection.source.instance_id, connection.source.unit ?? 0), pin: connection.source.pin };
    const to = { key: unitKey(connection.target.instance_id, connection.target.unit ?? 0), pin: connection.target.pin };
    const kinds = [kindOf(from.key, from.pin), kindOf(to.key, to.pin)];
    const boardEnd = from.key.startsWith(`${BOARD_ID}:`) ? from : to;
    const rail = RAIL_OF_KIND[kindOf(boardEnd.key, boardEnd.pin) ?? ''] ?? null;
    let color: string;
    if (connection.wire_color) color = connection.wire_color;
    else if (kinds.includes('ground')) color = COLOR_GROUND;
    else if (kinds.some((k) => k?.startsWith('power'))) color = COLOR_POWER;
    else color = SIGNAL_COLORS[signal++ % SIGNAL_COLORS.length];
    return { index, from, to, color, rail, label: connection.signal ?? `${from.pin} to ${to.pin}` };
  });
}

/**
 * The same parts and wires as the physical view, reduced to what a schematic shows: supply
 * connections become symbols, so the board keeps only its signal pins.
 */
export function buildSchematicUnits(units: CircuitUnit[], wires: CircuitWire[]): CircuitUnit[] {
  const used = new Set(wires.flatMap((w) => [`${w.from.key}/${w.from.pin}`, `${w.to.key}/${w.to.pin}`]));
  const boards = new Set(units.filter((u) => u.isBoard).map((u) => u.key));
  // A supply wire hides the board's end (any board's), which becomes a rail symbol.
  const railPins = new Set(
    wires
      .filter((w) => w.rail)
      .flatMap((w) => [w.from, w.to].filter((end) => boards.has(end.key)).map((end) => `${end.key}/${end.pin}`)),
  );
  return units.map((unit) => {
    const names = [...new Set(unit.pins.map((p) => p.name))].filter(
      (name) => used.has(`${unit.key}/${name}`) && !railPins.has(`${unit.key}/${name}`),
    );
    const source = (name: string) => unit.pins.find((p) => p.name === name)!;
    const pins: UnitPin[] = names.map((name, i) => ({
      ...source(name),
      primary: true,
      x: unit.isBoard ? 170 : 0,
      y: 52 + i * 18,
      side: unit.isBoard ? 'right' : 'left',
    }));
    const symbolRoom = unit.category === 'input' || unit.category === 'actuator' ? 36 : 0;
    return {
      ...unit,
      art: 'sym',
      width: unit.isBoard ? 170 : 150,
      height: 52 + Math.max(pins.length, 1) * 18 + symbolRoom,
      pins,
    };
  });
}

export function schematicPositions(units: CircuitUnit[]): Record<string, Placement> {
  const positions: Record<string, Placement> = {};
  let y = 40;
  // Boards go down the left column, the main one first; parts down the right.
  let boardY = 40;
  for (const unit of units) {
    if (unit.isBoard) {
      positions[unit.key] = { x: 40, y: boardY };
      boardY += unit.height + 40;
    } else {
      positions[unit.key] = { x: 470, y };
      y += unit.height + 34;
    }
  }
  return positions;
}

/** Builds a part-to-board connection, or says why those two pins can't be joined. */
export function makeConnection(a: PinEnd, b: PinEnd): Connection | string {
  const split = (end: PinEnd) => {
    const [instance_id, unit] = end.key.split(':');
    return { instance_id, unit: Number(unit), pin: end.pin };
  };
  const first = split(a);
  const second = split(b);
  if (a.key === b.key) return 'A wire needs two different parts.';
  if (first.instance_id === BOARD_ID) return { source: second, target: first };
  return { source: first, target: second };
}

export function hasConnection(connections: Connection[], candidate: Connection): boolean {
  const id = (c: Connection) =>
    [c.source, c.target]
      .map((e) => `${e.instance_id}:${e.unit ?? 0}:${e.pin}`)
      .sort()
      .join('|');
  return connections.some((c) => id(c) === id(candidate));
}

/** Removes one physical unit and renumbers later units, so their wires stay on the right part. */
export function removeUnit(spec: ProjectSpec, instanceId: string, unit: number): ProjectSpec {
  const component = (spec.components ?? []).find((c) => c.instance_id === instanceId);
  if (!component) return spec;
  const quantity = component.quantity ?? 1;
  const shift = (u: number | undefined) => ((u ?? 0) > unit ? (u ?? 0) - 1 : (u ?? 0));
  const onUnit = (c: Connection) =>
    [c.source, c.target].some((e) => e.instance_id === instanceId && (e.unit ?? 0) === unit);
  const moveEnd = (end: Connection['source']) =>
    end.instance_id === instanceId ? { ...end, unit: shift(end.unit) } : end;
  const positions: NonNullable<NonNullable<ProjectSpec['circuit_layout']>['positions']> = {};
  for (const [key, value] of Object.entries(spec.circuit_layout?.positions ?? {})) {
    const [id, u] = key.split(':');
    if (id !== instanceId) positions[key] = value;
    else if (Number(u) !== unit) positions[unitKey(id, shift(Number(u)))] = value;
  }
  return {
    ...spec,
    components:
      quantity <= 1
        ? (spec.components ?? []).filter((c) => c.instance_id !== instanceId)
        : (spec.components ?? []).map((c) => (c.instance_id === instanceId ? { ...c, quantity: quantity - 1 } : c)),
    connections: (spec.connections ?? [])
      .filter((c) => !onUnit(c))
      .map((c) => ({ ...c, source: moveEnd(c.source), target: moveEnd(c.target) })),
    circuit_layout: { show_breadboard: false, ...spec.circuit_layout, positions },
  };
}

/** A rectangle with slightly uneven edges. Seeded, so it doesn't change between frames. */
export function sketchRect(width: number, height: number, seed: string): string {
  let state = [...seed].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) | 0, 7);
  const wobble = () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return (state / 0x7fffffff - 0.5) * 2.6;
  };
  const r = 7;
  const p = () => wobble().toFixed(1);
  return (
    `M${r} ${p()}Q${width / 2} ${p()} ${width - r} ${p()}Q${width} 0 ${width + +p() / 2} ${r}` +
    `Q${width + +p()} ${height / 2} ${width} ${height - r}Q${width} ${height} ${width - r} ${height + +p() / 2}` +
    `Q${width / 2} ${height + +p()} ${r} ${height}Q0 ${height} ${+p() / 2} ${height - r}Q${p()} ${height / 2} 0 ${r}Q0 0 ${r} ${p()}Z`
  );
}

export interface SimAssignment {
  signal: string;
  board_pin: string;
  arduino_pin: string | null;
  /** Which board the pin is on. The main board when absent. */
  board?: string;
}

/** How a part on the canvas connects to a pin the simulator can report on. */
export interface SimLink {
  key: string;
  art: string;
  signal: string;
  pin: string;
  grounded: boolean;
  /** The resistor in series between the board pin and the part, when there is one. */
  resistor?: { instanceId: string; slug: string };
}

export function simulationLinks(units: CircuitUnit[], wires: CircuitWire[], assignments: SimAssignment[]): SimLink[] {
  return units.flatMap((unit) => {
    if (unit.isBoard || !['led', 'buzzer', 'button', 'tm1637'].includes(unit.art)) return [];
    const touching = wires.filter((w) => w.from.key === unit.key || w.to.key === unit.key);
    const signalWire = touching.find((w) => {
      if (w.rail) return false;
      const own = w.from.key === unit.key ? w.from : w.to;
      return unit.art !== 'led' || own.pin === 'Anode';
    });
    if (!signalWire) return [];
    let boardEnd = signalWire.from.key === unit.key ? signalWire.to : signalWire.from;
    // A resistor in series: the signal reaches the board through the resistor's other terminal.
    const through = units.find((u) => u.key === boardEnd.key && !u.isBoard && u.art === 'resistor');
    if (through) {
      const own = boardEnd;
      const onward = wires.find((w) => w !== signalWire && !w.rail && [w.from, w.to].some((e) => e.key === own.key && e.pin !== own.pin));
      if (!onward) return [];
      boardEnd = onward.from.key === own.key ? onward.to : onward.from;
    }
    // The same pin name can be on more than one board, so the board must match too.
    const boardId = boardEnd.key.slice(0, boardEnd.key.lastIndexOf(':'));
    const assignment = assignments.find(
      (a) => a.board_pin === boardEnd.pin && (a.board ?? BOARD_ID) === boardId && a.arduino_pin !== null,
    );
    if (!assignment) return [];
    return [
      {
        key: unit.key,
        art: unit.art,
        signal: assignment.signal,
        pin: assignment.arduino_pin!,
        grounded: touching.some((w) => w.rail === 'GND'),
        ...(through ? { resistor: { instanceId: through.instanceId, slug: through.slug } } : {}),
      },
    ];
  });
}
