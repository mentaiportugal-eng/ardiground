import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  anchorOf,
  Anchor,
  CircuitUnit,
  CircuitWire,
  PinEnd,
  Placement,
  placedBox,
  primaryAnchors,
  railPath,
  Rail,
  sketchRect,
  unitCenter,
  UnitPin,
  wirePath,
} from './circuit-model';
import { PartArt } from './part-art';

import { COLON_X, colonOn, DIGIT_X, DIGIT_Y, SEGMENT_PATHS, segmentsToText } from './seven-segment';
import { TranslatePipe } from '../../../core/i18n';
export type CircuitTool = 'select' | 'move' | 'wire' | 'delete';
export type CircuitView = 'breadboard' | 'schematic';
export interface LivePart {
  lit: boolean;
  sounding: boolean;
  pressable: boolean;
  segments?: readonly number[] | null;
  brightness?: number;
  /** What a simulated display shows, as an image URL. */
  screen?: string | null;
  /** A live reading shown on the part, such as an LED's current. */
  meter?: { text: string; level: 'ok' | 'warn' | 'over' } | null;
}
export type Selection = { kind: 'wire'; index: number } | { kind: 'unit'; key: string } | null;

interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Drag =
  | { kind: 'unit'; key: string; dx: number; dy: number; moved: boolean; startX: number; startY: number }
  | { kind: 'pan'; startX: number; startY: number; view: ViewBox }
  | null;

const MARGIN = 50;
const DRAG_START_PIXELS = 4;
const LETTER_MS = 34;
const MIN_WIDTH = 240;
const MAX_WIDTH = 6000;
const RAIL_OFFSET = { VCC_5V: 62, VCC_3V3: 36, GND: 44 } as const;
const RAIL_LABEL: Record<Rail, string> = { VCC_5V: '+5 V', VCC_3V3: '+3.3 V', GND: 'GND' };
const RAIL_COLOR: Record<Rail, string> = { VCC_5V: '#d62828', VCC_3V3: '#d62828', GND: '#1c1f22' };

let nextId = 0;

