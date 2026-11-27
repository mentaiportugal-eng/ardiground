import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslatePipe } from '../../core/i18n';
import { ProjectStore } from './project-store';

/** Common resistances, for a quick pick. */
const RESISTORS = [100, 220, 330, 470, 1000, 4700, 10_000];
/** Common supply voltages. */
const VOLTAGES = [3.3, 5, 9, 12, 24];

/**
 * The value of a part the person sets: a generic resistor's ohms, an adjustable power source's
 * volts. Changing it re-runs the circuit checks, which alert when a pin or part can't take it.
 */
@Component({
  selector: 'app-part-value',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (settable(); as s) {
      <div class="value" data-testid="part-value-field">
        <label class="field">
          <span>{{ s.label | t }} ({{ s.unit === 'ohm' ? 'Ω' : s.unit }})</span>
          <input type="number" data-testid="part-value" [min]="s.min" [max]="s.max" step="any" [readOnly]="!store.isOwner()"
            [attr.aria-label]="s.label | t" [value]="current()" (change)="set($any($event.target).valueAsNumber)" (keydown.enter)="$any($event.target).blur()" />
        </label>
        @if (store.isOwner()) {
          <div class="quick">
            @for (n of quick(); track n) {
              <button type="button" class="btn compact" [class.on]="current() === n" (click)="set(n)">{{ show(n, s.unit) }}</button>
            }
          </div>
        }
        <p class="small faint">{{ 'From {min} to {max}. The circuit checks it and alerts when something cannot take it.' | t: { min: show(s.min, s.unit), max: show(s.max, s.unit) } }}</p>
      </div>
    }
  `,
  styles: `
    .value { display: flex; flex-direction: column; gap: 6px; }
    .quick { display: flex; flex-wrap: wrap; gap: 4px; }
    .quick .on { border-color: var(--accent); color: var(--accent); }
    p { margin: 0; }
  `,
})
export class PartValue {
  protected readonly store = inject(ProjectStore);
  readonly instanceId = input.required<string>();

  private readonly part = computed(() => this.store.parts().find((p) => p.instance_id === this.instanceId()) ?? null);
  protected readonly settable = computed(() => {
    const part = this.part();
    return part ? this.store.settableOf(part.slug) : null;
  });
  protected readonly current = computed(() => {
    const part = this.part();
    return part ? this.store.valueOf(part) : null;
  });
  protected readonly quick = computed(() => {
    const s = this.settable();
    return s?.unit === 'ohm' ? RESISTORS : VOLTAGES;
  });

  protected set(value: number): void {
    const s = this.settable();
    if (!s || !Number.isFinite(value)) return;
    this.store.setValue(this.instanceId(), value);
  }

  /** 4700 as 4.7 kΩ, 12 as 12 V. */
  protected show(value: number, unit: string): string {
    if (unit !== 'ohm') return `${value} ${unit}`;
    if (value >= 1_000_000) return `${+(value / 1_000_000).toFixed(2)} MΩ`;
    if (value >= 1000) return `${+(value / 1000).toFixed(2)} kΩ`;
    return `${value} Ω`;
  }
}
