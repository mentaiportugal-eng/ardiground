import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslatePipe } from '../../../core/i18n';
import { SimulationStore, SonarLink } from '../simulation-store';
import { SONAR_MAX_CM, SONAR_MIN_CM, SONAR_US_PER_CM } from './ultrasonic';

const STEPS = 1000;
const PRESETS = [5, 20, 50, 100, 250];

/** Slider position (0 to 1000) to centimetres. Squared, so there is more room near the sensor. */
export function cmAt(position: number): number {
  const t = Math.min(Math.max(position / STEPS, 0), 1);
  return Math.round(SONAR_MIN_CM + (SONAR_MAX_CM - SONAR_MIN_CM) * t * t);
}

export function positionOf(cm: number): number {
  const t = Math.sqrt((Math.min(Math.max(cm, SONAR_MIN_CM), SONAR_MAX_CM) - SONAR_MIN_CM) / (SONAR_MAX_CM - SONAR_MIN_CM));
  return Math.round(t * STEPS);
}

/**
 * Brings an object to a simulated ultrasonic distance sensor (HC-SR04): drag it, type a
 * distance, or pick one. The firmware sees it the next time it triggers the sensor, as on the
 * real module, and its code decides what the distance means.
 */
@Component({
  selector: 'app-sonar-control',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (sonar of sim.sonars(); track sonar.key) {
      <div class="sonar" data-testid="sonar" [attr.data-sonar]="sonar.name">
        <div class="head">
          <span class="name small">{{ sonar.name | t }}</span>
          <label class="none small">
            <input type="checkbox" [checked]="sim.distanceOf(sonar.key) === null" (change)="toggle(sonar, $any($event.target).checked)" />
            {{ 'No object' | t }}
          </label>
        </div>

        <div class="lane" [class.off]="sim.distanceOf(sonar.key) === null">
          <span class="sensor" aria-hidden="true">
            <svg width="22" height="26" viewBox="0 0 22 26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
              <circle cx="7" cy="10" r="4.2" /><circle cx="7" cy="20" r="4.2" />
              <path d="M14 6c2.4 2 2.4 12 0 14M18 3c4 3.4 4 17.6 0 21" />
            </svg>
          </span>
          <input class="slide" type="range" min="0" [max]="steps" step="1" data-testid="sonar-slider"
            [attr.aria-label]="'Distance of the object' | t" [attr.aria-valuetext]="valueText(sonar)"
            [disabled]="sim.distanceOf(sonar.key) === null" [value]="position(sonar)"
            (input)="move(sonar, $any($event.target).valueAsNumber)" (change)="commit(sonar)" />
        </div>

        <div class="read">
          @if (sim.distanceOf(sonar.key); as cm) {
            <span class="mono value" data-testid="sonar-cm">{{ cm }} cm</span>
            <span class="faint small mono">{{ 'Echo pulse {us} µs' | t: { us: cm * perCm } }}</span>
          } @else {
            <span class="mono value" data-testid="sonar-cm">{{ 'No echo' | t }}</span>
          }
          <label class="exact small">
            <span class="faint">{{ 'Exact' | t }}</span>
            <input type="number" [min]="min" [max]="max" step="1" [attr.aria-label]="'Distance in centimetres' | t"
              [value]="sim.distanceOf(sonar.key) ?? ''" [disabled]="sim.distanceOf(sonar.key) === null"
              (change)="exact(sonar, $any($event.target).valueAsNumber)" />
          </label>
        </div>
        <div class="presets">
          @for (cm of presets; track cm) {
            <button type="button" class="btn compact" (click)="set(sonar, cm)">{{ cm }} cm</button>
          }
        </div>
      </div>
    }
    @if (sim.sonars().length) {
      <p class="small faint hint">{{ 'The code sees the object the next time it triggers the sensor. Closer than 2 cm or farther than 4 m gives no echo.' | t }}</p>
    }
  `,
  styles: `
    :host { display: block; }
    .sonar { display: flex; flex-direction: column; gap: 6px; padding: 6px 0; }
    .sonar + .sonar { border-top: 1px solid var(--border); }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .name { font-weight: 600; }
    .none { display: inline-flex; align-items: center; gap: 5px; color: var(--text-2); }
    .lane { display: flex; align-items: center; gap: 8px; }
    .lane.off { opacity: 0.45; }
    .sensor { display: grid; flex: none; place-items: center; width: 34px; height: 34px; border: 1px solid var(--border-strong); border-radius: 8px; color: var(--accent); }
    .slide { flex: 1; min-width: 0; height: 34px; margin: 0; background: transparent; cursor: ew-resize; -webkit-appearance: none; appearance: none; }
    .slide::-webkit-slider-runnable-track { height: 2px; background: var(--border-strong); }
    .slide::-moz-range-track { height: 2px; background: var(--border-strong); }
    /* The thumb is the object: a block the person pushes toward the sensor. */
    .slide::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 28px; margin-top: -13px; border: 0; border-radius: 3px; background: var(--sunflower); box-shadow: 0 0 0 2px var(--surface); }
    .slide::-moz-range-thumb { width: 16px; height: 28px; border: 0; border-radius: 3px; background: var(--sunflower); }
    .slide:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .read { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .value { font-size: 15px; font-weight: 650; min-width: 62px; }
    .exact { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }
    .exact input { width: 72px; min-height: 28px; padding: 2px 6px; font: 12px var(--mono); }
    .presets { display: flex; flex-wrap: wrap; gap: 4px; }
    .hint { margin: 4px 0 0; }
  `,
})
export class SonarControl {
  protected readonly sim = inject(SimulationStore);
  protected readonly steps = STEPS;
  protected readonly min = SONAR_MIN_CM;
  protected readonly max = SONAR_MAX_CM;
  protected readonly perCm = SONAR_US_PER_CM;
  protected readonly presets = PRESETS;

  protected position(sonar: SonarLink): number {
    return positionOf(this.sim.distanceOf(sonar.key) ?? 100);
  }

  protected valueText(sonar: SonarLink): string {
    const cm = this.sim.distanceOf(sonar.key);
    return cm === null ? 'No object' : `${cm} centimetres`;
  }

  protected move(sonar: SonarLink, position: number): void {
    this.sim.setDistance(sonar, cmAt(position));
  }

  /** Releasing the object writes the new distance in the log. */
  protected commit(sonar: SonarLink): void {
    this.sim.setDistance(sonar, this.sim.distanceOf(sonar.key), true);
  }

  protected set(sonar: SonarLink, cm: number): void {
    this.sim.setDistance(sonar, cm, true);
  }

  protected exact(sonar: SonarLink, cm: number): void {
    if (!Number.isFinite(cm)) return;
    this.sim.setDistance(sonar, Math.round(Math.min(Math.max(cm, SONAR_MIN_CM), SONAR_MAX_CM)), true);
  }

  protected toggle(sonar: SonarLink, none: boolean): void {
    this.sim.setDistance(sonar, none ? null : 100, true);
  }
}
