import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  Matrix4,
  Quaternion,
  Shape,
  Vector2,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Brush, Evaluator, ADDITION, SUBTRACTION } from 'three-bvh-csg';
import { analyze, cross, dot, length, loopsOf, regionNear, sub, unit, V3 } from './geometry-analysis';
import { EnclosureConfig, ModelResolution } from '../../../core/api';
import { vehicleParts } from './vehicle-geometry';

export type Enclosure = EnclosureConfig;
export type Feature = NonNullable<EnclosureConfig['features']>[number];

export const DEFAULT_ENCLOSURE = {
  style: 'rounded',
  colors: { case: '#eae2b7', button: '#f77f00', display_frame: '#003049', accent: '#fcbf49' },
  width_mm: null,
  height_mm: null,
  depth_mm: null,
  wall_mm: 2.4,
  clearance_mm: 2,
  mount_hole_mm: 3,
  ventilation: false,
  cutouts: [],
  base_mm: 2.4,
  lid_mm: 3,
  corner_radius_mm: null,
  front_slope_deg: 0,
  screw_length_mm: 8,
  mount_holes: true,
  wheels: 4,
  features: [],
  overrides: [],
} as unknown as Required<Enclosure>;

export function fullConfig(saved: Enclosure | null | undefined): Required<Enclosure> {
  return {
    ...DEFAULT_ENCLOSURE,
    ...saved,
    colors: { ...DEFAULT_ENCLOSURE.colors, ...saved?.colors },
  } as Required<Enclosure>;
}

export interface Decoration {
  geometry: BufferGeometry;
  color: string;
  x: number;
  y: number;
  z: number;
  onLid: boolean;
}

export interface FreeBody {
  id: string;
  name: string;
  color: string;
  geometry: BufferGeometry;
}

export interface FeatureProxy {
  id: string;
  feature: Feature;
  geometry: BufferGeometry;
  matrix: Matrix4;
}

export interface BuiltEnclosure {
  tray: BufferGeometry;
  lid: BufferGeometry;
  free: FreeBody[];
  decorations: Decoration[];
  proxies: FeatureProxy[];
  failed: { id: string; reason: string }[];
  size: { width: number; depth: number; height: number };
  lidY: number;
  /** Where the model stands: 0 for a box, below it for a vehicle's wheels. */
  groundY: number;
}

const EPS = 0.02;

function outline(width: number, depth: number, radius: number, corner = 8): [number, number][] {
  const r = Math.max(0.05, Math.min(radius, width / 2 - 0.05, depth / 2 - 0.05));
  const centers: [number, number, number][] = [
    [width / 2 - r, depth / 2 - r, 0],
    [-width / 2 + r, depth / 2 - r, Math.PI / 2],
    [-width / 2 + r, -depth / 2 + r, Math.PI],
    [width / 2 - r, -depth / 2 + r, (3 * Math.PI) / 2],
  ];
  const points: [number, number][] = [];
  for (const [cx, cz, start] of centers) {
    for (let i = 0; i <= corner; i++) {
      const a = start + (i / corner) * (Math.PI / 2);
      points.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]);
    }
  }
  return points;
}

function finish(positions: number[]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  geometry.computeVertexNormals();
  return geometry;
}

/** A watertight open-topped tray. Outer and inner outlines share a vertex count by construction. */
function trayGeometry(width: number, depth: number, height: number, wall: number, base: number, radius: number): BufferGeometry {
  const outer = outline(width, depth, radius);
  const inner = outline(width - 2 * wall, depth - 2 * wall, Math.max(radius - wall, 0.05));
  const out: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => out.push(...a, ...b, ...c);
  const n = outer.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ox0, oz0] = outer[i];
    const [ox1, oz1] = outer[j];
    const [ix0, iz0] = inner[i];
    const [ix1, iz1] = inner[j];
    tri([0, 0, 0], [ox0, 0, oz0], [ox1, 0, oz1]);
    tri([ox0, 0, oz0], [ox0, height, oz0], [ox1, height, oz1]);
    tri([ox0, 0, oz0], [ox1, height, oz1], [ox1, 0, oz1]);
    tri([ox0, height, oz0], [ix0, height, iz0], [ix1, height, iz1]);
    tri([ox0, height, oz0], [ix1, height, iz1], [ox1, height, oz1]);
    tri([ix0, height, iz0], [ix0, base, iz0], [ix1, base, iz1]);
    tri([ix0, height, iz0], [ix1, base, iz1], [ix1, height, iz1]);
    tri([0, base, 0], [ix1, base, iz1], [ix0, base, iz0]);
  }
  return finish(out);
}

