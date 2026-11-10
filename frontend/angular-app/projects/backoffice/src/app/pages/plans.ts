import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { AdminApi, AdminPlan, AdminPlanUpdate, apiErrorMessage } from '../../../../../src/app/core/api';
import { TranslatePipe } from '../../../../../src/app/core/i18n';
import { SkeletonRows, Spinner } from '../../../../../src/app/shared/loading';
import { CountPipe } from '../shared';

/** Empty text means "no limit". */
function limit(value: string): number | null {
  const n = Number(value.replace(/[^\d]/g, ''));
  return value.trim() && Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Plans set limits only: there are no prices. People pick self-serve plans themselves; a custom
 * plan's limits are set per organization on the Organizations tab.
 */
@Component({
  selector: 'bo-plans',
  imports: [TranslatePipe, CountPipe, SkeletonRows, Spinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as message) { <p class="banner banner-error" role="alert">{{ message | t }}</p> }
    @if (notice(); as message) { <p class="banner banner-info" role="status">{{ message | t }}</p> }
    <p class="small muted intro">{{ 'Empty limits mean no limit. On the Individual plan, an empty AI limit means the server default.' | t }}</p>

    @if (!plans()) {
      <div class="panel"><app-skeleton-rows [count]="4" /></div>
    } @else {
      <div class="list">
        @for (p of plans(); track p.id) {
          <form class="panel plan" [attr.data-plan]="p.code" (submit)="$event.preventDefault(); save(p, name.value, desc.value, members.value, ai.value, selfServe.checked, active.checked)">
            <div class="head">
              <input #name class="name" [value]="p.name" [attr.aria-label]="'Plan name' | t" maxlength="80" required />
              <span class="mono small faint">{{ p.code }}</span>
              @if (p.kind === 'individual') { <span class="badge">{{ 'Individual' | t }}</span> }
              @if (p.is_custom) { <span class="badge badge-accent">{{ 'Custom' | t }}</span> }
              <span class="small faint grow">{{ '{count} organizations' | t: { count: (p.organizations | count) } }}</span>
            </div>
            <input #desc [value]="p.description" [attr.aria-label]="'Description' | t" maxlength="300" [placeholder]="'Description' | t" />
            <div class="fields">
              <label class="field"><span>{{ 'Members' | t }}</span>
                <input #members inputmode="numeric" [value]="p.max_members ?? ''" [readOnly]="p.kind === 'individual'" [placeholder]="'No limit' | t" />
              </label>
              <label class="field"><span>{{ 'AI tokens a day, each' | t }}</span>
                <input #ai inputmode="numeric" [value]="p.ai_daily_tokens_per_member ?? ''" [placeholder]="(p.kind === 'individual' ? 'Server default' : 'No limit') | t" />
              </label>
              <label class="check"><input #selfServe type="checkbox" [checked]="p.self_serve" /> {{ 'People can pick it' | t }}</label>
              <label class="check"><input #active type="checkbox" [checked]="p.active" [disabled]="p.kind === 'individual'" /> {{ 'Active' | t }}</label>
            </div>
            <div class="actions"><button type="submit" class="btn" [disabled]="busy()">{{ 'Save' | t }}</button></div>
          </form>
        }
      </div>

      <form class="panel plan new" (submit)="$event.preventDefault(); create(code.value, newName.value, newMembers.value, newAi.value, custom.checked)">
        <h2>{{ 'Add an enterprise plan' | t }}</h2>
        <div class="fields">
          <label class="field"><span>{{ 'Name' | t }}</span><input #newName required minlength="2" maxlength="80" placeholder="School" /></label>
          <label class="field"><span>{{ 'Code' | t }}</span><input #code required pattern="[a-z0-9][a-z0-9-]{1,39}" placeholder="school" /></label>
          <label class="field"><span>{{ 'Members' | t }}</span><input #newMembers inputmode="numeric" [placeholder]="'No limit' | t" /></label>
          <label class="field"><span>{{ 'AI tokens a day, each' | t }}</span><input #newAi inputmode="numeric" [placeholder]="'No limit' | t" /></label>
          <label class="check"><input #custom type="checkbox" /> {{ 'Custom (limits set per organization)' | t }}</label>
        </div>
        <div class="actions"><button type="submit" class="btn btn-primary" [disabled]="busy()">@if (busy()) { <app-spinner /> } {{ 'Add plan' | t }}</button></div>
      </form>
    }
  `,
  styles: `
    .banner { margin-bottom: 14px; }
    .intro { margin: 0 0 12px; }
    .list { display: flex; flex-direction: column; gap: 12px; margin-bottom: 18px; }
    .plan { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; }
    .head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
    .name { width: 220px; font: 700 18px var(--hand); }
    .grow { margin-left: auto; }
    .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); align-items: end; gap: 10px; }
    .check { display: flex; align-items: center; gap: 8px; min-height: 36px; color: var(--text-2); }
    .actions { display: flex; justify-content: flex-end; }
    h2 { font-size: 16px; }
  `,
})
export class AdminPlansPage implements OnInit {
  private readonly admin = inject(AdminApi);
  protected readonly plans = signal<AdminPlan[] | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    this.admin.plans().subscribe({
      next: (plans) => this.plans.set(plans),
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }

  protected save(p: AdminPlan, name: string, description: string, members: string, ai: string, selfServe: boolean, active: boolean): void {
    const change: AdminPlanUpdate = { name, description, self_serve: selfServe, ai_daily_tokens_per_member: limit(ai) };
    if (p.kind !== 'individual') {
      change.max_members = limit(members);
      change.active = active;
    }
    this.run(this.admin.updatePlan(p.id, change), '{name} saved.', name);
  }

  protected create(code: string, name: string, members: string, ai: string, custom: boolean): void {
    this.run(
      this.admin.createPlan({
        code,
        name,
        description: '',
        max_members: limit(members),
        ai_daily_tokens_per_member: limit(ai),
        is_custom: custom,
        self_serve: true,
        active: true,
        sort_order: 100,
      }),
      '{name} added.',
      name,
    );
  }

  private run(request: ReturnType<AdminApi['updatePlan']>, done: string, name: string): void {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    request.subscribe({
      next: () => {
        this.busy.set(false);
        this.notice.set(done.replace('{name}', name));
        this.load();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }
}
