import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '../core/i18n';
import { Challenge, CHALLENGES, ChallengeTrack, readProgress } from '../features/challenges/challenge-data';
import { Icon } from '../shared/icon';

const TRACKS: { id: ChallengeTrack; title: string; summary: string }[] = [
  { id: 'basics', title: 'Electronics basics', summary: 'Ohms, volts and milliamps: the rules every circuit follows.' },
  { id: 'arduino', title: 'Arduino in practice', summary: 'What the board does with them: PWM, inputs, power.' },
];

/** Short exercises with goals the page checks by itself. */
@Component({
  selector: 'app-challenges',
  imports: [RouterLink, TranslatePipe, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <span class="eyebrow">{{ 'Learn' | t }}</span>
          <h1>{{ 'Challenges' | t }}</h1>
          <p>{{ 'Move the controls until the circuit does what each mission asks. Ardiground checks it as you go.' | t }}</p>
        </div>
        <div class="total" data-testid="challenges-total">
          <span class="eyebrow">{{ 'Missions done' | t }}</span>
          <strong>{{ doneTotal() }} / {{ missionTotal }}</strong>
        </div>
      </header>

      @for (track of tracks; track track.id) {
        <section class="track">
          <div class="track-head">
            <h2>{{ track.title | t }}</h2>
            <p class="muted">{{ track.summary | t }}</p>
          </div>
          <div class="grid">
            @for (c of inTrack(track.id); track c.id) {
              <a class="card" [routerLink]="['/challenges', c.id]" [attr.data-challenge]="c.id">
                <span class="top">
                  <span class="icon"><app-icon name="target" [size]="18" /></span>
                  <span class="badge">{{ c.level | t }}</span>
                  <span class="faint small">{{ '{n} min' | t: { n: c.minutes } }}</span>
                </span>
                <strong class="title">{{ c.title | t }}</strong>
                <span class="muted small">{{ c.summary | t }}</span>
                <span class="progress">
                  <span class="bar"><span class="fill" [style.width.%]="percent(c)"></span></span>
                  <span class="faint small mono">{{ done(c) }}/{{ c.missions.length }}</span>
                </span>
                <span class="go">{{ (done(c) === 0 ? 'Start' : done(c) === c.missions.length ? 'Play again' : 'Continue') | t }} →</span>
              </a>
            }
          </div>
        </section>
      }
    </div>
  `,
  styles: `
    .total { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
    .total strong { font: 650 22px var(--sans); }
    .track { margin-top: 8px; margin-bottom: 28px; }
    .track-head { margin-bottom: 12px; }
    .track-head p { margin-top: 2px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
    .card {
      display: flex; flex-direction: column; gap: 8px; padding: 16px; border: 1px solid var(--border); border-radius: var(--radius-lg);
      background: var(--surface); box-shadow: var(--shadow-sm); color: var(--text);
      transition: border-color var(--fast) var(--ease), box-shadow var(--fast) var(--ease), transform var(--fast) var(--ease);
    }
    .card:hover { border-color: var(--border-strong); box-shadow: var(--shadow); text-decoration: none; transform: translateY(-1px); }
    .top { display: flex; align-items: center; gap: 8px; }
    .icon { display: grid; width: 32px; height: 32px; place-items: center; border-radius: var(--radius); background: var(--accent-dim); color: var(--accent-text); }
    .title { font-size: 15px; font-weight: 650; }
    .progress { display: flex; align-items: center; gap: 8px; margin-top: auto; padding-top: 4px; }
    .bar { flex: 1; height: 6px; overflow: hidden; border-radius: 3px; background: var(--surface-2); }
    .fill { display: block; height: 100%; border-radius: 3px; background: var(--accent); }
    .go { color: var(--accent-text); font-size: 13px; font-weight: 600; }
  `,
})
export class ChallengesPage {
  protected readonly tracks = TRACKS;
  private readonly progress = signal(readProgress());
  protected readonly missionTotal = CHALLENGES.reduce((n, c) => n + c.missions.length, 0);
  protected readonly doneTotal = computed(() => CHALLENGES.reduce((n, c) => n + (this.progress()[c.id]?.length ?? 0), 0));

  protected inTrack(track: ChallengeTrack): readonly Challenge[] {
    return CHALLENGES.filter((c) => c.track === track);
  }

  protected done(c: Challenge): number {
    return this.progress()[c.id]?.length ?? 0;
  }

  protected percent(c: Challenge): number {
    return (this.done(c) / c.missions.length) * 100;
  }
}
