import { BoxGeometry, BufferAttribute, BufferGeometry } from 'three';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import { describe, expect, it } from 'vitest';
import { analyze, loopsOf, regionNear } from './geometry-analysis';

function cutBox(): BufferGeometry {
  const evaluator = new Evaluator();
  evaluator.attributes = ['position', 'normal', 'uv'];
  const body = new Brush(new BoxGeometry(40, 20, 30));
  const tool = new Brush(new BoxGeometry(10, 40, 10));
  body.updateMatrixWorld();
  tool.updateMatrixWorld();
  return evaluator.evaluate(body, tool, SUBTRACTION).geometry;
}

function openBox(): BufferGeometry {
  const geometry = new BoxGeometry(10, 10, 10).toNonIndexed();
  const position = geometry.getAttribute('position');
  const kept = new Float32Array(position.array.slice(0, position.count * 3 - 18));
  const open = new BufferGeometry();
  open.setAttribute('position', new BufferAttribute(kept, 3));
  return open;
}

describe('mesh analysis', () => {
  it('finds a cube is watertight and has six faces, twelve edges, eight corners', () => {
    const analysis = analyze(new BoxGeometry(10, 10, 10));
    expect(analysis.openEdges).toBe(0);
    expect(analysis.nonManifoldEdges).toBe(0);
    expect(analysis.regions).toHaveLength(6);
    expect(analysis.edges).toHaveLength(12);
    expect(analysis.vertices).toHaveLength(8);
  });

  it('reports a mesh with a missing face as open', () => {
    expect(analyze(openBox()).openEdges).toBeGreaterThan(0);
  });

  it('reports two solids touching along one edge as non-manifold', () => {
    const a = new BoxGeometry(10, 10, 10).translate(5, 5, 0).toNonIndexed();
    const b = new BoxGeometry(10, 10, 10).translate(-5, -5, 0).toNonIndexed();
    const joined = new BufferGeometry();
    const pa = a.getAttribute('position').array as Float32Array;
    const pb = b.getAttribute('position').array as Float32Array;
    const all = new Float32Array(pa.length + pb.length);
    all.set(pa);
    all.set(pb, pa.length);
    joined.setAttribute('position', new BufferAttribute(all, 3));
    expect(analyze(joined).nonManifoldEdges).toBeGreaterThan(0);
  });

  it('stays watertight through a boolean despite T-junctions', () => {
    expect(analyze(cutBox()).openEdges).toBe(0);
  });

  it('gives a face with a hole an outer outline and an inner one', () => {
    const analysis = analyze(cutBox());
    const top = regionNear(analysis, [15, 10, 0], [0, 1, 0])!;
    expect(analysis.regions[top].area).toBeCloseTo(40 * 30 - 100, 3);
    const loops = loopsOf(analysis, top);
    expect(loops).toHaveLength(2);
    expect(loops[0]).toHaveLength(4);
  });

  it('finds no face where none exists', () => {
    expect(regionNear(analyze(new BoxGeometry(10, 10, 10)), [50, 5, 0], [0, 1, 0])).toBeNull();
  });
});