function plateGeometry(width: number, depth: number, y: number, thickness: number, radius: number): BufferGeometry {
  const ring = outline(width, depth, radius);
  const out: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => out.push(...a, ...b, ...c);
  const top = y + thickness;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % ring.length];
    tri([0, y, 0], [x0, y, z0], [x1, y, z1]);
    tri([0, top, 0], [x1, top, z1], [x0, top, z0]);
    tri([x0, y, z0], [x0, top, z0], [x1, top, z1]);
    tri([x0, y, z0], [x1, top, z1], [x1, y, z1]);
  }
  return finish(out);
}

function brushOf(geometry: BufferGeometry, matrix?: Matrix4, at?: Vector3): Brush {
  const brush = new Brush(matrix ? geometry.clone().applyMatrix4(matrix) : geometry);
  if (at) brush.position.copy(at);
  brush.updateMatrixWorld();
  return brush;
}

function featureMatrix(f: Feature): Matrix4 {
  const [rx, ry, rz] = (f.rotation ?? [0, 0, 0]).map((d) => (d * Math.PI) / 180);
  const [x, y, z] = f.position ?? [0, 0, 0];
  return new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz)), new Vector3(1, 1, 1));
}

function bracketGeometry(w: number, h: number, d: number): BufferGeometry {
  const t = Math.min(w, h) * 0.25;
  const shape = new Shape([new Vector2(0, 0), new Vector2(w, 0), new Vector2(w, t), new Vector2(t, t), new Vector2(t, h), new Vector2(0, h)]);
  return new ExtrudeGeometry(shape, { depth: d, bevelEnabled: false }).translate(-w / 2, -h / 2, -d / 2);
}

export function shapeGeometry(f: Feature): BufferGeometry {
  const [w, h, d] = f.size ?? [10, 10, 10];
  switch (f.shape) {
    case 'cylinder':
      return new CylinderGeometry(w / 2, w / 2, h, 32);
    case 'prism':
      return new CylinderGeometry(w / 2, w / 2, h, f.sides ?? 6);
    case 'rounded_box':
      return new RoundedBoxGeometry(w, h, d, 3, Math.min(w, h, d) * 0.2);
    case 'bracket':
      return bracketGeometry(w, h, d);
    case 'standoff': {
      const evaluator = new Evaluator();
      evaluator.attributes = ['position', 'normal', 'uv'];
      const outer = new Brush(new CylinderGeometry(w / 2, w / 2, h, 24));
      const inner = new Brush(new CylinderGeometry(w / 4, w / 4, h + 2, 16));
      outer.updateMatrixWorld();
      inner.updateMatrixWorld();
      return evaluator.evaluate(outer, inner, SUBTRACTION).geometry;
    }
    default:
      return new BoxGeometry(w, h, d);
  }
}

function signedArea(points: Vector2[]): number {
  let total = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    total += p.x * q.y - q.x * p.y;
  });
  return total / 2;
}

/** Builds a solid prism from a flat face's outline, along its normal. */
function prismFromLoops(loops: V3[][], normal: V3, start: number, depth: number): BufferGeometry {
  const n = unit(normal);
  const helper: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(cross(helper, n));
  const v = cross(n, u);
  const origin = loops[0][0];
  const flatten = (p: V3) => new Vector2(dot(sub(p, origin), u), dot(sub(p, origin), v));
  const outer = loops[0].map(flatten);
  if (signedArea(outer) < 0) outer.reverse();
  const shape = new Shape(outer);
  for (const hole of loops.slice(1)) {
    const points = hole.map(flatten);
    if (signedArea(points) > 0) points.reverse();
    shape.holes.push(new Shape(points));
  }
  const geometry = new ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  const basis = new Matrix4().makeBasis(new Vector3(...u), new Vector3(...v), new Vector3(...n));
  basis.setPosition(new Vector3(...origin).addScaledVector(new Vector3(...n), start));
  return geometry.applyMatrix4(basis);
}

