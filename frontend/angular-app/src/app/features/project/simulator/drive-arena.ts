import { AfterViewInit, ChangeDetectionStrategy, Component, computed, ElementRef, inject, OnDestroy, signal, viewChild } from '@angular/core';
import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  GridHelper,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TranslatePipe } from '../../../core/i18n';
import { Icon } from '../../../shared/icon';
import { vehicleParts } from '../model/vehicle-geometry';
import { ProjectStore } from '../project-store';
import { MotorDrive, SimulationStore } from '../simulation-store';

/** Millimetres throughout, like the 3D model. */
const ARENA = 3000;
const WALL_HEIGHT = 160;
/** The TT motor's 200 rpm on a 65 mm wheel: about 680 mm/s at full PWM (Adafruit 3777, 3766). */
const WHEEL_SPEED_MM_S = (200 / 60) * Math.PI * 65;
/** HC-SR04: 2 cm to 4 m, a 15 degree cone (its datasheet). */
const SONAR_MIN_CM = 2;
const SONAR_MAX_CM = 400;
const SONAR_CONE_DEG = 15;
const SONAR_EVERY_MS = 40;
const BOX = { width: 80, depth: 130, height: 30 };

type Command = 'F' | 'B' | 'L' | 'R' | 'S';
const KEYS: Record<string, Command> = {
  ArrowUp: 'F',
  KeyW: 'F',
  ArrowDown: 'B',
  KeyS: 'B',
  ArrowLeft: 'L',
  KeyA: 'L',
  ArrowRight: 'R',
  KeyD: 'R',
};

interface Obstacle {
  mesh: Mesh;
  /** Centre and half sizes on the floor, for collisions. */
  x: number;
  z: number;
  hw: number;
  hd: number;
}

/**
 * Drive the project's car in a small 3D arena while its firmware runs in the simulator. The keys
 * send what a phone would send over Bluetooth (F, B, L, R, S) to the board's serial port; the
 * wheels turn as the firmware drives the motor driver's inputs; the HC-SR04 reads the real
 * distance to whatever is ahead, so the firmware's own obstacle check decides when to stop.
 */
