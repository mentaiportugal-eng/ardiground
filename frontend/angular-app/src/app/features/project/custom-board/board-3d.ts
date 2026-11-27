import { AfterViewInit, ChangeDetectionStrategy, Component, effect, ElementRef, input, OnDestroy, signal, viewChild } from '@angular/core';
import {
  AmbientLight,
  Box3,
  Box3Helper,
  Color,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { BoardView, PartView, RoutedView } from '../../../core/api';
import { TranslatePipe } from '../../../core/i18n';
import { Board3D, buildBoard3D } from './board-3d-scene';
import { lookOf } from './board-3d-look';

type Angle = 'top' | 'angled' | 'rear';
interface Layers {
  parts: boolean;
  copper: boolean;
  silk: boolean;
  plane: boolean;
}

/** From where the camera looks, as a direction from the board's centre. Top edge of the board is up on screen. */
const DIRECTIONS: Record<Angle, [number, number, number]> = {
  top: [0, 1, 0.0001],
  angled: [0.55, 0.8, 0.95],
  rear: [0.1, -1, 0.0001],
};

/**
 * The custom board in 3D, like KiCad's viewer: the green board with its gold pads and
 * silkscreen, every part as a body of the right kind and height, and the copper once routed.
 * Drag to turn it, scroll to zoom, point at a part to see what it is.
 */
@Component({
  selector: 'app-board-3d',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" data-testid="board-3d">
      <canvas #canvas data-testid="board-3d-canvas" [attr.aria-label]="'3D view of the board' | t" [hidden]="failed()"
        (pointermove)="hover($event)" (pointerleave)="unhover()"></canvas>
      @if (failed()) { <p class="small muted none">{{ 'This browser couldn\\'t start 3D graphics (WebGL).' | t }}</p> }
      <div class="bar views" role="group" [attr.aria-label]="'Camera' | t">
        <button type="button" class="btn compact" data-testid="board-3d-top" (click)="look('top')">{{ 'Top' | t }}</button>
        <button type="button" class="btn compact" data-testid="board-3d-angled" (click)="look('angled')">{{ 'Angled' | t }}</button>
        <button type="button" class="btn compact" data-testid="board-3d-rear" (click)="look('rear')">{{ 'Rear' | t }}</button>
      </div>
      <div class="bar layers" role="group" [attr.aria-label]="'Show' | t">
        <label><input type="checkbox" data-testid="board-3d-parts" [checked]="layers().parts" (change)="toggle('parts')" /> {{ 'Parts' | t }}</label>
        <label><input type="checkbox" data-testid="board-3d-copper" [checked]="layers().copper" (change)="toggle('copper')" /> {{ 'Pads and tracks' | t }}</label>
        <label><input type="checkbox" data-testid="board-3d-silk" [checked]="layers().silk" (change)="toggle('silk')" /> {{ 'Silkscreen' | t }}</label>
        <label><input type="checkbox" data-testid="board-3d-plane" [checked]="layers().plane" (change)="toggle('plane')" /> {{ 'Ground plane' | t }}</label>
      </div>
      @if (tip(); as t) {
        <div class="tip" [style.left.px]="t.x + 14" [style.top.px]="t.y + 14" role="status">
          <strong class="mono">{{ t.ref }}</strong> {{ t.kind | t }}
          <span>{{ t.value }}</span>
          <small>{{ t.group }}</small>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; width: 100%; }
    .wrap { position: relative; height: min(68vh, 640px); min-height: 380px; border: 1px solid var(--border); border-radius: 10px; overflow: hidden;
      background: radial-gradient(ellipse at 50% 30%, #1a2a36, #0b141b 75%); }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; }
    canvas:active { cursor: grabbing; }
    .none { padding: 16px; }
    .bar { position: absolute; display: flex; align-items: center; gap: 6px; padding: 5px 8px; border: 1px solid var(--border-strong); border-radius: 999px;
      background: rgb(11 13 12 / 72%); backdrop-filter: blur(6px); font-size: 12px; }
    .views { top: 10px; left: 10px; }
    .layers { left: 10px; bottom: 10px; flex-wrap: wrap; border-radius: 12px; max-width: calc(100% - 20px); }
    .layers label { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
    .tip { position: absolute; display: flex; flex-direction: column; gap: 1px; max-width: 240px; padding: 6px 9px; border: 1px solid var(--border-strong);
      border-radius: 8px; background: rgb(11 13 12 / 90%); font-size: 12px; pointer-events: none; }
    .tip span, .tip small { color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `,
})
export class Board3DView implements AfterViewInit, OnDestroy {
  readonly view = input.required<BoardView>();
  readonly routed = input<RoutedView | null>(null);

  protected readonly failed = signal(false);
  protected readonly layers = signal<Layers>({ parts: true, copper: true, silk: true, plane: true });
  protected readonly tip = signal<{ x: number; y: number; ref: string; kind: string; value: string; group: string } | null>(null);

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private renderer?: WebGLRenderer;
  private controls?: OrbitControls;
  private observer?: ResizeObserver;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(35, 1, 1, 20000);
  private readonly raycaster = new Raycaster();
  private board: Board3D | null = null;
  private outline: Box3Helper | null = null;
  private framed = false;
  private readonly ready = signal(false);
  private pending = 0;

  constructor() {
    this.scene.add(new AmbientLight(0xffffff, 0.9), new HemisphereLight(0xdfeaff, 0x20303a, 0.9));
    const sun = new DirectionalLight(0xffffff, 2.2);
    sun.position.set(0.6, 1, 0.8);
    const fill = new DirectionalLight(0xbcd0ff, 0.6);
    fill.position.set(-0.8, 0.5, -0.6);
    this.scene.add(sun, fill);
    this.camera.up.set(0, 0, -1);
    effect(() => {
      const view = this.view();
      const routed = this.routed();
      if (this.ready()) this.rebuild(view, routed);
    });
    effect(() => {
      const layers = this.layers();
      if (this.board) {
        this.board.layers.parts.visible = layers.parts;
        this.board.layers.copper.visible = layers.copper;
        this.board.layers.silk.visible = layers.silk;
        this.board.layers.plane.visible = layers.plane;
        this.render();
      }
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
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = false;
    this.controls.addEventListener('change', () => this.render());
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas.parentElement!);
    this.resize();
    this.ready.set(true);
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.pending);
    this.observer?.disconnect();
    this.controls?.dispose();
    this.renderer?.dispose();
  }

  protected toggle(layer: keyof Layers): void {
    this.layers.update((l) => ({ ...l, [layer]: !l[layer] }));
  }

  /** Moves the camera to look at the whole board from one side. */
  protected look(angle: Angle): void {
    if (!this.board) return;
    const box = new Box3().setFromObject(this.board.root);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new Sphere());
    const distance = (sphere.radius / Math.sin((this.camera.fov * Math.PI) / 360)) * 0.68;
    const direction = new Vector3(...DIRECTIONS[angle]).normalize();
    this.camera.position.copy(sphere.center).addScaledVector(direction, distance);
    this.camera.lookAt(sphere.center);
    this.controls?.target.copy(sphere.center);
    this.controls?.update();
    this.render();
  }

  private rebuild(view: BoardView, routed: RoutedView | null): void {
    if (this.board) {
      this.scene.remove(this.board.root);
      this.dispose(this.board);
    }
    this.unhover();
    this.board = buildBoard3D(view, routed);
    const layers = this.layers();
    this.board.layers.parts.visible = layers.parts;
    this.board.layers.copper.visible = layers.copper;
    this.board.layers.silk.visible = layers.silk;
    this.board.layers.plane.visible = layers.plane;
    this.scene.add(this.board.root);
    if (!this.framed) {
      this.framed = true;
      this.look('angled');
    } else {
      this.render();
    }
  }

  private dispose(board: Board3D): void {
    board.root.traverse((object) => {
      const mesh = object as { geometry?: { dispose(): void } };
      mesh.geometry?.dispose();
    });
  }

  protected hover(event: PointerEvent): void {
    if (!this.board || event.buttons) return;
    const canvas = this.canvas().nativeElement;
    const rect = canvas.getBoundingClientRect();
    const pointer = new Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
    const hit = this.board.layers.parts.visible ? this.raycaster.intersectObjects(this.board.bodies, false)[0] : undefined;
    const part: PartView | undefined = hit ? this.board.partOf.get(hit.object) : undefined;
    this.clearOutline();
    if (!part || !hit) {
      this.tip.set(null);
      this.render();
      return;
    }
    const box = new Box3();
    for (const [mesh, owner] of this.board.partOf) if (owner === part) box.expandByObject(mesh);
    this.outline = new Box3Helper(box, new Color('#ffc300'));
    this.scene.add(this.outline);
    this.tip.set({ x: event.clientX - rect.left, y: event.clientY - rect.top, ref: part.ref, kind: lookOf(part.footprint, part.ref).kind, value: part.value, group: part.group_label });
    this.render();
  }

  protected unhover(): void {
    this.clearOutline();
    this.tip.set(null);
    this.render();
  }

  private clearOutline(): void {
    if (!this.outline) return;
    this.scene.remove(this.outline);
    this.outline.geometry.dispose();
    this.outline = null;
  }

  private resize(): void {
    const parent = this.canvas().nativeElement.parentElement!;
    const width = parent.clientWidth;
    const height = parent.clientHeight;
    if (!this.renderer || !width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  /** Draws once per frame at most, however many things asked for it. */
  private render(): void {
    if (!this.renderer || this.pending) return;
    this.pending = requestAnimationFrame(() => {
      this.pending = 0;
      this.renderer?.render(this.scene, this.camera);
    });
  }
}
