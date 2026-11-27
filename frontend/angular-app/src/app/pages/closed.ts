import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth';
import { LocalDatePipe, TranslatePipe } from '../core/i18n';
import { pendingInvite, rememberInvite } from './join';

/** The join link's token, from a pasted link or the token alone. */
export function inviteToken(text: string): string | null {
  const value = text.trim();
  const match = /\/join\/([A-Za-z0-9_-]{10,200})\/?(?:[?#].*)?$/.exec(value) ?? /^([A-Za-z0-9_-]{10,200})$/.exec(value);
  return match ? match[1] : null;
}

/**
 * The workspace is closed to this person: their organization's evaluation ended, or the server
 * is open by invitation and they don't belong to an organization yet.
 */
@Component({
  selector: 'app-closed',
  imports: [TranslatePipe, LocalDatePipe, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="wrap">
      <section class="card panel" data-testid="closed">
        @if (access() === 'trial_ended') {
          <h1>{{ 'Your evaluation has ended' | t }}</h1>
          <p class="muted">
            {{ "{name}'s evaluation of Ardiground ended on {date}. Your projects are kept: contact us to continue where you left off." | t: { name: orgName(), date: (endsAt() | localDate) } }}
          </p>
          <div class="actions">
            <button type="button" class="btn" (click)="signOut()">{{ 'Sign out' | t }}</button>
            <a class="btn btn-primary" routerLink="/organization">{{ 'See your organization' | t }}</a>
          </div>
        } @else {
          <h1>{{ 'Ardiground is open by invitation' | t }}</h1>
          <p class="muted">{{ 'You are signed in as {name}. To start, open the join link your organization sent you, or paste it here.' | t: { name: username() } }}</p>
          <form (submit)="$event.preventDefault(); open()">
            <label class="field"><span>{{ 'Join link' | t }}</span>
              <input data-testid="closed-link" [placeholder]="'https://…/join/…'" [value]="link()" (input)="link.set($any($event.target).value); invalid.set(false)" />
            </label>
            @if (invalid()) { <p class="banner banner-error" role="alert">{{ 'That is not a join link. Copy the whole link from the message you were sent.' | t }}</p> }
            <div class="actions">
              <button type="button" class="btn" (click)="signOut()">{{ 'Sign out' | t }}</button>
              <button type="submit" class="btn btn-primary" [disabled]="!link().trim()">{{ 'Open the link' | t }}</button>
            </div>
          </form>
        }
      </section>
    </main>
  `,
  styles: `
    .wrap { display: grid; min-height: 100vh; place-items: center; padding: 24px 16px; }
    .card { display: flex; flex-direction: column; gap: 14px; width: min(520px, 100%); padding: 28px; }
    h1 { font-size: 28px; }
    .muted, .banner { margin: 0; }
    form { display: flex; flex-direction: column; gap: 12px; }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
  `,
})
export class ClosedPage implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly access = computed(() => this.auth.account()?.access ?? 'ok');
  protected readonly orgName = computed(() => this.auth.account()?.organization?.name ?? '');
  protected readonly endsAt = computed(() => this.auth.account()?.trial?.ends_at ?? null);
  protected readonly username = computed(() => this.auth.user()?.username ?? '');
  protected readonly link = signal('');
  protected readonly invalid = signal(false);

  ngOnInit(): void {
    // Someone who opened a join link before signing in goes back to it.
    const invite = pendingInvite();
    if (invite && this.access() === 'invite_only') {
      rememberInvite(null);
      void this.router.navigate(['/join', invite]);
    }
  }

  protected open(): void {
    const token = inviteToken(this.link());
    if (!token) {
      this.invalid.set(true);
      return;
    }
    void this.router.navigate(['/join', token]);
  }

  protected signOut(): void {
    this.auth.logout().subscribe({ complete: () => void this.router.navigate(['/login']) });
  }
}
