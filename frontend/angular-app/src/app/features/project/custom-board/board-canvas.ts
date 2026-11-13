import { ChangeDetectionStrategy, Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { BoardView, PadView, PartView, RoutedView, SilkView } from '../../../core/api';
import { TranslatePipe } from '../../../core/i18n';
import { boxAt, isSimple, Point, problems, ratsnest, snap, Spot } from './board-geometry';

export interface Moved extends Spot {
  key: string;
}

/** A new size for a rectangle or round board, or new corners for a shaped one. */
export interface Reshaped {
  width: number;
  height: number;
  points?: Point[];
}

/** Which copper of a routed board to show. */
export interface CopperLayers {
  top: boolean;
  bottom: boolean;
  plane: boolean;
}

const MARGIN = 6; // mm of space drawn around the board

/** The board seen from above, as made: solder mask, gold pads, white silkscreen. Parts can be
 * dragged, turned (R) and nudged (arrow keys); each change is reported with `moved`. */
@Component({
  selector: 'app-board-canvas',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let v = view();
    <svg #svg class="board" data-testid="board-canvas" role="application" tabindex="0"
      [attr.viewBox]="viewBox()"
      [attr.aria-label]="'Board layout. Drag parts to place them; R turns the selected part; arrow keys nudge it.' | t"
      (pointermove)="drag($event)" (pointerup)="drop()" (pointerleave)="drop()" (keydown)="key($event)" (pointerdown)="background($event)"
      (dblclick)="finishDrawing()" [class.drawing]="drawing()">
      <polygon class="mask" data-testid="board-outline" [attr.points]="points(outlineNow())" />
      @if (routed(); as r) {
        @for (z of r.zones; track $index) {
          @if (z.layer === 'B.Cu' ? layers().bottom && layers().plane : layers().top && layers().plane) {
            <polygon class="plane" [class.back]="z.layer === 'B.Cu'" [attr.points]="points(z.points)" />
          }
        }
        @if (layers().bottom) {
          @for (t of bottomTracks(); track $index) {
            <line class="track back" [attr.x1]="t.x1" [attr.y1]="t.y1" [attr.x2]="t.x2" [attr.y2]="t.y2" [attr.stroke-width]="t.width"><title>{{ t.net }}</title></line>
          }
        }
      }
      @for (h of v.holes; track $index) {
        <circle class="hole-ring" [attr.cx]="h.x" [attr.cy]="h.y" [attr.r]="h.diameter / 2 + 0.6" />
        <circle class="hole" [attr.cx]="h.x" [attr.cy]="h.y" [attr.r]="h.diameter / 2" />
      }
      @for (p of v.parts; track p.key) {
        @let s = spotOf(p);
        <g class="part" [attr.data-part]="p.key" [class.selected]="selected() === p.key" [class.bad]="bad().has(p.key)" [class.chosen]="s !== p || p.chosen"
          [attr.transform]="'translate(' + s.x + ' ' + s.y + ') rotate(' + -s.rotation + ')'"
          (pointerdown)="grab($event, p)">
          <rect class="court" [attr.x]="p.box[0]" [attr.y]="p.box[1]" [attr.width]="p.box[2] - p.box[0]" [attr.height]="p.box[3] - p.box[1]" />
          @for (g of p.silk; track $index) {
            @switch (g.kind) {
              @case ('line') { <line class="silk" [attr.x1]="g.points[0][0]" [attr.y1]="g.points[0][1]" [attr.x2]="g.points[1][0]" [attr.y2]="g.points[1][1]" [attr.stroke-width]="g.width" /> }
              @case ('rect') { <rect class="silk" [attr.x]="min(g, 0)" [attr.y]="min(g, 1)" [attr.width]="span(g, 0)" [attr.height]="span(g, 1)" [attr.stroke-width]="g.width" /> }
              @case ('circle') { <circle class="silk" [attr.cx]="g.points[0][0]" [attr.cy]="g.points[0][1]" [attr.r]="radius(g)" [attr.stroke-width]="g.width" /> }
              @default { <polyline class="silk" [attr.points]="polyline(g)" [attr.stroke-width]="g.width" /> }
            }
          }
          @for (pad of p.pads; track $index) {
            <g [attr.transform]="'translate(' + pad.x + ' ' + pad.y + ') rotate(' + -pad.angle + ')'">
              @if (pad.shape === 'circle') {
                <circle class="pad" [attr.r]="pad.width / 2"><title>{{ p.ref }} {{ pad.number }} {{ pad.net ?? '' }}</title></circle>
              } @else {
                <rect class="pad" [attr.x]="-pad.width / 2" [attr.y]="-pad.height / 2" [attr.width]="pad.width" [attr.height]="pad.height" [attr.rx]="corner(pad)">
                  <title>{{ p.ref }} {{ pad.number }} {{ pad.net ?? '' }}</title></rect>
              }
              @if (pad.drill) { <circle class="drill" [attr.r]="pad.drill / 2" /> }
            </g>
          }
          <text class="ref" [attr.x]="(p.box[0] + p.box[2]) / 2" [attr.y]="p.box[1] - 0.4" [attr.transform]="'rotate(' + s.rotation + ' ' + (p.box[0] + p.box[2]) / 2 + ' ' + (p.box[1] - 0.4) + ')'">{{ p.ref }}</text>
        </g>
      }
      @if (routed(); as r) {
        @if (layers().top) {
          @for (t of topTracks(); track $index) {
            <line class="track" [attr.x1]="t.x1" [attr.y1]="t.y1" [attr.x2]="t.x2" [attr.y2]="t.y2" [attr.stroke-width]="t.width"><title>{{ t.net }}</title></line>
          }
        }
        @for (via of r.vias; track $index) {
          <circle class="via" [attr.cx]="via.x" [attr.cy]="via.y" [attr.r]="via.size / 2"><title>{{ via.net }}</title></circle>
          <circle class="drill" [attr.cx]="via.x" [attr.cy]="via.y" [attr.r]="via.drill / 2" />
        }
      }
      @if (shaping() && !drawing()) {
        @if (v.shape === 'polygon') {
          @for (pt of outlineNow(); track $index) {
            @let next = outlineNow()[($index + 1) % outlineNow().length];
            <circle class="add-corner" [attr.cx]="(pt[0] + next[0]) / 2" [attr.cy]="(pt[1] + next[1]) / 2" r="1"
              (pointerdown)="addCorner($event, $index)"><title>{{ 'Add a corner here' | t }}</title></circle>
          }
          @for (pt of outlineNow(); track $index) {
            <circle class="handle" [class.on]="activeCorner() === $index" [attr.data-corner]="$index" [attr.cx]="pt[0]" [attr.cy]="pt[1]" r="1.4"
              (pointerdown)="grabCorner($event, $index)"><title>{{ 'Drag to move this corner; Delete removes it' | t }}</title></circle>
          }
        } @else {
          @for (h of sizeHandles(); track h.kind) {
            <rect class="handle" [attr.data-handle]="h.kind" [attr.x]="h.x - 1.5" [attr.y]="h.y - 1.5" width="3" height="3" rx="0.6"
              (pointerdown)="grabSize($event, h.kind)"><title>{{ 'Drag to resize the board' | t }}</title></rect>
          }
        }
        @if (sizeLabel(); as label) {
          <text class="size" [attr.x]="label.x" [attr.y]="label.y">{{ label.text }}</text>
        }
      }
      @if (drawing()) {
        @if (drawn().length) {
          <polyline class="draft" [attr.points]="points(drawn())" />
          @for (pt of drawn(); track $index) { <circle class="handle" [attr.cx]="pt[0]" [attr.cy]="pt[1]" r="1" /> }
        }
      }
      @for (l of lines(); track $index) {
        <line class="rat" [class.power]="power().has(l.net)" [attr.x1]="l.x1" [attr.y1]="l.y1" [attr.x2]="l.x2" [attr.y2]="l.y2"><title>{{ l.net }}</title></line>
      }
    </svg>
  `,
  styles: `
    :host { display: block; }
    .board { width: 100%; height: auto; display: block; background: #0d1a12; border-radius: var(--radius); touch-action: none; outline: none; }
    .board:focus-visible { box-shadow: 0 0 0 2px var(--tangerine); }
    .mask { fill: #1d7a3e; stroke: #e9e4c8; stroke-width: 0.2; }
    .hole-ring { fill: #d9ad4c; }
    .hole, .drill { fill: #0d1a12; }
    .pad { fill: #d9ad4c; }
    .silk { fill: none; stroke: #f4f1e6; stroke-linecap: round; }
    .ref { fill: #f4f1e6; font: 600 1.1px var(--mono); text-anchor: middle; pointer-events: none; }
    .court { fill: transparent; stroke: transparent; stroke-width: 0.15; }
    .part { cursor: grab; }
    .part:hover .court, .part.selected .court { stroke: #fcbf49; stroke-dasharray: 0.6 0.4; }
    .part.selected .court { fill: rgba(252, 191, 73, 0.08); }
    .part.bad .court { stroke: #ff5c5c; fill: rgba(255, 92, 92, 0.15); stroke-dasharray: none; }
    .rat { stroke: #8fd3ff; stroke-width: 0.12; stroke-dasharray: 0.5 0.3; opacity: 0.85; pointer-events: stroke; }
    .rat.power { stroke: #ffd166; stroke-width: 0.2; }
    .plane { fill: rgba(240, 168, 104, 0.22); stroke: none; pointer-events: none; }
    .plane.back { fill: rgba(127, 179, 255, 0.16); }
    .track { stroke: #f0a868; stroke-linecap: round; opacity: 0.95; }
    .track.back { stroke: #7fb3ff; opacity: 0.85; }
    .via { fill: #d9ad4c; }
    .handle { fill: #fcbf49; stroke: #0d1a12; stroke-width: 0.3; cursor: grab; }
    .handle.on { fill: #ff8a3d; }
    .add-corner { fill: rgba(252, 191, 73, 0.35); stroke: #fcbf49; stroke-width: 0.2; cursor: copy; }
    .size { fill: #fcbf49; font: 600 2.6px var(--sans); text-anchor: middle; pointer-events: none; }
    .draft { fill: rgba(29, 122, 62, 0.4); stroke: #fcbf49; stroke-width: 0.35; stroke-dasharray: 1 0.6; }
    .board.drawing { cursor: crosshair; }
  `,
})
export class BoardCanvas {
  readonly view = input.required<BoardView>();
  readonly moved = output<Moved>();
  /** A routed board to draw over the parts, when it matches the design shown. */
  readonly routed = input<RoutedView | null>(null);
  readonly layers = input<CopperLayers>({ top: true, bottom: true, plane: true });
  protected readonly topTracks = computed(() => this.routed()?.tracks.filter((t) => t.layer !== 'B.Cu') ?? []);
  protected readonly bottomTracks = computed(() => this.routed()?.tracks.filter((t) => t.layer === 'B.Cu') ?? []);
  readonly selected = signal<string | null>(null);
  protected readonly margin = MARGIN;
  /** Shows handles to resize the board or move its corners; changes come out of `reshaped`. */
  readonly shaping = input(false);
  readonly reshaped = output<Reshaped>();
  /** While drawing a new outline: the corners placed so far. */
  readonly drawing = signal(false);
  protected readonly drawn = signal<Point[]>([]);
  protected readonly activeCorner = signal<number | null>(null);
  /** The outline shown while it is being changed, before it's saved. */
  private readonly liveOutline = signal<{ points: Point[]; width: number; height: number } | null>(null);
  protected readonly outlineNow = computed<Point[]>(() => this.liveOutline()?.points ?? (this.view().outline as Point[]));
  protected readonly viewBox = computed(() => {
    const v = this.view();
    const live = this.liveOutline();
    const room = this.shaping() ? 40 : 0; // space to drag the board bigger
    const w = Math.max(v.width, live?.width ?? 0) + room;
    const h = Math.max(v.height, live?.height ?? 0) + room;
    return `${-MARGIN} ${-MARGIN} ${w + 2 * MARGIN} ${h + 2 * MARGIN}`;
  });
  protected readonly sizeHandles = computed(() => {
    const live = this.liveOutline();
    const w = live?.width ?? this.view().width;
    const h = live?.height ?? this.view().height;
    return [
      { kind: 'right' as const, x: w, y: h / 2 },
      { kind: 'bottom' as const, x: w / 2, y: h },
      { kind: 'corner' as const, x: w, y: h },
    ];
  });
  protected readonly sizeLabel = computed(() => {
    const live = this.liveOutline();
    if (!live) return null;
    const round = this.view().shape === 'circle';
    const text = round ? `⌀ ${live.width} mm` : `${live.width} × ${live.height} mm`;
    return { x: live.width / 2, y: live.height / 2, text };
  });
  private shapingDrag: { kind: 'right' | 'bottom' | 'corner' | 'vertex'; index?: number } | null = null;

  private readonly svg = viewChild.required<ElementRef<SVGSVGElement>>('svg');
  /** Places shown while dragging, before they're saved. */
  private readonly live = signal<Record<string, Spot>>({});
  private dragging: { key: string; dx: number; dy: number; moved: boolean } | null = null;

  protected readonly spots = computed<Record<string, Spot>>(() => {
    const spots: Record<string, Spot> = {};
    for (const p of this.view().parts) spots[p.key] = this.live()[p.key] ?? p;
    return spots;
  });
  protected readonly bad = computed(() => problems({ ...this.view(), outline: this.outlineNow() } as BoardView, this.spots()));
  // Once routed, the tracks show the connections; the dashed lines would only clutter them.
  protected readonly lines = computed(() => (this.routed() ? [] : ratsnest(this.view(), this.spots())));
  protected readonly power = computed(() => new Set(this.view().power_nets));

  protected spotOf(p: PartView): Spot {
    return this.spots()[p.key] ?? p;
  }

  private point(event: PointerEvent): { x: number; y: number } {
    const svg = this.svg().nativeElement;
    const matrix = svg.getScreenCTM()?.inverse();
    if (!matrix) return { x: 0, y: 0 };
    const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
    return { x: pt.x, y: pt.y };
  }

  protected grab(event: PointerEvent, p: PartView): void {
    event.stopPropagation();
    this.selected.set(p.key);
    this.svg().nativeElement.focus();
    const at = this.point(event);
    const spot = this.spotOf(p);
    this.dragging = { key: p.key, dx: at.x - spot.x, dy: at.y - spot.y, moved: false };
    this.svg().nativeElement.setPointerCapture?.(event.pointerId);
  }

  protected background(event: PointerEvent): void {
    if (this.drawing()) {
      const at = this.point(event);
      const pt: Point = [Math.max(0, snap(at.x, 0.5)), Math.max(0, snap(at.y, 0.5))];
      this.drawn.update((d) => [...d, pt]);
      return;
    }
    this.selected.set(null);
    this.activeCorner.set(null);
  }

  /** Starts drawing a new outline: each click places a corner; double-click or Enter ends it. */
  startDrawing(): void {
    this.drawn.set([]);
    this.drawing.set(true);
    this.svg().nativeElement.focus();
  }

  finishDrawing(): void {
    if (!this.drawing()) return;
    // A double-click also placed two corners at its spot: keep one.
    const pts = this.drawn().filter((p, i, all) => i === 0 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]);
    this.drawing.set(false);
    this.drawn.set([]);
    if (pts.length < 3 || !isSimple(pts)) return;
    this.emitPolygon(pts);
  }

  private emitPolygon(pts: Point[]): void {
    const width = Math.max(...pts.map((p) => p[0]));
    const height = Math.max(...pts.map((p) => p[1]));
    this.reshaped.emit({ width, height, points: pts });
  }

  protected grabSize(event: PointerEvent, kind: 'right' | 'bottom' | 'corner'): void {
    event.stopPropagation();
    this.shapingDrag = { kind };
    this.svg().nativeElement.setPointerCapture?.(event.pointerId);
  }

  protected grabCorner(event: PointerEvent, index: number): void {
    event.stopPropagation();
    this.activeCorner.set(index);
    this.shapingDrag = { kind: 'vertex', index };
    this.svg().nativeElement.focus();
    this.svg().nativeElement.setPointerCapture?.(event.pointerId);
  }

  protected addCorner(event: PointerEvent, after: number): void {
    event.stopPropagation();
    const pts = [...this.outlineNow()];
    const a = pts[after];
    const b = pts[(after + 1) % pts.length];
    pts.splice(after + 1, 0, [snap((a[0] + b[0]) / 2, 0.5), snap((a[1] + b[1]) / 2, 0.5)]);
    this.activeCorner.set(after + 1);
    this.emitPolygon(pts);
  }

  private reshape(at: { x: number; y: number }): void {
    const d = this.shapingDrag!;
    const v = this.view();
    if (d.kind === 'vertex') {
      const pts = [...this.outlineNow()];
      pts[d.index!] = [Math.max(0, snap(at.x, 0.5)), Math.max(0, snap(at.y, 0.5))];
      this.liveOutline.set({ points: pts, width: Math.max(...pts.map((p) => p[0])), height: Math.max(...pts.map((p) => p[1])) });
      return;
    }
    const live = this.liveOutline();
    let w = live?.width ?? v.width;
    let h = live?.height ?? v.height;
    if (d.kind !== 'bottom') w = Math.max(10, snap(at.x, 0.5));
    if (d.kind !== 'right') h = Math.max(10, snap(at.y, 0.5));
    if (v.shape === 'circle') w = h = d.kind === 'right' ? w : d.kind === 'bottom' ? h : Math.max(w, h);
    const points: Point[] =
      v.shape === 'circle'
        ? Array.from({ length: 48 }, (_, i) => [w / 2 + (w / 2) * Math.cos((i * Math.PI) / 24), w / 2 + (w / 2) * Math.sin((i * Math.PI) / 24)] as Point)
        : [[0, 0], [w, 0], [w, h], [0, h]];
    this.liveOutline.set({ points, width: w, height: h });
  }

  protected drag(event: PointerEvent): void {
    if (this.shapingDrag) {
      this.reshape(this.point(event));
      return;
    }
    if (!this.dragging) return;
    const at = this.point(event);
    const part = this.view().parts.find((p) => p.key === this.dragging!.key);
    if (!part) return;
    const spot = this.spotOf(part);
    this.dragging.moved = true;
    this.live.update((l) => ({ ...l, [part.key]: { x: snap(at.x - this.dragging!.dx), y: snap(at.y - this.dragging!.dy), rotation: spot.rotation } }));
  }

  protected drop(): void {
    if (this.shapingDrag) {
      const kind = this.shapingDrag.kind;
      const live = this.liveOutline();
      this.shapingDrag = null;
      if (!live) return;
      if (kind === 'vertex') {
        if (isSimple(live.points)) this.emitPolygon(live.points);
        else this.liveOutline.set(null); // a crossing outline isn't allowed: put it back
      } else {
        this.reshaped.emit({ width: live.width, height: live.height });
      }
      return;
    }
    const d = this.dragging;
    this.dragging = null;
    if (d?.moved) this.commit(d.key);
  }

  protected key(event: KeyboardEvent): void {
    if (this.drawing()) {
      if (event.key === 'Enter') this.finishDrawing();
      if (event.key === 'Escape') {
        this.drawing.set(false);
        this.drawn.set([]);
      }
      return;
    }
    const c = this.activeCorner();
    if (c !== null && (event.key === 'Delete' || event.key === 'Backspace') && this.view().shape === 'polygon') {
      const pts = this.outlineNow().filter((_, i) => i !== c);
      event.preventDefault();
      this.activeCorner.set(null);
      if (pts.length >= 3 && isSimple(pts)) this.emitPolygon(pts);
      return;
    }
    const key = this.selected();
    const part = key ? this.view().parts.find((p) => p.key === key) : null;
    if (!part) return;
    const spot = this.spotOf(part);
    const step = event.shiftKey ? 2.5 : 0.25;
    const nudges: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    let next: Spot | null = null;
    if (event.key === 'r' || event.key === 'R') next = { ...spot, rotation: (spot.rotation + (event.shiftKey ? 270 : 90)) % 360 };
    else if (nudges[event.key]) next = { ...spot, x: snap(spot.x + nudges[event.key][0]), y: snap(spot.y + nudges[event.key][1]) };
    else if (event.key === 'Escape') this.selected.set(null);
    if (!next) return;
    event.preventDefault();
    this.live.update((l) => ({ ...l, [part.key]: next! }));
    this.commit(part.key);
  }

  /** Turns the selected part a quarter turn, for the toolbar button. */
  rotateSelected(): void {
    const key = this.selected();
    const part = key ? this.view().parts.find((p) => p.key === key) : null;
    if (!part) return;
    const spot = this.spotOf(part);
    this.live.update((l) => ({ ...l, [part.key]: { ...spot, rotation: (spot.rotation + 90) % 360 } }));
    this.commit(part.key);
  }

  private commit(key: string): void {
    const spot = this.live()[key];
    if (spot) this.moved.emit({ key, ...spot });
  }

  /** Drops places shown while waiting for the saved layout. */
  settle(): void {
    this.live.set({});
    this.liveOutline.set(null);
  }

  // ---- drawing helpers

  protected corner(pad: PadView): number {
    if (pad.shape === 'oval') return Math.min(pad.width, pad.height) / 2;
    if (pad.shape === 'roundrect') return Math.min(pad.width, pad.height) * 0.25;
    return 0;
  }

  protected min(g: SilkView, axis: 0 | 1): number {
    return Math.min(g.points[0][axis], g.points[1][axis]);
  }

  protected span(g: SilkView, axis: 0 | 1): number {
    return Math.abs(g.points[1][axis] - g.points[0][axis]);
  }

  protected radius(g: SilkView): number {
    return Math.hypot(g.points[1][0] - g.points[0][0], g.points[1][1] - g.points[0][1]);
  }

  protected points(pts: [number, number][]): string {
    return pts.map(([x, y]) => `${x},${y}`).join(' ');
  }

  protected polyline(g: SilkView): string {
    return g.points.map(([x, y]) => `${x},${y}`).join(' ');
  }

  /** For tests and the inspector: where a part is now, with its courtyard. */
  boxOf(key: string) {
    const part = this.view().parts.find((p) => p.key === key);
    return part ? boxAt(part, this.spotOf(part)) : null;
  }
}
