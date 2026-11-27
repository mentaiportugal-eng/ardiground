import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '../../core/i18n';
import { Reading } from './challenge-data';

/** "220 Ω", "4.7 kΩ", "1.5 kΩ". */
export function ohmsText(ohms: number): string {
  return ohms >= 1000 ? `${Number((ohms / 1000).toFixed(1))} kΩ` : `${ohms} Ω`;
}

/** A reading with sensible precision: "14.5 mA", "3.21 V", "26 h". */
export function readingText(r: Reading | undefined): string {
  if (!r || r.value === null || !Number.isFinite(r.value)) return '—';
  const v = r.value;
  const digits = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
  return `${Number(v.toFixed(digits))}${r.unit ? ` ${r.unit}` : ''}`;
}

/**
 * The circuit of a challenge, drawn with its live values: the current moving along the wires
 * (faster with more current), the LED glowing with its current, the numbers at each part.
 */
@Component({
  selector: 'app-challenge-drawing',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 560 320" role="img" [attr.aria-label]="'Circuit of the challenge' | t" data-testid="challenge-drawing">
      @switch (kind()) {
        @case ('led') {
          <!-- Pin → resistor → LED → ground, as one loop. -->
          <rect class="box" x="30" y="110" width="120" height="100" rx="10" />
          <text class="box-title" x="90" y="148">{{ 'Arduino pin' | t }}</text>
          <text class="big" x="90" y="178">{{ pinText() }}</text>
          @if (pwm()) {
            <path class="wave" [attr.d]="wave()" />
          }
          <path class="wire" [class.flow]="flowing()" [style.animation-duration]="speed()" d="M150 140 H230" />
          <path class="resistor" d="M230 140 l8 -12 l12 24 l12 -24 l12 24 l12 -24 l12 24 l8 -12" />
          <text class="label" x="283" y="118">{{ ohms() }}</text>
          <text class="value" x="283" y="172">{{ resistorV() }}</text>
          <path class="wire" [class.flow]="flowing()" [style.animation-duration]="speed()" d="M326 140 H390" />
          <circle class="glow" cx="412" cy="140" r="34" [style.opacity]="glow()" />
          <path class="led" d="M392 122 L392 158 L428 140 Z M428 122 V158" />
          <path class="led-arrows" d="M418 112 l10 -12 M428 116 l10 -12" />
          <text class="label" x="412" y="196">{{ 'LED' | t }}</text>
          <path class="wire" [class.flow]="flowing()" [style.animation-duration]="speed()" d="M428 140 H500 V260 H90 V210" />
          <path class="ground" d="M78 270 h24 M82 276 h16 M86 282 h8" />
          <g [class]="'meter' + (current()?.danger ? ' danger' : '')">
            <rect x="440" y="40" width="100" height="44" rx="10" />
            <text class="meter-label" x="490" y="57">{{ 'Current' | t }}</text>
            <text class="meter-value" x="490" y="76" data-testid="drawing-current">{{ currentText() }}</text>
          </g>
        }
        @case ('divider') {
          <rect class="box" x="30" y="40" width="110" height="64" rx="10" />
          <text class="box-title" x="85" y="66">{{ 'Sensor' | t }}</text>
          <text class="big" x="85" y="92">5 V</text>
          <path class="wire" d="M140 72 H280 V92" />
          <path class="resistor-v" d="M280 92 l-12 8 l24 12 l-24 12 l24 12 l-24 12 l24 12 l-12 8" />
          <text class="label start" x="306" y="128">R1 {{ r1() }}</text>
          <path class="wire" d="M280 168 V200" />
          <circle class="node" cx="280" cy="184" r="5" />
          <path class="wire" d="M280 184 H400" />
          <path class="resistor-v" d="M280 200 l-12 8 l24 12 l-24 12 l24 12 l-24 12 l24 12 l-12 8" />
          <text class="label start" x="306" y="238">R2 {{ r2() }}</text>
          <path class="wire" d="M280 276 V290" />
          <path class="ground" d="M268 294 h24 M272 300 h16 M276 306 h8" />
          <rect class="box" x="400" y="150" width="130" height="68" rx="10" />
          <text class="box-title" x="465" y="176">{{ 'Board input' | t }}</text>
          <text [class]="'big' + (vout()?.danger ? ' danger-text' : '')" x="465" y="204" data-testid="drawing-vout">{{ voutText() }}</text>
          <text class="value" x="465" y="240">{{ 'Keep it at or under 3.3 V' | t }}</text>
        }
        @case ('battery') {
          <rect class="box" x="40" y="100" width="120" height="120" rx="12" />
          <rect class="cap" x="82" y="88" width="36" height="12" rx="3" />
          <rect class="charge" x="52" [attr.y]="212 - chargeHeight()" width="96" [attr.height]="chargeHeight()" rx="6" />
          <text class="big" x="100" y="168">{{ capacityText() }}</text>
          <path class="wire flow" [style.animation-duration]="speed()" d="M160 160 H330" />
          <text class="value" x="245" y="148">{{ averageText() }}</text>
          <rect class="box" x="330" y="110" width="190" height="100" rx="12" />
          <text class="box-title" x="425" y="146">{{ 'Your project' | t }}</text>
          <text class="big" x="425" y="180" data-testid="drawing-days">{{ daysText() }}</text>
          <rect class="track" x="60" y="262" width="440" height="10" rx="5" />
          <rect class="fill" x="60" y="262" [attr.width]="lifeWidth()" height="10" rx="5" />
          <text class="value start" x="60" y="292">{{ '1 day' | t }}</text>
          <text class="value" x="312" y="292">{{ '1 week' | t }}</text>
          <text class="value end" x="500" y="292">{{ '1 month' | t }}</text>
        }
      }
    </svg>
  `,
  styles: `
    :host { display: block; }
    svg { display: block; width: 100%; height: auto; }
    .box { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1.5; }
    .box-title { fill: var(--text-3); font: 500 11px var(--mono); letter-spacing: 0.06em; text-anchor: middle; text-transform: uppercase; }
    .big { fill: var(--text); font: 650 20px var(--sans); text-anchor: middle; }
    .label { fill: var(--text); font: 600 13px var(--mono); text-anchor: middle; }
    .value { fill: var(--text-2); font: 12px var(--mono); text-anchor: middle; }
    .start { text-anchor: start; }
    .end { text-anchor: end; }
    .wire { fill: none; stroke: var(--text-2); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
    .wire.flow { stroke: var(--accent); stroke-dasharray: 2 12; animation: flow linear infinite; }
    @keyframes flow { to { stroke-dashoffset: -28; } }
    .resistor, .resistor-v { fill: none; stroke: var(--text); stroke-width: 2.5; stroke-linejoin: round; }
    .led { fill: #fecaca; stroke: #b91c1c; stroke-width: 2; stroke-linejoin: round; }
    .led-arrows { stroke: #b91c1c; stroke-width: 1.6; stroke-linecap: round; }
    .glow { fill: #f87171; filter: blur(10px); transition: opacity 200ms; }
    .ground { stroke: var(--text-2); stroke-width: 2.5; stroke-linecap: round; }
    .node { fill: var(--text); }
    .wave { fill: none; stroke: var(--accent); stroke-width: 1.8; }
    .meter rect { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1.5; }
    .meter-label { fill: var(--text-3); font: 500 10px var(--mono); letter-spacing: 0.06em; text-anchor: middle; text-transform: uppercase; }
    .meter-value { fill: var(--text); font: 650 16px var(--mono); text-anchor: middle; }
    .meter.danger rect { fill: var(--error); stroke: var(--error); }
    .meter.danger text { fill: #fff; }
    .danger-text { fill: var(--error); }
    .cap { fill: var(--border-strong); }
    .charge { fill: color-mix(in srgb, var(--success) 30%, transparent); }
    .track { fill: var(--surface-2); }
    .fill { fill: var(--accent); transition: width 200ms; }
    @media (prefers-reduced-motion: reduce) { .wire.flow { animation: none; } }
  `,
})
export class ChallengeDrawing {
  readonly challengeId = input.required<string>();
  readonly values = input.required<Record<string, number>>();
  readonly readings = input.required<Record<string, Reading>>();

  protected readonly kind = computed(() => {
    const id = this.challengeId();
    return id === 'voltage-divider' ? 'divider' : id === 'battery-life' ? 'battery' : 'led';
  });
  protected readonly pwm = computed(() => this.challengeId() === 'pwm-brightness');
  protected readonly current = computed(() => this.readings()['current']);
  protected readonly currentText = computed(() => readingText(this.current()));
  protected readonly flowing = computed(() => (this.current()?.value ?? 0) > 0.05);
  /** More current, faster dots: 0.4 s a step at 20 mA, slowing to 4 s near nothing. */
  protected readonly speed = computed(() => {
    const ma = this.kind() === 'battery' ? Math.min(20, (this.readings()['average']?.value ?? 0) / 2) : (this.current()?.value ?? 0);
    return `${Math.max(0.4, Math.min(4, 8 / Math.max(ma, 0.1)))}s`;
  });
  protected readonly glow = computed(() => Math.min(1, (this.current()?.value ?? 0) / 18));
  protected readonly pinText = computed(() => (this.pwm() ? `${readingText(this.readings()['average'])}` : `${this.values()['pin'] ?? 5} V`));
  protected readonly ohms = computed(() => ohmsText(this.values()['ohms'] ?? 0));
  protected readonly resistorV = computed(() => (this.pwm() ? '' : readingText(this.readings()['resistorV'])));
  /** One period of the PWM square wave, drawn above the pin. */
  protected readonly wave = computed(() => {
    const duty = (this.values()['value'] ?? 0) / 255;
    const w = 80;
    const on = Math.round(duty * w * 0.5);
    let d = 'M50 100';
    for (let x = 50; x < 50 + w; x += w / 2) d += ` V84 h${on} V100 h${w / 2 - on}`;
    return d;
  });
  protected readonly r1 = computed(() => ohmsText(this.values()['r1'] ?? 0));
  protected readonly r2 = computed(() => ohmsText(this.values()['r2'] ?? 0));
  protected readonly vout = computed(() => this.readings()['vout']);
  protected readonly voutText = computed(() => readingText(this.vout()));
  protected readonly capacityText = computed(() => `${this.values()['capacity'] ?? 0} mAh`);
  protected readonly averageText = computed(() => readingText(this.readings()['average']));
  protected readonly daysText = computed(() => readingText(this.readings()['days']));
  protected readonly chargeHeight = computed(() => Math.min(100, ((this.values()['capacity'] ?? 0) / 3000) * 100));
  /** Days on a log scale: a day at the left, a month at the right. */
  protected readonly lifeWidth = computed(() => {
    const days = this.readings()['days']?.value ?? 0;
    const f = days <= 0 ? 0 : Math.log10(days) / Math.log10(30);
    return Math.max(0, Math.min(1, f)) * 440;
  });
}
