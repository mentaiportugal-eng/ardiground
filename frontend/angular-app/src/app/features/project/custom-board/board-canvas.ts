import { ChangeDetectionStrategy, Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { BoardView, PadView, PartView, RoutedView, SilkView } from '../../../core/api';
import { TranslatePipe } from '../../../core/i18n';
import { boxAt, problems, ratsnest, snap, Spot } from './board-geometry';

export interface Moved extends Spot {
  key: string;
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
      [attr.viewBox]="(-margin) + ' ' + (-margin) + ' ' + (v.width + 2 * margin) + ' ' + (v.height + 2 * margin)"
      [attr.aria-label]="'Board layout. Drag parts to place them; R turns the selected part; arrow keys nudge it.' | t"
      (pointermove)="drag($event)" (pointerup)="drop()" (pointerleave)="drop()" (keydown)="key($event)" (pointerdown)="selected.set(null)">
      <rect class="mask" x="0" y="0" [attr.width]="v.width" [attr.height]="v.height" [attr.rx]="v.corner_radius" />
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

  private readonly svg = viewChild.required<ElementRef<SVGSVGElement>>('svg');
  /** Places shown while dragging, before they're saved. */
  private readonly live = signal<Record<string, Spot>>({});
  private dragging: { key: string; dx: number; dy: number; moved: boolean } | null = null;

  protected readonly spots = computed<Record<string, Spot>>(() => {
    const spots: Record<string, Spot> = {};
    for (const p of this.view().parts) spots[p.key] = this.live()[p.key] ?? p;
    return spots;
  });
  protected readonly bad = computed(() => problems(this.view(), this.spots()));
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

  protected drag(event: PointerEvent): void {
    if (!this.dragging) return;
    const at = this.point(event);
    const part = this.view().parts.find((p) => p.key === this.dragging!.key);
    if (!part) return;
    const spot = this.spotOf(part);
    this.dragging.moved = true;
    this.live.update((l) => ({ ...l, [part.key]: { x: snap(at.x - this.dragging!.dx), y: snap(at.y - this.dragging!.dy), rotation: spot.rotation } }));
  }

  protected drop(): void {
    const d = this.dragging;
    this.dragging = null;
    if (d?.moved) this.commit(d.key);
  }

  protected key(event: KeyboardEvent): void {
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
