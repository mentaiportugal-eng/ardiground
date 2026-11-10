import { Spinner } from '../shared/loading';
import { ChangeDetectionStrategy, Component, OnInit } from '@angular/core';
import { TranslatePipe } from '../core/i18n';
import { API } from '../core/api';

/**
 * The Redirect URI registered with GitHub: {PUBLIC_BASE_URL}/auth/github/callback.
 * It hands GitHub's code and state, unchanged, to the API, which checks them against its
 * sign-in cookie, starts the session and sends the person on to the dashboard (or back to
 * /login with a reason). A full navigation, not an XHR, so the API's redirects and cookies apply.
 */
@Component({
  selector: 'app-github-callback',
  imports: [TranslatePipe, Spinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p class="signing-in" role="status"><app-spinner [size]="22" /> {{ 'Signing you in…' | t }}</p>`,
  styles: `
    :host { display: grid; min-height: 100vh; place-items: center; }
    .signing-in { display: flex; align-items: center; gap: 10px; margin: 0; color: var(--text-2); font: 700 22px var(--hand); }
    .signing-in app-spinner { color: var(--tangerine); }
  `,
})
export class GithubCallbackPage implements OnInit {
  ngOnInit(): void {
    location.replace(`${API}/auth/github/callback${location.search}`);
  }
}