/** Moves each outline point inward along its corner bisector. */
function insetLoop(loop: V3[], normal: V3, amount: number): V3[] {
  const n = loop.length;
  let area: V3 = [0, 0, 0];
  loop.forEach((p, i) => {
    const c = cross(p, loop[(i + 1) % n]);
    area = [area[0] + c[0], area[1] + c[1], area[2] + c[2]];
  });
  const counter = dot(area, normal) > 0 ? 1 : -1;
  return loop.map((p, i) => {
    const before = unit(sub(p, loop[(i + n - 1) % n]));
    const after = unit(sub(loop[(i + 1) % n], p));
    const inwardA = unit(cross(normal, before));
    const inwardB = unit(cross(normal, after));
    const bisector = unit([inwardA[0] + inwardB[0], inwardA[1] + inwardB[1], inwardA[2] + inwardB[2]]);
    const stretch = 1 / Math.max(0.3, dot(bisector, inwardA));
    const shift = counter * amount * stretch;
    return [p[0] + bisector[0] * shift, p[1] + bisector[1] * shift, p[2] + bisector[2] * shift];
  });
}

/** The wedge removed along an edge, for a bevel or a rounded edge. */
function edgeCutter(edge: NonNullable<Feature['edge']>, size: number, round: boolean): BufferGeometry {
  const a = edge.a as V3;
  const b = edge.b as V3;
  const axis = unit(sub(b, a));
  const negate = (v: V3): V3 => [-v[0], -v[1], -v[2]];
  let e1 = negate(edge.n2 as V3);
  let e2 = negate(edge.n1 as V3);
  if (dot(cross(e1, e2), axis) < 0) [e1, e2] = [e2, e1];
  const margin = 0.2;
  const over = EPS * 10;
  const shape = new Shape();
  shape.moveTo(-over, -over);
  shape.lineTo(size, -over);
  shape.lineTo(size, 0);
  if (round) {
    const steps = 10;
    for (let i = 1; i <= steps; i++) {
      const t = -Math.PI / 2 - (i / steps) * (Math.PI / 2);
      shape.lineTo(size + size * Math.cos(t), size + size * Math.sin(t));
    }
  } else {
    shape.lineTo(0, size);
  }
  shape.lineTo(-over, size);
  shape.closePath();
  const geometry = new ExtrudeGeometry(shape, { depth: length(sub(b, a)) + margin * 2, bevelEnabled: false });
  const basis = new Matrix4().makeBasis(new Vector3(...e1), new Vector3(...e2), new Vector3(...axis));
  basis.setPosition(new Vector3(...a).addScaledVector(new Vector3(...axis), -margin));
  return geometry.applyMatrix4(basis);
}

function wedge(width: number, depth: number, height: number, degrees: number): BufferGeometry {
  const lean = Math.tan((degrees * Math.PI) / 180);
  const front = depth / 2;
  const shape = new Shape([
    new Vector2(front + lean, -1),
    new Vector2(front + 5, -1),
    new Vector2(front + 5, height + 1),
    new Vector2(front - (height + 1) * lean, height + 1),
  ]);
  const geometry = new ExtrudeGeometry(shape, { depth: width + 4, bevelEnabled: false });
  // The profile is drawn in (z, y), then laid along X.
  const basis = new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(0, 1, 0), new Vector3(-1, 0, 0));
  basis.setPosition(new Vector3(width / 2 + 2, 0, 0));
  return geometry.applyMatrix4(basis);
}

