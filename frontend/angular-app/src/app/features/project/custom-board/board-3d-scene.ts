import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Path,
  Quaternion,
  ShapeGeometry,
  Shape,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three';
import { BoardView, PartView, RoutedView } from '../../../core/api';
import { ratsnest } from './board-geometry';
import { lookOf, padRows, PartLook } from './board-3d-look';

/** Board thickness, mm. */
export const THICKNESS = 1.6;
const GOLD = '#d4b24c';
const MASK = '#14602d';
const COPPER_UNDER_MASK = '#217a38';

export interface Board3D {
  root: Group;
  /** The groups the view can switch on and off. */
  layers: { copper: Group; plane: Group; silk: Group; parts: Group };
  /** Every part's body, to pick with the pointer. */
  bodies: Mesh[];
  partOf: Map<Object3D, PartView>;
  width: number;
  height: number;
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** A part's place on the board: where its origin is and how it is turned (counter-clockwise on screen). */
function partMatrix(part: PartView): Matrix4 {
  return new Matrix4().compose(
    new Vector3(part.x, THICKNESS, part.y),
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), radians(part.rotation)),
    new Vector3(1, 1, 1),
  );
}

/** The board itself: its outline, with the mounting holes cut out. */
function boardMesh(view: BoardView): Mesh {
  const shape = new Shape();
  view.outline.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, -y) : shape.lineTo(x, -y)));
  shape.closePath();
  for (const hole of view.holes) {
    const path = new Path();
    path.absarc(hole.x, -hole.y, hole.diameter / 2, 0, Math.PI * 2, true);
    shape.holes.push(path);
  }
  const geometry = new ExtrudeGeometry(shape, { depth: THICKNESS, bevelEnabled: false, curveSegments: 16 });
  geometry.rotateX(-Math.PI / 2);
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: MASK, roughness: 0.55, metalness: 0.05 }));
  mesh.name = 'board';
  return mesh;
}

