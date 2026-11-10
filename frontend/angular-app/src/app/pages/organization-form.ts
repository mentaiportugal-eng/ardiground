import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { OrganizationCreate, Plan } from '../core/api';
import { I18n, TranslatePipe } from '../core/i18n';
import { Spinner } from '../shared/loading';

export const ORG_SIZES = ['1-10', '11-50', '51-200', '201-1000', '1000+'] as const;

/** "Up to 10 members", "Unlimited members": a plan's limits in words. */
export function planFacts(plan: Pick<Plan, 'max_members' | 'ai_daily_tokens_per_member' | 'kind'>, locale: string): string[] {
  const members = plan.max_members == null ? 'Unlimited members' : plan.max_members === 1 ? 'Just you' : `Up to ${plan.max_members.toLocaleString(locale)} members`;
  const ai =
    plan.ai_daily_tokens_per_member == null
      ? plan.kind === 'individual'
        ? 'Standard AI allowance'
        : 'No per-person AI limit'
      : `${plan.ai_daily_tokens_per_member.toLocaleString(locale)} AI tokens a day each`;
  return [members, ai];
}

/** Plan cards to pick from. Used when creating an organization and when changing plan. */
@Component({
  selector: 'app-plan-picker',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="plans" role="radiogroup" [attr.aria-label]="'Plan' | t">
      @for (plan of plans(); track plan.code) {
        <button type="button" class="plan" role="radio" [attr.aria-checked]="plan.code === selected()" [class.on]="plan.code === selected()"
          [attr.data-plan]="plan.code" [disabled]="disabled()" (click)="picked.emit(plan.code)">
          <span class="name">{{ plan.name | t }}</span>
          @if (plan.is_custom) { <span class="badge badge-accent">{{ 'Custom' | t }}</span> }
          <span class="desc">{{ plan.description | t }}</span>
          <ul>
            @if (plan.is_custom) {
              <li>{{ 'Limits agreed with you' | t }}</li>
              <li>{{ 'Starts with these limits until then:' | t }}</li>
            }
            @for (fact of facts(plan); track fact) { <li>{{ fact | t }}</li> }
          </ul>
        </button>
      }
    </div>
  `,
  styles: `
    .plans { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
    .plan {
      display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 14px; text-align: left;
      border: 1.5px solid var(--border); border-radius: var(--radius-lg); background: var(--bg-2); color: var(--text); cursor: pointer;
      transition: border-color var(--fast) var(--ease), background-color var(--fast) var(--ease);
    }
    .plan:hover:not(:disabled) { border-color: var(--border-strong); }
    .plan.on { border-color: var(--tangerine); background: var(--accent-dim); }
    .plan:disabled { cursor: default; opacity: 0.7; }
    .plan:focus-visible { outline: 2px solid var(--tangerine); outline-offset: 2px; }
    .name { font: 700 19px var(--hand); }
    .desc { color: var(--text-2); font-size: 12.5px; }
    ul { margin: 2px 0 0; padding-left: 16px; color: var(--text-2); font-size: 12.5px; }
  `,
})
export class PlanPicker {
  private readonly i18n = inject(I18n);
  readonly plans = input.required<Plan[]>();
  readonly selected = input<string | null>(null);
  readonly disabled = input(false);
  readonly picked = output<string>();

  protected facts(plan: Plan): string[] {
    return planFacts(plan, this.i18n.locale());
  }
}

/** The organization's details and plan: name, website, size, country. */
@Component({
  selector: 'app-organization-form',
  imports: [TranslatePipe, PlanPicker, Spinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="org-form" (submit)="$event.preventDefault(); submit(name.value, website.value, size.value, country.value)" data-testid="organization-form">
      <h3 class="step"><span class="num">1</span> {{ 'Choose an enterprise plan' | t }}</h3>
      <app-plan-picker [plans]="enterprisePlans()" [selected]="plan()" [disabled]="busy()" (picked)="plan.set($event)" />
      <h3 class="step"><span class="num">2</span> {{ 'Your organization' | t }}</h3>
      <label class="field"><span>{{ 'Organization name' | t }}</span>
        <input #name name="organization" required minlength="2" maxlength="120" [disabled]="busy()" autocomplete="organization" />
      </label>
      <div class="row">
        <label class="field"><span>{{ 'Website' | t }} <small>{{ '(optional)' | t }}</small></span>
          <input #website name="website" maxlength="300" placeholder="example.com" [disabled]="busy()" autocomplete="url" />
        </label>
        <label class="field"><span>{{ 'Team size' | t }} <small>{{ '(optional)' | t }}</small></span>
          <select #size name="size" [disabled]="busy()">
            <option value="">{{ 'Choose…' | t }}</option>
            @for (s of sizes; track s) { <option [value]="s">{{ s }} {{ 'people' | t }}</option> }
          </select>
        </label>
      </div>
      <label class="field"><span>{{ 'Country' | t }} <small>{{ '(optional)' | t }}</small></span>
        <input #country name="country" maxlength="80" [disabled]="busy()" autocomplete="country-name" />
      </label>
      @if (error(); as message) { <p class="banner banner-error" role="alert">{{ message | t }}</p> }
      @if (!plan()) { <p class="small faint pick-first">{{ 'Choose a plan above to continue.' | t }}</p> }
      <div class="actions">
        <ng-content />
        <button type="submit" class="btn btn-primary" [disabled]="busy() || !plan()">
          @if (busy()) { <app-spinner /> } {{ submitLabel() | t }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .org-form { display: flex; flex-direction: column; gap: 14px; }
    .step { display: flex; align-items: center; gap: 9px; margin: 4px 0 0; font-size: 15px; }
    .num {
      display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 50%;
      background: var(--tangerine); color: var(--ink); font: 700 13px var(--sans);
    }
    .pick-first { margin: 0; text-align: right; }
    .row { display: grid; grid-template-columns: minmax(0, 1fr) 200px; gap: 12px; }
    small { color: var(--text-3); font-weight: 400; }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
    .banner { margin: 0; }
    @media (max-width: 600px) { .row { grid-template-columns: 1fr; } }
  `,
})
export class OrganizationForm {
  readonly plans = input.required<Plan[]>();
  readonly busy = input(false);
  readonly submitLabel = input('Create organization');
  readonly error = input<string | null>(null);
  readonly created = output<OrganizationCreate>();
  protected readonly sizes = ORG_SIZES;
  protected readonly enterprisePlans = computed(() => this.plans().filter((p) => p.kind === 'enterprise'));
  protected readonly plan = signal<string | null>(null);

  protected submit(name: string, website: string, size: string, country: string): void {
    const plan = this.plan() ?? this.enterprisePlans()[0]?.code;
    if (!name.trim() || !plan) return;
    this.created.emit({
      name,
      website: website || null,
      size: (size || null) as OrganizationCreate['size'],
      country: country || null,
      plan_code: plan,
    });
  }
}
