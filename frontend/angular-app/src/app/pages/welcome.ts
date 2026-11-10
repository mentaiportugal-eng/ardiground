import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, OrganizationCreate, OrganizationsApi, Plan } from '../core/api';
import { AuthService } from '../core/auth';
import { I18n, TranslatePipe } from '../core/i18n';
import { Spinner } from '../shared/loading';
import { OrganizationForm, planFacts } from './organization-form';

/**
 * Shown once to a new account: Individual or Enterprise. Enterprise creates an organization.
 * Someone who arrived with a join link goes to it instead (the shell picks it up).
 */
@Component({
  selector: 'app-welcome',
  imports: [TranslatePipe, OrganizationForm, Spinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="wrap">
      <section class="sheet">
        <h1>{{ 'Welcome to Ardiground' | t }}</h1>
        <p class="muted">{{ 'How will you use it? You can change this later in Settings.' | t }}</p>

        @if (step() === 'choose') {
          <div class="choices">
            <button type="button" class="choice panel" data-testid="choose-individual" [disabled]="busy()" (click)="individual()">
              <span class="title">{{ 'Individual' | t }}</span>
              <span class="desc">{{ 'Just me: my own projects.' | t }}</span>
              @if (individualPlan(); as plan) {
                <ul>@for (fact of facts(plan); track fact) { <li>{{ fact | t }}</li> }</ul>
              }
              @if (busy()) { <app-spinner /> }
            </button>
            <button type="button" class="choice panel" data-testid="choose-enterprise" [disabled]="busy()" (click)="step.set('enterprise')">
              <span class="title">{{ 'Enterprise' | t }}</span>
              <span class="desc">{{ 'A company, school or team: invite people into one organization.' | t }}</span>
              <ul>
                <li>{{ 'Team, Business or a custom plan' | t }}</li>
                <li>{{ 'Members join with an invite link' | t }}</li>
              </ul>
            </button>
          </div>
        } @else {
          <h2>{{ 'Enterprise account' | t }}</h2>
          <app-organization-form [plans]="plans()" [busy]="busy()" [error]="error()" (created)="create($event)">
            <button type="button" class="btn" [disabled]="busy()" (click)="step.set('choose'); error.set(null)">{{ 'Back' | t }}</button>
          </app-organization-form>
        }
        @if (step() === 'choose' && error(); as message) { <p class="banner banner-error" role="alert">{{ message | t }}</p> }
      </section>
    </main>
  `,
  styles: `
    .wrap { display: grid; min-height: 100vh; place-items: center; padding: 32px 16px; }
    .sheet { display: flex; flex-direction: column; gap: 14px; width: min(760px, 100%); }
    h1 { font-size: 38px; }
    h2 { margin-top: 6px; font-size: 22px; }
    .muted { margin: 0; }
    .choices { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 8px; }
    .choice {
      display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 20px; text-align: left; color: var(--text); cursor: pointer;
      transition: border-color var(--fast) var(--ease), transform var(--fast) var(--ease);
    }
    .choice:hover:not(:disabled) { border-color: var(--tangerine); transform: translateY(-2px); }
    .choice:focus-visible { outline: 2px solid var(--tangerine); outline-offset: 2px; }
    .title { font: 700 26px var(--hand); }
    .desc { color: var(--text-2); }
    ul { margin: 0; padding-left: 18px; color: var(--text-2); font-size: 13px; }
    .banner { margin: 0; }
    @media (max-width: 640px) { .choices { grid-template-columns: 1fr; } }
  `,
})
export class WelcomePage implements OnInit {
  private readonly api = inject(OrganizationsApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  protected readonly step = signal<'choose' | 'enterprise'>('choose');
  protected readonly plans = signal<Plan[]>([]);
  protected readonly individualPlan = signal<Plan | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    this.api.plans().subscribe({
      next: (plans) => {
        this.plans.set(plans);
        this.individualPlan.set(plans.find((p) => p.kind === 'individual') ?? null);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }

  protected facts(plan: Plan): string[] {
    return planFacts(plan, this.i18n.locale());
  }

  protected async individual(): Promise<void> {
    await this.run(firstValueFrom(this.api.chooseIndividual()), '/dashboard');
  }

  protected async create(body: OrganizationCreate): Promise<void> {
    await this.run(firstValueFrom(this.api.create(body)), '/organization');
  }

  private async run(request: Promise<unknown>, next: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await request;
      await firstValueFrom(this.auth.load());
      await this.router.navigateByUrl(next);
    } catch (error: unknown) {
      this.error.set(apiErrorMessage(error));
      this.busy.set(false);
    }
  }
}
