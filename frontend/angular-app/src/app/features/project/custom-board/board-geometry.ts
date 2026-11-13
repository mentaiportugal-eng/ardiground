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

export type Point = [number, number];

/** Ray casting; points exactly on an edge may go either way. */
export function pointInside([x, y]: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function cross(o: Point, a: Point, b: Point): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

export function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return d1 > 0 !== d2 > 0 && d3 > 0 !== d4 > 0 && d1 !== 0 && d2 !== 0 && d3 !== 0 && d4 !== 0;
}

/** Whether a rectangle lies wholly inside the outline (outline.box_inside on the server). */
export function boxInside(box: Box, polygon: Point[]): boolean {
  const [l, t, r, b] = box;
  const corners: Point[] = [[l, t], [r, t], [r, b], [l, b]];
  if (!corners.every((c) => pointInside(c, polygon))) return false;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const z = polygon[(i + 1) % polygon.length];
    if (corners.some((c, k) => segmentsCross(a, z, c, corners[(k + 1) % 4]))) return false;
    if (l < a[0] && a[0] < r && t < a[1] && a[1] < b) return false;
  }
  return true;
}

/** Whether no two edges cross: one outline, not a figure eight. */
export function isSimple(polygon: Point[]): boolean {
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(polygon[i], polygon[(i + 1) % n], polygon[j], polygon[(j + 1) % n])) return false;
    }
  }
  return true;
}

export function outside(box: Box, view: Pick<BoardView, 'width' | 'height'> & { outline?: Point[] }): boolean {
  if (view.outline?.length) return !boxInside(box, view.outline);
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
