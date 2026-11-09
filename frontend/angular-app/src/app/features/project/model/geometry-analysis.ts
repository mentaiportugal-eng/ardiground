import { BufferGeometry } from 'three';

export type V3 = [number, number, number];

export interface Region {
  id: number;
  normal: V3;
  triangles: number[];
  area: number;
  point: V3;
  span: V3;
}

export interface ModelEdge {
  a: V3;
  b: V3;
  n1: V3;
  n2: V3;
  length: number;
}

interface HalfEdge {
  from: number;
  to: number;
  region: number;
}

export interface MeshAnalysis {
  points: V3[];
  triangles: [number, number, number][];
  triangleRegion: number[];
  regions: Region[];
  edges: ModelEdge[];
  vertices: V3[];
  openEdges: number;
  nonManifoldEdges: number;
  halfEdges: Map<string, HalfEdge[]>;
}

const WELD = 1e3;
const ON_LINE = 1e-3;
const SHARP = Math.cos((20 * Math.PI) / 180);

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: V3) => Math.sqrt(dot(a, a));
export const unit = (a: V3): V3 => scale(a, 1 / (length(a) || 1));

function collect(geometry: BufferGeometry): { points: V3[]; triangles: [number, number, number][] } {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const ids = new Map<string, number>();
  const points: V3[] = [];
  const weld = (i: number) => {
    const p: V3 = [position.getX(i), position.getY(i), position.getZ(i)];
    const key = `${Math.round(p[0] * WELD)},${Math.round(p[1] * WELD)},${Math.round(p[2] * WELD)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = points.length;
      ids.set(key, id);
      points.push(p);
    }
    return id;
  };
  const triangles: [number, number, number][] = [];
  for (let i = 0; i < count; i += 3) {
    const at = (k: number) => (index ? index.getX(i + k) : i + k);
    triangles.push([weld(at(0)), weld(at(1)), weld(at(2))]);
  }
  return { points, triangles };
}

/**
 * Boolean results have T-junctions: a long edge on one side meets several short ones on the
 * other. Splitting every edge at the vertices lying along it makes adjacency exact, which both
 * face selection and the watertight check depend on.
 */
function splitter(points: V3[]): (a: number, b: number) => number[] {
  const order = points.map((_, i) => i).sort((p, q) => points[p][0] - points[q][0]);
  const xs = order.map((i) => points[i][0]);
  const lower = (x: number) => {
    let lo = 0;
    let hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const cache = new Map<string, number[]>();
  return (a, b) => {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    const hit = cache.get(key);
    if (hit) return a < b ? hit : [...hit].reverse();
    const low = a < b ? a : b;
    const high = a < b ? b : a;
    const direction = sub(points[high], points[low]);
    const span = dot(direction, direction);
    const found: [number, number][] = [];
    const minX = Math.min(points[low][0], points[high][0]) - ON_LINE;
    const maxX = Math.max(points[low][0], points[high][0]) + ON_LINE;
    for (let i = lower(minX); i < order.length && xs[i] <= maxX; i++) {
      const v = order[i];
      if (v === low || v === high) continue;
      const offset = sub(points[v], points[low]);
      const t = dot(offset, direction) / span;
      if (t <= 1e-6 || t >= 1 - 1e-6) continue;
      if (length(sub(offset, scale(direction, t))) < ON_LINE) found.push([t, v]);
    }
    found.sort((p, q) => p[0] - q[0]);
    const chain = [low, ...found.map((f) => f[1]), high];
    cache.set(key, chain);
    return a < b ? chain : [...chain].reverse();
  };
}

function find(parents: number[], x: number): number {
  while (parents[x] !== x) {
    parents[x] = parents[parents[x]];
    x = parents[x];
  }
  return x;
}

export function analyze(geometry: BufferGeometry): MeshAnalysis {
  const { points, triangles } = collect(geometry);
  const normals: (V3 | null)[] = [];
  const planes: string[] = [];
  const areas: number[] = [];
  const slivers = new Set<number>();
  triangles.forEach(([a, b, c], tri) => {
    const n = cross(sub(points[b], points[a]), sub(points[c], points[a]));
    const size = length(n);
    const longest = Math.max(length(sub(points[b], points[a])), length(sub(points[c], points[b])), length(sub(points[a], points[c])));
    if (size / (longest || 1) < ON_LINE * 2) slivers.add(tri);
    if (size < 1e-7) {
      normals.push(null);
      planes.push('');
      areas.push(0);
      return;
    }
    const u = scale(n, 1 / size);
    normals.push(u);
    areas.push(size / 2);
    planes.push(`${u.map((v) => Math.round(v * 500)).join(',')}|${Math.round(dot(u, points[a]) * 50)}`);
  });

  const split = splitter(points);
  const owners = new Map<string, { tri: number; from: number; to: number }[]>();
  triangles.forEach((triangle, tri) => {
    if (!normals[tri]) return;
    for (let k = 0; k < 3; k++) {
      const chain = split(triangle[k], triangle[(k + 1) % 3]);
      for (let i = 0; i + 1 < chain.length; i++) {
        const [from, to] = [chain[i], chain[i + 1]];
        const key = from < to ? `${from}|${to}` : `${to}|${from}`;
        const list = owners.get(key) ?? [];
        list.push({ tri, from, to });
        owners.set(key, list);
      }
    }
  });

  const parents = triangles.map((_, i) => i);
  for (const list of owners.values()) {
    for (let i = 1; i < list.length; i++) {
      if (planes[list[0].tri] === planes[list[i].tri]) {
        parents[find(parents, list[i].tri)] = find(parents, list[0].tri);
      }
    }
  }

  const byRoot = new Map<number, number>();
  const regions: Region[] = [];
  const triangleRegion = triangles.map((_, tri) => {
    if (!normals[tri]) return -1;
    const root = find(parents, tri);
    let id = byRoot.get(root);
    if (id === undefined) {
      id = regions.length;
      byRoot.set(root, id);
      regions.push({ id, normal: normals[tri]!, triangles: [], area: 0, point: [0, 0, 0], span: [0, 0, 0] });
    }
    regions[id].triangles.push(tri);
    regions[id].area += areas[tri];
    return id;
  });

  for (const region of regions) {
    const used = region.triangles.flatMap((t) => triangles[t]);
    const low: V3 = [Infinity, Infinity, Infinity];
    const high: V3 = [-Infinity, -Infinity, -Infinity];
    for (const v of used) {
      for (let k = 0; k < 3; k++) {
        low[k] = Math.min(low[k], points[v][k]);
        high[k] = Math.max(high[k], points[v][k]);
      }
    }
    region.span = sub(high, low);
    let weight = 0;
    let center: V3 = [0, 0, 0];
    for (const t of region.triangles) {
      const [a, b, c] = triangles[t];
      center = add(center, scale(add(add(points[a], points[b]), points[c]), areas[t] / 3));
      weight += areas[t];
    }
    region.point = scale(center, 1 / (weight || 1));
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  const halfEdges = new Map<string, HalfEdge[]>();
  const sharp: { a: number; b: number; r1: number; r2: number }[] = [];
  for (const [key, list] of owners) {
    const low = Number(key.split('|')[0]);
    const net = list.reduce((sum, item) => sum + (item.from === low ? 1 : -1), 0);
    if (net !== 0) openEdges++;
    // Only distinct surfaces count: thin coplanar triangles overlapping along a line are not a fold.
    const surfaces = new Set(list.filter((item) => !slivers.has(item.tri)).map((item) => planes[item.tri]));
    if (surfaces.size > 2) nonManifoldEdges++;
    halfEdges.set(key, list.map((o) => ({ from: o.from, to: o.to, region: triangleRegion[o.tri] })));
    const regionIds = [...new Set(list.map((o) => triangleRegion[o.tri]))];
    if (regionIds.length === 2 && dot(regions[regionIds[0]].normal, regions[regionIds[1]].normal) < SHARP) {
      sharp.push({ a: list[0].from, b: list[0].to, r1: regionIds[0], r2: regionIds[1] });
    }
  }

  const edges = mergeEdges(sharp, points, regions);
  const seen = new Set<string>();
  const vertices: V3[] = [];
  for (const edge of edges) {
    for (const p of [edge.a, edge.b]) {
      const key = p.map((v) => v.toFixed(2)).join();
      if (!seen.has(key)) {
        seen.add(key);
        vertices.push(p);
      }
    }
  }
  return { points, triangles, triangleRegion, regions, edges, vertices, openEdges, nonManifoldEdges, halfEdges };
}

function mergeEdges(
  sharp: { a: number; b: number; r1: number; r2: number }[],
  points: V3[],
  regions: Region[],
): ModelEdge[] {
  const groups = new Map<string, { a: number; b: number }[]>();
  for (const s of sharp) {
    const key = s.r1 < s.r2 ? `${s.r1}|${s.r2}` : `${s.r2}|${s.r1}`;
    groups.set(key, [...(groups.get(key) ?? []), { a: s.a, b: s.b }]);
  }
  const merged: ModelEdge[] = [];
  for (const [key, segments] of groups) {
    const [r1, r2] = key.split('|').map(Number);
    const direction = unit(sub(points[segments[0].b], points[segments[0].a]));
    const along = (i: number) => dot(points[i], direction);
    const parts = segments
      .map((s) => (along(s.a) <= along(s.b) ? s : { a: s.b, b: s.a }))
      .sort((p, q) => along(p.a) - along(q.a));
    let start = parts[0].a;
    let end = parts[0].b;
    const flush = () =>
      merged.push({
        a: points[start],
        b: points[end],
        n1: regions[r1].normal,
        n2: regions[r2].normal,
        length: length(sub(points[end], points[start])),
      });
    for (let i = 1; i < parts.length; i++) {
      if (Math.abs(along(parts[i].a) - along(end)) < 1e-2) {
        end = parts[i].b;
      } else {
        flush();
        start = parts[i].a;
        end = parts[i].b;
      }
    }
    flush();
  }
  return merged;
}

/** A flat face's outline: directed boundary loops, outer first, with collinear points removed. */
export function loopsOf(analysis: MeshAnalysis, region: number): V3[][] {
  const next = new Map<number, number[]>();
  for (const list of analysis.halfEdges.values()) {
    const inside = list.filter((h) => h.region === region);
    if (inside.length !== 1) continue;
    next.set(inside[0].from, [...(next.get(inside[0].from) ?? []), inside[0].to]);
  }
  const loops: V3[][] = [];
  while (next.size) {
    const first = next.keys().next().value as number;
    const loop = [first];
    let at = first;
    for (let guard = 0; guard < 100000; guard++) {
      const options = next.get(at);
      if (!options?.length) break;
      const to = options.pop()!;
      if (!options.length) next.delete(at);
      if (to === first) break;
      loop.push(to);
      at = to;
    }
    if (loop.length >= 3) loops.push(simplify(loop.map((i) => analysis.points[i])));
  }
  return loops
    .filter((l) => l.length >= 3)
    .sort((p, q) => loopArea(q) - loopArea(p));
}

function loopArea(loop: V3[]): number {
  let total: V3 = [0, 0, 0];
  loop.forEach((p, i) => (total = add(total, cross(p, loop[(i + 1) % loop.length]))));
  return length(total) / 2;
}

function simplify(loop: V3[]): V3[] {
  return loop.filter((p, i) => {
    const before = loop[(i + loop.length - 1) % loop.length];
    const after = loop[(i + 1) % loop.length];
    return length(cross(unit(sub(p, before)), unit(sub(after, p)))) > 1e-4;
  });
}

export function regionNear(analysis: MeshAnalysis, point: V3, normal: V3): number | null {
  let best: number | null = null;
  let bestDistance = 0.6;
  for (const region of analysis.regions) {
    if (dot(region.normal, normal) < 0.995) continue;
    if (Math.abs(dot(sub(point, region.point), region.normal)) > 0.05) continue;
    for (const t of region.triangles) {
      const d = pointTriangleGap(point, analysis.triangles[t].map((v) => analysis.points[v]) as [V3, V3, V3]);
      if (d < bestDistance) {
        bestDistance = d;
        best = region.id;
      }
    }
  }
  return best;
}

/** Distance from a point in the triangle's plane to the triangle; 0 when inside. */
function pointTriangleGap(p: V3, [a, b, c]: [V3, V3, V3]): number {
  const n = cross(sub(b, a), sub(c, a));
  const sides = [
    [a, b],
    [b, c],
    [c, a],
  ] as const;
  let outside = 0;
  for (const [u, v] of sides) {
    const inward = cross(n, sub(v, u));
    const reach = dot(sub(p, u), unit(inward));
    if (reach < 0) outside = Math.max(outside, -reach);
  }
  return outside;
}
