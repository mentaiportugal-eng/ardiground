import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { SafetyReport } from '../core/api';
import { TranslatePipe } from '../core/i18n';
import { Icon } from './icon';

const KIND_LABEL = {
  damage: 'Would damage hardware',
  malfunction: "Won't work as built",
  wear: 'Wears parts out or runs poorly',
  unverified: "Can't be checked yet",
} as const;

/**
 * Would building this damage real hardware? The checks' answer, part by part. A clear result says
 * what it covers and that it is not a guarantee.
 */
@Component({
  selector: 'app-safety-verdict',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (report(); as r) {
      <section class="verdict" [attr.data-verdict]="r.verdict" data-testid="safety">
        <header>
          <span class="mark" aria-hidden="true"><app-icon [name]="r.verdict === 'clear' ? 'shield' : 'warn'" [size]="20" /></span>
          <div>
            <strong data-testid="safety-headline">{{ r.headline | t }}</strong>
            <div class="counts small mono">
              @if (r.damage) { <span class="c damage">{{ '{n} would damage' | t: { n: r.damage } }}</span> }
              @if (r.malfunction) { <span class="c malfunction">{{ "{n} won't work" | t: { n: r.malfunction } }}</span> }
              @if (r.wear) { <span class="c wear">{{ '{n} to watch' | t: { n: r.wear } }}</span> }
              @if (r.unverified) { <span class="c unverified">{{ '{n} unchecked' | t: { n: r.unverified } }}</span> }
              @if (!r.risks.length) { <span class="c clear">{{ 'nothing flagged' | t }}</span> }
            </div>
          </div>
        </header>
        @if (shown().length) {
          <ul class="risks" data-testid="safety-risks">
            @for (risk of shown(); track $index) {
              <li [attr.data-kind]="risk.kind">
                <span class="kind">{{ kindLabel(risk.kind) | t }}</span>
                <span class="msg">{{ risk.message | t }}</span>
              </li>
            }
          </ul>
        }
        @if (hidden() > 0) {
          <button type="button" class="more small" (click)="all.set(!all())">
            {{ (all() ? 'Show fewer' : '{n} more, mostly unchecked parts') | t: { n: hidden() } }}
          </button>
        }
        <p class="limits small faint">{{ r.limits | t }}</p>
      </section>
    }
  `,
  styles: `
    :host { display: block; }
    .verdict { --tone: var(--text-3); display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--tone); border-radius: 10px; background: color-mix(in srgb, var(--tone) 9%, transparent); }
    .verdict[data-verdict='damage'] { --tone: var(--danger-ink, #ff7a59); }
    .verdict[data-verdict='malfunction'] { --tone: var(--tangerine, #f77f00); }
    .verdict[data-verdict='unproven'] { --tone: var(--sunflower, #c9ef9a); }
    .verdict[data-verdict='clear'] { --tone: var(--success, #74d394); }
    header { display: flex; align-items: center; gap: 10px; }
    .mark { display: grid; flex: none; place-items: center; width: 34px; height: 34px; border: 2px solid var(--tone); border-radius: 50%; color: var(--tone); }
    strong { font-size: 14px; }
    .counts { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 2px; }
    .c { color: var(--text-2); }
    .c.damage { color: var(--danger-ink, #ff7a59); } .c.malfunction { color: var(--tangerine); } .c.wear { color: var(--sunflower); } .c.clear { color: var(--success); }
    .risks { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; font-size: 12.5px; }
    .risks li { display: flex; flex-direction: column; gap: 1px; padding-left: 8px; border-left: 3px solid var(--text-3); }
    .risks li[data-kind='damage'] { border-color: var(--danger-ink, #ff7a59); }
    .risks li[data-kind='malfunction'] { border-color: var(--tangerine); }
    .risks li[data-kind='wear'] { border-color: var(--sunflower); }
    .kind { font-size: 11px; letter-spacing: 0.02em; text-transform: uppercase; color: var(--text-3); }
    .msg { color: var(--text); line-height: 1.4; }
    .more { align-self: flex-start; padding: 0; border: 0; background: none; color: var(--accent, var(--tangerine)); cursor: pointer; font: inherit; }
    .limits { margin: 0; }
  `,
})
export class SafetyVerdict {
  readonly report = input<SafetyReport | null | undefined>(null);
  protected readonly all = signal(false);

  /** What matters first: everything that can hurt a part, then the first few unchecked ones. */
  protected readonly shown = computed(() => {
    const risks = this.report()?.risks ?? [];
    if (this.all()) return risks;
    const important = risks.filter((r) => r.kind !== 'unverified');
    return important.length ? important : risks.slice(0, 3);
  });
  protected readonly hidden = computed(() => (this.report()?.risks.length ?? 0) - this.shown().length);

  protected kindLabel(kind: keyof typeof KIND_LABEL): string {
    return KIND_LABEL[kind];
  }
}