/** SVG circuit renderer. It holds no project state: it draws inputs and reports intents. */
@Component({
  selector: 'app-circuit-canvas',
  imports: [PartArt, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg #svg [attr.viewBox]="viewBox()" preserveAspectRatio="xMidYMid meet" [class]="'tool-' + tool() + ' mode-' + mode()"
      [class.static]="!interactive()" [class.locked]="locked()" role="application" [attr.aria-label]="mode() === 'schematic' ? ('Circuit schematic' | t) : ('Circuit canvas' | t)" data-testid="circuit-canvas"
      [attr.data-mode]="mode()" (pointerdown)="backgroundDown($event)" (pointermove)="pointerMove($event)" (pointerup)="pointerUp($event)"
      (pointerleave)="pointerUp($event)" (wheel)="wheel($event)">
      <defs>
        <pattern [attr.id]="uid + 'g'" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M20 0H0V20" fill="none" style="stroke: var(--text)" stroke-opacity=".06" />
        </pattern>
        <pattern [attr.id]="uid + 'G'" width="100" height="100" patternUnits="userSpaceOnUse">
          <path d="M100 0H0V100" fill="none" style="stroke: var(--text)" stroke-opacity=".11" />
        </pattern>
        <radialGradient [attr.id]="uid + 'lit'">
          <stop offset="0" stop-color="#ff5a45" stop-opacity=".85" />
          <stop offset="1" stop-color="#ff5a45" stop-opacity="0" />
        </radialGradient>
        <pattern [attr.id]="uid + 'b'" width="14" height="14" patternUnits="userSpaceOnUse">
          <rect x="4.5" y="4.5" width="5" height="5" rx="1" fill="#57533c" />
        </pattern>
      </defs>
      <rect x="-8000" y="-8000" width="16000" height="16000" class="sheet" />
      <rect x="-8000" y="-8000" width="16000" height="16000" [attr.fill]="'url(#' + uid + 'g)'" />
      <rect x="-8000" y="-8000" width="16000" height="16000" [attr.fill]="'url(#' + uid + 'G)'" />

      @if (showBreadboard() && mode() === 'breadboard') {
        <g class="breadboard" data-testid="breadboard" pointer-events="none">
          @let b = boardArea();
          <path [attr.d]="breadboardOutline()" [attr.transform]="'translate(' + b.x + ' ' + b.y + ')'" />
          <rect [attr.x]="b.x + 24" [attr.y]="b.y + 76" [attr.width]="b.w - 48" [attr.height]="b.h - 144" [attr.fill]="'url(#' + uid + 'b)'" />
          @for (rail of rails(); track rail.name) {
            <line [attr.x1]="b.x + 12" [attr.x2]="b.x + b.w - 12" [attr.y1]="rail.y" [attr.y2]="rail.y" [attr.stroke]="rail.color" class="rail" [attr.data-rail]="rail.name" />
            <text [attr.x]="b.x + 16" [attr.y]="rail.y - 5" class="rail-label">{{ rail.label }}</text>
          }
        </g>
      }

      @for (unit of units(); track unit.key) {
        @let p = pos(unit.key);
        <g [attr.transform]="unitTransform(unit, p)" [class]="'unit cat-' + unit.category" [class.board]="unit.isBoard"
          [class.selected]="isUnit(unit.key)" [attr.data-unit]="unit.key" [attr.data-lit]="live()?.[unit.key]?.lit ? 'on' : null" [attr.data-sounding]="live()?.[unit.key]?.sounding ? 'on' : null" [class.pressable]="live()?.[unit.key]?.pressable" (pointerdown)="unitDown($event, unit)" (pointerenter)="hovered.set(unit.key)" (pointerleave)="hovered.set(null)">
          @if (unit.catalogueTitle) { <title>{{ unit.title }} · {{ unit.catalogueTitle }}</title> }
          <g appPartArt [art]="unit.art" [width]="unit.width" [height]="unit.height" [pins]="unit.pins" [category]="unit.category" [seed]="unit.key" [title]="unit.title" />
          @if (live()?.[unit.key]; as state) {
            @if (state.lit) {
              <g class="led-on" pointer-events="none">
                <circle cx="28" cy="28" r="46" [attr.fill]="'url(#' + uid + 'lit)'" />
                <path d="M8 42v-14a20 20 0 0 1 40 0v14Z" />
              </g>
            }
            @if (state.screen; as picture) {
              <!-- The breakout's screen area (part-art.ts 'tft' and 'oled'). -->
              <image class="screen-on" pointer-events="none" [attr.href]="picture" [attr.x]="unit.art === 'oled' ? 20 : 34" [attr.y]="unit.art === 'oled' ? 38 : 42"
                [attr.width]="unit.width - (unit.art === 'oled' ? 40 : 68)" [attr.height]="unit.height - (unit.art === 'oled' ? 66 : 64)"
                preserveAspectRatio="none" image-rendering="pixelated" [attr.data-screen]="unit.key" />
            }
            @if (state.segments; as segments) {
              <g class="seven-on" pointer-events="none" [attr.data-display]="text(segments)" [style.opacity]="0.6 + (state.brightness ?? 0) * 0.057">
                @for (x of digitX; track x; let digit = $index) {
                  <g [attr.transform]="'translate(' + x + ' ' + digitY + ')'">
                    @for (d of segmentPaths; track d; let bit = $index) {
                      @if (segmentOn(segments[digit], bit)) { <path [attr.d]="d" /> }
                    }
                  </g>
                }
                @if (colon(segments)) {
                  <circle [attr.cx]="colonX" [attr.cy]="digitY + 18" r="3.5" /><circle [attr.cx]="colonX" [attr.cy]="digitY + 44" r="3.5" />
                }
              </g>
            }
            @if (state.sounding) {
              <g class="sound" pointer-events="none"><circle cx="46" cy="44" r="46" /><circle cx="46" cy="44" r="46" /></g>
            }
            @if (state.meter; as meter) {
              <g [class]="'meter meter-' + meter.level" pointer-events="none" [attr.transform]="'translate(' + unit.width / 2 + ' -16)'" [attr.data-meter]="unit.key">
                <rect [attr.x]="-(meter.text.length * 3.7 + 9)" y="-10" [attr.width]="meter.text.length * 7.4 + 18" height="19" rx="9.5" />
                <text y="4" text-anchor="middle">{{ meter.text | t }}</text>
              </g>
            }
          }
          @if (isUnit(unit.key)) {
            <rect class="halo" x="-7" y="-7" [attr.width]="unit.width + 14" [attr.height]="unit.height + 14" rx="10" />
          }
        </g>
      }

      @for (feed of feeds(); track feed.id) {
        <path class="casing" [attr.d]="feed.path" />
        <path class="line feed" [attr.d]="feed.path" [attr.stroke]="feed.color" />
      }

      @for (wire of drawnWires(); track wire.index) {
        <g class="wire" [class.selected]="isWire(wire.index)" [attr.data-wire]="wire.index">
          <title>{{ wire.label }}</title>
          <path class="hit" [attr.d]="wire.path" (pointerdown)="wireDown($event, wire.index)" />
          <path class="casing" [attr.d]="wire.path" />
          <path class="line" [attr.d]="wire.path" [attr.stroke]="wire.color" />
          <text class="tag" [attr.x]="wire.tagX" [attr.y]="wire.tagY" [class.end]="wire.tagEnd">{{ wire.label }}</text>
        </g>
      }

      @for (flag of flags(); track flag.id) {
        <g class="flag" [attr.transform]="'translate(' + flag.x + ' ' + flag.y + ')'" [attr.data-flag]="flag.rail">
          @if (flag.rail === 'GND') {
            <path d="M-8 0H8M-5 4H5M-2 8H2" />
          } @else {
            <path d="M0 0V-10M-5 -10H5" />
            <text y="-14">{{ flag.label }}</text>
          }
        </g>
      }

      @for (note of notes(); track note.key) {
        <g class="note" [attr.data-note]="note.key" [attr.transform]="'translate(' + note.x + ' ' + note.y + ')'" pointer-events="none">
          <text>@for (letter of note.letters; track $index) {<tspan [style.animation-delay.ms]="$index * letterMs">{{ letter }}</tspan>}</text>
          @if (note.arrow) { <path pathLength="1" [style.animation-delay.ms]="note.letters.length * letterMs + 120" d="M6 7c2 9 6 14 14 20M13 22l7 5 1-9" /> }
        </g>
      }

      <!-- Last, so a pin stays clickable under a wire that ends on it. -->
      @for (hit of pinHits(); track hit.id) {
        <g class="pin" [class.armed]="isArmed(hit.key, hit.pin.name)" [attr.data-pin]="hit.id" (pointerenter)="hovered.set(hit.key)" (pointerleave)="hovered.set(null)"
          [attr.transform]="'translate(' + hit.x + ' ' + hit.y + ')'" (pointerdown)="pinDown($event, hit.key, hit.pin)">
          <title>{{ hit.pin.name }}: {{ hit.pin.fn }}</title>
          <circle class="pin-hit" r="8" /><circle class="pin-dot" r="4" />
        </g>
      }

      @if (rubberBand(); as d) {
        <path class="rubber" [attr.d]="d" />
      }
    </svg>
  `,
  styles: `
    .meter rect { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1; }
    .meter text { fill: var(--text); font: 600 11.5px var(--mono); }
    .meter-warn rect { fill: #fff7e6; stroke: var(--warn); }
    .meter-warn text { fill: #8a4b00; }
    .meter-over rect { fill: var(--error); stroke: var(--error); }
    .meter-over text { fill: #fff; }
    :host { display: block; width: 100%; height: 100%; }
    svg { display: block; width: 100%; height: 100%; touch-action: none; user-select: none; }
    .sheet { fill: var(--canvas); }
    .tool-select .unit { cursor: grab; }
    .tool-move .unit { cursor: grab; }
    .tool-delete .unit, .tool-delete .wire { cursor: not-allowed; }
    .tool-select, .tool-move { cursor: grab; }
    .static { pointer-events: none; }
    .breadboard path { fill: #f3f1ea; stroke: #b9b4a7; stroke-width: 1.4; }
    .rail { stroke-width: 3; }
    .rail-label { fill: #5a574f; font: 600 12px var(--mono); }
    .wire .hit { fill: none; stroke: transparent; stroke-width: 12; pointer-events: stroke; }
    .casing { fill: none; stroke: var(--text); stroke-opacity: .18; stroke-width: 5.5; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
    .line { fill: none; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; transition: stroke-width var(--fast) var(--ease); }
    .wire:hover .line, .wire.selected .line { stroke-width: 4.6; }
    .wire:hover .casing, .wire.selected .casing { stroke-opacity: .7; stroke-width: 8; }
    .tag { fill: var(--vanilla); font: 10px var(--mono); opacity: 0; pointer-events: none; paint-order: stroke; stroke: var(--canvas); stroke-width: 3px; }
    .tag.end { text-anchor: end; }
    .wire:hover .tag, .wire.selected .tag, .mode-schematic .tag { opacity: 1; }
    .flag path { fill: none; stroke: var(--vanilla); stroke-width: 2; stroke-linecap: round; }
    .flag text { fill: var(--vanilla); font: 10px var(--mono); text-anchor: middle; }
    .note text { fill: var(--vanilla); font: 700 19px var(--hand); paint-order: stroke; stroke: var(--canvas); stroke-width: 5px; stroke-linejoin: round; }
    .note text { white-space: pre; }
    .note path { fill: none; stroke: var(--sunflower); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 1; animation: draw-arrow 260ms var(--ease) both; }
    /* Each letter is traced as a thin pen line, then inked in. */
    .note tspan { animation: write-letter 240ms ease-out both; }
    @keyframes write-letter {
      0% { fill-opacity: 0; stroke: var(--vanilla); stroke-width: 0.9px; stroke-dasharray: 44 400; stroke-dashoffset: 44; }
      65% { fill-opacity: 0; stroke: var(--vanilla); stroke-width: 0.9px; stroke-dasharray: 44 400; stroke-dashoffset: 0; }
      100% { fill-opacity: 1; stroke: var(--canvas); stroke-width: 5px; stroke-dasharray: 400 0; stroke-dashoffset: 0; }
    }
    @keyframes draw-arrow { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
    @media (prefers-reduced-motion: reduce) {
      .note tspan, .note path { animation: none; }
    }
    .seven-on path, .seven-on circle { fill: #ff3b30; filter: drop-shadow(0 0 3px rgb(255 59 48 / 75%)); }
    .led-on path { fill: #ff8a75; stroke: #ffd7cf; stroke-width: 1.5; }
    .sound circle { fill: none; stroke: var(--sunflower); stroke-width: 2; animation: sound-ring 600ms ease-out infinite; transform-box: fill-box; transform-origin: center; }
    .sound circle:nth-child(2) { animation-delay: 300ms; }
    @keyframes sound-ring { from { opacity: 0.9; transform: scale(0.95); } to { opacity: 0; transform: scale(1.4); } }
    /* While running, a wire across a button mustn't take the press meant for the button. */
    .locked .wire .hit { pointer-events: none; }
    .locked .unit { cursor: default; }
    .locked .unit.pressable { cursor: pointer; }
    @media (prefers-reduced-motion: reduce) { .sound circle { animation: none; } }
    .halo { fill: none; stroke: var(--tangerine); stroke-width: 2.5; stroke-dasharray: 7 5; }
    .unit:hover { filter: brightness(1.12); }
    .pin-hit { fill: transparent; }
    .pin-dot { fill: transparent; stroke: transparent; stroke-width: 1.6; transition: r var(--fast) var(--ease); }
    .tool-wire .pin { cursor: crosshair; }
    .tool-wire .pin-dot { fill: rgb(252 191 73 / 55%); stroke: var(--sunflower); }
    .tool-wire .pin:hover .pin-dot, .pin.armed .pin-dot { r: 6.5; fill: var(--accent); stroke: var(--canvas); }
    .pin { pointer-events: none; }
    .tool-wire .pin { pointer-events: auto; }
    .rubber { fill: none; stroke: var(--tangerine); stroke-width: 3; stroke-dasharray: 7 6; pointer-events: none; }
  `,
})
export class CircuitCanvas {
  readonly units = input.required<CircuitUnit[]>();
  readonly wires = input.required<CircuitWire[]>();
  readonly positions = input.required<Record<string, Placement>>();
  readonly tool = input<CircuitTool>('select');
  readonly selection = input<Selection>(null);
  readonly showBreadboard = input(false);
  readonly interactive = input(true);
  /** Whether parts can be dragged. Read-only viewers can still select them. */
  readonly editable = input(true);
  /** Running mode: parts can be pressed but not selected, moved or removed. */
  readonly locked = input(false);
  /** What each part is doing in a running simulation, by unit key. */
  readonly live = input<Record<string, LivePart> | null>(null);
  readonly mode = input<CircuitView>('breadboard');

  readonly select = output<Selection>();
  readonly moved = output<{ key: string; pos: Placement }>();
  readonly pressed = output<{ key: string; down: boolean }>();
  readonly connect = output<{ a: PinEnd; b: PinEnd }>();
  readonly remove = output<Selection>();

  protected readonly uid = `c${nextId++}`;
  private readonly svg = viewChild.required<ElementRef<SVGSVGElement>>('svg');
  private readonly view = signal<ViewBox>({ x: 0, y: 0, w: 1000, h: 600 });
  protected readonly letterMs = LETTER_MS;
  protected readonly digitX = DIGIT_X;
  protected readonly digitY = DIGIT_Y;
  protected readonly colonX = COLON_X;
  protected readonly segmentPaths = SEGMENT_PATHS;
  protected readonly text = segmentsToText;
  protected readonly colon = colonOn;
  protected readonly segmentOn = (value: number, bit: number): boolean => ((value >> bit) & 1) === 1;
  protected readonly hovered = signal<string | null>(null);
  private readonly dragPos = signal<{ key: string; pos: Placement } | null>(null);
  private readonly armed = signal<PinEnd | null>(null);
  private readonly cursor = signal<{ x: number; y: number } | null>(null);
  private drag: Drag = null;
  private holding: string | null = null;
  private fittedMode: CircuitView | null = null;

  protected readonly viewBox = computed(() => {
    const v = this.view();
    return `${v.x} ${v.y} ${v.w} ${v.h}`;
  });

  private readonly byKey = computed(() => new Map(this.units().map((u) => [u.key, u])));

  private readonly bounds = computed<ViewBox>(() => {
    const boxes = this.units().map((u) => placedBox(u, this.pos(u.key)));
    if (!boxes.length) return { x: 0, y: 0, w: 1000, h: 600 };
    const left = Math.min(...boxes.map((b) => b.x));
    const top = Math.min(...boxes.map((b) => b.y));
    const right = Math.max(...boxes.map((b) => b.x + b.w));
    const bottom = Math.max(...boxes.map((b) => b.y + b.h));
    return { x: left, y: top, w: right - left, h: bottom - top };
  });

  protected readonly boardArea = computed(() => {
    const box = this.bounds();
    return { x: box.x - 44, y: box.y - 84, w: box.w + 88, h: box.h + 160 };
  });
  protected readonly breadboardOutline = computed(() => {
    const b = this.boardArea();
    return sketchRect(b.w, b.h, 'breadboard');
  });

  /** Rails are drawn only for supplies the circuit really uses. */
  protected readonly rails = computed(() => {
    if (!this.showBreadboard()) return [];
    const box = this.bounds();
    const used = new Set(this.wires().flatMap((w) => (w.rail ? [w.rail] : [])));
    return ([...used] as Rail[]).map((name) => ({
      name,
      label: RAIL_LABEL[name],
      color: RAIL_COLOR[name],
      y: name === 'GND' ? box.y + box.h + RAIL_OFFSET.GND : box.y - RAIL_OFFSET[name],
    }));
  });

  private centerOf(key: string): { x: number; y: number } | undefined {
    const unit = this.byKey().get(key);
    return unit ? unitCenter(unit, this.pos(key)) : undefined;
  }

  private anchor(end: PinEnd, towardKey?: string): Anchor | null {
    const unit = this.byKey().get(end.key);
    return unit ? anchorOf(unit, end.pin, this.pos(end.key), towardKey ? this.centerOf(towardKey) : undefined) : null;
  }

  private readonly boardTop = computed(() => {
    const board = this.units().find((u) => u.isBoard);
    return board ? placedBox(board, this.pos(board.key)).y : undefined;
  });

  private partEnd(wire: CircuitWire): PinEnd {
    return wire.from.key.startsWith('board:') ? wire.to : wire.from;
  }

  protected readonly drawnWires = computed(() => {
    const rails = new Map(this.rails().map((r) => [r.name, r.y]));
    const schematic = this.mode() === 'schematic';
    return this.wires().flatMap((wire) => {
      let path: string;
      let start: Anchor | null;
      if (wire.rail && schematic) {
        start = this.anchor(this.partEnd(wire));
        if (!start) return [];
        path = `M${start.x} ${start.y}H${start.x + start.dx * 26}V${start.y + start.dy * 26}`;
      } else if (wire.rail && rails.has(wire.rail)) {
        start = this.anchor(this.partEnd(wire));
        if (!start) return [];
        path = railPath(start, rails.get(wire.rail)!, wire.index);
      } else {
        start = this.anchor(wire.from, wire.to.key);
        const end = this.anchor(wire.to, wire.from.key);
        if (!start || !end) return [];
        path = wirePath(start, end, wire.index, this.boardTop());
      }
      const leftward = start.dx < 0;
      return [{ ...wire, path, tagX: start.x + start.dx * 30, tagY: start.y + start.dy * 30 - 5, tagEnd: leftward }];
    });
  });

  /** One feed per board supply pin, joining the board to the rail its parts draw from. */
  protected readonly feeds = computed(() => {
    if (this.mode() === 'schematic') return [];
    const rails = new Map(this.rails().map((r) => [r.name, r]));
    const seen = new Set<string>();
    return this.wires().flatMap((wire) => {
      if (!wire.rail || !rails.has(wire.rail)) return [];
      const boardEnd = wire.from.key.startsWith('board:') ? wire.from : wire.to;
      const id = `${wire.rail}/${boardEnd.pin}`;
      if (seen.has(id)) return [];
      seen.add(id);
      const start = this.anchor(boardEnd);
      const rail = rails.get(wire.rail)!;
      return start ? [{ id, path: railPath(start, rail.y, 1), color: rail.color }] : [];
    });
  });

  protected readonly flags = computed(() => {
    if (this.mode() !== 'schematic') return [];
    return this.wires().flatMap((wire) => {
      if (!wire.rail) return [];
      const start = this.anchor(this.partEnd(wire));
      if (!start) return [];
      return [{ id: wire.index, rail: wire.rail, label: RAIL_LABEL[wire.rail], x: start.x + start.dx * 26, y: start.y + start.dy * 26 }];
    });
  });

  protected readonly notes = computed(() => {
    if (this.mode() !== 'breadboard' || !this.interactive()) return [];
    const hovered = this.hovered();
    const selection = this.selection();
    // Selected parts keep their label, so touch screens and keyboards can reach it too.
    return this.units()
      .filter((unit) => unit.key === hovered || (selection?.kind === 'unit' && selection.key === unit.key))
      .map((unit) => {
        const box = placedBox(unit, this.pos(unit.key));
        return { key: unit.key, letters: Array.from(unit.title), x: box.x + 8, y: box.y - 36, arrow: true };
      });
  });

  protected readonly pinHits = computed(() =>
    this.interactive()
      ? this.units().flatMap((unit) =>
          primaryAnchors(unit, this.pos(unit.key)).map(({ pin, anchor }) => ({
            id: `${unit.key}/${pin.name}`,
            key: unit.key,
            pin,
            x: anchor.x,
            y: anchor.y,
          })),
        )
      : [],
  );

  protected readonly rubberBand = computed(() => {
    const armed = this.armed();
    const cursor = this.cursor();
    if (!armed || !cursor) return null;
    const a = this.anchor(armed, undefined);
    return a ? wirePath(a, { ...cursor, dx: a.x < cursor.x ? -1 : 1, dy: 0 }, 0) : null;
  });

  constructor() {
    // Frame the circuit when it first appears and on switching views; after that the view is the user's.
    effect(() => {
      const mode = this.mode();
      if (this.units().length && (this.fittedMode !== mode || !this.interactive())) {
        this.fittedMode = mode;
        untracked(() => this.fit());
      }
    });
  }

  protected pos(key: string): Placement {
    const dragging = this.dragPos();
    if (dragging?.key === key) return dragging.pos;
    return this.positions()[key] ?? { x: 0, y: 0 };
  }

  protected unitTransform(unit: CircuitUnit, p: Placement): string {
    const rotation = p.rotation ?? 0;
    const turn = rotation ? ` rotate(${rotation} ${unit.width / 2} ${unit.height / 2})` : '';
    return `translate(${p.x} ${p.y})${turn}`;
  }

  protected isWire(index: number): boolean {
    const s = this.selection();
    return s?.kind === 'wire' && s.index === index;
  }

  protected isUnit(key: string): boolean {
    const s = this.selection();
    return s?.kind === 'unit' && s.key === key;
  }

  protected isArmed(key: string, pin: string): boolean {
    const a = this.armed();
    return a?.key === key && a.pin === pin;
  }

  fit(): void {
    const onBreadboard = this.mode() === 'breadboard' && this.showBreadboard();
    const area = onBreadboard ? this.boardArea() : this.bounds();
    const margin = onBreadboard ? 16 : MARGIN;
    const labelRoom = this.mode() === 'breadboard' && !onBreadboard && this.interactive() ? 36 : 0;
    this.view.set({
      x: area.x - margin,
      y: area.y - margin - labelRoom,
      w: Math.max(area.w + margin * 2, MIN_WIDTH),
      h: Math.max(area.h + margin * 2 + labelRoom, 200),
    });
  }

  zoom(factor: number, center?: { x: number; y: number }): void {
    this.view.update((v) => {
      const w = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, v.w * factor));
      const applied = w / v.w;
      const c = center ?? { x: v.x + v.w / 2, y: v.y + v.h / 2 };
      return { x: c.x - (c.x - v.x) * applied, y: c.y - (c.y - v.y) * applied, w, h: v.h * applied };
    });
  }

  cancelWire(): void {
    this.armed.set(null);
    this.cursor.set(null);
  }

  /** Converts a screen position into drawing coordinates. */
  pointAt(clientX: number, clientY: number): { x: number; y: number } {
    return this.toSvg({ clientX, clientY });
  }

  private toSvg(event: Pick<MouseEvent, 'clientX' | 'clientY'>): { x: number; y: number } {
    const svg = this.svg().nativeElement;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: point.x, y: point.y };
  }

  /** Capture needs a live pointer, which programmatic events do not have. */
  private capture(event: PointerEvent): void {
    if (event.isTrusted) this.svg().nativeElement.setPointerCapture(event.pointerId);
  }

  protected backgroundDown(event: PointerEvent): void {
    if (!this.interactive()) return;
    this.select.emit(null);
    if (this.tool() === 'wire') {
      this.cancelWire();
      return;
    }
    this.capture(event);
    this.drag = { kind: 'pan', startX: event.clientX, startY: event.clientY, view: this.view() };
  }

  protected wireDown(event: PointerEvent, index: number): void {
    event.stopPropagation();
    const selection: Selection = { kind: 'wire', index };
    if (this.tool() === 'delete') this.remove.emit(selection);
    else this.select.emit(selection);
  }

  protected unitDown(event: PointerEvent, unit: CircuitUnit): void {
    event.stopPropagation();
    if (this.live()?.[unit.key]?.pressable) {
      this.holding = unit.key;
      this.pressed.emit({ key: unit.key, down: true });
      return;
    }
    if (this.locked()) return;
    const selection: Selection = { kind: 'unit', key: unit.key };
    const tool = this.tool();
    if (tool === 'delete') {
      this.remove.emit(selection);
      return;
    }
    this.select.emit(selection);
    if ((tool === 'move' || tool === 'select') && this.mode() === 'breadboard' && this.editable() && this.interactive()) {
      const point = this.toSvg(event);
      const pos = this.pos(unit.key);
      this.capture(event);
      this.drag = { kind: 'unit', key: unit.key, dx: point.x - pos.x, dy: point.y - pos.y, moved: false, startX: event.clientX, startY: event.clientY };
    }
  }

  protected pinDown(event: PointerEvent, key: string, pin: UnitPin): void {
    if (this.tool() !== 'wire') return;
    event.stopPropagation();
    const end = { key, pin: pin.name };
    const armed = this.armed();
    if (!armed) {
      this.armed.set(end);
      this.cursor.set(this.toSvg(event));
      return;
    }
    this.cancelWire();
    if (armed.key !== end.key || armed.pin !== end.pin) this.connect.emit({ a: armed, b: end });
  }

  protected pointerMove(event: PointerEvent): void {
    if (this.armed()) this.cursor.set(this.toSvg(event));
    const drag = this.drag;
    if (drag?.kind === 'unit') {
      // A hand that trembles during a click shouldn't move the part.
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_START_PIXELS) return;
      const point = this.toSvg(event);
      drag.moved = true;
      const current = this.pos(drag.key);
      this.dragPos.set({
        key: drag.key,
        pos: { ...current, x: Math.round(point.x - drag.dx), y: Math.round(point.y - drag.dy) },
      });
    } else if (drag?.kind === 'pan') {
      const scale = drag.view.w / this.svg().nativeElement.clientWidth;
      this.view.set({
        ...drag.view,
        x: drag.view.x - (event.clientX - drag.startX) * scale,
        y: drag.view.y - (event.clientY - drag.startY) * scale,
      });
    }
  }

  protected pointerUp(event: PointerEvent): void {
    if (this.holding) {
      this.pressed.emit({ key: this.holding, down: false });
      this.holding = null;
    }
    const drag = this.drag;
    this.drag = null;
    if (event.isTrusted && this.svg().nativeElement.hasPointerCapture(event.pointerId)) {
      this.svg().nativeElement.releasePointerCapture(event.pointerId);
    }
    if (drag?.kind === 'unit' && drag.moved && this.dragPos()) {
      this.moved.emit(this.dragPos()!);
    }
    if (drag?.kind === 'unit') this.dragPos.set(null);
  }

  protected wheel(event: WheelEvent): void {
    if (!this.interactive()) return;
    event.preventDefault();
    this.zoom(event.deltaY > 0 ? 1.1 : 0.9, this.toSvg(event));
  }
}
