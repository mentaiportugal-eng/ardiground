import { ChangeDetectionStrategy, Component, inject, input, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, InvitePreview, OrganizationsApi } from '../core/api';
import { AuthService } from '../core/auth';
import { TranslatePipe } from '../core/i18n';
import { SkeletonLines, Spinner } from '../shared/loading';

/** Where an invite link is remembered while its person signs in (the shell picks it up). */
export const PENDING_INVITE_KEY = 'ardiground.pending-invite';

export function rememberInvite(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(PENDING_INVITE_KEY, token);
    else sessionStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    // Storage can be blocked; the person can open the link again after signing in.
  }
}

export function pendingInvite(): string | null {
  try {
    return sessionStorage.getItem(PENDING_INVITE_KEY);
  } catch {
    return null;
  }
}

/** /join/:token — an invite link into an organization. */
@Component({
  selector: 'app-join',
  imports: [TranslatePipe, RouterLink, Spinner, SkeletonLines],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="wrap">
      <section class="card panel" data-testid="join">
        @if (signedOut()) {
          <h1>{{ 'You have been invited' | t }}</h1>
          <p class="muted">{{ 'Sign in to Ardiground to see the invitation and join.' | t }}</p>
          <a class="btn btn-primary" routerLink="/login">{{ 'Sign in to continue' | t }}</a>
        } @else if (preview(); as p) {
          <h1>{{ 'Join {name}' | t: { name: p.organization_name } }}</h1>
          <p class="muted">
            {{ 'You will join as {role}, on the {plan} plan.' | t: { role: (p.role === 'admin' ? 'admin' : 'member') | t, plan: p.plan_name } }}
          </p>
          @if (p.max_members !== null && p.member_count >= p.max_members) {
            <p class="banner banner-warn">{{ 'This organization is full. Ask its owner to make room.' | t }}</p>
          }
          @if (error(); as message) { <p class="banner banner-error" role="alert">{{ message | t }}</p> }
          <div class="actions">
            <a class="btn" routerLink="/dashboard">{{ 'Not now' | t }}</a>
            <button type="button" class="btn btn-primary" data-testid="accept-invite" [disabled]="busy()" (click)="accept()">
              @if (busy()) { <app-spinner /> } {{ 'Join organization' | t }}
            </button>
          </div>
        } @else if (error(); as message) {
          <h1>{{ 'This link does not work' | t }}</h1>
          <p class="banner banner-error" role="alert">{{ message | t }}</p>
          <a class="btn" routerLink="/dashboard">{{ 'Go to Ardiground' | t }}</a>
        } @else {
          <app-skeleton-lines [lines]="3" />
        }
      </section>
    </main>
  `,
  styles: `
    .wrap { display: grid; min-height: 100vh; place-items: center; padding: 24px 16px; }
    .card { display: flex; flex-direction: column; gap: 14px; width: min(460px, 100%); padding: 28px; }
    h1 { font-size: 28px; }
    .muted, .banner { margin: 0; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
  `,
})
export class JoinPage implements OnInit {
  private readonly api = inject(OrganizationsApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  /** From the route. */
  readonly token = input.required<string>();
  protected readonly preview = signal<InvitePreview | null>(null);
  protected readonly signedOut = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    const status = await firstValueFrom(this.auth.load());
    if (!status?.authenticated) {
      rememberInvite(this.token());
      this.signedOut.set(true);
      return;
    }
    rememberInvite(null);
    this.api.previewInvite(this.token()).subscribe({
      next: (preview) => this.preview.set(preview),
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }

  protected async accept(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.api.acceptInvite(this.token()));
      await firstValueFrom(this.auth.load());
      await this.router.navigateByUrl('/organization');
    } catch (error: unknown) {
      this.error.set(apiErrorMessage(error));
      this.busy.set(false);
    }
  }
}
