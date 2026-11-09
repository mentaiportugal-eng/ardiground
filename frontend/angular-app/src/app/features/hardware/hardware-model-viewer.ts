import { AfterViewInit, ChangeDetectionStrategy, Component, effect, ElementRef, input, OnDestroy, signal, viewChild } from '@angular/core';
import { Box3, DirectionalLight, Group, PerspectiveCamera, PMREMGenerator, Scene, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { TranslatePipe } from '../../core/i18n';

const VIEW_DIRECTION = new Vector3(-0.55, 0.85, 0.75).normalize();
const ZOOM_STEP = 1.25;
const CLOSEST = 0.45;
const FARTHEST = 2.5;

/** Shows a product's GLB in the Hardware Library. Dragging turns it. */
@Component({
  selector: 'app-hardware-model-viewer',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #canvas data-testid="hardware-model-canvas" role="img" [attr.aria-label]="('3D model of ' | t) + name()" [hidden]="state() === 'failed'"></canvas>
    @switch (state()) {
      @case ('loading') { <p class="note small muted" role="status">{{ 'Loading 3D model…' | t }}</p> }
      @case ('failed') { <p class="note small muted" role="alert">{{ 'The 3D model couldn\\'t be shown in this browser.' | t }}</p> }
      @default {
        <div class="tools">
          <button type="button" class="btn" [attr.aria-label]="'Zoom in' | t" (click)="zoom(1 / zoomStep)">+</button>
          <button type="button" class="btn" [attr.aria-label]="'Zoom out' | t" (click)="zoom(zoomStep)">−</button>
          <button type="button" class="btn" (click)="frame()">{{ 'Reset view' | t }}</button>
        </div>
      }
    }
  `,
  styles: `
    :host { position: relative; display: block; height: 420px; overflow: hidden; border-radius: var(--radius); background: #f4f4f1; }
    canvas { display: block; width: 100%; height: 100%; cursor: grab; }
    canvas:active { cursor: grabbing; }
    .note { position: absolute; inset: auto 0 12px; margin: 0; color: #33403f; text-align: center; }
    .tools { position: absolute; right: 10px; bottom: 10px; display: flex; gap: 6px; }
    @media (max-width: 860px) { :host { height: 300px; } }
  `,
})
export class HardwareModelViewer implements AfterViewInit, OnDestroy {
  readonly url = input.required<string>();
  readonly name = input.required<string>();

  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly zoomStep = ZOOM_STEP;

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(30, 1, 0.5, 2000);
  private readonly centre = new Vector3();
  private readonly ready = signal(false);
  private renderer?: WebGLRenderer;
  private controls?: OrbitControls;
  private observer?: ResizeObserver;
  private model?: Group;
  private distance = 200;
  private loads = 0;

  constructor() {
    effect(() => {
      const url = this.url();
      if (this.ready()) this.load(url);
    });
  }

  ngAfterViewInit(): void {
    const canvas = this.canvas().nativeElement;
    try {
      this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch {
      this.state.set('failed');
      return;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const environment = new PMREMGenerator(this.renderer);
    this.scene.environment = environment.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.75;
    environment.dispose();
    const key = new DirectionalLight(0xffffff, 1.0);
    key.position.set(-1, 2, 1.5);
    this.scene.add(key);
    this.controls = new OrbitControls(this.camera, canvas);
    // The page scrolls under this view, so the wheel is left alone and the buttons zoom instead.
    this.controls.enableZoom = false;
    this.controls.enablePan = false;
    this.controls.addEventListener('change', () => this.render());
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas.parentElement!);
    this.resize();
    this.ready.set(true);
  }

  ngOnDestroy(): void {
    this.loads++;
    this.observer?.disconnect();
    this.controls?.dispose();
    this.scene.environment?.dispose();
    this.renderer?.dispose();
  }

  protected zoom(factor: number): void {
    const offset = this.camera.position.clone().sub(this.centre);
    const length = Math.min(this.distance * FARTHEST, Math.max(this.distance * CLOSEST, offset.length() * factor));
    this.camera.position.copy(this.centre).addScaledVector(offset.normalize(), length);
    this.controls?.update();
    this.render();
  }

  protected frame(): void {
    this.camera.position.copy(this.centre).addScaledVector(VIEW_DIRECTION, this.distance);
    this.camera.lookAt(this.centre);
    if (this.controls) {
      this.controls.target.copy(this.centre);
      this.controls.update();
    }
    this.render();
  }

  private load(url: string): void {
    const load = ++this.loads;
    this.state.set('loading');
    new GLTFLoader().loadAsync(url).then(
      (gltf) => {
        if (load !== this.loads) return;
        if (this.model) this.scene.remove(this.model);
        this.model = gltf.scene;
        // GLB files are in metres; millimetres keep the camera's numbers readable.
        this.model.scale.multiplyScalar(1000);
        this.scene.add(this.model);
        const box = new Box3().setFromObject(this.model);
        box.getCenter(this.centre);
        const radius = box.getSize(new Vector3()).length() / 2;
        this.distance = (radius / Math.sin((this.camera.fov * Math.PI) / 360)) * 0.82;
        this.state.set('ready');
        this.frame();
      },
      () => {
        if (load === this.loads) this.state.set('failed');
      },
    );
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
    this.renderer?.render(this.scene, this.camera);
  }
}
