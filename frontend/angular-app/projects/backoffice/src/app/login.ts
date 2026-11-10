import { Spinner } from '../../../../src/app/shared/loading';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { API, apiErrorCode, apiErrorMessage, AuthStatus } from '../../../../src/app/core/api';
import { AuthService } from '../../../../src/app/core/auth';
import { LanguagePicker, TranslatePipe } from '../../../../src/app/core/i18n';
import { Brand } from './brand';

/** Messages for ?error= on arrival, and for the codes the sign-in request answers with. */
const ERRORS: Record<string, string> = {
  session_expired: 'Your session expired. Please sign in again.',
  invalid_credentials: "That username and password don't match.",
  locked: 'Too many wrong passwords. Wait 15 minutes, then try again.',
  account_disabled: 'This account has been disabled.',
  not_admin: 'This account has no backoffice access.',
  rate_limited: 'Too many attempts from here. Wait a minute, then try again.',
};

@Component({
  selector: 'bo-login',
  imports: [TranslatePipe, LanguagePicker, Brand, Spinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="wrap">
      <form class="card panel" (submit)="$event.preventDefault(); submit(user.value, pass.value)" data-testid="password-sign-in">
        <bo-brand />
        <h1>{{ 'Sign in to the backoffice' | t }}</h1>
        <p class="muted">{{ 'For Ardiground admins.' | t }}</p>
        @if (message(); as text) {
          <p class="banner banner-error" role="alert">{{ text | t }}</p>
        }
        <label class="field"><span>{{ 'Username' | t }}</span>
          <input #user name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="100" [disabled]="busy()" />
        </label>
        <label class="field"><span>{{ 'Password' | t }}</span>
          <input #pass name="password" type="password" autocomplete="current-password" required maxlength="256" [disabled]="busy()" />
        </label>
        <button type="submit" class="btn btn-primary" [disabled]="busy()">@if (busy()) { <app-spinner /> } {{ busy() ? ('Signing in…' | t) : ('Sign in' | t) }}</button>
        <app-language-picker />
      </form>
    </main>
  `,
  styles: `
    .wrap { display: grid; min-height: 100vh; place-items: center; padding: 24px 16px; }
    .card { display: flex; flex-direction: column; gap: 14px; width: min(420px, 100%); padding: 28px; }
    h1 { margin-top: 8px; font-size: 26px; }
    .muted { margin: 0; }
    .banner { margin: 0; }
    .btn-primary { justify-content: center; margin-top: 4px; }
  `,
})
export class LoginPage {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  /** Bound from the ?error= query parameter. */
  readonly error = input<string>();
  protected readonly busy = signal(false);
  private readonly failure = signal<string | null>(null);

  protected readonly message = computed(() => {
    const failure = this.failure();
    if (failure) return failure;
    const code = this.error();
    return code ? (ERRORS[code] ?? 'Sign-in failed. Please try again.') : null;
  });

  protected async submit(username: string, password: string): Promise<void> {
    if (!username.trim() || !password || this.busy()) return;
    this.busy.set(true);
    this.failure.set(null);
    try {
      await firstValueFrom(this.http.post<AuthStatus>(`${API}/auth/password`, { username, password }));
      await firstValueFrom(this.auth.load());
      await this.router.navigateByUrl('/');
    } catch (error: unknown) {
      const code = apiErrorCode(error);
      this.failure.set((code && ERRORS[code]) || apiErrorMessage(error));
      this.busy.set(false);
    }
  }
}
