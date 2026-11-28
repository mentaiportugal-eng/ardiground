import { AfterViewInit, ChangeDetectionStrategy, Component, effect, ElementRef, input, OnDestroy, output, signal, untracked, viewChild } from '@angular/core';
import {
  AmbientLight,
  AxesHelper,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Camera,
  DirectionalLight,
  EdgesGeometry,
  Euler,
  ExtrudeGeometry,
  GridHelper,
  Group,
  InstancedMesh,
  Line,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  Path,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Scene,
  Shape,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ModelResolution } from '../../../core/api';
import { BuiltEnclosure, Feature } from './enclosure-geometry';
import { analyze, MeshAnalysis, ModelEdge, Region, V3 } from './geometry-analysis';
import { TranslatePipe } from '../../../core/i18n';

export type ModelTool =
  | 'object' | 'face' | 'edge' | 'vertex' | 'move' | 'rotate' | 'scale'
  | 'extrude' | 'inset' | 'pushpull' | 'cut' | 'measure';
export type CameraView = 'iso' | 'top' | 'side' | 'front';

export type ModelSelection =
  | { type: 'body'; id: 'case' | 'lid' }
  | { type: 'feature'; id: string }
  | { type: 'face'; body: 'case' | 'lid'; point: V3; normal: V3; area: number; span: V3; region: number }
  | { type: 'edge'; body: 'case' | 'lid'; edge: ModelEdge }
  | { type: 'vertex'; body: 'case' | 'lid'; point: V3 }
  | null;

const DIRECTIONS: Record<CameraView, [number, number, number]> = {
  iso: [1, 0.85, 1.25],
  top: [0.001, 1, 0.001],
  side: [1, 0.05, 0.001],
  front: [0.001, 0.05, 1],
};
const PICK_PIXELS = 12;
const CLICK_PIXELS = 4;
const PCB_THICKNESS_MM = 1.6;
const PIN_HEIGHT_MM = 8.5;
const METRES_TO_MM = 1000;
const HIGHLIGHT = 0xf77f00;
const TOOL_ACTS_ON_FACE = new Set<ModelTool>(['face', 'extrude', 'inset', 'pushpull', 'cut']);

interface Label {
  id: string;
  x: number;
  y: number;
  text: string;
}

