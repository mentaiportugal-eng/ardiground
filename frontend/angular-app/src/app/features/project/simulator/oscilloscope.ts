import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslatePipe } from '../../../core/i18n';
import { ProjectStore } from '../project-store';
import { SimulationStore } from '../simulation-store';
import { formatHz, formatVolts, logicVoltage } from './pin-trace';

/** Seconds per division; the screen is ten divisions wide. */
const TIMEBASES = [0.0005, 0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1];
const DIVS = 10;
const W = 400;
const H = 150;
const TOP = 18;
const BOTTOM = H - 18;

function timebaseLabel(seconds: number): string {
  return seconds < 1 ? `${seconds * 1000} ms` : `${seconds} s`;
}

/**
 * A one-channel oscilloscope on a simulated pin: the level over the last ten divisions of
 * emulated time, with the average voltage, the duty cycle and the frequency. Volts come from
 * the board's logic voltage; without one, the screen shows levels only.
 */
@Component({
  selector: 'app-oscilloscope',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="controls">
      <label class="ctl"><span class="eyebrow">{{ 'Channel' | t }}</span>
        <select data-testid="scope-pin" [value]="pin()" (change)="pinChoice.set($any($event.target).value)" [attr.aria-label]="'Pin on the oscilloscope' | t">
          @for (row of sim.rows(); track row.pin) { <option [value]="row.pin" [selected]="row.pin === pin()">{{ row.signal }} · {{ row.pin }}</option> }
        </select>
      </label>
      <label class="ctl"><span class="eyebrow">{{ 'Time / div' | t }}</span>
        <select data-testid="scope-timebase" [attr.aria-label]="'Time per division' | t" (change)="timebase.set(+$any($event.target).value)">
          @for (tb of timebases; track tb) { <option [value]="tb" [selected]="tb === timebase()">{{ label(tb) }}</option> }
        </select>
      </label>
    </div>
    <svg class="screen" [attr.viewBox]="'0 0 ' + w + ' ' + h" preserveAspectRatio="none" role="img" data-testid="scope-screen"
      [attr.aria-label]="'Oscilloscope trace of {pin}' | t: { pin: signalName() }">
      @for (x of gridX; track x) { <line class="grid" [attr.x1]="x" [attr.x2]="x" y1="0" [attr.y2]="h" /> }
      @for (y of gridY; track y) { <line class="grid" x1="0" [attr.x2]="w" [attr.y1]="y" [attr.y2]="y" /> }
      <text class="axis" x="4" [attr.y]="top - 5">{{ highLabel() }}</text>
      <text class="axis" x="4" [attr.y]="bottom + 13">{{ lowLabel() }}</text>
      @if (trace(); as t) {
        @if (t.floating) { <path class="trace floating" [attr.d]="t.floating" /> }
        <path class="trace" [attr.d]="t.driven" />
      }
    </svg>
    <dl class="readouts" data-testid="scope-readouts">
      <div><dt>{{ 'Average' | t }}</dt><dd>{{ reading().average }}</dd></div>
      <div><dt>{{ 'Duty' | t }}</dt><dd>{{ reading().duty }}</dd></div>
      <div><dt>{{ 'Frequency' | t }}</dt><dd>{{ reading().frequency }}</dd></div>
    </dl>
    @if (volts() === null) { <p class="small faint">{{ "This board's logic voltage isn't recorded, so the trace shows HIGH and LOW only." | t }}</p> }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 6px; min-height: 0; }
    .controls { display: flex; gap: 8px; }
    .ctl { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
    .ctl select { min-height: 28px; padding-block: 2px; font: 12px var(--mono); }
    .screen { display: block; width: 100%; height: 110px; flex: 1; min-height: 80px; border-radius: var(--radius); background: #12161a; }
    .grid { stroke: rgb(255 255 255 / 9%); stroke-width: 1; vector-effect: non-scaling-stroke; }
    .axis { fill: rgb(255 255 255 / 45%); font: 10px var(--mono); }
    .trace { fill: none; stroke: #4ade80; stroke-width: 2; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
    .trace.floating { stroke: rgb(74 222 128 / 45%); stroke-dasharray: 4 4; }
    .readouts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 0; }
    .readouts div { padding: 4px 8px; border: 1px solid var(--border); border-radius: var(--radius); }
    dt { color: var(--text-3); font: 500 10px var(--mono); letter-spacing: 0.06em; text-transform: uppercase; }
    dd { margin: 0; font: 600 13px var(--mono); }
  `,
})
export class Oscilloscope {
  protected readonly sim = inject(SimulationStore);
  private readonly store = inject(ProjectStore);

  protected readonly w = W;
  protected readonly h = H;
  protected readonly top = TOP;
  protected readonly bottom = BOTTOM;
  protected readonly timebases = TIMEBASES;
  protected readonly gridX = Array.from({ length: DIVS - 1 }, (_, i) => ((i + 1) * W) / DIVS);
  protected readonly gridY = [TOP, (TOP + BOTTOM) / 2, BOTTOM];
  protected readonly label = timebaseLabel;

  protected readonly pinChoice = signal<string | null>(null);
  protected readonly timebase = signal(0.01);
  protected readonly volts = computed(() => logicVoltage(this.store.boardDetail()?.specifications));

  /** The chosen pin, or the first one that is doing something. */
  protected readonly pin = computed(() => {
    const rows = this.sim.rows();
    const chosen = this.pinChoice();
    if (chosen && rows.some((r) => r.pin === chosen)) return chosen;
    this.sim.simSeconds();
    return (rows.find((r) => this.sim.traces.levelAt(r.pin, Number.MAX_VALUE) !== 'input') ?? rows[0])?.pin ?? '';
  });
  protected readonly signalName = computed(() => this.sim.rows().find((r) => r.pin === this.pin())?.signal ?? this.pin());
  private readonly window = computed(() => {
    const to = this.sim.simSeconds();
    return { from: Math.max(0, to - DIVS * this.timebase()), to, span: DIVS * this.timebase() };
  });

  protected readonly highLabel = computed(() => {
    const v = this.volts();
    return v === null ? 'HIGH' : formatVolts(v);
  });
  protected readonly lowLabel = computed(() => (this.volts() === null ? 'LOW' : '0 V'));

  /** The trace as SVG paths: driven levels solid, a floating (input) pin dashed in the middle. */
  protected readonly trace = computed(() => {
    const pin = this.pin();
    if (!pin) return null;
    const { from, to, span } = this.window();
    const steps = this.sim.traces.steps(pin, from, to);
    const start = to - span;
    const x = (t: number) => ((t - start) / span) * W;
    const y = (level: string) => (level === 'high' ? TOP : level === 'low' ? BOTTOM : (TOP + BOTTOM) / 2);
    let driven = '';
    let floating = '';
    for (let i = 0; i < steps.length; i++) {
      const x0 = x(steps[i].t);
      const x1 = x(i + 1 < steps.length ? steps[i + 1].t : to);
      const y0 = y(steps[i].level);
      if (steps[i].level === 'input') {
        floating += `M${x0.toFixed(1)} ${y0}H${x1.toFixed(1)}`;
      } else {
        // A vertical edge from the previous driven level, then the flat run.
        const prev = i > 0 && steps[i - 1].level !== 'input' ? y(steps[i - 1].level) : y0;
        driven += `M${x0.toFixed(1)} ${prev}V${y0}H${x1.toFixed(1)}`;
      }
    }
    return { driven, floating };
  });

  protected readonly reading = computed(() => {
    const pin = this.pin();
    const { from, to } = this.window();
    const m = pin ? this.sim.traces.measure(pin, from, to) : null;
    const v = this.volts();
    const dash = '—';
    if (!m || m.duty === null) return { average: dash, duty: dash, frequency: dash };
    return {
      average: v === null ? (m.duty > 0.5 ? 'HIGH' : 'LOW') : formatVolts(m.duty * v),
      duty: `${Math.round(m.duty * 100)} %`,
      frequency: m.frequency === null ? dash : formatHz(m.frequency),
    };
  });
}
