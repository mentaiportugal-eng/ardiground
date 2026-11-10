import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AiUsageService } from '../core/ai-usage';
import { I18n, LocalDatePipe, TranslatePipe } from '../core/i18n';

/**
 * How much of the 24-hour AI allowance is used. `compact` is the sidebar version (a link to
 * Settings); the full one, in Settings, adds the numbers and when tokens free up again.
 */
@Component({
  selector: 'app-ai-meter',
  imports: [TranslatePipe, LocalDatePipe, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ai.usage(); as u) {
      @if (compact()) {
        <a class="compact" [class]="'compact level-' + ai.level()" routerLink="/settings" fragment="ai-usage" data-testid="ai-meter"
          [title]="summary() | t: { used: count(u.used_24h), limit: count(u.limit_24h ?? 0) }">
          <span class="row">
            <span class="label">{{ 'AI today' | t }}</span>
            <span class="mono value">{{ ai.percent() === null ? (count(u.used_24h)) : ai.percent() + '%' }}</span>
          </span>
          @if (ai.percent() !== null) {
            <span class="track" role="progressbar" [attr.aria-valuenow]="ai.percent()" aria-valuemin="0" aria-valuemax="100" [attr.aria-label]="'AI tokens used today' | t">
              <span class="fill" [style.width.%]="ai.percent()"></span>
            </span>
          }
        </a>
      } @else {
        <div class="full" [class]="'full level-' + ai.level()" data-testid="ai-usage">
          <div class="numbers">
            <span class="big mono">{{ count(u.used_24h) }}</span>
            <span class="of">
              @if (u.limit_24h !== null) { {{ 'of {limit} tokens in the last 24 hours' | t: { limit: count(u.limit_24h) } }} }
              @else { {{ 'tokens in the last 24 hours. Your plan sets no per-person limit.' | t }} }
            </span>
          </div>
          @if (ai.percent() !== null) {
            <span class="track big-track" role="progressbar" [attr.aria-valuenow]="ai.percent()" aria-valuemin="0" aria-valuemax="100" [attr.aria-label]="'AI tokens used in the last 24 hours' | t">
              <span class="fill" [style.width.%]="ai.percent()"></span>
            </span>
            <p class="small">
              @if (u.exhausted) {
                <strong>{{ 'You have used your AI allowance for now.' | t }}</strong>
              } @else {
                {{ '{remaining} tokens left ({percent}% used).' | t: { remaining: count(u.remaining_24h ?? 0), percent: ai.percent() ?? 0 } }}
              }
              @if (u.frees_from) {
                {{ 'Tokens free up as they turn 24 hours old; the first at' | t }} {{ u.frees_from | localDate: 'MMM d, HH:mm' }}.
              }
            </p>
          }
          @if (u.paused_for_everyone) {
            <p class="banner banner-warn small">{{ 'AI is paused for everyone for now, because the server-wide daily limit was reached.' | t }}</p>
          }
          <div class="days" [attr.aria-label]="'AI tokens per day, last 7 days' | t" role="img">
            @for (d of u.by_day; track d.day) {
              <span class="day" [title]="(d.day | localDate: 'MMM d') + ': ' + count(d.tokens)">
                <span class="bar-area"><span class="bar" [style.height.%]="barHeight(d.tokens)"></span></span>
                <span class="label mono">{{ d.day | localDate: 'MMM d' }}</span>
              </span>
            }
          </div>
        </div>
      }
    }
  `,
  styles: `
    .compact { display: flex; flex-direction: column; gap: 5px; padding: 8px 10px; border-radius: var(--radius); color: var(--text-2); font-size: 12px; }
    .compact:hover { background: var(--surface); text-decoration: none; }
    .row { display: flex; justify-content: space-between; gap: 8px; }
    .value { color: var(--text); }
    .track { display: block; height: 6px; overflow: hidden; border-radius: 3px; background: rgb(234 226 183 / 12%); }
    .fill { display: block; height: 100%; border-radius: 3px; background: var(--sunflower); transition: width var(--medium) var(--ease); }
    .level-warn .fill { background: var(--tangerine); }
    .level-full .fill { background: var(--flag-red, #e5383b); }
    .level-full .value { color: var(--flag-red, #e5383b); }
    .full { display: flex; flex-direction: column; gap: 10px; }
    .numbers { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
    .big { color: var(--sunflower); font-size: 26px; font-weight: 600; }
    .of { color: var(--text-2); }
    .big-track { height: 10px; border-radius: 5px; }
    .full p { margin: 0; color: var(--text-2); }
    .days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; height: 90px; margin-top: 6px; }
    .day { display: grid; grid-template-rows: minmax(0, 1fr) auto; justify-items: center; gap: 4px; min-width: 0; }
    .bar-area { display: flex; align-items: flex-end; justify-content: center; width: 100%; height: 100%; }
    .day .bar { display: block; width: 70%; min-height: 2px; border-radius: 3px 3px 1px 1px; background: var(--sunflower); }
    .day .label { overflow: hidden; color: var(--text-3); font-size: 10px; white-space: nowrap; }
  `,
})
export class AiMeter {
  protected readonly ai = inject(AiUsageService);
  private readonly i18n = inject(I18n);
  readonly compact = input(false);

  protected readonly summary = computed(() =>
    this.ai.usage()?.limit_24h == null ? '{used} AI tokens in the last 24 hours' : '{used} of {limit} AI tokens in the last 24 hours',
  );

  private readonly peak = computed(() => Math.max(1, ...(this.ai.usage()?.by_day ?? []).map((d) => d.tokens)));

  protected count(value: number): string {
    return value.toLocaleString(this.i18n.locale());
  }

  protected barHeight(tokens: number): number {
    return (tokens / this.peak()) * 100;
  }
}
