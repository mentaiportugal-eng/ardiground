import { BoardView, PartView } from '../../../core/api';

/** Board geometry for the builder. Millimetres from the board's top-left corner, y down. */

export type Box = [left: number, top: number, right: number, bottom: number];
export interface Spot {
  x: number;
  y: number;
  rotation: number;
}
export interface Line {
  net: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** A footprint point turned as KiCad turns it: counter-clockwise on screen (pcb.rotate). */
export function rotate(px: number, py: number, rotation: number): [number, number] {
  const a = (rotation * Math.PI) / 180;
  const x = px * Math.cos(a) + py * Math.sin(a);
  const y = -px * Math.sin(a) + py * Math.cos(a);
  return [Math.abs(x) < 1e-9 ? 0 : x, Math.abs(y) < 1e-9 ? 0 : y];
}

/** The part's courtyard on the board, at a given place. */
export function boxAt(part: PartView, spot: Spot): Box {
  const [l, t, r, b] = part.box;
  const corners = [
    [l, t],
    [r, t],
    [l, b],
    [r, b],
  ].map(([x, y]) => rotate(x, y, spot.rotation));
  const xs = corners.map((c) => c[0] + spot.x);
  const ys = corners.map((c) => c[1] + spot.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export function overlaps(a: Box, b: Box): boolean {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}

export function outside(box: Box, view: Pick<BoardView, 'width' | 'height'>): boolean {
  return box[0] < 0 || box[1] < 0 || box[2] > view.width || box[3] > view.height;
}

/** Parts whose courtyards collide with another part's, or leave the board. */
export function problems(view: BoardView, spots: Record<string, Spot>): Set<string> {
  const boxes = view.parts.map((p) => [p.key, boxAt(p, spots[p.key] ?? p)] as const);
  const bad = new Set<string>();
  boxes.forEach(([key, box], i) => {
    if (outside(box, view)) bad.add(key);
    for (const [other, box2] of boxes.slice(i + 1)) {
      if (overlaps(box, box2)) {
        bad.add(key);
        bad.add(other);
      }
    }
  });
  return bad;
}

/** Each pad's centre on the board. */
export function padPoints(part: PartView, spot: Spot): { net: string | null; x: number; y: number }[] {
  return part.pads.map((pad) => {
    const [dx, dy] = rotate(pad.x, pad.y, spot.rotation);
    return { net: pad.net ?? null, x: spot.x + dx, y: spot.y + dy };
  });
}

/** Connections still to route: per net, the shortest tree joining its pads (Prim). Ground,
 * which gets a plane, is left out. */
export function ratsnest(view: BoardView, spots: Record<string, Spot>): Line[] {
  const skip = new Set(view.ground_nets);
  const byNet = new Map<string, [number, number][]>();
  for (const part of view.parts) {
    const seen = new Set<string>();
    for (const p of padPoints(part, spots[part.key] ?? part)) {
      // Several pads of one part on one net (thermal pads) are joined inside the part.
      if (!p.net || skip.has(p.net) || seen.has(p.net)) continue;
      seen.add(p.net);
      byNet.set(p.net, [...(byNet.get(p.net) ?? []), [p.x, p.y]]);
    }
  }
  const lines: Line[] = [];
  for (const [net, points] of byNet) {
    if (points.length < 2) continue;
    const joined = [0];
    const rest = new Set(points.keys());
    rest.delete(0);
    while (rest.size) {
      let best: [number, number, number] | null = null;
      for (const i of joined) {
        for (const j of rest) {
          const d = Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1]);
          if (!best || d < best[2]) best = [i, j, d];
        }
      }
      const [i, j] = best!;
      lines.push({ net, x1: points[i][0], y1: points[i][1], x2: points[j][0], y2: points[j][1] });
      joined.push(j);
      rest.delete(j);
    }
  }
  return lines;
}

export function snap(value: number, step = 0.25): number {
  return Math.round(value / step) * step;
}