/** The interactive view. It shows a built model and reports what the user points at or drags. */
@Component({
  selector: 'app-model-viewport',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #canvas data-testid="enclosure-canvas" [attr.aria-label]="'3D model of the enclosure' | t" [hidden]="failed()"
      (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)"></canvas>
    @for (label of labels(); track label.id) {
      <span class="label mono" [attr.data-label]="label.id" [style.left.px]="label.x" [style.top.px]="label.y">{{ label.text | t }}</span>
    }
    @if (failed()) { <p class="small muted none">{{ 'This browser couldn\\'t start 3D graphics (WebGL).' | t }}</p> }
  `,
  styles: `
    :host { position: relative; display: block; width: 100%; height: 100%; overflow: hidden; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; }
    .label { position: absolute; padding: 0 4px; border-radius: 3px; background: rgb(29 28 25 / 82%); color: #fff; font-size: 11px; transform: translate(-50%, -50%); pointer-events: none; white-space: nowrap; }
    .none { padding: 16px; }
  `,
})
export class ModelViewport implements AfterViewInit, OnDestroy {
  readonly model = input.required<BuiltEnclosure | null>();
  readonly caseColor = input('#eae2b7');
  readonly exploded = input(false);
  readonly tool = input<ModelTool>('object');
  readonly selection = input<ModelSelection>(null);
  readonly showHardware = input(false);
  readonly hardware = input<ModelResolution['placements']>([]);
  readonly orthographic = input(false);
  readonly showDimensions = input(true);
  readonly snapped = input(0.5);

  readonly picked = output<{ selection: ModelSelection; additive: boolean }>();
  readonly faceDragged = output<{ face: Extract<ModelSelection, { type: 'face' }>; distance: number }>();
  readonly faceClicked = output<Extract<ModelSelection, { type: 'face' }>>();
  readonly transformed = output<{ id: string; position: V3; rotation: V3; scale: V3 }>();
  readonly measured = output<V3>();

  protected readonly failed = signal(false);
  protected readonly labels = signal<Label[]>([]);
  readonly measurePoints = input<V3[]>([]);

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private renderer?: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly perspective = new PerspectiveCamera(36, 1, 1, 8000);
  private readonly ortho = new OrthographicCamera(-100, 100, 100, -100, 1, 8000);
  private camera: Camera = this.perspective;
  private orbit?: OrbitControls;
  private gizmo?: TransformControls;
  private observer?: ResizeObserver;
  private readonly bodies = new Group();
  private readonly overlays = new Group();
  private readonly proxies = new Group();
  private readonly ray = new Raycaster();
  private readonly analyses = new WeakMap<BufferGeometry, MeshAnalysis>();
  private readonly ready = signal(false);
  private framed = false;
  private rebuilds = 0;
  private readonly hardwareModels = new Map<string, Promise<GLTF>>();
  private gizmoDragging = false;
  private press: { x: number; y: number; face: Extract<ModelSelection, { type: 'face' }> | null; screen: Vector2 | null; distance: number } | null = null;

  /** The floor: under the box, or under a vehicle's wheels. */
  private readonly grid = new GridHelper(400, 40, 0x38506a, 0x1b3a52);

  constructor() {
    this.grid.position.y = -0.05;
    this.scene.add(this.grid, new AxesHelper(30), this.bodies, this.proxies, this.overlays, new AmbientLight(0xffffff, 1.1));
    const key = new DirectionalLight(0xffffff, 2.2);
    key.position.set(1, 2, 1.5);
    const fill = new DirectionalLight(0xfcbf49, 0.6);
    fill.position.set(-2, 0.5, -1);
    this.scene.add(key, fill);

    effect(() => {
      const model = this.model();
      this.caseColor();
      this.exploded();
      this.showHardware();
      this.hardware();
      if (this.ready() && !this.gizmoDragging) untracked(() => this.rebuild(model));
    });
    effect(() => {
      this.selection();
      this.measurePoints();
      this.tool();
      this.model();
      this.showDimensions();
      if (this.ready()) untracked(() => this.refreshOverlays());
    });
    effect(() => {
      const useOrtho = this.orthographic();
      if (this.ready()) untracked(() => this.switchCamera(useOrtho));
    });
  }

  ngAfterViewInit(): void {
    const canvas = this.canvas().nativeElement;
    try {
      this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch {
      this.failed.set(true);
      return;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.addEventListener('change', () => this.render());
    this.gizmo = new TransformControls(this.camera, canvas);
    this.gizmo.addEventListener('change', () => this.render());
    this.gizmo.addEventListener('dragging-changed', (event) => {
      const dragging = Boolean(event.value);
      this.gizmoDragging = dragging;
      this.orbit!.enabled = !dragging;
      if (!dragging) this.commitGizmo();
    });
    this.scene.add(this.gizmo.getHelper());
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas.parentElement!);
    this.resize();
    this.ready.set(true);
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    this.orbit?.dispose();
    this.gizmo?.detach();
    this.gizmo?.dispose();
    this.renderer?.dispose();
  }

  setView(view: CameraView): void {
    const box = new Box3().setFromObject(this.bodies);
    if (box.isEmpty()) return;
    const center = box.getCenter(new Vector3());
    const radius = box.getSize(new Vector3()).length() / 2;
    const distance = (radius / Math.sin((this.perspective.fov * Math.PI) / 360)) * 1.25;
    const direction = new Vector3(...DIRECTIONS[view]).normalize();
    for (const camera of [this.perspective, this.ortho]) {
      camera.position.copy(center).addScaledVector(direction, distance);
      camera.lookAt(center);
    }
    const aspect = this.aspect();
    this.ortho.top = radius * 1.25;
    this.ortho.bottom = -radius * 1.25;
    this.ortho.left = -radius * 1.25 * aspect;
    this.ortho.right = radius * 1.25 * aspect;
    this.ortho.zoom = 1;
    this.ortho.updateProjectionMatrix();
    if (this.orbit) {
      this.orbit.target.copy(center);
      this.orbit.update();
    }
    this.render();
  }

  private switchCamera(useOrtho: boolean): void {
    this.camera = useOrtho ? this.ortho : this.perspective;
    if (this.orbit) this.orbit.object = this.camera;
    if (this.gizmo) this.gizmo.camera = this.camera;
    this.render();
  }

  private aspect(): number {
    const parent = this.canvas().nativeElement.parentElement!;
    return parent.clientWidth / Math.max(parent.clientHeight, 1);
  }

  private clearGroup(group: Group): void {
    for (const child of [...group.children]) {
      group.remove(child);
      const material = (child as Mesh).material as MeshBasicMaterial | undefined;
      material?.dispose?.();
    }
  }

  private lidLift(model: BuiltEnclosure): number {
    return this.exploded() ? model.size.height * 0.9 : 0;
  }

  private rebuild(model: BuiltEnclosure | null): void {
    this.rebuilds++;
    this.clearGroup(this.bodies);
    this.clearGroup(this.proxies);
    this.grid.position.y = (model?.groundY ?? 0) - 0.05;
    if (model) {
      const lift = this.lidLift(model);
      const shell = (geometry: BufferGeometry, id: 'case' | 'lid', y: number) => {
        const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: this.caseColor(), roughness: 0.72, metalness: 0.02, flatShading: true }));
        mesh.position.y = y;
        mesh.userData = { body: id };
        this.bodies.add(mesh);
      };
      shell(model.tray, 'case', 0);
      shell(model.lid, 'lid', lift);
      for (const free of model.free) {
        const mesh = new Mesh(free.geometry, new MeshStandardMaterial({ color: free.color, roughness: 0.6, flatShading: true }));
        mesh.userData = { feature: free.id };
        this.bodies.add(mesh);
      }
      for (const d of model.decorations) {
        const mesh = new Mesh(d.geometry, new MeshStandardMaterial({ color: d.color, roughness: 0.5 }));
        mesh.position.set(d.x, d.y + (d.onLid ? lift : 0), d.z);
        mesh.userData = { decoration: true };
        this.bodies.add(mesh);
      }
      for (const proxy of model.proxies) this.proxies.add(this.proxyMesh(proxy.geometry, proxy.matrix, proxy.feature));
      if (this.showHardware()) this.drawHardware();
    }
    if (!this.framed && model) {
      this.framed = true;
      this.setView('iso');
    }
    this.refreshOverlays();
  }

  private proxyMesh(geometry: BufferGeometry, matrix: Matrix4, feature: Feature): Mesh {
    const cutter = feature.kind === 'opening' || feature.operation === 'subtract';
    const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: cutter ? 0xd62828 : 0xf77f00, transparent: true, opacity: 0, depthWrite: false }));
    const position = new Vector3();
    const rotation = new Quaternion();
    const size = new Vector3();
    matrix.decompose(position, rotation, size);
    mesh.position.copy(position);
    mesh.quaternion.copy(rotation);
    mesh.userData = { feature: feature.id };
    return mesh;
  }

  private drawHardware(): void {
    for (const placed of this.hardware()) {
      const geometry = new BufferGeometry();
      const hw = placed.length / 2;
      const hd = placed.width / 2;
      const corners = [-hw, hw].flatMap((x) => [-hd, hd].flatMap((z) => [0, placed.height].flatMap((y) => [x, y, z])));
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(corners), 3));
      geometry.setIndex([0, 1, 1, 3, 3, 2, 2, 0, 4, 5, 5, 7, 7, 6, 6, 4, 0, 4, 1, 5, 2, 6, 3, 7]);
      const box = new LineSegments(geometry, new LineBasicMaterial({ color: 0x38bdf8 }));
      box.position.set(placed.x, placed.y, placed.z);
      this.proxies.add(box);
      if (placed.model_url) this.drawHardwareModel(placed, placed.model_url);
      else if (placed.mechanical) this.drawBoard(placed, placed.mechanical);
    }
  }

  /** The product's realistic model. If the file can't be loaded, the board is drawn from its record instead. */
  private drawHardwareModel(placed: ModelResolution['placements'][number], url: string): void {
    const rebuild = this.rebuilds;
    let model = this.hardwareModels.get(url);
    if (!model) {
      model = new GLTFLoader().loadAsync(url);
      this.hardwareModels.set(url, model);
    }
    model.then(
      (gltf) => {
        if (rebuild !== this.rebuilds) return;
        const instance = gltf.scene.clone(true);
        instance.scale.setScalar(METRES_TO_MM);
        instance.position.set(placed.x, placed.y, placed.z);
        instance.userData = { hardware: placed.key, hardwareModel: true };
        this.proxies.add(instance);
        this.render();
      },
      () => {
        this.hardwareModels.delete(url);
        if (rebuild === this.rebuilds && placed.mechanical) {
          this.drawBoard(placed, placed.mechanical);
          this.render();
        }
      },
    );
  }

  /** The board's real outline, mounting holes and pin positions, from its catalogue record. */
  private drawBoard(placed: ModelResolution['placements'][number], board: NonNullable<ModelResolution['placements'][number]['mechanical']>): void {
    const shape = new Shape();
    shape.moveTo(0, 0);
    shape.lineTo(board.length_mm, 0);
    shape.lineTo(board.length_mm, board.width_mm);
    shape.lineTo(0, board.width_mm);
    shape.closePath();
    for (const hole of board.holes ?? []) {
      const path = new Path();
      path.absarc(hole.x, hole.y, hole.diameter / 2, 0, Math.PI * 2, false);
      shape.holes.push(path);
    }
    const pcb = new Mesh(
      new ExtrudeGeometry(shape, { depth: PCB_THICKNESS_MM, bevelEnabled: false }),
      new MeshStandardMaterial({ color: 0x0f7f8a, roughness: 0.7 }),
    );
    // The shape is drawn in x and y; laying it flat maps its y onto the case's z.
    pcb.rotation.x = Math.PI / 2;
    pcb.position.set(placed.x - board.length_mm / 2, placed.y + PCB_THICKNESS_MM, placed.z - board.width_mm / 2);
    pcb.userData = { hardware: placed.key, boardMesh: true };
    this.proxies.add(pcb);
    const pinMaterial = new MeshStandardMaterial({ color: 0xd4af37, metalness: 0.6, roughness: 0.4 });
    const through = (board.pads ?? []).filter((pad) => pad.through);
    if (!through.length) return;
    const pins = new InstancedMesh(new BoxGeometry(0.64, PIN_HEIGHT_MM, 0.64), pinMaterial, through.length);
    const matrix = new Matrix4();
    through.forEach((pad, index) => {
      matrix.makeTranslation(placed.x - board.length_mm / 2 + pad.x, placed.y + PCB_THICKNESS_MM + PIN_HEIGHT_MM / 2, placed.z - board.width_mm / 2 + pad.y);
      pins.setMatrixAt(index, matrix);
    });
    pins.userData = { hardware: placed.key };
    this.proxies.add(pins);
  }

  private analysisOf(geometry: BufferGeometry): MeshAnalysis {
    let analysis = this.analyses.get(geometry);
    if (!analysis) {
      analysis = analyze(geometry);
      this.analyses.set(geometry, analysis);
    }
    return analysis;
  }

  private refreshOverlays(): void {
    this.clearGroup(this.overlays);
    const model = this.model();
    const selection = this.selection();
    this.gizmo?.detach();
    if (model && selection) this.drawSelection(model, selection);
    this.updateGizmo();
    for (const point of this.measurePoints()) this.dot(point, 0x38bdf8);
    if (this.measurePoints().length === 2) this.line(this.measurePoints()[0], this.measurePoints()[1], 0x38bdf8);
    if (model && this.showDimensions()) this.drawDimensions(model);
    this.render();
  }

  private updateGizmo(): void {
    const selection = this.selection();
    const tool = this.tool();
    if (!this.gizmo || selection?.type !== 'feature' || !['move', 'rotate', 'scale'].includes(tool)) return;
    const target = this.proxies.children.find((c) => c.userData['feature'] === selection.id);
    if (!target) return;
    this.gizmo.setMode(tool === 'move' ? 'translate' : (tool as 'rotate' | 'scale'));
    this.gizmo.attach(target);
    const mesh = target as Mesh;
    (mesh.material as MeshBasicMaterial).opacity = 0.35;
  }

  private commitGizmo(): void {
    const object = this.gizmo?.object;
    if (!object) return;
    const euler = new Euler().setFromQuaternion(object.quaternion, 'XYZ');
    const degrees = (v: number) => Math.round((v * 180) / Math.PI);
    this.transformed.emit({
      id: object.userData['feature'],
      position: [object.position.x, object.position.y, object.position.z].map((v) => Math.round(v * 100) / 100) as V3,
      rotation: [degrees(euler.x), degrees(euler.y), degrees(euler.z)],
      scale: [object.scale.x, object.scale.y, object.scale.z],
    });
    object.scale.set(1, 1, 1);
  }

  private dot(point: V3, color: number): void {
    const mesh = new Mesh(new SphereGeometry(1.1, 12, 12), new MeshBasicMaterial({ color, depthTest: false }));
    mesh.position.set(...point);
    mesh.renderOrder = 10;
    this.overlays.add(mesh);
  }

  private line(a: V3, b: V3, color: number): void {
    const geometry = new BufferGeometry().setFromPoints([new Vector3(...a), new Vector3(...b)]);
    const line = new Line(geometry, new LineBasicMaterial({ color, depthTest: false }));
    line.renderOrder = 10;
    this.overlays.add(line);
  }

  private bodyGeometry(model: BuiltEnclosure, body: 'case' | 'lid'): BufferGeometry {
    return body === 'lid' ? model.lid : model.tray;
  }

  private drawSelection(model: BuiltEnclosure, selection: NonNullable<ModelSelection>): void {
    if (selection.type === 'feature') {
      const proxy = this.proxies.children.find((c) => c.userData['feature'] === selection.id) as Mesh | undefined;
      if (proxy) {
        const edges = new LineSegments(new EdgesGeometry(proxy.geometry, 20), new LineBasicMaterial({ color: HIGHLIGHT }));
        edges.position.copy(proxy.position);
        edges.quaternion.copy(proxy.quaternion);
        this.overlays.add(edges);
      }
      return;
    }
    if (selection.type === 'body') {
      const geometry = this.bodyGeometry(model, selection.id);
      const edges = new LineSegments(new EdgesGeometry(geometry, 25), new LineBasicMaterial({ color: HIGHLIGHT }));
      if (selection.id === 'lid') edges.position.y = this.lidLift(model);
      this.overlays.add(edges);
      return;
    }
    const lift = selection.body === 'lid' ? this.lidLift(model) : 0;
    if (selection.type === 'face') {
      const analysis = this.analysisOf(this.bodyGeometry(model, selection.body));
      const region: Region | undefined = analysis.regions[selection.region];
      if (!region) return;
      const positions = region.triangles.flatMap((t) => analysis.triangles[t].flatMap((v) => analysis.points[v]));
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
      const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: HIGHLIGHT, transparent: true, opacity: 0.5, depthWrite: false, side: 2, polygonOffset: true, polygonOffsetFactor: -2 }));
      mesh.position.y = lift;
      this.overlays.add(mesh);
    } else if (selection.type === 'edge') {
      this.line(selection.edge.a, selection.edge.b, HIGHLIGHT);
    } else {
      this.dot(selection.point, HIGHLIGHT);
    }
  }

  private project(point: V3): { x: number; y: number } {
    const canvas = this.canvas().nativeElement;
    const v = new Vector3(...point).project(this.camera);
    return { x: ((v.x + 1) / 2) * canvas.clientWidth, y: ((1 - v.y) / 2) * canvas.clientHeight };
  }

  private drawDimensions(model: BuiltEnclosure): void {
    const { width, depth, height } = model.size;
    const front = depth / 2 + 8;
    const right = width / 2 + 8;
    this.line([-width / 2, 0, front], [width / 2, 0, front], 0xfcbf49);
    this.line([right, 0, -depth / 2], [right, 0, depth / 2], 0xfcbf49);
    this.line([right, 0, front], [right, height, front], 0xfcbf49);
  }

  private updateLabels(): void {
    const model = this.model();
    const labels: Label[] = [];
    if (model && this.showDimensions()) {
      const { width, depth, height } = model.size;
      const front = depth / 2 + 8;
      const right = width / 2 + 8;
      const add = (id: string, point: V3, text: string) => labels.push({ id, ...this.project(point), text });
      add('width', [0, 0, front], `${width.toFixed(1)} mm`);
      add('depth', [right, 0, 0], `${depth.toFixed(1)} mm`);
      add('height', [right, height / 2, front], `${height.toFixed(1)} mm`);
    }
    const points = this.measurePoints();
    if (points.length === 2) {
      const [a, b] = points;
      const middle: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const span = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      labels.push({ id: 'measure', ...this.project(middle), text: `${span.toFixed(2)} mm` });
    }
    if (this.press?.face && this.press.distance) {
      labels.push({ id: 'drag', ...this.project(this.press.face.point), text: `${this.press.distance > 0 ? '+' : ''}${this.press.distance} mm` });
    }
    this.labels.set(labels);
  }

  private rayFrom(event: PointerEvent): void {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    const point = new Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(point, this.camera);
  }

  private hitBody(): { body: 'case' | 'lid'; faceIndex: number; point: Vector3 } | null {
    const hits = this.ray.intersectObjects(this.bodies.children.filter((c) => c.userData['body']));
    const hit = hits[0];
    return hit && hit.faceIndex != null ? { body: hit.object.userData['body'], faceIndex: hit.faceIndex, point: hit.point } : null;
  }

  private facePick(): Extract<ModelSelection, { type: 'face' }> | null {
    const model = this.model();
    const hit = this.hitBody();
    if (!model || !hit) return null;
    const analysis = this.analysisOf(this.bodyGeometry(model, hit.body));
    const regionId = analysis.triangleRegion[hit.faceIndex];
    if (regionId < 0) return null;
    const region = analysis.regions[regionId];
    const lift = hit.body === 'lid' ? this.lidLift(model) : 0;
    return { type: 'face', body: hit.body, point: [hit.point.x, hit.point.y - lift, hit.point.z], normal: region.normal, area: region.area, span: region.span, region: regionId };
  }

  private nearestScreen<T>(items: T[], at: (item: T) => number): T | null {
    let best: T | null = null;
    let bestPixels = PICK_PIXELS;
    for (const item of items) {
      const pixels = at(item);
      if (pixels < bestPixels) {
        bestPixels = pixels;
        best = item;
      }
    }
    return best;
  }

  private pickElement(event: PointerEvent, kind: 'edge' | 'vertex'): ModelSelection {
    const model = this.model();
    if (!model) return null;
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    const mouse = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const lift = this.lidLift(model);
    for (const body of ['lid', 'case'] as const) {
      const analysis = this.analysisOf(this.bodyGeometry(model, body));
      const y = body === 'lid' ? lift : 0;
      const screen = (p: V3) => this.project([p[0], p[1] + y, p[2]]);
      if (kind === 'vertex') {
        const point = this.nearestScreen(analysis.vertices, (v) => {
          const s = screen(v);
          return Math.hypot(s.x - mouse.x, s.y - mouse.y);
        });
        if (point) return { type: 'vertex', body, point };
      } else {
        const edge = this.nearestScreen(analysis.edges, (e) => {
          const a = screen(e.a);
          const b = screen(e.b);
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const t = Math.max(0, Math.min(1, ((mouse.x - a.x) * dx + (mouse.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
          return Math.hypot(a.x + t * dx - mouse.x, a.y + t * dy - mouse.y);
        });
        if (edge) return { type: 'edge', body, edge };
      }
    }
    return null;
  }

  protected down(event: PointerEvent): void {
    const tool = this.tool();
    this.press = { x: event.clientX, y: event.clientY, face: null, screen: null, distance: 0 };
    if (tool !== 'extrude' && tool !== 'pushpull') return;
    this.rayFrom(event);
    const face = this.facePick();
    if (!face) return;
    this.press.face = face;
    if (this.orbit) this.orbit.enabled = false;
    const a = this.project(face.point);
    const n = face.normal;
    const b = this.project([face.point[0] + n[0], face.point[1] + n[1], face.point[2] + n[2]]);
    this.press.screen = new Vector2(b.x - a.x, b.y - a.y);
  }

  protected move(event: PointerEvent): void {
    const press = this.press;
    if (!press?.face || !press.screen) return;
    const delta = new Vector2(event.clientX - press.x, event.clientY - press.y);
    const perMm = press.screen.lengthSq();
    if (perMm < 1e-4) return;
    const raw = delta.dot(press.screen) / perMm;
    const step = this.snapped();
    let distance = Math.round(raw / step) * step;
    if (this.tool() === 'extrude') distance = Math.max(0, distance);
    press.distance = distance;
    this.updateLabels();
  }

  protected up(event: PointerEvent): void {
    const press = this.press;
    this.press = null;
    if (this.orbit) this.orbit.enabled = true;
    if (!press) return;
    if (press.face && press.distance) {
      this.faceDragged.emit({ face: press.face, distance: press.distance });
      this.updateLabels();
      return;
    }
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > CLICK_PIXELS || this.gizmo?.dragging) return;
    this.click(event);
  }

  private click(event: PointerEvent): void {
    const tool = this.tool();
    this.rayFrom(event);
    if (tool === 'measure') {
      const model = this.model();
      const hit = this.hitBody();
      if (!hit || !model) return;
      const element = this.pickElement(event, 'vertex');
      if (element?.type === 'vertex') this.measured.emit(element.point);
      else this.measured.emit([hit.point.x, hit.point.y, hit.point.z]);
      return;
    }
    if (TOOL_ACTS_ON_FACE.has(tool)) {
      const face = this.facePick();
      if (tool === 'face' || !face) this.picked.emit({ selection: face, additive: false });
      else this.faceClicked.emit(face);
      return;
    }
    if (tool === 'edge' || tool === 'vertex') {
      this.picked.emit({ selection: this.pickElement(event, tool), additive: false });
      return;
    }
    const proxyHit = this.ray.intersectObjects(this.proxies.children.filter((c) => c.userData['feature']))[0];
    if (proxyHit) {
      this.picked.emit({ selection: { type: 'feature', id: proxyHit.object.userData['feature'] }, additive: event.shiftKey });
      return;
    }
    const hit = this.hitBody();
    this.picked.emit({ selection: hit ? { type: 'body', id: hit.body } : null, additive: false });
  }

  private resize(): void {
    const parent = this.canvas().nativeElement.parentElement!;
    const width = parent.clientWidth;
    const height = parent.clientHeight;
    if (!this.renderer || !width || !height) return;
    this.renderer.setSize(width, height, false);
    this.perspective.aspect = width / height;
    this.perspective.updateProjectionMatrix();
    const halfHeight = this.ortho.top;
    this.ortho.left = -halfHeight * (width / height);
    this.ortho.right = halfHeight * (width / height);
    this.ortho.updateProjectionMatrix();
    this.render();
  }

  private render(): void {
    if (!this.renderer) return;
    this.renderer.render(this.scene, this.camera);
    this.updateLabels();
  }
}