@Component({
  selector: 'app-drive-arena',
  imports: [TranslatePipe, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stage" #stage tabindex="0" data-testid="drive-arena" [attr.aria-label]="'Driving arena. Arrow keys drive the car.' | t"
      (keydown)="keyDown($event)" (keyup)="keyUp($event)" (blur)="release()">
      <canvas #canvas></canvas>
      <div class="hud">
        <span class="chip mono" data-testid="drive-distance">{{ 'Distance' | t }} {{ distanceText() }}</span>
        <span class="chip mono">{{ 'Left' | t }} {{ percent(leftSpeed()) }}</span>
        <span class="chip mono">{{ 'Right' | t }} {{ percent(rightSpeed()) }}</span>
        @if (bumped()) { <span class="chip danger" data-testid="drive-bump">{{ 'Bump!' | t }}</span> }
      </div>
      @if (!sim.running()) {
        <div class="veil"><p>{{ 'Start the simulation, then drive with the arrow keys or WASD.' | t }}</p></div>
      } @else if (!focused()) {
        <p class="hint">{{ 'Click here, then drive with the arrow keys or WASD.' | t }}</p>
      }
      <div class="pad" aria-hidden="true">
        <button type="button" class="key up" (pointerdown)="press('F')" (pointerup)="press('S')" (pointerleave)="lift('F')"><app-icon name="chevron" [size]="16" /></button>
        <button type="button" class="key left" (pointerdown)="press('L')" (pointerup)="press('S')" (pointerleave)="lift('L')"><app-icon name="chevron" [size]="16" /></button>
        <button type="button" class="key down" (pointerdown)="press('B')" (pointerup)="press('S')" (pointerleave)="lift('B')"><app-icon name="chevron" [size]="16" /></button>
        <button type="button" class="key right" (pointerdown)="press('R')" (pointerup)="press('S')" (pointerleave)="lift('R')"><app-icon name="chevron" [size]="16" /></button>
      </div>
      <div class="tools">
        <button type="button" class="tool" [class.on]="view() === 'chase'" (click)="view.set('chase')">{{ 'Follow' | t }}</button>
        <button type="button" class="tool" [class.on]="view() === 'top'" (click)="view.set('top')">{{ 'Top' | t }}</button>
        <button type="button" class="tool" (click)="resetCar()">{{ 'Back to start' | t }}</button>
      </div>
    </div>
    <p class="small faint note">
      {{ 'Keys send F, B, L, R and S to the board, as a phone app would over Bluetooth. Wheel speeds come from the PWM your code puts on the motor driver; the distance sensor sees the arena. Simulated: not proof the real car behaves the same.' | t }}
    </p>
  `,
  styles: `
    :host { display: block; }
    .stage { position: relative; height: 420px; overflow: hidden; border: 1px solid var(--border); border-radius: var(--radius-lg); background: #dfe3e6; outline: none; }
    .stage:focus-visible { box-shadow: 0 0 0 3px var(--accent-dim); }
    canvas { display: block; width: 100%; height: 100%; }
    .hud { position: absolute; top: 10px; left: 10px; display: flex; flex-wrap: wrap; gap: 6px; pointer-events: none; }
    .chip { padding: 3px 9px; border-radius: 999px; background: rgb(255 255 255 / 88%); box-shadow: var(--shadow-sm); color: #1d1c19; font-size: 12px; font-weight: 600; }
    .chip.danger { background: var(--error); color: #fff; }
    .veil { position: absolute; inset: 0; display: grid; place-items: center; background: rgb(20 18 14 / 35%); color: #fff; font-weight: 600; text-align: center; padding: 16px; }
    .hint { position: absolute; bottom: 12px; left: 50%; margin: 0; padding: 4px 12px; transform: translateX(-50%); border-radius: 999px; background: rgb(20 18 14 / 70%); color: #fff; font-size: 12.5px; pointer-events: none; }
    .pad { position: absolute; right: 12px; bottom: 12px; display: grid; grid-template: repeat(2, 34px) / repeat(3, 34px); gap: 4px; }
    .key { display: grid; place-items: center; border: 1px solid rgb(0 0 0 / 15%); border-radius: 8px; background: rgb(255 255 255 / 88%); color: #1d1c19; cursor: pointer; touch-action: none; }
    .key:active { background: var(--accent); }
    .up { grid-area: 1 / 2; } .up app-icon { transform: rotate(-90deg); }
    .left { grid-area: 2 / 1; } .left app-icon { transform: rotate(180deg); }
    .down { grid-area: 2 / 2; } .down app-icon { transform: rotate(90deg); }
    .right { grid-area: 2 / 3; }
    .tools { position: absolute; top: 10px; right: 10px; display: flex; gap: 4px; }
    .tool { padding: 4px 10px; border: 1px solid rgb(0 0 0 / 12%); border-radius: 999px; background: rgb(255 255 255 / 88%); color: #1d1c19; font: 500 12px var(--sans); cursor: pointer; }
    .tool.on { background: var(--accent); border-color: var(--accent); }
    .note { margin-top: 8px; }
  `,
})
export class DriveArena implements AfterViewInit, OnDestroy {
  protected readonly sim = inject(SimulationStore);
  private readonly store = inject(ProjectStore);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');

  protected readonly view = signal<'chase' | 'top'>('chase');
  protected readonly focused = signal(false);
  protected readonly bumped = signal(false);
  protected readonly leftSpeed = signal(0);
  protected readonly rightSpeed = signal(0);
  protected readonly distanceCm = signal<number | null>(null);
  protected readonly distanceText = computed(() => {
    const d = this.distanceCm();
    return d === null ? '—' : `${d} cm`;
  });

  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(50, 1, 10, 20000);
  private renderer?: WebGLRenderer;
  private observer?: ResizeObserver;
  private frame = 0;
  private last = 0;
  private lastSonar = 0;
  private readonly car = new Group();
  private readonly obstacles: Obstacle[] = [];
  private readonly ray = new Raycaster();
  private held: Command | null = null;
  private x = 0;
  private z = -ARENA / 2 + 400;
  private heading = 0;
  private radius = 100;
  private track = 150;
  private noseOffset = 80;

  /** Channel A is the left wheel unless the wiring says the motor on it is unit 1. */
  private readonly sides = computed(() => {
    const drives = this.sim.motorDrives();
    const left = drives.find((d) => d.motor?.endsWith(':0')) ?? drives[0];
    const right = drives.find((d) => d !== left) ?? null;
    return { left: left ?? null, right };
  });

  protected percent(v: number): string {
    return `${v >= 0 ? '' : '−'}${Math.round(Math.abs(v) * 100)} %`;
  }

  ngAfterViewInit(): void {
    const canvas = this.canvas().nativeElement;
    try {
      this.renderer = new WebGLRenderer({ canvas, antialias: true });
    } catch {
      return;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.buildScene();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.stage().nativeElement);
    this.resize();
    const stage = this.stage().nativeElement;
    stage.addEventListener('focus', () => this.focused.set(true));
    stage.addEventListener('blur', () => this.focused.set(false));
    this.last = performance.now();
    this.frame = requestAnimationFrame((t) => this.tick(t));
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
    this.release();
    this.scene.traverse((o: Object3D) => {
      const mesh = o as Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as MeshStandardMaterial | undefined;
      material?.dispose?.();
    });
    this.renderer?.dispose();
  }

  // ---- Controls

  protected keyDown(event: KeyboardEvent): void {
    const command = KEYS[event.code];
    if (!command) return;
    event.preventDefault();
    if (event.repeat || this.held === command) return;
    this.press(command);
  }

  protected keyUp(event: KeyboardEvent): void {
    const command = KEYS[event.code];
    if (!command) return;
    event.preventDefault();
    this.lift(command);
  }

  protected press(command: Command): void {
    this.held = command === 'S' ? null : command;
    this.sim.sendSerial(command);
  }

  /** Letting go of the key that is driving stops the car. */
  protected lift(command: Command): void {
    if (this.held !== command) return;
    this.held = null;
    this.sim.sendSerial('S');
  }

  protected release(): void {
    if (this.held) this.lift(this.held);
  }

  protected resetCar(): void {
    this.x = 0;
    this.z = -ARENA / 2 + 400;
    this.heading = 0;
    this.bumped.set(false);
  }

  // ---- Scene

  private buildScene(): void {
    this.scene.background = new Color(0xdfe3e6);
    this.scene.fog = new Fog(0xdfe3e6, 3500, 9000);
    this.scene.add(new HemisphereLight(0xffffff, 0x8a949a, 1.6));
    const sun = new DirectionalLight(0xffffff, 1.8);
    sun.position.set(-800, 2000, 600);
    this.scene.add(sun);

    const floor = new Mesh(new PlaneGeometry(ARENA, ARENA), new MeshStandardMaterial({ color: 0x9aa7ae, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    const grid = new GridHelper(ARENA, 30, 0x7b878e, 0x8b979e);
    grid.position.y = 0.5;
    this.scene.add(grid);

    const wallMaterial = new MeshStandardMaterial({ color: 0xe8e5dc, roughness: 0.8 });
    const t = 40;
    this.addObstacle(new BoxGeometry(ARENA + t * 2, WALL_HEIGHT, t), wallMaterial, 0, ARENA / 2 + t / 2, (ARENA + t * 2) / 2, t / 2);
    this.addObstacle(new BoxGeometry(ARENA + t * 2, WALL_HEIGHT, t), wallMaterial, 0, -ARENA / 2 - t / 2, (ARENA + t * 2) / 2, t / 2);
    this.addObstacle(new BoxGeometry(t, WALL_HEIGHT, ARENA), wallMaterial, ARENA / 2 + t / 2, 0, t / 2, ARENA / 2);
    this.addObstacle(new BoxGeometry(t, WALL_HEIGHT, ARENA), wallMaterial, -ARENA / 2 - t / 2, 0, t / 2, ARENA / 2);

    // A few things to steer around: boxes and a pillar.
    const orange = new MeshStandardMaterial({ color: 0xef7300, roughness: 0.6 });
    const grey = new MeshStandardMaterial({ color: 0x5a6670, roughness: 0.7 });
    this.addObstacle(new BoxGeometry(300, 200, 300), orange, 0, 200, 150, 150);
    this.addObstacle(new BoxGeometry(600, 180, 120), grey, -800, 700, 300, 60);
    this.addObstacle(new BoxGeometry(200, 220, 500), orange, 900, -200, 100, 250);
    const pillar = new CylinderGeometry(120, 120, 300, 32);
    this.addObstacle(pillar, grey, -700, -500, 120, 120);

    // The car: the project's case on the vehicle chassis, nose towards +Z.
    const caseColour = this.store.spec()?.enclosure?.colors?.case ?? '#eae2b7';
    const parts = vehicleParts({ width: BOX.width, depth: BOX.depth }, this.store.spec()?.enclosure?.wheels ?? 3, true);
    const body = new Group();
    const shell = new Mesh(new RoundedBoxGeometry(BOX.width, BOX.height, BOX.depth, 3, 4), new MeshStandardMaterial({ color: caseColour, roughness: 0.7 }));
    shell.position.y = BOX.height / 2;
    body.add(shell);
    for (const d of parts.decorations) {
      const mesh = new Mesh(d.geometry, new MeshStandardMaterial({ color: d.color, roughness: 0.6 }));
      mesh.position.set(d.x, d.y, d.z);
      body.add(mesh);
    }
    body.position.y = -parts.groundY;
    this.car.add(body);
    this.scene.add(this.car);
    this.radius = Math.hypot(parts.chassis.width / 2, parts.chassis.length / 2) * 0.8;
    this.track = parts.chassis.width - 30;
    this.noseOffset = parts.chassis.length / 2;
  }

  private addObstacle(geometry: BoxGeometry | CylinderGeometry, material: MeshStandardMaterial, x: number, z: number, hw: number, hd: number): void {
    const mesh = new Mesh(geometry, material);
    geometry.computeBoundingBox();
    const height = geometry.boundingBox!.max.y - geometry.boundingBox!.min.y;
    mesh.position.set(x, height / 2, z);
    this.scene.add(mesh);
    this.obstacles.push({ mesh, x, z, hw, hd });
  }

  private resize(): void {
    const stage = this.stage().nativeElement;
    const w = Math.max(stage.clientWidth, 1);
    const h = Math.max(stage.clientHeight, 1);
    this.renderer?.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---- Each frame

  private tick(time: number): void {
    const dt = Math.min(0.05, (time - this.last) / 1000);
    this.last = time;
    const { left, right } = this.sides();
    const running = this.sim.running();
    const vl = running && left ? this.speedOf(left) : 0;
    const vr = running && right ? this.speedOf(right) : 0;
    if (vl !== this.leftSpeed()) this.leftSpeed.set(vl);
    if (vr !== this.rightSpeed()) this.rightSpeed.set(vr);
    this.move(vl, vr, dt);
    if (running && time - this.lastSonar >= SONAR_EVERY_MS) {
      this.lastSonar = time;
      this.sense();
    }
    this.place();
    this.renderer?.render(this.scene, this.camera);
    this.frame = requestAnimationFrame((t) => this.tick(t));
  }

  private speedOf(drive: MotorDrive): number {
    return this.sim.wheelSpeed(drive);
  }

  /** Two driven wheels: forward speed is their mean, turning their difference over the track. */
  private move(vl: number, vr: number, dt: number): void {
    const v = ((vl + vr) / 2) * WHEEL_SPEED_MM_S;
    const w = ((vr - vl) * WHEEL_SPEED_MM_S) / this.track;
    const heading = this.heading + w * dt;
    const x = this.x + Math.sin(heading) * v * dt;
    const z = this.z + Math.cos(heading) * v * dt;
    if (this.hits(x, z)) {
      // Against something: no further that way, but it can still turn on the spot (a round
      // footprint doesn't overlap more by turning) and back away.
      if (Math.abs(v) > 1) this.bumped.set(true);
      this.heading = heading;
      return;
    }
    if (Math.abs(v) > 1 && this.bumped()) this.bumped.set(false);
    this.x = x;
    this.z = z;
    this.heading = heading;
  }

  /** The car as a circle on the floor against each obstacle's rectangle. */
  private hits(x: number, z: number): boolean {
    return this.obstacles.some((o) => {
      const dx = Math.max(Math.abs(x - o.x) - o.hw, 0);
      const dz = Math.max(Math.abs(z - o.z) - o.hd, 0);
      return dx * dx + dz * dz < this.radius * this.radius;
    });
  }

  /** The HC-SR04 on the nose: the nearest thing within its cone, in whole centimetres. */
  private sense(): void {
    const forward = new Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    const origin = new Vector3(this.x, 40, this.z).addScaledVector(forward, this.noseOffset);
    const meshes = this.obstacles.map((o) => o.mesh);
    let nearest = Infinity;
    for (const deg of [-SONAR_CONE_DEG / 2, 0, SONAR_CONE_DEG / 2]) {
      const a = this.heading + (deg * Math.PI) / 180;
      this.ray.set(origin, new Vector3(Math.sin(a), 0, Math.cos(a)));
      this.ray.far = SONAR_MAX_CM * 10;
      const hit = this.ray.intersectObjects(meshes, false)[0];
      if (hit) nearest = Math.min(nearest, hit.distance);
    }
    const cm = Number.isFinite(nearest) ? Math.max(SONAR_MIN_CM, Math.round(nearest / 10)) : null;
    if (cm !== this.distanceCm()) {
      this.distanceCm.set(cm);
      for (const sonar of this.sim.sonars()) this.sim.setDistance(sonar, cm);
    }
  }

  private place(): void {
    this.car.position.set(this.x, 0, this.z);
    this.car.rotation.y = this.heading;
    const forward = new Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    const target = new Vector3(this.x, 40, this.z);
    if (this.view() === 'top') {
      this.camera.position.set(0, 4200, 1);
      this.camera.lookAt(0, 0, 0);
    } else {
      const eye = target.clone().addScaledVector(forward, -700).setY(420);
      this.camera.position.lerp(eye, 0.12);
      this.camera.lookAt(target.clone().addScaledVector(forward, 250));
    }
  }
}
