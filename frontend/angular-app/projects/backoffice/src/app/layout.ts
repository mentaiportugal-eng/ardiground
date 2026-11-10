import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../../../src/app/core/auth';
import { LanguagePicker, TranslatePipe } from '../../../../src/app/core/i18n';
import { Icon, IconName } from '../../../../src/app/shared/icon';
import { Brand } from './brand';

const TABS: { path: string; label: string; icon: IconName; exact: boolean }[] = [
  { path: '/', label: 'Overview', icon: 'overview', exact: true },
  { path: '/users', label: 'Users', icon: 'people', exact: false },
  { path: '/organizations', label: 'Organizations', icon: 'building', exact: false },
  { path: '/plans', label: 'Plans', icon: 'template', exact: false },
  { path: '/projects', label: 'Projects', icon: 'folder', exact: false },
  { path: '/activity', label: 'Activity', icon: 'history', exact: false },
];

/** The signed-in backoffice: header, section tabs and the current section. */
@Component({
  selector: 'bo-layout',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon, TranslatePipe, LanguagePicker, Brand],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="top">
      <bo-brand />
      <div class="who">
        <app-language-picker />
        @if (auth.user(); as user) {
          @if (user.avatar_url) {
            <img [src]="user.avatar_url" alt="" width="28" height="28" />
          }
          <span class="mono small handle">{{ user.username | t }}</span>
        }
        <button type="button" class="icon-btn" data-testid="sign-out" [attr.aria-label]="'Sign out' | t" [title]="'Sign out' | t" (click)="signOut()">
          <app-icon name="logout" />
        </button>
      </div>
    </header>
    <div class="page">
      <nav class="tabs" [attr.aria-label]="'Backoffice' | t">
        @for (tab of tabs; track tab.path) {
          <a [routerLink]="tab.path" routerLinkActive="on" [routerLinkActiveOptions]="{ exact: tab.exact }" ariaCurrentWhenActive="page">
            <app-icon [name]="tab.icon" [size]="16" /> {{ tab.label | t }}
          </a>
        }
      </nav>
      <router-outlet />
    </div>
  `,
  styles: `
    :host { display: block; min-height: 100vh; }
    .top {
      position: sticky; top: 0; z-index: 20; display: flex; align-items: center; justify-content: space-between; gap: 16px;
      padding: 10px 24px; background: var(--bg-2); border-bottom: 1.5px solid var(--border);
    }
    .who { display: flex; align-items: center; gap: 10px; }
    .who img { border-radius: 50%; }
    .handle { color: var(--text-2); }
    .page { padding-top: 18px; }
    .tabs { display: flex; gap: 2px; margin-bottom: 22px; overflow-x: auto; background: var(--squiggle) left bottom repeat-x; }
    .tabs a {
      display: flex; align-items: center; gap: 7px; padding: 8px 12px 10px; color: var(--text-2); font-size: 13.5px;
      white-space: nowrap; transition: color var(--fast) var(--ease);
    }
    .tabs a:hover { color: var(--text); text-decoration: none; }
    .tabs a.on, .tabs a.on:hover { color: var(--tangerine); font-weight: 650; }
    @media (max-width: 720px) {
      .top { padding: 8px 16px; }
      .handle, .who img, .who app-language-picker { display: none; }
    }
  `,
})
export class Layout {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly tabs = TABS;

  protected signOut(): void {
    this.auth.logout().subscribe({ complete: () => void this.router.navigate(['/login']) });
  }
}
