import { AfterViewInit, ChangeDetectionStrategy, Component, computed, effect, ElementRef, HostListener, inject, input, OnDestroy, output, signal, untracked, viewChild } from '@angular/core';
import {
  ACESFilmicToneMapping,
  Box3,
  Box3Helper,
  BoxGeometry,
  CanvasTexture,
  CubicBezierCurve3,
  Group,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Plane,
  PMREMGenerator,
  Raycaster,
  RepeatWrapping,
  Scene,
  SphereGeometry,
  Sprite,
  SRGBColorSpace,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CircuitTool, LivePart, Selection } from './circuit-canvas';
import { CircuitUnit, CircuitWire, PinEnd, PinSide, Placement, placedBox, UnitPin } from './circuit-model';
import { HIGHLIGHT, LiveHandles, MODULE_PIN_TOP_MM, PartBuilder, pinLocalMm, UNITS_PER_MM } from './part-models';
import { segmentsToText } from './seven-segment';
import { I18n, Params, TranslatePipe } from '../../../core/i18n';
import { LayoutState } from '../../../core/layout-state';
import { Icon } from '../../../shared/icon';
import { BenchScene } from './bench-scene';

/** Where the camera looks from, for each preset. */
const VIEWS = {
  iso: new Vector3(0.1, 0.85, 0.75).normalize(),
  top: new Vector3(0, 1, 0.0001).normalize(),
  front: new Vector3(0, 0.32, 1).normalize(),
  side: new Vector3(1, 0.32, 0.02).normalize(),
} as const;
type View = keyof typeof VIEWS;
const VIEW_BUTTONS: { id: View; label: string }[] = [
  { id: 'iso', label: '3/4' },
  { id: 'top', label: 'Top' },
  { id: 'front', label: 'Front' },
  { id: 'side', label: 'Side' },
];
const FLIGHT_MS = 650;
/** A live LED's light on its surroundings (candela, the scene being in millimetres). */
const LED_LIGHT = 650;
const FLOOR_ART = new Set(['led', 'button', 'buzzer']);
const HEADER_TOP_MM = 10.1;
const FLOOR_PIN_MM = 0.8;
const BREADBOARD_MM = 8;
const DRAG_START_PIXELS = 4;
const PIN_PICK_PIXELS = 16;
const BUTTON_TRAVEL_MM = 0.9;
const TOP_OF_LED_MM = 3.2;
const SOUND_RING_SECONDS = 0.7;
const SIDE_DIRECTION: Record<PinSide, [number, number]> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

/** What the tab needs from this view; it is loaded on demand, so the tab can't import the class. */
export interface Circuit3DApi {
  pointAt(clientX: number, clientY: number): { x: number; y: number } | undefined;
}

interface BoardLight {
  which: 'power' | 'l';
  colour: number;
  materials: MeshStandardMaterial[];
  halo: Sprite;
}

interface PlacedPin {
  end: PinEnd;
  point: Vector3;
  exit: Vector3;
}

/** True when WebGL is drawn by the CPU (SwiftShader, llvmpipe), as in browsers without a GPU. */
function softwareRenderer(renderer: WebGLRenderer): boolean {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  return /swiftshader|llvmpipe|software|basic render/i.test(name);
}

/** Clockwise as seen from above, matching the canvas. */
export function turn(x: number, z: number, degrees: number): { x: number; z: number } {
  const a = (degrees * Math.PI) / 180;
  return { x: x * Math.cos(a) - z * Math.sin(a), z: x * Math.sin(a) + z * Math.cos(a) };
}

function pinTop(art: string): number {
  if (art === 'uno') return HEADER_TOP_MM;
  return FLOOR_ART.has(art) ? FLOOR_PIN_MM : MODULE_PIN_TOP_MM;
}

