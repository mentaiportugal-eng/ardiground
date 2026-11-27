import { AfterViewInit, ChangeDetectionStrategy, Component, effect, ElementRef, input, OnDestroy, signal, viewChild } from '@angular/core';
import {
  AmbientLight,
  Box3,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { BuiltEnclosure } from './enclosure-geometry';
import { TranslatePipe } from '../../../core/i18n';

export type CameraView = 'perspective' | 'top' | 'side' | 'front';
const DIRECTIONS: Record<CameraView, [number, number, number]> = {
  perspective: [1, 0.85, 1.25],
  top: [0.001, 1, 0.001],
  side: [1, 0.05, 0.001],
  front: [0.001, 0.05, 1],
};

/** Draws an enclosure with Three.js. Renders on demand rather than every frame. */
@Component({
  selector: 'app-enclosure-viewer',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #canvas data-testid="enclosure-canvas" [attr.aria-label]="'3D view of the enclosure' | t" [hidden]="failed()"></canvas>
    @if (failed()) { <p class="small muted none">{{ 'This browser couldn\\'t start 3D graphics (WebGL).' | t }}</p> }
  `,
  styles: `
    :host { display: block; width: 100%; height: 100%; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; }
    .none { padding: 16px; }
  `,
})
export class EnclosureViewer implements AfterViewInit, OnDestroy {
  readonly model = input.required<BuiltEnclosure | null>();
  readonly caseColor = input('#eae2b7');
  readonly exploded = input(false);
  /** How far the lid is lifted, 0 (closed) to 1 (fully apart). Overrides `exploded` when set. */
  readonly apart = input<number | null>(null);
  readonly interactive = input(true);

  protected readonly failed = signal(false);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private renderer?: WebGLRenderer;
  private controls?: OrbitControls;
  private observer?: ResizeObserver;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(36, 1, 1, 8000);
  private readonly content = new Group();
  private readonly ready = signal(false);
  private framed = false;

  constructor() {
    this.scene.add(this.content, new AmbientLight(0xffffff, 1.1));
    const key = new DirectionalLight(0xffffff, 2.2);
    key.position.set(1, 2, 1.5);
    const fill = new DirectionalLight(0xfcbf49, 0.6);
    fill.position.set(-2, 0.5, -1);
    this.scene.add(key, fill);
    effect(() => {
      const model = this.model();
      const color = this.caseColor();
      const apart = this.apart() ?? (this.exploded() ? 1 : 0);
      if (this.ready()) this.rebuild(model, color, apart);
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
    if (this.interactive()) {
      this.controls = new OrbitControls(this.camera, canvas);
      this.controls.enableDamping = false;
      this.controls.addEventListener('change', () => this.render());
    }
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas.parentElement!);
    this.resize();
    this.ready.set(true);
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    this.controls?.dispose();
    this.clear();
    this.renderer?.dispose();
  }

  setView(view: CameraView): void {
    const box = new Box3().setFromObject(this.content);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new Sphere());
    const distance = sphere.radius / Math.sin((this.camera.fov * Math.PI) / 360) * 1.25;
    const direction = new Vector3(...DIRECTIONS[view]).normalize();
    this.camera.position.copy(sphere.center).addScaledVector(direction, distance);
    this.camera.lookAt(sphere.center);
    if (this.controls) {
      this.controls.target.copy(sphere.center);
      this.controls.update();
    }
    this.render();
  }

  private clear(): void {
    for (const child of [...this.content.children]) {
      const mesh = child as Mesh;
      (mesh.material as MeshStandardMaterial).dispose();
      this.content.remove(mesh);
    }
  }

  private rebuild(model: BuiltEnclosure | null, color: string, apart: number): void {
    this.clear();
    if (model) {
      const shell = (geometry: Mesh['geometry'], y: number, tint: string) => {
        const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: tint, roughness: 0.72, metalness: 0.02, flatShading: false }));
        mesh.position.y = y;
        this.content.add(mesh);
      };
      const lift = model.size.height * 0.9 * apart;
      shell(model.tray, 0, color);
      shell(model.lid, lift, color);
      for (const free of model.free) shell(free.geometry, 0, free.color);
      for (const d of model.decorations) {
        const mesh = new Mesh(d.geometry, new MeshStandardMaterial({ color: d.color, roughness: 0.5 }));
        mesh.position.set(d.x, d.y + (d.onLid ? lift : 0), d.z);
        this.content.add(mesh);
      }
    }
    if (!this.framed && model) {
      this.framed = true;
      this.setView('perspective');
    }
    this.render();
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

  private render(): void {
    this.renderer?.render(this.scene, this.camera);
  }
}