export function buildEnclosure(config: Required<Enclosure>, model: ModelResolution): BuiltEnclosure {
  const width = config.width_mm ?? model.width;
  const depth = config.depth_mm ?? model.depth;
  const height = config.height_mm ?? model.height;
  const radius = config.corner_radius_mm ?? model.corner_radius;
  const wall = Math.min(config.wall_mm!, width / 3, depth / 3);
  const lidY = height - config.lid_mm!;
  const evaluator = new Evaluator();
  evaluator.attributes = ['position', 'normal', 'uv'];
  const cut = (target: Brush, geometry: BufferGeometry, at?: Vector3) => evaluator.evaluate(target, brushOf(geometry, undefined, at), SUBTRACTION);

  let tray = brushOf(trayGeometry(width, depth, lidY, wall, Math.min(config.base_mm!, lidY - 1), radius));
  let lid = brushOf(plateGeometry(width, depth, lidY, config.lid_mm!, radius));

  const hole = config.mount_hole_mm!;
  const inset = wall + hole / 2 + 2;
  if (config.mount_holes && width > inset * 2 + 4 && depth > inset * 2 + 4) {
    for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
      tray = cut(tray, new CylinderGeometry(hole / 2, hole / 2, config.base_mm! * 3, 20), new Vector3((sx * width) / 2 - sx * inset, config.base_mm! / 2, (sz * depth) / 2 - sz * inset));
    }
  }
  if (config.ventilation) {
    const slots = Math.max(2, Math.floor((depth - 2 * radius - 12) / 6));
    const slotHeight = Math.max(3, lidY * 0.3);
    for (const side of [-1, 1]) {
      for (let i = 0; i < slots; i++) {
        const z = (i - (slots - 1) / 2) * 6;
        // A slot beside a connector opening would leave a sliver too thin to print.
        const clash = model.placements.some((p) =>
          (p.connectors ?? []).some((c) => p.opening && c.face === (side < 0 ? 'left' : 'right') && Math.abs(c.z - z) < c.width / 2 + 4),
        );
        if (!clash) tray = cut(tray, new BoxGeometry(wall * 3, slotHeight, 2.4), new Vector3((side * width) / 2, lidY * 0.55, z));
      }
    }
  }

  const decorations: Decoration[] = [];
  const failed: BuiltEnclosure['failed'] = [];
  for (const placed of model.placements) {
    for (const connector of placed.connectors ?? []) {
      if (!placed.opening) continue;
      const along = connector.face === 'left' || connector.face === 'right';
      const position = new Vector3(along ? (connector.face === 'left' ? -width / 2 : width / 2) : connector.x, connector.y, along ? connector.z : connector.face === 'back' ? -depth / 2 : depth / 2);
      const box = along ? new BoxGeometry(wall * 3, connector.height + 1, connector.width + 1) : new BoxGeometry(connector.width + 1, connector.height + 1, wall * 3);
      tray = cut(tray, box, position);
    }
    if (placed.mount !== 'lid' || !placed.opening) continue;
    if (placed.category === 'display') {
      const w = Math.max(4, placed.length - 6);
      const d = Math.max(4, placed.width - 6);
      lid = cut(lid, new BoxGeometry(w, config.lid_mm! * 3, d), new Vector3(placed.x, lidY + config.lid_mm! / 2, placed.z));
      const bar = 1.8;
      const frame: [BufferGeometry, number, number][] = [
        [new BoxGeometry(w + bar * 2, 0.8, bar), placed.x, placed.z + d / 2 + bar / 2],
        [new BoxGeometry(w + bar * 2, 0.8, bar), placed.x, placed.z - d / 2 - bar / 2],
        [new BoxGeometry(bar, 0.8, d), placed.x + w / 2 + bar / 2, placed.z],
        [new BoxGeometry(bar, 0.8, d), placed.x - w / 2 - bar / 2, placed.z],
      ];
      for (const [geometry, x, z] of frame) decorations.push({ geometry, color: config.colors.display_frame!, x, y: height + 0.4, z, onLid: true });
    } else {
      const body = Math.max(placed.length, placed.width);
      lid = cut(lid, new CylinderGeometry(body / 2 + 0.3, body / 2 + 0.3, config.lid_mm! * 3, 24), new Vector3(placed.x, lidY + config.lid_mm! / 2, placed.z));
      decorations.push({ geometry: new CylinderGeometry(body / 2, body / 2, 3.5, 24), color: config.colors.button!, x: placed.x, y: height + 1.75, z: placed.z, onLid: true });
    }
  }
  for (const c of config.cutouts ?? []) {
    const midY = lidY / 2 + (c.offset_v_mm ?? 0);
    if (c.face === 'top') lid = cut(lid, new BoxGeometry(c.width_mm, config.lid_mm! * 3, c.height_mm), new Vector3(c.offset_u_mm, lidY + config.lid_mm! / 2, c.offset_v_mm));
    else if (c.face === 'front' || c.face === 'back') tray = cut(tray, new BoxGeometry(c.width_mm, c.height_mm, wall * 3), new Vector3(c.offset_u_mm, midY, c.face === 'front' ? depth / 2 : -depth / 2));
    else tray = cut(tray, new BoxGeometry(wall * 3, c.height_mm, c.width_mm), new Vector3(c.face === 'left' ? -width / 2 : width / 2, midY, c.offset_u_mm));
  }
  if ((config.front_slope_deg ?? 0) > 0) {
    tray = cut(tray, wedge(width, depth, height, config.front_slope_deg!));
    lid = cut(lid, wedge(width, depth, height, config.front_slope_deg!));
  }

  const free: FreeBody[] = [];
  const proxies: FeatureProxy[] = [];
  const getBody = (b: string) => (b === 'lid' ? lid : tray);
  const setBody = (b: string, value: Brush) => {
    if (b === 'lid') lid = value;
    else tray = value;
  };

  for (const feature of config.features ?? []) {
    if (feature.suppressed) continue;
    try {
      const body = feature.body ?? 'case';
      const subtract = feature.kind === 'opening' || feature.operation === 'subtract';
      if (feature.kind === 'primitive' || feature.kind === 'opening') {
        const geometry = shapeGeometry(feature);
        const matrix = featureMatrix(feature);
        proxies.push({ id: feature.id, feature, geometry, matrix });
        if (body === 'free') {
          free.push({ id: feature.id, name: feature.name, color: feature.color ?? config.colors.accent!, geometry: geometry.clone().applyMatrix4(matrix) });
        } else {
          setBody(body, evaluator.evaluate(getBody(body), brushOf(geometry, matrix), subtract ? SUBTRACTION : ADDITION));
        }
        continue;
      }
      if (feature.kind === 'chamfer' || feature.kind === 'fillet') {
        const tool = brushOf(edgeCutter(feature.edge!, feature.distance!, feature.kind === 'fillet'));
        setBody(body, evaluator.evaluate(getBody(body), tool, SUBTRACTION));
        continue;
      }
      const target = getBody(body);
      const analysis = analyze(target.geometry);
      const region = regionNear(analysis, feature.face!.point as V3, feature.face!.normal as V3);
      if (region === null) {
        failed.push({ id: feature.id, reason: `${feature.name}: the face it was built on no longer exists.` });
        continue;
      }
      const normal = analysis.regions[region].normal;
      let loops = loopsOf(analysis, region);
      if (feature.kind === 'inset') loops = [insetLoop(loops[0], normal, feature.inset!)];
      const distance = feature.distance ?? 0;
      const adding = distance > 0;
      const prism = adding ? prismFromLoops(loops, normal, -EPS, distance + EPS) : prismFromLoops(loops, normal, distance, -distance + EPS);
      setBody(body, evaluator.evaluate(target, brushOf(prism), adding ? ADDITION : SUBTRACTION));
    } catch {
      failed.push({ id: feature.id, reason: `${feature.name} could not be built.` });
    }
  }

  decorations.push({ geometry: new BoxGeometry(width * 0.5, 1.6, 0.5), color: config.colors.accent!, x: 0, y: lidY * 0.3, z: depth / 2 + 0.2, onLid: false });
  let groundY = 0;
  if (config.style === 'vehicle') {
    const ultrasonic = model.placements.some((p) => /hc-sr04|ultrason/i.test(`${p.slug} ${p.name}`));
    const vehicle = vehicleParts({ width, depth }, config.wheels ?? 4, ultrasonic);
    decorations.push(...vehicle.decorations);
    groundY = vehicle.groundY;
  }
  return { tray: tray.geometry, lid: lid.geometry, free, decorations, proxies, failed, size: { width, depth, height }, lidY, groundY };
}