function segmentsOfSilk(part: PartView): number[] {
  const out: number[] = [];
  const line = (ax: number, ay: number, bx: number, by: number) => out.push(ax, ay, bx, by);
  for (const item of part.silk) {
    const p = item.points;
    if (item.kind === 'line' && p.length >= 2) line(p[0][0], p[0][1], p[1][0], p[1][1]);
    else if (item.kind === 'rect' && p.length >= 2) {
      const [[x1, y1], [x2, y2]] = p;
      line(x1, y1, x2, y1);
      line(x2, y1, x2, y2);
      line(x2, y2, x1, y2);
      line(x1, y2, x1, y1);
    } else if (item.kind === 'circle' && p.length >= 2) {
      const r = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const b = ((i + 1) / 24) * Math.PI * 2;
        line(p[0][0] + r * Math.cos(a), p[0][1] + r * Math.sin(a), p[0][0] + r * Math.cos(b), p[0][1] + r * Math.sin(b));
      }
    } else if (item.kind === 'poly') {
      for (let i = 0; i < p.length; i++) line(p[i][0], p[i][1], p[(i + 1) % p.length][0], p[(i + 1) % p.length][1]);
    } else if (item.kind === 'arc' && p.length === 3) {
      // Three points on a circle: sample the arc through them.
      const [[ax, ay], [bx, by], [cx, cy]] = p;
      const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      if (Math.abs(d) < 1e-9) line(ax, ay, cx, cy);
      else {
        const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
        const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
        const r = Math.hypot(ax - ux, ay - uy);
        const start = Math.atan2(ay - uy, ax - ux);
        const mid = Math.atan2(by - uy, bx - ux);
        const end = Math.atan2(cy - uy, cx - ux);
        const norm = (v: number) => ((v % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        const sweepMid = norm(mid - start);
        const sweepEnd = norm(end - start);
        const sweep = sweepMid <= sweepEnd ? sweepEnd : sweepEnd - Math.PI * 2;
        let prev: [number, number] = [ax, ay];
        for (let i = 1; i <= 12; i++) {
          const a = start + (sweep * i) / 12;
          const next: [number, number] = [ux + r * Math.cos(a), uy + r * Math.sin(a)];
          line(prev[0], prev[1], next[0], next[1]);
          prev = next;
        }
      }
    }
  }
  return out;
}

/** The body (or bodies) of one part, in the part's own coordinates, as meshes. */
function bodiesOf(part: PartView, look: PartLook, materials: Map<string, MeshStandardMaterial>): Mesh[] {
  const material = (color: string, metalness = 0.05, roughness = 0.6): MeshStandardMaterial => {
    const key = `${color}|${metalness}|${roughness}`;
    let found = materials.get(key);
    if (!found) {
      found = new MeshStandardMaterial({ color, metalness, roughness });
      materials.set(key, found);
    }
    return found;
  };
  const meshes: Mesh[] = [];
  const [left, top, right, bottom] = part.box;
  const shrink = look.kind === 'Terminal block' || look.kind === 'Relay' ? 0.4 : right - left > 3 ? 0.5 : 0.15;
  const width = Math.max(right - left - shrink, 0.3);
  const depth = Math.max(bottom - top - shrink, 0.3);
  const centre = { x: (left + right) / 2, z: (top + bottom) / 2 };

  const box = (x: number, z: number, w: number, d: number, h: number, lift: number, color: string, metal = 0.05, rough = 0.6): Mesh => {
    const mesh = new Mesh(new BoxGeometry(w, h, d), material(color, metal, rough));
    mesh.position.set(x, lift + h / 2, z);
    meshes.push(mesh);
    return mesh;
  };

  if (look.rows) {
    const rows = padRows(part.pads.map((p) => ({ x: p.x, y: p.y })));
    for (const row of rows) {
      box(row.x + row.width / 2, row.y + row.height / 2, row.width, row.height, look.height, 0, look.color);
    }
    if (look.pins) {
      for (const pad of part.pads) {
        const pin = new Mesh(new BoxGeometry(0.64, look.pins, 0.64), material(GOLD, 0.8, 0.3));
        pin.position.set(pad.x, look.height + look.pins / 2, pad.y);
        meshes.push(pin);
      }
    }
    if (look.module) {
      // The module that plugs in: a blue board standing on the sockets, with its metal shield.
      const x1 = Math.min(...rows.map((r) => r.x));
      const x2 = Math.max(...rows.map((r) => r.x + r.width));
      const y1 = Math.min(...rows.map((r) => r.y)) - 1;
      const y2 = Math.max(...rows.map((r) => r.y + r.height)) + 1;
      const w = x2 - x1 + 2;
      const d = Math.max(y2 - y1, 0.5);
      box((x1 + x2) / 2, (y1 + y2) / 2, w, d, 1.2, look.height, '#12264b', 0.1, 0.5);
      box((x1 + x2) / 2, y1 + d * 0.3, w * 0.62, d * 0.34, 3, look.height + 1.2, '#b9bec6', 0.85, 0.35);
    }
    return meshes;
  }

  if (look.shape === 'cylinder') {
    const radius = Math.max(Math.min(width, depth) / 2, 0.3);
    const body = new Mesh(new CylinderGeometry(radius, radius, look.height, 28), material(look.color, 0.1, 0.5));
    body.position.set(centre.x, look.height / 2, centre.z);
    meshes.push(body);
    if (look.dome) {
      const dome = new Mesh(new SphereGeometry(radius, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), material(look.color, 0.05, 0.25));
      dome.position.set(centre.x, look.height, centre.z);
      meshes.push(dome);
    }
    if (look.metal) {
      const top = new Mesh(new CylinderGeometry(radius * 0.92, radius * 0.92, 0.1, 28), material('#aab0b8', 0.85, 0.35));
      top.position.set(centre.x, look.height + 0.05, centre.z);
      meshes.push(top);
    }
    return meshes;
  }

  box(centre.x, centre.z, width, depth, look.height, 0, look.color);
  if (look.metal) {
    box(centre.x, centre.z, width * 0.8, depth * 0.55, 0.12, look.height, '#aab0b8', 0.85, 0.35);
  }
  if (look.screws) {
    for (const pad of part.pads) {
      if (pad.drill === null || pad.drill === undefined) continue;
      const head = new Mesh(new CylinderGeometry(1.8, 1.8, 0.5, 20), material('#c9ced3', 0.9, 0.3));
      head.position.set(pad.x, look.height + 0.25, pad.y);
      meshes.push(head);
    }
  }
  return meshes;
}

function instanced(geometry: BufferGeometry, material: MeshStandardMaterial, matrices: Matrix4[]): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, Math.max(matrices.length, 1));
  matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.count = matrices.length;
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

