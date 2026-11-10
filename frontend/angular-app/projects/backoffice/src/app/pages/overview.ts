import { SkeletonLines } from '../../../../../src/app/shared/loading';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { AdminApi, AdminOverview, AdminUsage, apiErrorMessage } from '../../../../../src/app/core/api';
import { LocalDatePipe, TranslatePipe } from '../../../../../src/app/core/i18n';
import { CountPipe, describeAction } from '../shared';

const USAGE_DAYS = 14;

@Component({
  selector: 'app-admin-overview',
  imports: [RouterLink, TranslatePipe, LocalDatePipe, CountPipe, SkeletonLines],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as message) {
      <p class="banner banner-error" role="alert">{{ message | t }}</p>
    }
    @if (!overview() && !error()) {
      <dl class="stats" aria-hidden="true">
        @for (_ of [1, 2, 3, 4]; track $index) {
          <div><dt><span class="skeleton sk-label"></span></dt><dd><span class="skeleton sk-number"></span></dd><span class="skeleton sk-note"></span></div>
        }
      </dl>
      <div class="cols">
        <section class="panel"><div class="panel-body"><span class="skeleton sk-chart"></span></div></section>
        <section class="panel"><div class="panel-body"><app-skeleton-lines [lines]="5" /></div></section>
      </div>
    }
    @if (overview(); as o) {
      <dl class="stats" data-testid="admin-stats">
        <div>
          <dt>{{ 'Users' | t }}</dt>
          <dd class="mono">{{ o.users | count }}</dd>
          <span class="note">{{ '{count} new this week' | t: { count: (o.new_users_7d | count) } }}</span>
        </div>
        <div>
          <dt>{{ 'Signed in now' | t }}</dt>
          <dd class="mono">{{ o.signed_in_users | count }}</dd>
          <span class="note">{{ (o.admins === 1 ? '{count} admin' : '{count} admins') | t: { count: (o.admins | count) } }}</span>
        </div>
        <div>
          <dt>{{ 'Projects' | t }}</dt>
          <dd class="mono">{{ o.projects | count }}</dd>
          <span class="note">{{ '{count} new this week' | t: { count: (o.new_projects_7d | count) } }}</span>
        </div>
        <div>
          <dt>{{ 'AI tokens, last 24 hours' | t }}</dt>
          <dd class="mono">{{ o.ai_tokens_24h | count }}</dd>
          <span class="note">{{ '{percent}% of the limit' | t: { percent: limitPercent() } }}</span>
        </div>
      </dl>

      <div class="cols">
        <section class="panel">
          <div class="panel-title">
            <h2>{{ 'AI usage' | t }}</h2>
            <span class="faint small">{{ 'Last {days} days, UTC' | t: { days: usageDays } }}</span>
          </div>
          <div class="panel-body">
            @if (usage(); as u) {
              <div class="chart" role="img" [attr.aria-label]="'AI tokens per day' | t">
                @for (d of u.by_day; track d.day) {
                  <div class="bar-col" [title]="(d.day | localDate) + ': ' + ((d.input_tokens + d.output_tokens) | count)">
                    <div class="bar" [style.height.%]="barHeight(d.input_tokens + d.output_tokens)"></div>
                  </div>
                }
              </div>
              <div class="axis faint small mono">
                <span>{{ u.by_day[0].day | localDate }}</span>
                <span>{{ u.by_day[u.by_day.length - 1].day | localDate }}</span>
              </div>
              <h3>{{ 'Top users' | t }}</h3>
              @if (u.top_users.length) {
                <ol class="top">
                  @for (row of u.top_users; track row.user_id) {
                    <li>
                      <span>{{ row.username | t }}</span>
                      <span class="mono faint">{{ '{count} requests' | t: { count: (row.requests | count) } }}</span>
                      <span class="mono">{{ row.tokens | count }}</span>
                    </li>
                  }
                </ol>
              } @else {
                <p class="faint">{{ 'No AI requests in this period.' | t }}</p>
              }
            }
          </div>
        </section>

        <div class="side">
          <section class="panel">
            <div class="panel-title"><h2>{{ 'Needs attention' | t }}</h2></div>
            <div class="panel-body"><ul class="facts">
              <li>
                <span>{{ 'Hardware submissions waiting for review' | t }}</span>
                <span class="mono">{{ o.pending_submissions | count }}</span>
              </li>
              <li>
                <span>{{ 'Organizations waiting for custom setup' | t }}</span>
                <a class="mono" routerLink="/organizations" [queryParams]="{ which: 'custom_pending' }">{{ o.custom_requests | count }}</a>
              </li>
              <li>
                <span>{{ 'Organizations' | t }}</span>
                <a class="mono" routerLink="/organizations">{{ o.organizations | count }}</a>
              </li>
              <li>
                <span>{{ 'Disabled accounts' | t }}</span>
                <a class="mono" routerLink="/users" [queryParams]="{ which: 'disabled' }">{{ o.disabled_users | count }}</a>
              </li>
              <li>
                <span>{{ 'Components in the catalogue' | t }}</span>
                <span class="mono">{{ o.catalogue_components | count }}</span>
              </li>
              <li>
                <span>{{ 'Active projects' | t }}</span>
                <span class="mono">{{ o.active_projects | count }}</span>
              </li>
            </ul></div>
          </section>

          <section class="panel">
            <div class="panel-title">
              <h2>{{ 'Recent activity' | t }}</h2>
              <a class="small" routerLink="/activity">{{ 'View all' | t }}</a>
            </div>
            <div class="panel-body">
              @if (o.recent_actions.length) {
                <ul class="activity">
                  @for (a of o.recent_actions; track a.id) {
                    <li>
                      <span>{{ describe(a) | t: { actor: a.actor_username, target: a.target_label } }}</span>
                      <span class="faint small">{{ a.created_at | localDate: 'MMM d, HH:mm' }}</span>
                    </li>
                  }
                </ul>
              } @else {
                <p class="faint">{{ 'No admin changes yet.' | t }}</p>
              }
            </div>
          </section>
        </div>
      </div>
    }
  `,
  styles: `
    .banner { margin-bottom: 16px; }
    .stats {
      display: grid; grid-template-columns: repeat(4, 1fr); margin: 0 0 20px;
      border: 1.5px solid var(--border); border-radius: var(--radius-lg); background: var(--surface);
    }
    .stats div { display: flex; flex-direction: column; padding: 12px 16px; }
    .stats div + div { border-left: 1.5px dashed var(--border); }
    dt { color: var(--text-2); font-size: 12px; }
    dd { margin: 2px 0 0; color: var(--sunflower); font-size: 24px; font-weight: 600; }
    .note { color: var(--text-3); font-size: 12px; }
    .sk-label { display: block; width: 60%; height: 11px; margin-top: 3px; }
    .sk-number { display: block; width: 56px; height: 24px; margin: 6px 0 4px; }
    .sk-note { display: block; width: 45%; height: 10px; }
    .sk-chart { display: block; height: 180px; }
    .cols { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 16px; align-items: start; }
    .side { display: flex; flex-direction: column; gap: 16px; }
    h2 { font-size: 15px; }
    h3 { margin: 18px 0 8px; font-size: 13px; color: var(--text-2); }
    .chart { display: flex; align-items: flex-end; gap: 4px; height: 140px; padding-bottom: 2px; border-bottom: 1.5px solid var(--border); }
    .bar-col { display: flex; flex: 1; align-items: flex-end; height: 100%; }
    .bar { width: 100%; min-height: 2px; border-radius: 4px 4px 1px 1px; background: var(--tangerine); }
    .bar-col:hover .bar { background: var(--sunflower); }
    .axis { display: flex; justify-content: space-between; margin-top: 4px; }
    .top, .facts, .activity { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
    .top li { display: grid; grid-template-columns: minmax(0, 1fr) auto 90px; gap: 12px; font-size: 13px; }
    .top li span:last-child { text-align: right; }
    .facts li { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; color: var(--text-2); }
    .facts .mono { color: var(--text); font-weight: 600; }
    .activity li { display: flex; flex-direction: column; gap: 1px; font-size: 13px; }
    @media (max-width: 960px) { .cols { grid-template-columns: 1fr; } }
    @media (max-width: 720px) {
      .stats { grid-template-columns: repeat(2, 1fr); }
      .stats div:nth-child(3) { border-left: 0; }
      .stats div:nth-child(n + 3) { border-top: 1px solid var(--border); }
    }
  `,
})
export class AdminOverviewPage implements OnInit {
  private readonly admin = inject(AdminApi);
  protected readonly usageDays = USAGE_DAYS;
  protected readonly overview = signal<AdminOverview | null>(null);
  protected readonly usage = signal<AdminUsage | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly describe = describeAction;

  private readonly peak = computed(() =>
    Math.max(1, ...(this.usage()?.by_day ?? []).map((d) => d.input_tokens + d.output_tokens)),
  );

  protected readonly limitPercent = computed(() => {
    const o = this.overview();
    if (!o || !o.ai_token_limit_24h) return 0;
    return Math.round((o.ai_tokens_24h / o.ai_token_limit_24h) * 100);
  });

  ngOnInit(): void {
    forkJoin({ overview: this.admin.overview(), usage: this.admin.usage(USAGE_DAYS) }).subscribe({
      next: ({ overview, usage }) => {
        this.overview.set(overview);
        this.usage.set(usage);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }

  protected barHeight(tokens: number): number {
    return (tokens / this.peak()) * 100;
  }
}