/** The 3D view of the circuit. It draws the same data as the other views and reports the same edits. */
@Component({
  selector: 'app-circuit-3d',
  imports: [TranslatePipe, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #canvas data-testid="circuit-3d-canvas" role="application" [attr.aria-label]="'3D view of the circuit' | t" [class.wiring]="tool() === 'wire'" [class.deleting]="tool() === 'delete'" [hidden]="failed()"
      (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (pointercancel)="up($event)" (pointerleave)="leave()"></canvas>
    @for (l of labels(); track l.key) {
      <span class="tag" [style.left.px]="l.x" [style.top.px]="l.y" [attr.data-label]="l.key">
        @if (l.name) { <span class="tag-name">{{ l.name | t }}</span> }
        @if (l.meter; as m) { <span [class]="'tag-meter mono ' + m.level" [attr.data-meter3d]="l.key">{{ m.text | t }}</span> }
      </span>
    }
    @if (pinLabel(); as label) { <span class="pin-label mono" data-testid="circuit-3d-pin" [style.left.px]="label.x" [style.top.px]="label.y">{{ label.text | t }}</span> }
    @if (failed()) { <p class="fail small">{{ 'This browser couldn\\'t start 3D graphics (WebGL).' | t }}</p> }
    @else {
      <p class="visually-hidden" data-testid="circuit-3d-status">{{ status() | t }}</p>
      <p class="note small" data-testid="circuit-3d-note">{{ help() | t }} {{ note() | t }}</p>
      <div class="dock" role="toolbar" [attr.aria-label]="'3D view' | t">
        <div class="seg" role="radiogroup" [attr.aria-label]="'Camera' | t">
          @for (v of viewButtons; track v.id) {
            <button type="button" role="radio" [class.on]="view() === v.id" [attr.aria-checked]="view() === v.id" [attr.data-testid]="'circuit-3d-view-' + v.id" (click)="setView(v.id)">{{ v.label | t }}</button>
          }
        </div>
        <span class="sep" aria-hidden="true"></span>
        <button type="button" class="dock-btn" data-testid="circuit-3d-spin" [class.on]="spinning()" [attr.aria-pressed]="spinning()" (click)="toggleSpin()"><app-icon name="restart" [size]="14" /> {{ 'Rotate' | t }}</button>
        <button type="button" class="dock-btn" data-testid="circuit-3d-labels" [class.on]="showLabels()" [attr.aria-pressed]="showLabels()" (click)="toggleLabels()"><app-icon name="doc" [size]="14" /> {{ 'Labels' | t }}</button>
        <span class="sep" aria-hidden="true"></span>
        <button type="button" class="dock-btn square" [attr.aria-label]="'Zoom out' | t" [title]="'Zoom out' | t" (click)="zoom(1.25)"><app-icon name="minus" [size]="14" /></button>
        <button type="button" class="dock-btn square" [attr.aria-label]="'Zoom in' | t" [title]="'Zoom in' | t" (click)="zoom(0.8)"><app-icon name="plus" [size]="14" /></button>
        <button type="button" class="dock-btn" data-testid="circuit-3d-reset" [attr.aria-label]="'Reset view' | t" [title]="'Reset view' | t" (click)="setView(view())"><app-icon name="fit" [size]="14" /> {{ 'Fit' | t }}</button>
      </div>
    }
  `,
  styles: `
    :host { position: absolute; inset: 0; display: block; overflow: hidden; background: #e7e4dc; }
    :host-context([data-theme='dark']) { background: #1a1a18; }
    canvas { display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; }
    canvas:active { cursor: grabbing; }
    canvas.wiring { cursor: crosshair; }
    canvas.deleting { cursor: not-allowed; }
    .pin-label { position: absolute; padding: 1px 5px; border-radius: 3px; background: rgb(29 28 25 / 85%); color: #fff; font-size: 12px; transform: translate(-50%, -150%); pointer-events: none; white-space: nowrap; }
    .note {
      position: absolute; top: 10px; right: 12px; max-width: min(520px, calc(100% - 24px)); margin: 0; padding: 5px 10px;
      border-radius: var(--radius); background: color-mix(in srgb, var(--surface) 82%, transparent); backdrop-filter: blur(6px);
      color: var(--text-2); font-size: 12px; pointer-events: none;
    }
    .fail { padding: 16px; color: var(--text-2); }
    .dock {
      position: absolute; bottom: 12px; left: 50%; display: flex; align-items: center; gap: 4px; max-width: calc(100% - 24px); padding: 5px;
      overflow-x: auto; transform: translateX(-50%); border: 1px solid var(--border); border-radius: 999px;
      background: color-mix(in srgb, var(--surface) 88%, transparent); backdrop-filter: blur(10px); box-shadow: var(--shadow-lg);
    }
    .seg { display: flex; gap: 2px; padding: 2px; border-radius: 999px; background: var(--surface-2); }
    .seg button, .dock-btn {
      display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 0 12px; border: 0; border-radius: 999px;
      background: none; color: var(--text-2); font: 500 12.5px var(--sans); white-space: nowrap; cursor: pointer;
      transition: background-color var(--fast) var(--ease), color var(--fast) var(--ease);
    }
    .seg button:hover, .dock-btn:hover { color: var(--text); }
    .seg button.on { background: var(--surface); box-shadow: var(--shadow-sm); color: var(--text); font-weight: 600; }
    .dock-btn.on { background: var(--accent-dim); color: var(--accent-text); }
    .dock-btn.square { width: 30px; padding: 0; justify-content: center; }
    .sep { flex: none; width: 1px; height: 20px; margin: 0 2px; background: var(--border); }
    .tag { position: absolute; display: flex; flex-direction: column; align-items: center; gap: 3px; transform: translate(-50%, -100%); pointer-events: none; }
    .tag-name {
      padding: 2px 8px; border: 1px solid var(--border); border-radius: 999px; background: color-mix(in srgb, var(--surface) 92%, transparent);
      box-shadow: var(--shadow-sm); color: var(--text); font: 600 11.5px var(--sans); white-space: nowrap;
    }
    .tag-meter { padding: 2px 8px; border-radius: 999px; background: var(--surface); box-shadow: var(--shadow-sm); color: var(--text); font-size: 11.5px; font-weight: 600; white-space: nowrap; }
    .tag-meter.warn { background: #fff4dc; color: #8a4b00; }
    .tag-meter.over { background: var(--error); color: #fff; }
  `,
})
export class Circuit3D implements AfterViewInit, OnDestroy {
  readonly units = input.required<CircuitUnit[]>();
  readonly wires = input.required<CircuitWire[]>();
  readonly positions = input.required<Record<string, Placement>>();
  readonly showBreadboard = input(false);
  readonly modelUrls = input<Record<string, string>>({});
  readonly tool = input<CircuitTool>('select');
  readonly selection = input<Selection>(null);
  readonly editable = input(true);
  /** True while the project runs or gets ready to run: nothing can be edited then. */
  readonly running = input(false);
  /** What each part is doing in a running simulation, by unit key. */
  readonly live = input<Record<string, LivePart> | null>(null);
  /** The Uno's own LEDs: power is on whenever it runs, and L follows pin 13. */
  readonly boardLeds = input<{ power: boolean; l: boolean } | null>(null);

  readonly select = output<Selection>();
  readonly moved = output<{ key: string; pos: Placement }>();
  readonly connect = output<{ a: PinEnd; b: PinEnd }>();
  readonly remove = output<Selection>();
  readonly pressed = output<{ key: string; down: boolean }>();
  readonly ready = output<Circuit3DApi>();

  /** A settable part's value (a resistor's ohms), by instance id, for its colour bands. */
  readonly partValues = input<Record<string, number>>({});

  private readonly i18n = inject(I18n);
  private readonly layout = inject(LayoutState);
  protected readonly failed = signal(false);
  protected readonly viewButtons = VIEW_BUTTONS;
  protected readonly view = signal<View>('iso');
  protected readonly spinning = signal(false);
  protected readonly showLabels = signal(false);
  protected readonly labels = signal<{ key: string; x: number; y: number; name: string | null; meter: LivePart['meter'] }[]>([]);
  private bench?: BenchScene;
  private flight: { from: Vector3; to: Vector3; fromTarget: Vector3; toTarget: Vector3; start: number } | null = null;
  private motionRequest = 0;
  /** Set once the person turns or zooms the view, so a late model doesn't move the camera. */
  private touched = false;
  protected readonly pinLabel = signal<{ text: string; x: number; y: number } | null>(null);
  private readonly armed = signal<PlacedPin | null>(null);
  private readonly held = signal<string | null>(null);
  /** The canvas can't be read by assistive technology, so what it shows is also written out. */
  protected readonly status = computed(() => {
    const live = this.live();
    const t = (text: string, params?: Params) => this.i18n.t(text, params);
    if (!live) return this.running() ? t('Getting ready to run.') : t('Not running.');
    const lines = this.units().flatMap((unit) => {
      const state = live[unit.key];
      const name = unit.title;
      if (!state) return [];
      if (unit.key === this.held()) return [t('{name} is held down.', { name })];
      if (state.segments) return [t('{name} reads {value}.', { name, value: segmentsToText(state.segments) })];
      if (unit.art === 'led') return [state.lit ? t('{name} is on.', { name }) : t('{name} is off.', { name })];
      if (state.sounding) return [t('{name} is sounding.', { name })];
      return [];
    });
    return [t('Running.'), ...lines].join(' ');
  });
  protected readonly help = computed(() => {
    if (this.running()) return 'Running. Click a button to press it. Drag empty space to turn, scroll to zoom.';
    if (!this.editable()) return 'Drag to turn, scroll to zoom.';
    switch (this.tool()) {
      case 'wire':
        return this.armed() ? 'Click the second pin. Esc cancels.' : 'Click a pin to start a wire.';
      case 'delete':
        return 'Click a part or wire to delete it.';
      default:
        return 'Drag a part to move it. Drag empty space to turn, right-drag to pan, scroll to zoom.';
    }
  });
  protected readonly note = computed(() => {
    const units = this.units();
    const urls = this.modelUrls();
    const detailed = units.filter((u) => urls[u.slug]);
    if (detailed.length === units.length) return '';
    return detailed.length
      ? `${detailed.map((u) => (u.isBoard ? 'The board' : u.title)).join(', ')} is a detailed model; other parts are simplified shapes, not to scale.`
      : 'Parts are simplified shapes, not to scale.';
  });

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(32, 1, 2, 6000);
  private readonly content = new Group();
  private readonly centre = new Vector3();
  private readonly started = signal(false);
  private readonly models = new Map<string, Promise<GLTF>>();
  private renderer?: WebGLRenderer;
  private controls?: OrbitControls;
  private observer?: ResizeObserver;
  private distance = 400;
  private builds = 0;
  private framed = false;
  private base = 0;
  private placed: CircuitUnit[] = [];
  private pins: PlacedPin[] = [];
  private readonly parts = new Map<string, Group>();
  private readonly links = new Group();
  private readonly pinMarks = new Group();
  private readonly raycaster = new Raycaster();
  private preview?: Mesh;
  private readonly builder = (() => {
    const builder = new PartBuilder();
    // A display's picture arrives after it loads: draw the view again then.
    builder.onChange = () => this.render();
    return builder;
  })();
  private readonly handles = this.builder.handles;
  private boardLights: BoardLight[] = [];
  private boardMaterials: Material[] = [];
  private frameRequest = 0;
  private selectionBox?: Box3Helper;
  private press: { x: number; y: number; target: boolean } | null = null;
  private drag: { key: string; offset: Vector3; startX: number; startY: number; moved: boolean; pos: Placement } | null = null;

  constructor() {
    this.scene.add(this.content, this.links, this.pinMarks);
    effect(() => {
      const dark = this.layout.theme() === 'dark';
      if (this.started()) untracked(() => {
        this.bench?.setTheme(dark);
        this.render();
      });
    });
    effect(() => {
      this.units();
      this.wires();
      this.positions();
      this.showBreadboard();
      this.modelUrls();
      this.partValues();
      if (this.started()) untracked(() => this.build());
    });
    effect(() => {
      const wiring = this.tool() === 'wire' && this.editable();
      if (!this.started()) return;
      untracked(() => {
        this.pinMarks.visible = wiring;
        if (!wiring) this.cancelWire();
        this.pinLabel.set(null);
        this.render();
      });
    });
    effect(() => {
      this.selection();
      if (this.started()) untracked(() => this.showSelection());
    });
    effect(() => {
      this.live();
      this.boardLeds();
      if (this.started()) untracked(() => this.applyLive());
    });
  }

  ngAfterViewInit(): void {
    const canvas = this.canvas().nativeElement;
    try {
      this.renderer = new WebGLRenderer({ canvas, antialias: true });
    } catch {
      this.failed.set(true);
      return;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    // Soft shadows cost a lot without a GPU (software WebGL): leave them out there.
    this.renderer.shadowMap.enabled = !softwareRenderer(this.renderer);
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    const environment = new PMREMGenerator(this.renderer);
    this.scene.environment = environment.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    environment.dispose();
    this.bench = new BenchScene(this.scene);
    this.bench.setTheme(this.layout.theme() === 'dark');
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = false;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04;
    this.controls.autoRotateSpeed = 1.4;
    this.controls.addEventListener('change', () => this.render());
    // Turning the view by hand ends a camera flight.
    this.controls.addEventListener('start', () => {
      this.flight = null;
      this.touched = true;
    });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas.parentElement!);
    this.resize();
    this.started.set(true);
    this.ready.emit({ pointAt: (x, y) => this.pointAt(x, y) });
  }

  ngOnDestroy(): void {
    this.builds++;
    cancelAnimationFrame(this.frameRequest);
    cancelAnimationFrame(this.motionRequest);
    this.observer?.disconnect();
    this.bench?.dispose();
    this.controls?.dispose();
    this.clear();
    this.clearGroup(this.links);
    this.clearGroup(this.pinMarks);
    this.builder.dispose();
    this.scene.environment?.dispose();
    this.renderer?.dispose();
  }

  protected zoom(factor: number): void {
    this.touched = true;
    const target = this.controls?.target ?? this.centre;
    const offset = this.camera.position.clone().sub(target);
    this.camera.position.copy(target).addScaledVector(offset, factor);
    this.controls?.update();
    this.render();
  }

  /** Works out the middle of the circuit and how far away the camera must be to see all of it. */
  private measure(): boolean {
    const box = new Box3().setFromObject(this.content).expandByObject(this.links);
    if (box.isEmpty()) return false;
    box.getCenter(this.centre);
    const radius = box.getSize(new Vector3()).length() / 2;
    const aspect = Math.max(this.camera.aspect, 0.2);
    const halfFov = (this.camera.fov * Math.PI) / 360;
    this.distance = (radius / Math.sin(Math.min(halfFov, Math.atan(Math.tan(halfFov) * aspect)))) * 0.78;
    this.bench?.fit(box);
    return true;
  }

  /** Puts the camera at the chosen view straight away (the first time the circuit is shown). */
  protected frame(): void {
    if (!this.measure()) return;
    this.camera.position.copy(this.centre).addScaledVector(VIEWS[this.view()], this.distance);
    this.camera.lookAt(this.centre);
    if (this.controls) {
      this.controls.target.copy(this.centre);
      this.controls.update();
    }
    this.render();
  }

  /** Flies the camera to a preset view of the whole circuit. */
  protected setView(view: View): void {
    this.view.set(view);
    if (!this.measure() || !this.controls) return;
    this.flight = {
      from: this.camera.position.clone(),
      to: this.centre.clone().addScaledVector(VIEWS[view], this.distance),
      fromTarget: this.controls.target.clone(),
      toTarget: this.centre.clone(),
      start: performance.now(),
    };
    this.startMotion();
  }

  protected toggleSpin(): void {
    this.spinning.set(!this.spinning());
    if (this.controls) this.controls.autoRotate = this.spinning();
    this.startMotion();
  }

  protected toggleLabels(): void {
    this.showLabels.set(!this.showLabels());
    this.render();
  }

  private startMotion(): void {
    cancelAnimationFrame(this.motionRequest);
    this.motionRequest = requestAnimationFrame((time) => this.motion(time));
  }

  /** Camera flights and turning on its own: runs only while one of them is going on. */
  private motion(time: number): void {
    const controls = this.controls;
    if (!controls) return;
    if (this.flight) {
      const f = this.flight;
      const t = Math.min(1, (time - f.start) / FLIGHT_MS);
      const ease = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      this.camera.position.lerpVectors(f.from, f.to, ease);
      controls.target.lerpVectors(f.fromTarget, f.toTarget, ease);
      if (t >= 1) this.flight = null;
    }
    controls.update();
    this.render();
    if (this.flight || this.spinning()) this.motionRequest = requestAnimationFrame((next) => this.motion(next));
  }

  /** Builds from scratch. Circuits are small, and this keeps the view exactly in step with the data. */
  private build(): void {
    const build = ++this.builds;
    this.clear();
    const places = this.positions();
    const onBreadboard = this.showBreadboard();
    this.base = onBreadboard ? BREADBOARD_MM : 0;
    this.placed = this.units().filter((u) => places[u.key]);
    if (onBreadboard) this.content.add(this.breadboard(this.placed, places));
    for (const unit of this.placed) {
      const url = this.modelUrls()[unit.slug];
      const part = new Group();
      part.userData['unitKey'] = unit.key;
      this.placePart(part, unit, places[unit.key]);
      part.name = unit.title;
      this.content.add(part);
      this.parts.set(unit.key, part);
      if (url) this.addModel(part, unit, url, build);
      else this.builder.simplified(part, this.withValue(unit));
    }
    this.buildLinks(places);
    this.bench?.shade(this.content);
    this.bench?.shade(this.links);
    this.showSelection();
    this.applyLive();
    if (!this.framed) {
      this.framed = true;
      this.frame();
    } else {
      this.render();
    }
  }

  private withValue(unit: CircuitUnit): CircuitUnit & { value: number | null } {
    return { ...unit, value: this.partValues()[unit.instanceId] ?? null };
  }

  private placePart(part: Group, unit: CircuitUnit, place: Placement): void {
    const box = placedBox(unit, place);
    part.position.set((box.x + box.w / 2) / UNITS_PER_MM, this.base, (box.y + box.h / 2) / UNITS_PER_MM);
    part.rotation.y = (-(place.rotation ?? 0) * Math.PI) / 180;
  }

  /** Wires and pin targets, which follow a part while it is being dragged. */
  private buildLinks(places: Record<string, Placement>): void {
    this.clearGroup(this.links);
    this.clearGroup(this.pinMarks);
    for (const wire of this.wires()) this.addWire(wire, places);
    this.pins = this.placed.flatMap((unit) =>
      unit.pins.filter((pin) => pin.primary).map((pin) => this.placedPin(unit, pin, places[unit.key])),
    );
    const mark = new MeshBasicMaterial({ color: HIGHLIGHT });
    for (const pin of this.pins) {
      const dot = new Mesh(new SphereGeometry(0.75, 12, 8), mark);
      dot.position.copy(pin.point);
      this.pinMarks.add(dot);
    }
    this.pinMarks.visible = this.tool() === 'wire' && this.editable();
    this.bench?.shade(this.links);
  }

  private clearGroup(group: Group): void {
    const dispose = (object: Object3D) => {
      if (object.userData['shared']) return;
      object.children.forEach(dispose);
      const mesh = object as Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as Material | Material[] | undefined;
      if (Array.isArray(material)) material.forEach((m) => m.dispose());
      else material?.dispose?.();
    };
    group.children.forEach(dispose);
    group.clear();
  }

  private clear(): void {
    this.clearGroup(this.content);
    this.parts.clear();
    this.handles.clear();
    this.boardLights = [];
    this.boardMaterials.forEach((material) => material.dispose());
    this.boardMaterials = [];
  }

  private showSelection(): void {
    if (this.selectionBox) {
      this.scene.remove(this.selectionBox);
      this.selectionBox.geometry.dispose();
      (this.selectionBox.material as Material).dispose();
      this.selectionBox = undefined;
    }
    const selection = this.selection();
    if (selection?.kind === 'unit') {
      const part = this.parts.get(selection.key);
      const box = part && new Box3().setFromObject(part);
      if (box && !box.isEmpty()) {
        this.selectionBox = new Box3Helper(box.expandByScalar(0.8), HIGHLIGHT);
        this.scene.add(this.selectionBox);
      }
    }
    for (const child of this.links.children) {
      const material = (child as Mesh).material as MeshStandardMaterial;
      const on = selection?.kind === 'wire' && child.userData['wireIndex'] === selection.index;
      material.emissive.set(on ? HIGHLIGHT : 0x000000);
    }
    this.render();
  }

  // ---- Editing

  private toRay(event: Pick<MouseEvent, 'clientX' | 'clientY'>): void {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    const pointer = new Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
  }

  /** Where the pointer meets the surface the parts stand on. */
  private floorPoint(event: Pick<MouseEvent, 'clientX' | 'clientY'>): Vector3 | null {
    this.toRay(event);
    return this.raycaster.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -this.base), new Vector3());
  }

  pointAt(clientX: number, clientY: number): { x: number; y: number } | undefined {
    const point = this.floorPoint({ clientX, clientY });
    return point ? { x: point.x * UNITS_PER_MM, y: point.z * UNITS_PER_MM } : undefined;
  }

  private hitAt(event: PointerEvent): { unit?: string; wire?: number } | null {
    this.toRay(event);
    const hit = this.raycaster.intersectObjects([...this.links.children, ...this.parts.values()], true)[0];
    for (let object: Object3D | null = hit?.object ?? null; object; object = object.parent) {
      if (object.userData['wireIndex'] !== undefined) return { wire: object.userData['wireIndex'] };
      if (object.userData['unitKey']) return { unit: object.userData['unitKey'] };
    }
    return null;
  }

  /** Header pins are close together, so the nearest one on screen wins rather than an exact hit. */
  private nearestPin(event: Pick<MouseEvent, 'clientX' | 'clientY'>): { pin: PlacedPin; x: number; y: number } | null {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    let best: { pin: PlacedPin; x: number; y: number } | null = null;
    let bestDistance = PIN_PICK_PIXELS;
    for (const pin of this.pins) {
      const projected = pin.point.clone().project(this.camera);
      const x = ((projected.x + 1) / 2) * rect.width;
      const y = ((1 - projected.y) / 2) * rect.height;
      const distance = Math.hypot(event.clientX - rect.left - x, event.clientY - rect.top - y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { pin, x, y };
      }
    }
    return best;
  }

  private capture(event: PointerEvent): void {
    if (event.isTrusted) this.canvas().nativeElement.setPointerCapture(event.pointerId);
  }

  // ---- Running

  private applyLive(): void {
    const live = this.live();
    let sounding = false;
    for (const [key, handles] of this.handles) {
      const state = live?.[key];
      if (handles.led) {
        handles.led.material.emissive.set(state?.lit ? 0xff1a10 : 0x000000);
        handles.led.material.emissiveIntensity = state?.lit ? 1.6 : 0;
        handles.led.halo.visible = Boolean(state?.lit);
        if (handles.led.light) handles.led.light.intensity = state?.lit ? LED_LIGHT : 0;
      }
      handles.draw?.(state?.segments ?? null, state?.brightness ?? 0);
      handles.screen?.(state?.screen ?? null);
      if (handles.rings) {
        const on = Boolean(state?.sounding);
        handles.rings.forEach((ring) => (ring.visible = on));
        sounding ||= on;
      }
    }
    const leds = this.boardLeds();
    for (const light of this.boardLights) {
      const on = Boolean(leds?.[light.which]);
      for (const material of light.materials) {
        material.emissive.set(on ? light.colour : 0x000000);
        material.emissiveIntensity = on ? 1.8 : 0;
      }
      light.halo.visible = on;
    }
    if (!live && this.held()) {
      this.setCap(this.held()!, false);
      this.held.set(null);
    }
    cancelAnimationFrame(this.frameRequest);
    if (sounding) this.frameRequest = requestAnimationFrame((time) => this.animate(time));
    this.render();
  }

  /** Rings spreading from a buzzer. It runs only while something is sounding. */
  private animate(time: number): void {
    for (const handles of this.handles.values()) {
      handles.rings?.forEach((ring, index) => {
        const phase = ((time / 1000 / SOUND_RING_SECONDS + index / handles.rings!.length) % 1);
        ring.scale.setScalar(1 + phase * 1.5);
        (ring.material as MeshBasicMaterial).opacity = 0.75 * (1 - phase);
      });
    }
    this.render();
    this.frameRequest = requestAnimationFrame((next) => this.animate(next));
  }

  private pressableAt(event: PointerEvent): string | null {
    this.toRay(event);
    const hit = this.raycaster.intersectObjects([...this.parts.values()], true)[0];
    for (let object: Object3D | null = hit?.object ?? null; object; object = object.parent) {
      const key = object.userData['unitKey'] as string | undefined;
      if (key) return this.live()?.[key]?.pressable ? key : null;
    }
    return null;
  }

  private setCap(key: string, down: boolean): void {
    const cap = this.handles.get(key)?.cap;
    if (cap) cap.mesh.position.y = cap.y - (down ? BUTTON_TRAVEL_MM : 0);
    this.render();
  }

  private release(event: PointerEvent): boolean {
    const key = this.held();
    if (!key) return false;
    this.held.set(null);
    this.setCap(key, false);
    this.pressed.emit({ key, down: false });
    if (this.controls) this.controls.enabled = true;
    if (event.isTrusted && this.canvas().nativeElement.hasPointerCapture(event.pointerId)) this.canvas().nativeElement.releasePointerCapture(event.pointerId);
    return true;
  }

  /** Runs before the camera's own handler, so grabbing something doesn't also turn the view. */
  protected down(event: PointerEvent): void {
    if (event.button !== 0 || !this.controls) return;
    if (this.running()) {
      const key = this.pressableAt(event);
      if (key) {
        this.controls.enabled = false;
        this.capture(event);
        this.held.set(key);
        this.setCap(key, true);
        this.pressed.emit({ key, down: true });
      }
      return;
    }
    const tool = this.tool();
    this.press = { x: event.clientX, y: event.clientY, target: false };
    if (tool === 'wire' && this.editable()) {
      const near = this.nearestPin(event);
      if (near) {
        this.controls.enabled = false;
        this.press.target = true;
        this.clickPin(near.pin);
      }
      return;
    }
    const hit = this.hitAt(event);
    if (!hit) return;
    this.press.target = true;
    this.controls.enabled = false;
    const selection: Selection = hit.wire !== undefined ? { kind: 'wire', index: hit.wire } : { kind: 'unit', key: hit.unit! };
    if (tool === 'delete') {
      if (this.editable()) this.remove.emit(selection);
      return;
    }
    this.select.emit(selection);
    if (hit.unit && this.editable() && (tool === 'select' || tool === 'move')) {
      const part = this.parts.get(hit.unit);
      const point = this.floorPoint(event);
      if (!part || !point) return;
      this.capture(event);
      this.drag = { key: hit.unit, offset: part.position.clone().sub(point), startX: event.clientX, startY: event.clientY, moved: false, pos: this.positions()[hit.unit] };
    }
  }

  private clickPin(pin: PlacedPin): void {
    const armed = this.armed();
    if (!armed) {
      this.armed.set(pin);
      return;
    }
    this.cancelWire();
    if (armed.end.key !== pin.end.key || armed.end.pin !== pin.end.pin) this.connect.emit({ a: armed.end, b: pin.end });
  }

  protected move(event: PointerEvent): void {
    if (this.running()) {
      if (!event.buttons) this.canvas().nativeElement.style.cursor = this.pressableAt(event) ? 'pointer' : '';
      return;
    }
    const drag = this.drag;
    if (drag) {
      // A hand that trembles during a click shouldn't move the part.
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_START_PIXELS) return;
      const point = this.floorPoint(event);
      const unit = this.placed.find((u) => u.key === drag.key);
      const part = this.parts.get(drag.key);
      if (!point || !unit || !part) return;
      drag.moved = true;
      part.position.set(point.x + drag.offset.x, this.base, point.z + drag.offset.z);
      drag.pos = {
        ...drag.pos,
        x: Math.round(part.position.x * UNITS_PER_MM - unit.width / 2),
        y: Math.round(part.position.z * UNITS_PER_MM - unit.height / 2),
      };
      this.buildLinks({ ...this.positions(), [drag.key]: drag.pos });
      this.showSelection();
      return;
    }
    if (this.tool() !== 'wire' || !this.editable() || event.buttons) return;
    const near = this.nearestPin(event);
    this.pinLabel.set(near ? { text: near.pin.end.pin, x: near.x, y: near.y } : null);
    const armed = this.armed();
    if (armed) {
      const point = near?.pin.point ?? this.floorPoint(event);
      if (point) this.drawPreview(armed, point);
    }
  }

  protected up(event: PointerEvent): void {
    if (this.release(event)) return;
    const drag = this.drag;
    this.drag = null;
    const press = this.press;
    this.press = null;
    if (this.controls) this.controls.enabled = true;
    if (event.isTrusted && this.canvas().nativeElement.hasPointerCapture(event.pointerId)) this.canvas().nativeElement.releasePointerCapture(event.pointerId);
    if (drag?.moved) {
      this.moved.emit({ key: drag.key, pos: drag.pos });
      return;
    }
    // A plain click on empty space clears things; dragging there only turned the view.
    if (press && !press.target && event.type === 'pointerup' && Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_START_PIXELS) {
      this.cancelWire();
      this.select.emit(null);
    }
  }

  protected leave(): void {
    this.pinLabel.set(null);
  }

  @HostListener('window:keydown.escape')
  protected cancelWire(): void {
    this.armed.set(null);
    this.clearPreview();
    this.render();
  }

  private clearPreview(): void {
    if (!this.preview) return;
    this.scene.remove(this.preview);
    this.preview.geometry.dispose();
    (this.preview.material as Material).dispose();
    this.preview = undefined;
  }

  private drawPreview(from: PlacedPin, to: Vector3): void {
    this.clearPreview();
    const lift = 14 + Math.min(from.point.distanceTo(to) * 0.28, 42);
    const curve = new CubicBezierCurve3(from.point, from.point.clone().addScaledVector(from.exit, lift), to.clone().setY(to.y + lift), to);
    this.preview = new Mesh(new TubeGeometry(curve, 40, 0.42, 8, false), new MeshBasicMaterial({ color: HIGHLIGHT }));
    this.scene.add(this.preview);
    this.render();
  }

  private addModel(part: Group, unit: CircuitUnit, url: string, build: number): void {
    let model = this.models.get(url);
    if (!model) {
      model = new GLTFLoader().loadAsync(url);
      this.models.set(url, model);
    }
    model.then(
      (gltf) => {
        if (build !== this.builds) return;
        const instance = gltf.scene.clone(true);
        instance.scale.setScalar(1000); // GLB files are in metres.
        instance.userData['shared'] = true;
        part.add(instance);
        this.bench?.shade(instance);
        // The board arrived after the first framing: frame again unless the view was moved.
        if (this.touched) this.measure();
        else this.frame();
        this.addBoardLight(part, instance, 'LED_ON', 'power', 0x46ff5e, '#46ff5e');
        this.addBoardLight(part, instance, 'LED_L', 'l', 0xffa41f, '#ffa41f');
        this.showSelection();
        this.applyLive();
      },
      () => {
        this.models.delete(url);
        if (build === this.builds) {
          this.builder.simplified(part, this.withValue(unit));
          this.bench?.shade(part);
          this.render();
        }
      },
    );
  }

  /** The GLB's materials are shared between its LEDs, so each lit LED gets its own copy. */
  private addBoardLight(part: Group, model: Object3D, name: string, which: BoardLight['which'], colour: number, glow: string): void {
    const node = model.getObjectByName(name);
    if (!node) return;
    const materials: MeshStandardMaterial[] = [];
    node.traverse((object) => {
      const mesh = object as Mesh;
      const material = mesh.material as MeshStandardMaterial | undefined;
      if (material?.name?.startsWith('LED_Lens')) {
        const own = material.clone();
        mesh.material = own;
        materials.push(own);
        this.boardMaterials.push(own);
      }
    });
    const halo = this.builder.halo(glow, 9);
    part.updateWorldMatrix(true, true);
    halo.position.copy(part.worldToLocal(new Box3().setFromObject(node).getCenter(new Vector3()))).setY(TOP_OF_LED_MM);
    part.add(halo);
    this.boardLights.push({ which, colour, materials, halo });
  }

  private breadboard(units: CircuitUnit[], places: Record<string, Placement>): Mesh {
    const boxes = units.map((u) => placedBox(u, places[u.key]));
    const margin = 34;
    const x0 = Math.min(...boxes.map((b) => b.x)) - margin;
    const y0 = Math.min(...boxes.map((b) => b.y)) - margin;
    const x1 = Math.max(...boxes.map((b) => b.x + b.w)) + margin;
    const y1 = Math.max(...boxes.map((b) => b.y + b.h)) + margin;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#e9e0b6';
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#5c5535';
    g.fillRect(26, 26, 12, 12);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    const w = (x1 - x0) / UNITS_PER_MM;
    const d = (y1 - y0) / UNITS_PER_MM;
    texture.repeat.set(w / 2.54, d / 2.54);
    const side = this.builder.solid('#d9cfa2');
    const mesh = new Mesh(new BoxGeometry(w, BREADBOARD_MM, d), [side, side, new MeshStandardMaterial({ map: texture, roughness: 0.75 }), side, side, side]);
    mesh.position.set((x0 + x1) / 2 / UNITS_PER_MM, BREADBOARD_MM / 2, (y0 + y1) / 2 / UNITS_PER_MM);
    return mesh;
  }

  private placedPin(unit: CircuitUnit, pin: UnitPin, place: Placement): PlacedPin {
    const box = placedBox(unit, place);
    const rotation = place.rotation ?? 0;
    const local = pinLocalMm(unit, pin);
    const placed = turn(local.x, local.z, rotation);
    const [sx, sz] = SIDE_DIRECTION[pin.side];
    const side = turn(sx, sz, rotation);
    return {
      end: { key: unit.key, pin: pin.name },
      point: new Vector3((box.x + box.w / 2) / UNITS_PER_MM + placed.x, this.base + pinTop(unit.art), (box.y + box.h / 2) / UNITS_PER_MM + placed.z),
      exit: FLOOR_ART.has(unit.art) ? new Vector3(side.x, 0.6, side.z).normalize() : new Vector3(0, 1, 0),
    };
  }

  /** A net can reach several header pins, such as GND; a wire uses the one nearest its other end. */
  private pinEnd(unit: CircuitUnit, name: string, place: Placement, toward: { x: number; z: number }): PlacedPin | null {
    const options = unit.pins.filter((p) => p.name === name).map((pin) => this.placedPin(unit, pin, place));
    if (!options.length) return null;
    const distance = (p: PlacedPin) => Math.hypot(p.point.x - toward.x, p.point.z - toward.z);
    return options.reduce((a, b) => (distance(a) <= distance(b) ? a : b));
  }

  private addWire(wire: CircuitWire, places: Record<string, Placement>): void {
    const a = this.placed.find((u) => u.key === wire.from.key);
    const b = this.placed.find((u) => u.key === wire.to.key);
    if (!a || !b) return;
    const centre = (u: CircuitUnit) => {
      const box = placedBox(u, places[u.key]);
      return { x: (box.x + box.w / 2) / UNITS_PER_MM, z: (box.y + box.h / 2) / UNITS_PER_MM };
    };
    const start = this.pinEnd(a, wire.from.pin, places[a.key], centre(b));
    const end = start && this.pinEnd(b, wire.to.pin, places[b.key], { x: start.point.x, z: start.point.z });
    if (!start || !end) return;
    const span = start.point.distanceTo(end.point);
    // Each wire arcs a little higher than the last, so a bundle stays readable.
    const lift = 14 + Math.min(span * 0.28, 42) + (wire.index % 8) * 2;
    const curve = new CubicBezierCurve3(start.point, start.point.clone().addScaledVector(start.exit, lift), end.point.clone().addScaledVector(end.exit, lift), end.point);
    const mesh = new Mesh(new TubeGeometry(curve, 48, 0.42, 8, false), this.builder.solid(wire.color, 0.45));
    mesh.userData['wireIndex'] = wire.index;
    // A thicker, invisible sleeve makes a thin wire easy to click.
    mesh.add(new Mesh(new TubeGeometry(curve, 24, 1.5, 6, false), new MeshBasicMaterial({ visible: false })));
    this.links.add(mesh);
  }

  private resize(): void {
    const parent = this.canvas().nativeElement.parentElement!;
    const width = Math.max(parent.clientWidth, 1);
    const height = Math.max(parent.clientHeight, 1);
    this.renderer?.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  private render(): void {
    if (!this.renderer) return;
    this.renderer.render(this.scene, this.camera);
    this.placeLabels();
  }

  /** Part names (when Labels is on) and live readings, floating above each part. */
  private placeLabels(): void {
    const live = this.live();
    const names = this.showLabels();
    if (!names && !live) {
      if (this.labels().length) this.labels.set([]);
      return;
    }
    const canvas = this.canvas().nativeElement;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const out: { key: string; x: number; y: number; name: string | null; meter: LivePart['meter'] }[] = [];
    for (const unit of this.placed) {
      const meter = live?.[unit.key]?.meter ?? null;
      if (!names && !meter) continue;
      const part = this.parts.get(unit.key);
      if (!part) continue;
      const box = new Box3().setFromObject(part);
      if (box.isEmpty()) continue;
      const top = new Vector3((box.min.x + box.max.x) / 2, box.max.y + 3, (box.min.z + box.max.z) / 2).project(this.camera);
      if (top.z > 1 || top.z < -1) continue;
      out.push({ key: unit.key, x: ((top.x + 1) / 2) * width, y: ((1 - top.y) / 2) * height - 4, name: names ? unit.title : null, meter });
    }
    this.labels.set(out);
  }
}
