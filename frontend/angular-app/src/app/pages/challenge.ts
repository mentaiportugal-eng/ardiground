import { ChangeDetectionStrategy, Component, computed, effect, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '../core/i18n';
import { CHALLENGES, ChallengeParam, initialValues, markDone, readProgress, saveProgress } from '../features/challenges/challenge-data';
import { ChallengeDrawing, ohmsText, readingText } from '../features/challenges/challenge-drawing';
import { Icon } from '../shared/icon';

/** One challenge: the idea, the controls, the live circuit and the missions it checks. */
@Component({
  selector: 'app-challenge',
  imports: [RouterLink, TranslatePipe, Icon, ChallengeDrawing],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (challenge(); as c) {
      <div class="page wide">
        <header class="head">
          <a class="icon-btn back" routerLink="/challenges" [attr.aria-label]="'All challenges' | t" [title]="'All challenges' | t"><app-icon name="chevron" [size]="16" /></a>
          <div>
            <span class="eyebrow">{{ 'Challenges' | t }} · {{ c.level | t }}</span>
            <h1>{{ c.title | t }}</h1>
          </div>
          <span class="grow"></span>
          <button type="button" class="btn" data-testid="challenge-reset" (click)="reset()"><app-icon name="restart" [size]="15" /> {{ 'Start over' | t }}</button>
        </header>

        <div class="layout">
          <aside class="left">
            <section class="card">
              <span class="eyebrow">{{ 'The idea' | t }}</span>
              <p>{{ c.brief | t }}</p>
              <p class="formula mono">{{ c.formula }}</p>
            </section>
            <section class="card">
              <div class="row"><span class="eyebrow">{{ 'Missions' | t }}</span><span class="mono small faint" data-testid="missions-count">{{ doneList().length }}/{{ c.missions.length }}</span></div>
              <ol class="missions" data-testid="missions">
                @for (m of c.missions; track $index; let i = $index) {
                  <li [class.done]="isDone(i)" [attr.data-mission]="i">
                    <span class="tick" aria-hidden="true">@if (isDone(i)) { <app-icon name="check" [size]="13" /> }</span>
                    <span>{{ m.text | t }}</span>
                    @if (isDone(i)) { <span class="visually-hidden">{{ '(done)' | t }}</span> }
                  </li>
                }
              </ol>
              @if (allDone()) { <p class="banner banner-info small" role="status" data-testid="challenge-complete">{{ 'All missions done. Try another challenge, or open a project and use it for real.' | t }}</p> }
            </section>
          </aside>

          <section class="stage card">
            <app-challenge-drawing [challengeId]="c.id" [values]="values()" [readings]="readings()" />
          </section>

          <aside class="right">
            <section class="card">
              <span class="eyebrow">{{ 'Controls' | t }}</span>
              @for (p of c.params; track p.id) {
                <label class="control">
                  <span class="control-head"><span>{{ p.label | t }}</span><strong class="mono" [attr.data-value]="p.id">{{ show(p) }}</strong></span>
                  @if (p.range; as r) {
                    <input type="range" [min]="r.min" [max]="r.max" [step]="r.step" [value]="values()[p.id]" [attr.data-control]="p.id"
                      (input)="set(p.id, $any($event.target).valueAsNumber)" />
                  } @else if (p.options; as options) {
                    <!-- A slider over the list of standard values, so it moves like a real part bin. -->
                    <input type="range" min="0" [max]="options.length - 1" step="1" [value]="options.indexOf(values()[p.id])" [attr.data-control]="p.id"
                      (input)="set(p.id, options[$any($event.target).valueAsNumber])" />
                  }
                </label>
              }
            </section>
            <section class="card">
              <span class="eyebrow">{{ 'Readings' | t }}</span>
              <dl class="readings" data-testid="readings">
                @for (r of readingList(); track r.key) {
                  <div [class.danger]="r.reading.danger"><dt>{{ r.reading.label | t }}</dt><dd class="mono" [attr.data-reading]="r.key">{{ text(r.reading) }}</dd></div>
                }
              </dl>
            </section>
          </aside>
        </div>
      </div>
    } @else {
      <div class="page"><p class="banner banner-error">{{ 'There is no such challenge.' | t }}</p><p><a routerLink="/challenges">{{ 'All challenges' | t }}</a></p></div>
    }
  `,
  styles: `
    .wide { max-width: 1320px; }
    .head { display: flex; align-items: center; gap: 12px; margin-bottom: 18px; }
    .head h1 { margin-top: 2px; font-size: 24px; }
    .back { transform: scaleX(-1); }
    .grow { flex: 1; }
    .layout { display: grid; grid-template-columns: 280px minmax(0, 1fr) 280px; gap: 16px; align-items: start; }
    .left, .right { display: flex; flex-direction: column; gap: 16px; }
    .card { padding: 16px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-sm); }
    .card p { margin-top: 8px; color: var(--text-2); line-height: 1.55; }
    .formula { padding: 8px 10px; border-radius: var(--radius); background: var(--surface-2); color: var(--text) !important; font-size: 12.5px; }
    .stage {
      padding: 12px;
      background: radial-gradient(circle, color-mix(in srgb, var(--text) 10%, transparent) 1px, transparent 1.2px) 0 0 / 18px 18px, var(--canvas);
    }
    .row { display: flex; align-items: center; justify-content: space-between; }
    .missions { display: flex; flex-direction: column; gap: 8px; margin: 10px 0 0; padding: 0; list-style: none; }
    .missions li { display: flex; align-items: flex-start; gap: 9px; color: var(--text-2); font-size: 13px; line-height: 1.45; }
    .missions li.done { color: var(--text); }
    .tick {
      display: grid; flex: none; width: 18px; height: 18px; margin-top: 1px; place-items: center;
      border: 1px solid var(--border-strong); border-radius: 50%; color: #fff;
    }
    .done .tick { border-color: var(--success); background: var(--success); }
    .missions + .banner { margin-top: 12px; }
    .control { display: flex; flex-direction: column; gap: 4px; margin-top: 12px; }
    .control-head { display: flex; justify-content: space-between; gap: 8px; color: var(--text-2); font-size: 13px; }
    .control-head strong { color: var(--text); }
    input[type='range'] { min-height: 0; padding: 0; border: 0; background: none; box-shadow: none; accent-color: var(--accent); }
    input[type='range']:focus { box-shadow: none; }
    .readings { display: flex; flex-direction: column; gap: 6px; margin: 10px 0 0; }
    .readings div { display: flex; justify-content: space-between; gap: 8px; padding: 6px 10px; border-radius: var(--radius); background: var(--surface-2); }
    .readings dt { color: var(--text-2); font-size: 12.5px; }
    .readings dd { margin: 0; font-weight: 600; }
    .readings .danger { background: color-mix(in srgb, var(--error) 14%, transparent); }
    .readings .danger dd { color: var(--error); }
    @media (max-width: 1180px) {
      .layout { grid-template-columns: minmax(0, 1fr) 280px; }
      .left { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; }
    }
    @media (max-width: 760px) {
      .layout, .left { grid-template-columns: 1fr; }
    }
  `,
})
export class ChallengePage {
  /** Bound from the :id route parameter. */
  readonly id = input.required<string>();
  protected readonly challenge = computed(() => CHALLENGES.find((c) => c.id === this.id()) ?? null);
  protected readonly values = signal<Record<string, number>>({});
  private readonly progress = signal(readProgress());
  protected readonly readings = computed(() => {
    const c = this.challenge();
    return c && Object.keys(this.values()).length ? c.compute(this.values()) : {};
  });
  protected readonly readingList = computed(() => Object.entries(this.readings()).map(([key, reading]) => ({ key, reading })));
  protected readonly doneList = computed(() => this.progress()[this.challenge()?.id ?? ''] ?? []);
  protected readonly allDone = computed(() => this.doneList().length === (this.challenge()?.missions.length ?? -1));
  protected readonly text = readingText;

  constructor() {
    // A new challenge starts from its own values.
    effect(() => {
      const c = this.challenge();
      untracked(() => this.values.set(c ? initialValues(c) : {}));
    });
    // Missions reached are kept, in this browser.
    effect(() => {
      const c = this.challenge();
      const values = this.values();
      if (!c || !Object.keys(values).length) return;
      untracked(() => {
        const next = markDone(this.progress(), c, values);
        if (next !== this.progress()) {
          this.progress.set(next);
          saveProgress(next);
        }
      });
    });
  }

  protected isDone(i: number): boolean {
    return this.doneList().includes(i);
  }

  protected set(id: string, value: number): void {
    if (Number.isFinite(value)) this.values.update((v) => ({ ...v, [id]: value }));
  }

  protected show(p: ChallengeParam): string {
    const v = this.values()[p.id];
    if (v === undefined) return '';
    if (p.unit === 'Ω') return ohmsText(v);
    return `${v}${p.unit ? ` ${p.unit}` : ''}`;
  }

  protected reset(): void {
    const c = this.challenge();
    if (c) this.values.set(initialValues(c));
  }
}
