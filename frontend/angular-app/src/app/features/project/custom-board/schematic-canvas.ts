import { ChangeDetectionStrategy, Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { SchGraphic, SchematicView, SchSymbol } from '../../../core/api';
import { TranslatePipe } from '../../../core/i18n';
import { arcPath, drawNets, NetFlag, Place, Pt } from './schematic-wires';

/** A symbol the person moved: its new origin on the sheet, in mm. */
export interface SchematicMoved {
  key: string;
  x: number;
  y: number;
}

/** KiCad's connection grid: pins land on multiples of 1.27 mm, so wires meet them. */
const GRID = 1.27;
const MARGIN = 12;
const snapGrid = (v: number) => Math.round(Math.round(v / GRID) * GRID * 10000) / 10000;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The circuit drawn as a schematic, like a textbook diagram: symbols, wires meeting at dots,
 * ground symbols and net labels. Symbols can be dragged; connections are edited in Design. */
@Component({
  selector: 'app-schematic-canvas',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="scroll" data-testid="schematic-scroll">
      <svg #svg class="sheet" data-testid="schematic-canvas" role="application" tabindex="0"
        [style.width.%]="zoom() * 100" [attr.viewBox]="viewBox()"
        [attr.aria-label]="'Circuit schematic. Drag symbols to arrange it; arrow keys nudge the selected symbol.' | t"
        (pointermove)="drag($event)" (pointerup)="drop()" (pointerleave)="drop()" (pointerdown)="selected.set(null)" (keydown)="key($event)">
        @for (f of frames(); track f.group) {
          <rect class="frame" [attr.x]="f.x" [attr.y]="f.y" [attr.width]="f.w" [attr.height]="f.h" rx="1.5" />
          <text class="frame-label" [attr.x]="f.x + 1" [attr.y]="f.y - 0.8">{{ f.label }}</text>
        }
        @let d = drawing();
        @for (w of d.wires; track $index) {
          <line class="wire" [attr.x1]="w.a[0]" [attr.y1]="w.a[1]" [attr.x2]="w.b[0]" [attr.y2]="w.b[1]"><title>{{ w.net }}</title></line>
        }
        @for (s of view().symbols; track s.key) {
          @let at = placeOf(s);
          <g class="symbol" [attr.data-symbol]="s.key" [class.selected]="selected() === s.key" [class.movable]="movable()"
            [attr.transform]="'translate(' + at.x + ' ' + at.y + ')'" (pointerdown)="grab($event, s)">
            <rect class="hit" [attr.x]="s.box[0] - 0.6" [attr.y]="s.box[1] - 0.6" [attr.width]="s.box[2] - s.box[0] + 1.2" [attr.height]="s.box[3] - s.box[1] + 1.2" />
            @for (g of s.graphics; track $index) {
              @switch (g.kind) {
                @case ('rect') {
                  <rect class="ink" [class]="'fill-' + g.fill" [attr.x]="lo(g, 0)" [attr.y]="lo(g, 1)" [attr.width]="span(g, 0)" [attr.height]="span(g, 1)" />
                }
                @case ('circle') {
                  <circle class="ink" [class]="'fill-' + g.fill" [attr.cx]="g.points[0][0]" [attr.cy]="g.points[0][1]" [attr.r]="g.radius ?? 1" />
                }
                @case ('arc') { <path class="ink" [class]="'fill-' + g.fill" [attr.d]="arc(g)" /> }
                @default { <polyline class="ink" [class]="'fill-' + g.fill" [attr.points]="points(g.points)" /> }
              }
            }
            @for (p of s.pins; track $index) {
              <line class="pin" [attr.x1]="p.x" [attr.y1]="p.y" [attr.x2]="p.body_x" [attr.y2]="p.body_y"><title>{{ s.ref }} {{ p.number }} {{ p.net ?? '' }}</title></line>
              @if (s.pins.length > 3) {
                @let n = pinText(p);
                <text class="pin-number" [attr.x]="n.numX" [attr.y]="n.numY" [attr.text-anchor]="n.numAnchor">{{ p.number }}</text>
                @if (n.name) { <text class="pin-name" [attr.x]="n.nameX" [attr.y]="n.nameY" [attr.text-anchor]="n.nameAnchor">{{ n.name }}</text> }
              }
            }
            <text class="ref" [attr.x]="s.box[2] + 1" [attr.y]="labelY(s) - 0.4">{{ refOf(s) }}</text>
            @if (s.value) { <text class="value" [attr.x]="s.box[2] + 1" [attr.y]="labelY(s) + 1.5">{{ s.value }}</text> }
          </g>
        }
        @for (g of d.grounds; track $index) {
          <g class="ground" [attr.transform]="'translate(' + g.at[0] + ' ' + g.at[1] + ') rotate(' + turn(g) + ')'">
            <line x1="0" y1="0" x2="0" y2="1.9" /><line x1="-1.6" y1="1.9" x2="1.6" y2="1.9" />
            <line x1="-1" y1="2.55" x2="1" y2="2.55" /><line x1="-0.4" y1="3.2" x2="0.4" y2="3.2" />
            <title>{{ g.net }}</title>
          </g>
        }
        @for (r of d.rails; track $index) {
          <g class="rail" [attr.data-net]="r.net" [attr.transform]="'translate(' + r.at[0] + ' ' + r.at[1] + ') rotate(' + turn(r) + ')'">
            <line x1="0" y1="0" x2="0" y2="2.2" /><line x1="-1.3" y1="2.2" x2="1.3" y2="2.2" />
            <title>{{ r.net }}</title>
          </g>
          @let at = railText(r);
          <text class="rail-name" [attr.x]="at.x" [attr.y]="at.y" [attr.text-anchor]="at.anchor">{{ r.net }}</text>
        }
        @for (f of d.flags; track $index) {
          @let t = flag(f);
          <g class="flag" [class.power]="power().has(f.net)" [attr.data-net]="f.net">
            <line [attr.x1]="f.at[0]" [attr.y1]="f.at[1]" [attr.x2]="t.x" [attr.y2]="t.y" />
            <rect [attr.x]="t.rx" [attr.y]="t.ry" [attr.width]="t.w" height="2.2" rx="1.1" />
            <text [attr.x]="t.rx + t.w / 2" [attr.y]="t.ry + 1.55">{{ f.net }}</text>
          </g>
        }
        @for (dot of d.dots; track $index) { <circle class="dot" [attr.cx]="dot[0]" [attr.cy]="dot[1]" r="0.5" /> }
        @for (n of d.names; track $index) {
          <text class="node" data-testid="node-name" [attr.x]="n.at[0]" [attr.y]="n.at[1] - 0.8">{{ n.net }}</text>
        }
      </svg>
    </div>
  `,
  styles: `
    :host { display: block; }
    .scroll { overflow: auto; max-height: 75vh; border-radius: var(--radius); background: #fbfaf5; border: 1.5px solid var(--border); }
    .sheet { display: block; height: auto; min-width: 100%; touch-action: none; outline: none; background: #fbfaf5; }
    .sheet:focus-visible { box-shadow: inset 0 0 0 2px var(--tangerine); }
    .ink { fill: none; stroke: #1b1b1b; stroke-width: 0.254; stroke-linejoin: round; stroke-linecap: round; }
    .ink.fill-outline { fill: #1b1b1b; }
    .ink.fill-background { fill: #fff6d9; }
    .pin { stroke: #1b1b1b; stroke-width: 0.2; }
    .wire { stroke: #0b5f2f; stroke-width: 0.3; stroke-linecap: round; }
    .dot { fill: #0b5f2f; }
    .ground line { stroke: #1b1b1b; stroke-width: 0.25; stroke-linecap: round; }
    .rail line { stroke: #b3261e; stroke-width: 0.28; stroke-linecap: round; }
    .rail-name { fill: #b3261e; font: 700 1.2px var(--mono); }
    .flag line { stroke: #0b5f2f; stroke-width: 0.3; }
    .flag rect { fill: #fff; stroke: #2a5d8f; stroke-width: 0.2; }
    .flag text { fill: #2a5d8f; font: 600 1.27px var(--mono); text-anchor: middle; }
    .flag.power rect { stroke: #b3261e; }
    .flag.power text { fill: #b3261e; }
    .ref { fill: #1b1b1b; font: 700 1.5px var(--mono); }
    .value { fill: #3c3c3c; font: 1.3px var(--mono); }
    .pin-number { fill: #6b6b6b; font: 0.9px var(--mono); }
    .pin-name { fill: #1b1b1b; font: 1px var(--mono); }
    .node { fill: #0b5f2f; font: italic 700 1.8px var(--sans); text-anchor: middle; pointer-events: none; }
    .frame { fill: none; stroke: #c9c3ad; stroke-width: 0.25; stroke-dasharray: 1.5 0.8; }
    .frame-label { fill: #8a836b; font: 600 2px var(--sans); }
    .hit { fill: transparent; stroke: none; }
    .symbol.movable { cursor: grab; }
    .symbol.movable:hover .hit { fill: rgba(247, 127, 0, 0.06); stroke: rgba(247, 127, 0, 0.5); stroke-width: 0.15; stroke-dasharray: 0.6 0.4; }
    .symbol.selected .hit { fill: rgba(247, 127, 0, 0.1); stroke: #f77f00; stroke-width: 0.2; stroke-dasharray: none; }
    text { pointer-events: none; user-select: none; }
  `,
})
export class SchematicCanvas {
  readonly view = input.required<SchematicView>();
  /** False for someone looking at another person's project: nothing moves. */
  readonly movable = input(true);
  readonly moved = output<SchematicMoved>();
  readonly selected = signal<string | null>(null);
  /** 1 fits the sheet to the panel's width. */
  readonly zoom = signal(1);

  private readonly svg = viewChild.required<ElementRef<SVGSVGElement>>('svg');
  /** Places shown while dragging, before they're saved. */
  private readonly live = signal<Record<string, Place>>({});
  private dragging: { key: string; dx: number; dy: number; moved: boolean } | null = null;

  protected readonly places = computed<Record<string, Place>>(() => {
    const places: Record<string, Place> = {};
    for (const s of this.view().symbols) places[s.key] = this.live()[s.key] ?? s;
    return places;
  });
  protected readonly drawing = computed(() => drawNets(this.view(), this.places()));
  /** Supply rails named in the design (+24V, +3V3), whose labels are drawn red. */
  protected readonly power = computed(() => {
    const named = new Set(this.view().named_nets);
    return new Set(this.view().power_nets.filter((n) => named.has(n)));
  });

  /** A dashed frame around each block's symbols, named like the block. */
  protected readonly frames = computed(() => {
    const groups = new Map<string, { label: string; x0: number; y0: number; x1: number; y1: number }>();
    for (const s of this.view().symbols) {
      const at = this.places()[s.key];
      const [l, t, r, b] = s.box;
      const g = groups.get(s.group) ?? { label: s.group_label, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      g.x0 = Math.min(g.x0, at.x + l);
      g.y0 = Math.min(g.y0, at.y + t);
      g.x1 = Math.max(g.x1, at.x + r + 8); // room for the reference and value
      g.y1 = Math.max(g.y1, at.y + b);
      groups.set(s.group, g);
    }
    return [...groups].map(([group, g]) => ({ group, label: g.label, x: g.x0 - 4, y: g.y0 - 4, w: g.x1 - g.x0 + 8, h: g.y1 - g.y0 + 8 }));
  });

  protected readonly viewBox = computed(() => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of this.view().symbols) {
      x0 = Math.min(x0, s.x + s.box[0]);
      y0 = Math.min(y0, s.y + s.box[1]);
      x1 = Math.max(x1, s.x + s.box[2]);
      y1 = Math.max(y1, s.y + s.box[3]);
    }
    if (!isFinite(x0)) return '0 0 100 60';
    x0 -= MARGIN; y0 -= MARGIN; x1 += MARGIN + 10; y1 += MARGIN;
    return `${x0} ${y0} ${x1 - x0} ${y1 - y0}`;
  });

  protected placeOf(s: SchSymbol): Place {
    return this.places()[s.key] ?? s;
  }

  // ---- moving

  private point(event: PointerEvent): Place {
    const matrix = this.svg().nativeElement.getScreenCTM()?.inverse();
    if (!matrix) return { x: 0, y: 0 };
    const pt = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
    return { x: pt.x, y: pt.y };
  }

  protected grab(event: PointerEvent, s: SchSymbol): void {
    event.stopPropagation();
    this.selected.set(s.key);
    this.svg().nativeElement.focus();
    if (!this.movable()) return;
    const at = this.point(event);
    const place = this.placeOf(s);
    this.dragging = { key: s.key, dx: at.x - place.x, dy: at.y - place.y, moved: false };
    this.svg().nativeElement.setPointerCapture?.(event.pointerId);
  }

  protected drag(event: PointerEvent): void {
    const d = this.dragging;
    if (!d) return;
    const at = this.point(event);
    const place = { x: snapGrid(at.x - d.dx), y: snapGrid(at.y - d.dy) };
    const was = this.places()[d.key];
    if (was && was.x === place.x && was.y === place.y) return;
    d.moved = true;
    this.live.update((l) => ({ ...l, [d.key]: place }));
  }

  protected drop(): void {
    const d = this.dragging;
    this.dragging = null;
    if (!d?.moved) return;
    const place = this.live()[d.key];
    if (place) this.moved.emit({ key: d.key, ...place });
  }

  protected key(event: KeyboardEvent): void {
    const key = this.selected();
    if (!key || !this.movable()) return;
    const step = event.shiftKey ? GRID * 10 : GRID;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    const at = this.places()[key];
    const place = { x: snapGrid(at.x + move[0]), y: snapGrid(at.y + move[1]) };
    this.live.update((l) => ({ ...l, [key]: place }));
    this.moved.emit({ key, ...place });
  }

  /** Drops places shown while waiting for the saved schematic. */
  settle(): void {
    this.live.set({});
  }

  zoomBy(factor: number): void {
    this.zoom.update((z) => Math.min(6, Math.max(0.5, Math.round(z * factor * 100) / 100)));
  }

  // ---- drawing helpers

  protected refOf(s: SchSymbol): string {
    return s.units > 1 ? `${s.ref}${LETTERS[s.unit - 1] ?? s.unit}` : s.ref;
  }

  protected labelY(s: SchSymbol): number {
    return (s.box[1] + s.box[3]) / 2;
  }

  protected lo(g: SchGraphic, axis: 0 | 1): number {
    return Math.min(g.points[0][axis], g.points[1][axis]);
  }

  protected span(g: SchGraphic, axis: 0 | 1): number {
    return Math.abs(g.points[1][axis] - g.points[0][axis]);
  }

  protected points(pts: Pt[] | [number, number][]): string {
    return pts.map(([x, y]) => `${x},${y}`).join(' ');
  }

  protected arc(g: SchGraphic): string {
    const [a, m, b] = g.points as Pt[];
    return arcPath(a, m, b);
  }

  /** Degrees to turn a ground symbol drawn pointing down so it points away from its pin. */
  protected turn(g: NetFlag): number {
    return Math.round((Math.atan2(g.dir[1], g.dir[0]) * 180) / Math.PI - 90);
  }

  /** Where a power symbol's rail name goes: just past its bar. */
  protected railText(r: NetFlag): { x: number; y: number; anchor: string } {
    const x = r.at[0] + r.dir[0] * 3.4;
    const y = r.at[1] + r.dir[1] * 3.4;
    if (r.dir[1] < -0.5) return { x, y: y - 0.2, anchor: 'middle' };
    if (r.dir[1] > 0.5) return { x, y: y + 1, anchor: 'middle' };
    return { x, y: y + 0.4, anchor: r.dir[0] > 0 ? 'start' : 'end' };
  }

  /** A net label: a short stub out of the pin, then the name in a rounded tag. */
  protected flag(f: NetFlag) {
    const stub = 2.54;
    const x = f.at[0] + f.dir[0] * stub;
    const y = f.at[1] + f.dir[1] * stub;
    const w = f.net.length * 0.78 + 1.6;
    const h = 2.2;
    let rx = x - w / 2;
    let ry = y - h / 2;
    if (f.dir[0] > 0.5) rx = x;
    else if (f.dir[0] < -0.5) rx = x - w;
    else if (f.dir[1] > 0.5) ry = y;
    else ry = y - h;
    return { x, y, w, rx, ry };
  }

  /** Where a pin's number (along the pin) and name (inside the body) go. */
  protected pinText(p: { x: number; y: number; body_x: number; body_y: number; name: string; number: string }) {
    const dx = Math.sign(Math.round(p.x - p.body_x));
    const dy = Math.sign(Math.round(p.y - p.body_y));
    const midX = (p.x + p.body_x) / 2;
    const midY = (p.y + p.body_y) / 2;
    const horizontal = dx !== 0;
    const name = p.name && p.name !== '~' && p.name !== p.number ? p.name.replace(/[{}~]/g, '') : '';
    return {
      numX: midX,
      numY: horizontal ? midY - 0.3 : midY,
      numAnchor: horizontal ? 'middle' : dy > 0 ? 'end' : 'end',
      name,
      nameX: horizontal ? p.body_x - dx * 0.6 : p.body_x,
      nameY: horizontal ? p.body_y + 0.35 : p.body_y - dy * 1.1,
      nameAnchor: horizontal ? (dx > 0 ? 'end' : 'start') : 'middle',
    };
  }
}
