import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../../../src/app/core/auth';
import { TranslatePipe } from '../../../../src/app/core/i18n';
import { Brand } from './brand';

/** Shown to someone who signed in but isn't an admin. */
@Component({
  selector: 'bo-not-admin',
  imports: [TranslatePipe, Brand],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="wrap">
      <section class="card panel" data-testid="not-admin">
        <bo-brand />
        <h1>{{ 'This account is not an admin' | t }}</h1>
        <p class="muted">
          {{ 'You are signed in as {name}, which has no backoffice access. Another admin can grant it.' | t: { name: auth.user()?.username ?? '' } }}
        </p>
        <button type="button" class="btn" (click)="signOut()">{{ 'Sign in with another account' | t }}</button>
      </section>
    </main>
  `,
  styles: `
    .wrap { display: grid; min-height: 100vh; place-items: center; padding: 24px 16px; }
    .card { display: flex; flex-direction: column; gap: 14px; width: min(440px, 100%); padding: 28px; }
    h1 { margin-top: 8px; font-size: 24px; }
    .muted { margin: 0; }
  `,
})
export class NotAdminPage {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected signOut(): void {
    this.auth.logout().subscribe({ complete: () => void this.router.navigate(['/login']) });
  }
}
