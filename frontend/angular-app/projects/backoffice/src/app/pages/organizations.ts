import { ChangeDetectionStrategy, Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
  AdminApi,
  AdminOrganizationDetail,
  AdminOrganizationPage,
  AdminPlan,
  apiErrorMessage,
} from '../../../../../src/app/core/api';
import { LocalDatePipe, TranslatePipe } from '../../../../../src/app/core/i18n';
import { SkeletonLines, SkeletonRows, Spinner } from '../../../../../src/app/shared/loading';
import { CountPipe } from '../shared';
import { DEFAULT_DAILY_LOOKUPS, NewEvaluation, TrialSection } from './evaluation';

function limit(value: string): number | null {
  const n = Number(value.replace(/[^\d]/g, ''));
  return value.trim() && Number.isFinite(n) && n > 0 ? n : null;
}

/** Every organization: its plan, members, and the limits agreed with Enterprise Custom ones. */
@Component({
  selector: 'bo-organizations',
  imports: [TranslatePipe, LocalDatePipe, CountPipe, SkeletonRows, SkeletonLines, Spinner, NewEvaluation, TrialSection],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (creating()) {
      <bo-new-evaluation [plans]="activePlans()" (done)="evaluationDone($event)" />
    }
    <div class="filters">
      <input type="search" [placeholder]="'Search organizations' | t" [attr.aria-label]="'Search organizations' | t" [value]="q()" (input)="onSearch($any($event.target).value)" />
      <select [attr.aria-label]="'Show' | t" (change)="onFilter($any($event.target).value)">
        <option value="all" [selected]="which() === 'all'">{{ 'All organizations' | t }}</option>
        <option value="custom_pending" [selected]="which() === 'custom_pending'">{{ 'Waiting for custom setup' | t }}</option>
      </select>
      <button type="button" class="btn btn-primary" data-testid="new-evaluation-open" [disabled]="creating()" (click)="creating.set(true)">{{ 'New company evaluation' | t }}</button>
    </div>
    @if (error(); as message) { <p class="banner banner-error" role="alert">{{ message | t }}</p> }
    @if (notice(); as message) { <p class="banner banner-info" role="status">{{ message | t }}</p> }

    <div class="layout">
      <div>
        @if (!data()) {
          <div class="panel"><app-skeleton-rows [count]="6" /></div>
        } @else if (data()!.items.length) {
          <ul class="panel orgs">
            @for (o of data()!.items; track o.id) {
              <li>
                <button type="button" class="row" [class.on]="selected()?.id === o.id" [attr.data-org]="o.name" (click)="open(o.id)">
                  <span class="name">{{ o.name }}</span>
                  <span class="small faint">{{ o.plan_name | t }} · {{ o.member_count | count }}@if (o.limits.max_members) { / {{ o.limits.max_members | count }} } {{ 'members' | t }}</span>
                  @if (o.custom_pending) { <span class="badge badge-warn">{{ 'Needs setup' | t }}</span> }
                  @if (o.trial) { <span class="badge" [class.badge-info]="!o.trial.ended" [class.badge-error]="o.trial.ended">{{ (o.trial.ended ? 'Evaluation ended' : 'Evaluation') | t }}</span> }
                </button>
              </li>
            }
          </ul>
        } @else {
          <div class="empty"><h2>{{ 'No organizations yet' | t }}</h2><p>{{ 'They appear when someone chooses Enterprise.' | t }}</p></div>
        }
      </div>

      @if (loadingDetail()) {
        <aside class="panel detail"><app-skeleton-lines [lines]="6" /></aside>
      } @else if (selected(); as o) {
        <aside class="panel detail" data-testid="organization-detail">
          <h2>{{ o.name }}</h2>
          <p class="small muted">
            @if (o.website) { {{ o.website }} · }
            @if (o.size) { {{ o.size }} {{ 'people' | t }} · }
            @if (o.country) { {{ o.country }} · }
            {{ 'since' | t }} {{ o.created_at | localDate }}
          </p>
          <label class="field"><span>{{ 'Plan' | t }}</span>
            <select #plan [disabled]="busy()" (change)="changePlan(o, plan.value)">
              @for (p of enterprisePlans(); track p.code) { <option [value]="p.code" [selected]="p.code === o.plan_code">{{ p.name | t }}@if (!p.active) { ({{ 'inactive' | t }}) }</option> }
            </select>
          </label>
          @if (o.plan_is_custom) {
            <form class="custom" (submit)="$event.preventDefault(); setLimits(o, members.value, ai.value)">
              <h3>{{ 'Agreed limits' | t }}</h3>
              @if (o.custom_pending) { <p class="banner banner-warn">{{ 'They chose Enterprise Custom and are waiting for these limits.' | t }}</p> }
              <label class="field"><span>{{ 'Members' | t }}</span><input #members inputmode="numeric" [value]="o.custom_limits['max_members'] ?? ''" [placeholder]="'No limit' | t" /></label>
              <label class="field"><span>{{ 'AI tokens a day, each' | t }}</span><input #ai inputmode="numeric" [value]="o.custom_limits['ai_daily_tokens_per_member'] ?? ''" [placeholder]="'No limit' | t" /></label>
              <button type="submit" class="btn btn-primary" [disabled]="busy()">@if (busy()) { <app-spinner /> } {{ 'Save limits' | t }}</button>
            </form>
          } @else {
            <p class="small">{{ 'Limits from the plan:' | t }} {{ (o.limits.max_members === null ? 'no member limit' : o.limits.max_members + ' members') | t }}, {{ (o.limits.ai_daily_tokens_per_member === null ? 'no AI limit' : (o.limits.ai_daily_tokens_per_member | count) + ' AI tokens a day each') | t }}</p>
          }
          <h3>{{ 'Members' | t }}</h3>
          @if (!o.members.length) { <p class="small muted">{{ 'Nobody has joined yet.' | t }}</p> }
          <ul class="members">
            @for (m of o.members; track m.user_id) {
              <li>
                <div class="who"><span>{{ m.display_name ?? m.username }} <span class="mono small faint">{{ m.username }}</span></span><span class="badge">{{ m.role | t }}</span></div>
                <span class="small faint" [class.heavy]="heavy(o, m.lookups_today ?? 0)" [attr.data-usage]="m.username">{{ '{lookups} lookups and {downloads} downloads today, {tokens} AI tokens in 24 h' | t: { lookups: (m.lookups_today | count), downloads: (m.downloads_today | count), tokens: (m.ai_tokens_24h | count) } }}</span>
              </li>
            }
          </ul>
          <bo-trial [org]="o" (changed)="trialChanged($event)" (failed)="error.set($event)" />
        </aside>
      }
    </div>
  `,
  styles: `
    .filters { display: grid; grid-template-columns: minmax(0, 1fr) 220px auto; gap: 10px; margin-bottom: 14px; }
    .banner { margin-bottom: 14px; }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 16px; align-items: start; }
    .orgs { margin: 0; padding: 4px; list-style: none; }
    .row {
      display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; width: 100%; padding: 10px 12px; border: 0; border-radius: var(--radius);
      background: none; color: var(--text); text-align: left; cursor: pointer;
    }
    .row:hover { background: var(--surface-2); }
    .row.on { background: var(--accent-dim); }
    .row .name { flex-basis: 100%; font-weight: 650; }
    .detail { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
    .detail h2 { font-size: 20px; }
    .detail p { margin: 0; }
    h3 { margin: 6px 0 0; font-size: 14px; color: var(--text-2); }
    .custom { display: flex; flex-direction: column; gap: 10px; }
    .members { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; font-size: 13px; }
    .members li { display: flex; flex-direction: column; gap: 2px; }
    .members .who { display: flex; justify-content: space-between; gap: 8px; }
    .members .heavy { color: var(--warn, #b26a00); font-weight: 600; }
    @media (max-width: 960px) { .layout { grid-template-columns: 1fr; } .filters { grid-template-columns: 1fr; } }
  `,
})
export class AdminOrganizationsPage implements OnInit, OnDestroy {
  private readonly admin = inject(AdminApi);
  private readonly route = inject(ActivatedRoute);
  private timer?: ReturnType<typeof setTimeout>;
  protected readonly q = signal('');
  protected readonly which = signal<'all' | 'custom_pending'>('all');
  protected readonly data = signal<AdminOrganizationPage | null>(null);
  protected readonly selected = signal<AdminOrganizationDetail | null>(null);
  protected readonly loadingDetail = signal(false);
  protected readonly enterprisePlans = signal<AdminPlan[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly creating = signal(false);
  protected readonly activePlans = computed(() => this.enterprisePlans().filter((p) => p.active));

  ngOnInit(): void {
    if (this.route.snapshot.queryParamMap.get('which') === 'custom_pending') this.which.set('custom_pending');
    this.admin.plans().subscribe({ next: (plans) => this.enterprisePlans.set(plans.filter((p) => p.kind === 'enterprise')) });
    this.fetch();
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }

  protected onSearch(value: string): void {
    this.q.set(value);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fetch(), 250);
  }

  protected onFilter(value: 'all' | 'custom_pending'): void {
    this.which.set(value);
    this.fetch();
  }

  protected open(id: string): void {
    this.loadingDetail.set(true);
    this.notice.set(null);
    this.admin.organization(id).subscribe({
      next: (detail) => {
        this.selected.set(detail);
        this.loadingDetail.set(false);
      },
      error: (error: unknown) => {
        this.loadingDetail.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  protected evaluationDone(id: string | null): void {
    this.creating.set(false);
    this.fetch();
    if (id) this.open(id);
  }

  protected trialChanged(detail: AdminOrganizationDetail): void {
    this.selected.set(detail);
    this.notice.set('Evaluation saved.');
    this.fetch();
  }

  /** A member near their evaluation's lookup limit today: worth a look for scraping. */
  protected heavy(o: AdminOrganizationDetail, lookups: number): boolean {
    if (!o.trial) return false;
    return lookups >= 0.8 * (o.trial.daily_lookups || DEFAULT_DAILY_LOOKUPS);
  }

  protected changePlan(o: AdminOrganizationDetail, code: string): void {
    if (code !== o.plan_code) this.update(o, { plan_code: code }, 'Plan changed.');
  }

  protected setLimits(o: AdminOrganizationDetail, members: string, ai: string): void {
    this.update(o, { custom_limits: { max_members: limit(members), ai_daily_tokens_per_member: limit(ai) } }, 'Limits saved.');
  }

  private update(o: AdminOrganizationDetail, change: Parameters<AdminApi['updateOrganization']>[1], done: string): void {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    this.admin.updateOrganization(o.id, change).subscribe({
      next: (detail) => {
        this.busy.set(false);
        this.selected.set(detail);
        this.notice.set(done);
        this.fetch();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  private fetch(): void {
    this.admin.organizations(this.q().trim(), this.which(), 1).subscribe({
      next: (data) => this.data.set(data),
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }
}
