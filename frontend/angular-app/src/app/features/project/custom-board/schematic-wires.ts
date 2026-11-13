import { SchematicView } from '../../../core/api';

/** How each net is drawn on the schematic, from the symbols' places. Millimetres, y down. */

export type Pt = [number, number];
export interface Segment {
  net: string;
  a: Pt;
  b: Pt;
}
export interface NetFlag {
  net: string;
  at: Pt;
  /** Which way the pin points out of its symbol: the flag continues that way. */
  dir: Pt;
}
export interface Drawing {
  wires: Segment[];
  dots: Pt[];
  flags: NetFlag[];
  grounds: NetFlag[];
  /** Supply rails named in the design (+5V): a power symbol at each pin, as on a textbook schematic. */
  rails: NetFlag[];
  names: { net: string; at: Pt }[];
}
export interface Place {
  x: number;
  y: number;
}

/** Nets inside one block, or this small and close together, are drawn as wires; others as
 * labels at each pin, which keeps a large schematic readable. */
const WIRE_MAX_PINS = 6;
const WIRE_MAX_SPAN = 60;

const key = (p: Pt) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;

export function drawNets(view: SchematicView, places: Record<string, Place>): Drawing {
  const ground = new Set(view.ground_nets);
  const named = new Set(view.named_nets);
  const rail = new Set(view.power_nets.filter((n) => named.has(n) && !ground.has(n)));
  const byNet = new Map<string, { at: Pt; dir: Pt; group: string }[]>();
  for (const s of view.symbols) {
    const place = places[s.key] ?? s;
    for (const pin of s.pins) {
      if (!pin.net) continue;
      const at: Pt = [place.x + pin.x, place.y + pin.y];
      const len = Math.hypot(pin.x - pin.body_x, pin.y - pin.body_y) || 1;
      const dir: Pt = [(pin.x - pin.body_x) / len, (pin.y - pin.body_y) / len];
      byNet.set(pin.net, [...(byNet.get(pin.net) ?? []), { at, dir, group: s.group }]);
    }
  }
  const out: Drawing = { wires: [], dots: [], flags: [], grounds: [], rails: [], names: [] };
  const ends = new Map<string, number>();
  for (const [net, pins] of byNet) {
    if (ground.has(net)) {
      for (const p of pins) out.grounds.push({ net, at: p.at, dir: p.dir });
      continue;
    }
    if (rail.has(net)) {
      for (const p of pins) out.rails.push({ net, at: p.at, dir: p.dir });
      continue;
    }
    const xs = pins.map((p) => p.at[0]);
    const ys = pins.map((p) => p.at[1]);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const oneGroup = new Set(pins.map((p) => p.group)).size === 1;
    if (pins.length < 2 || pins.length > WIRE_MAX_PINS * (oneGroup ? 2 : 1) || span > WIRE_MAX_SPAN * (oneGroup ? 1.5 : 1)) {
      for (const p of pins) out.flags.push({ net, at: p.at, dir: p.dir });
      continue;
    }
    // The shortest tree over the pins (Prim), each edge an L: across, then up or down.
    const joined = [0];
    const rest = new Set(pins.keys());
    rest.delete(0);
    const first = out.wires.length;
    while (rest.size) {
      let best: [number, number, number] | null = null;
      for (const i of joined) {
        for (const j of rest) {
          const d = Math.abs(pins[i].at[0] - pins[j].at[0]) + Math.abs(pins[i].at[1] - pins[j].at[1]);
          if (!best || d < best[2]) best = [i, j, d];
        }
      }
      const [i, j] = best!;
      const a = pins[i].at;
      const b = pins[j].at;
      const bend: Pt = [b[0], a[1]];
      if (a[0] !== b[0]) out.wires.push({ net, a, b: bend });
      if (a[1] !== b[1]) out.wires.push({ net, a: bend, b });
      for (const end of [a, b]) ends.set(key(end), (ends.get(key(end)) ?? 0) + 1);
      joined.push(j);
      rest.delete(j);
    }
    if (named.has(net) && out.wires.length > first) {
      const w = out.wires[first];
      out.names.push({ net, at: [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2] });
    }
  }
  // A dot where a pin joins two or more wires: three connections meet there.
  for (const [k, n] of ends) {
    if (n >= 2) {
      const [x, y] = k.split(',').map(Number);
      out.dots.push([x, y]);
    }
  }
  return out;
}

/** An SVG path for an arc through three points, as KiCad draws them. */
export function arcPath(a: Pt, m: Pt, b: Pt): string {
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  if (Math.abs(d) < 1e-9) return `M ${a[0]} ${a[1]} L ${b[0]} ${b[1]}`;
  const sq = (p: Pt) => p[0] * p[0] + p[1] * p[1];
  const cx = (sq(a) * (m[1] - b[1]) + sq(m) * (b[1] - a[1]) + sq(b) * (a[1] - m[1])) / d;
  const cy = (sq(a) * (b[0] - m[0]) + sq(m) * (a[0] - b[0]) + sq(b) * (m[0] - a[0])) / d;
  const r = Math.hypot(a[0] - cx, a[1] - cy);
  // Large arc when the middle point is on the far side of the chord from the centre... use cross products.
  const cross = (b[0] - a[0]) * (m[1] - a[1]) - (b[1] - a[1]) * (m[0] - a[0]);
  const sweep = cross < 0 ? 1 : 0;
  const chordMid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const large = Math.hypot(m[0] - chordMid[0], m[1] - chordMid[1]) > r ? 1 : 0;
  return `M ${a[0]} ${a[1]} A ${r} ${r} 0 ${large} ${sweep} ${b[0]} ${b[1]}`;
}