/**
 * The board as a 3D scene: the green board with its holes, gold pads, silkscreen and, when it
 * is routed, copper tracks, vias and the ground plane, with a body for every part. Millimetres,
 * the board centred at the origin, its top edge toward -Z, and the top side facing +Y.
 */
export function buildBoard3D(view: BoardView, routed: RoutedView | null): Board3D {
  const root = new Group();
  const copper = new Group();
  const plane = new Group();
  const silk = new Group();
  const parts = new Group();
  const bodies: Mesh[] = [];
  const partOf = new Map<Object3D, PartView>();
  const materials = new Map<string, MeshStandardMaterial>();
  const goldMaterial = new MeshStandardMaterial({ color: GOLD, metalness: 0.8, roughness: 0.32 });
  const traceMaterial = new MeshStandardMaterial({ color: COPPER_UNDER_MASK, roughness: 0.5, metalness: 0.2 });
  const planeMaterial = new MeshStandardMaterial({ color: '#166a2b', roughness: 0.55, metalness: 0.1, side: DoubleSide });
  const drillMaterial = new MeshStandardMaterial({ color: '#0a0a0a', roughness: 0.9 });

  root.add(boardMesh(view));

  // Pads and the part bodies.
  const padBoxes: Matrix4[] = [];
  const padDiscs: Matrix4[] = [];
  const holes: Matrix4[] = [];
  const lines: number[] = [];
  for (const part of view.parts) {
    const place = partMatrix(part);
    for (const pad of part.pads) {
      const local = new Matrix4()
        .makeTranslation(pad.x, 0.02, pad.y)
        .multiply(new Matrix4().makeRotationY(radians(pad.angle)));
      if (pad.shape === 'circle') {
        const r = Math.max(pad.width, pad.height) / 2;
        padDiscs.push(place.clone().multiply(local).multiply(new Matrix4().makeScale(r, 1, r)));
      } else {
        padBoxes.push(place.clone().multiply(local).multiply(new Matrix4().makeScale(pad.width, 1, pad.height)));
      }
      if (pad.drill) {
        const r = pad.drill / 2;
        holes.push(place.clone().multiply(local).multiply(new Matrix4().makeTranslation(0, 0.03, 0)).multiply(new Matrix4().makeScale(r, 1, r)));
      }
    }
    // Silkscreen, turned into board coordinates.
    const segments = segmentsOfSilk(part);
    for (let i = 0; i < segments.length; i += 4) {
      const a = new Vector3(segments[i], 0, segments[i + 1]).applyMatrix4(place);
      const b = new Vector3(segments[i + 2], 0, segments[i + 3]).applyMatrix4(place);
      lines.push(a.x, THICKNESS + 0.06, a.z, b.x, THICKNESS + 0.06, b.z);
    }
    const body = new Group();
    body.applyMatrix4(place);
    for (const mesh of bodiesOf(part, lookOf(part.footprint, part.ref), materials)) {
      body.add(mesh);
      bodies.push(mesh);
      partOf.set(mesh, part);
    }
    parts.add(body);
  }
  const pads = new Group();
  pads.add(instanced(new BoxGeometry(1, 0.04, 1), goldMaterial, padBoxes));
  pads.add(instanced(new CylinderGeometry(1, 1, 0.04, 20), goldMaterial, padDiscs));
  pads.add(instanced(new CylinderGeometry(1, 1, 0.05, 16), drillMaterial, holes));
  copper.add(pads);

  const silkGeometry = new BufferGeometry();
  silkGeometry.setAttribute('position', new Float32BufferAttribute(lines, 3));
  silk.add(new LineSegments(silkGeometry, new LineBasicMaterial({ color: '#ececec' })));

  // Tracks, vias and the ground plane, once the board is routed.
  if (routed) {
    const track = new BoxGeometry(1, 0.03, 1);
    for (const layer of ['F.Cu', 'B.Cu']) {
      const y = layer === 'F.Cu' ? THICKNESS + 0.025 : -0.025;
      const matrices = routed.tracks
        .filter((t) => t.layer === layer)
        .map((t) => {
          const dx = t.x2 - t.x1;
          const dz = t.y2 - t.y1;
          const length = Math.hypot(dx, dz);
          return new Matrix4().compose(
            new Vector3((t.x1 + t.x2) / 2, y, (t.y1 + t.y2) / 2),
            new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -Math.atan2(dz, dx)),
            new Vector3(length + t.width, 1, t.width),
          );
        });
      copper.add(instanced(track, traceMaterial, matrices));
    }
    const viaMatrices = routed.vias.flatMap((v) => [
      new Matrix4().compose(new Vector3(v.x, THICKNESS + 0.03, v.y), new Quaternion(), new Vector3(v.size / 2, 1, v.size / 2)),
      new Matrix4().compose(new Vector3(v.x, -0.03, v.y), new Quaternion(), new Vector3(v.size / 2, 1, v.size / 2)),
    ]);
    copper.add(instanced(new CylinderGeometry(1, 1, 0.05, 16), goldMaterial, viaMatrices));
    for (const zone of routed.zones) {
      if (zone.points.length < 3) continue;
      const shape = new Shape(zone.points.map(([x, y]) => new Vector2(x, -y)));
      const geometry = new ShapeGeometry(shape);
      geometry.rotateX(-Math.PI / 2);
      const mesh = new Mesh(geometry, planeMaterial);
      mesh.position.y = zone.layer === 'F.Cu' ? THICKNESS + 0.012 : -0.012;
      plane.add(mesh);
    }
  }

  // Not routed yet: show the connections still to route as thin lines over the board, so the
  // branches of the circuit can be followed. Power nets are yellow, the rest cyan.
  if (!routed) {
    const links = ratsnest(view, {});
    const byKind = [
      { colour: '#facc15', rows: links.filter((l) => view.power_nets.includes(l.net)) },
      { colour: '#22d3ee', rows: links.filter((l) => !view.power_nets.includes(l.net)) },
    ];
    for (const { colour, rows } of byKind) {
      if (!rows.length) continue;
      const geometry = new BufferGeometry();
      geometry.setAttribute(
        'position',
        new Float32BufferAttribute(rows.flatMap((l) => [l.x1, THICKNESS + 0.2, l.y1, l.x2, THICKNESS + 0.2, l.y2]), 3),
      );
      const lineMaterial = new LineBasicMaterial({ color: colour, depthTest: false, transparent: true });
      const lines3d = new LineSegments(geometry, lineMaterial);
      lines3d.renderOrder = 10;
      copper.add(lines3d);
    }
  }

  root.add(copper, plane, silk, parts);
  // Board coordinates have their origin at the top-left corner: move it to the centre.
  root.position.set(-view.width / 2, 0, -view.height / 2);
  root.updateMatrixWorld(true);
  return { root, layers: { copper, plane, silk, parts }, bodies, partOf, width: view.width, height: view.height };
}
