import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { API } from '../../../../src/app/core/api';
import { AuthService } from '../../../../src/app/core/auth';
import { LanguagePicker, TranslatePipe } from '../../../../src/app/core/i18n';
import { Brand } from './brand';

const ERRORS: Record<string, string> = {
  access_denied: 'GitHub authorization was declined, so you were not signed in.',
  invalid_state: 'That sign-in attempt expired or could not be verified. Please try again.',
  github_error: 'GitHub could not complete the sign-in. Please try again.',
  github_not_configured: 'GitHub sign-in is not configured on this server yet.',
  session_expired: 'Your session expired. Please sign in again.',
  account_disabled: 'This account has been disabled. Contact an Ardiground admin if you think this is a mistake.',
};

@Component({
  selector: 'bo-login',
  imports: [TranslatePipe, LanguagePicker, Brand],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="wrap">
      <section class="card panel">
        <bo-brand />
        <h1>{{ 'Sign in to the backoffice' | t }}</h1>
        <p class="muted">{{ 'For Ardiground admins. Sign in with the GitHub account you use for Ardiground.' | t }}</p>
        @if (message(); as text) {
          <p class="banner banner-error" role="alert">{{ text | t }}</p>
        }
        @if (auth.apiUnavailable()) {
          <p class="banner banner-error" role="alert">{{ 'The Ardiground API is not reachable.' | t }}</p>
        }
        <a class="btn btn-primary github" [href]="loginUrl">{{ 'Continue with GitHub' | t }}</a>
        <app-language-picker />
      </section>
    </main>
  `,
  styles: `
    .wrap { display: grid; min-height: 100vh; place-items: center; padding: 24px 16px; }
    .card { display: flex; flex-direction: column; gap: 14px; width: min(440px, 100%); padding: 28px; }
    h1 { margin-top: 8px; font-size: 26px; }
    .muted { margin: 0; }
    .github { justify-content: center; }
  `,
})
export class LoginPage {
  protected readonly auth = inject(AuthService);
  /** Bound from the ?error= query parameter. */
  readonly error = input<string>();
  protected readonly loginUrl = `${API}/auth/github/login?app=backoffice`;
  protected readonly message = computed(() => {
    const code = this.error();
    return code ? (ERRORS[code] ?? 'Sign-in failed. Please try again.') : null;
  });
}
