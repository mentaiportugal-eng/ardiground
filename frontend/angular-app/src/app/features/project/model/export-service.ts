import { BufferGeometry, Matrix4, Mesh, Ray, Vector3, DoubleSide } from 'three';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { MeshBVH } from 'three-mesh-bvh';
import { BuiltEnclosure } from './enclosure-geometry';
import { analyze, cross, MeshAnalysis, sub, unit, V3 } from './geometry-analysis';

export type CheckLevel = 'ok' | 'warning' | 'error';

export interface ExportCheck {
  code: string;
  level: CheckLevel;
  message: string;
}

export interface NamedBody {
  name: string;
  geometry: BufferGeometry;
}

const MIN_WALL_MM = 1.2;
const MAX_BED_MM = 250;
const SAMPLE_LIMIT = 1500;

export function exportBodies(model: BuiltEnclosure): NamedBody[] {
  return [
    { name: 'case', geometry: model.tray },
    { name: 'lid', geometry: model.lid },
    ...model.free.map((f) => ({ name: f.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || f.id, geometry: f.geometry })),
  ];
}

/** Thinnest material found by firing rays inward from sampled surface points. */
function minimumThickness(geometry: BufferGeometry, analysis: MeshAnalysis): number | null {
  const bvh = new MeshBVH(geometry.index ? geometry : geometry.clone());
  const usable = analysis.triangles.filter((_, i) => analysis.triangleRegion[i] >= 0);
  const step = Math.max(1, Math.floor(usable.length / SAMPLE_LIMIT));
  let smallest: number | null = null;
  for (let i = 0; i < usable.length; i += step) {
    const [a, b, c] = usable[i].map((v) => analysis.points[v]);
    const normal = unit(cross(sub(b, a), sub(c, a)));
    const center: V3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    const origin = new Vector3(center[0] - normal[0] * 0.01, center[1] - normal[1] * 0.01, center[2] - normal[2] * 0.01);
    const ray = new Ray(origin, new Vector3(-normal[0], -normal[1], -normal[2]));
    const hit = bvh.raycastFirst(ray, DoubleSide, 0.01, 1000);
    if (hit && (smallest === null || hit.distance < smallest)) smallest = hit.distance;
  }
  return smallest;
}

export function runExportChecks(model: BuiltEnclosure): ExportCheck[] {
  const checks: ExportCheck[] = [];
  const add = (code: string, level: CheckLevel, message: string) => checks.push({ code, level, message });
  for (const failure of model.failed) add('feature_failed', 'error', `A design step could not be built: ${failure.reason}`);

  for (const body of exportBodies(model)) {
    const analysis = analyze(body.geometry);
    if (analysis.openEdges) add('not_watertight', 'error', `${body.name}: ${analysis.openEdges} open edge(s), so it isn't watertight.`);
    else add('watertight', 'ok', `${body.name}: watertight.`);
    if (analysis.nonManifoldEdges) add('non_manifold', 'error', `${body.name}: ${analysis.nonManifoldEdges} non-manifold edge(s).`);
    const thickness = minimumThickness(body.geometry, analysis);
    if (thickness !== null) {
      if (thickness < MIN_WALL_MM) add('thin_material', 'warning', `${body.name}: material is only ${thickness.toFixed(2)} mm thick in places (under ${MIN_WALL_MM} mm).`);
      else add('thickness', 'ok', `${body.name}: thinnest material is ${thickness.toFixed(1)} mm.`);
    }
  }

  const free = model.free.map((f) => ({ f, bvh: new MeshBVH(f.geometry.index ? f.geometry : f.geometry.clone()) }));
  for (const { f, bvh } of free) {
    for (const other of [model.tray, model.lid]) {
      if (bvh.intersectsGeometry(other.index ? other : other.clone(), new Matrix4())) {
        add('intersecting', 'warning', `${f.name} is a separate body that intersects the case. Join it, or move it clear.`);
        break;
      }
    }
  }
  const { width, depth, height } = model.size;
  if (Math.max(width, depth, height) > MAX_BED_MM) add('too_large', 'warning', `At ${Math.max(width, depth, height).toFixed(0)} mm, this may not fit a common ${MAX_BED_MM} mm printer.`);
  else add('build_volume', 'ok', 'Fits a common printer.');
  return checks;
}

/** STL is written Z-up, the convention for printing; the viewport is Y-up. */
function zUp(geometry: BufferGeometry): BufferGeometry {
  return geometry.clone().applyMatrix4(new Matrix4().makeRotationX(Math.PI / 2));
}

export function toStl(geometry: BufferGeometry): Blob {
  const rotated = zUp(geometry);
  const data = new STLExporter().parse(new Mesh(rotated), { binary: true }) as DataView;
  rotated.dispose();
  return new Blob([data.buffer as ArrayBuffer], { type: 'model/stl' });
}

/** A 3MF package with one mesh object per body, in millimetres. */
export function to3mf(bodies: NamedBody[]): Blob {
  const objects: string[] = [];
  const items: string[] = [];
  bodies.forEach((body, index) => {
    const analysis = analyze(zUp(body.geometry));
    const vertices = analysis.points.map(([x, y, z]) => `<vertex x="${x.toFixed(4)}" y="${y.toFixed(4)}" z="${z.toFixed(4)}"/>`).join('');
    const triangles = analysis.triangles
      .filter((_, i) => analysis.triangleRegion[i] >= 0)
      .map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`)
      .join('');
    const id = index + 1;
    objects.push(`<object id="${id}" name="${body.name.replace(/[^\w -]/g, '')}" type="model"><mesh><vertices>${vertices}</vertices><triangles>${triangles}</triangles></mesh></object>`);
    items.push(`<item objectid="${id}"/>`);
  });
  const model = `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${objects.join('')}</resources><build>${items.join('')}</build></model>`;
  const archive = zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(model),
  });
  return new Blob([archive.buffer as ArrayBuffer], { type: 'model/3mf' });
}
