import { pendingInvite, rememberInvite } from '../pages/join';
import { ChangeDetectionStrategy, Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Subscription } from 'rxjs';
import { AiUsageService } from '../core/ai-usage';
import { AiMeter } from '../shared/ai-meter';
import { AuthService } from '../core/auth';
import { DesktopFiles } from '../core/desktop';
import { DesktopMenu } from '../core/desktop-menu';
import { DesktopOffline } from '../core/desktop-offline';
import { LayoutState } from '../core/layout-state';
import { Icon, IconName } from '../shared/icon';
import { LocalDatePipe, TranslatePipe } from '../core/i18n';

const TRIAL_BANNER_KEY = 'ardiground.trialBannerHidden';

function readFlag(key: string): boolean {
  try {
    return sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

const NAV: { path: string; label: string; icon: IconName }[] = [
  { path: '/dashboard', label: 'Home', icon: 'home' },
  { path: '/create', label: 'AI Project Creator', icon: 'bulb' },
  { path: '/projects', label: 'My Projects', icon: 'folder' },
  { path: '/hardware', label: 'Hardware Library', icon: 'chip' },
  { path: '/templates', label: 'Examples', icon: 'template' },
  { path: '/community', label: 'Community', icon: 'people' },
  { path: '/settings', label: 'Settings', icon: 'gear' },
];

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon, TranslatePipe, LocalDatePipe, AiMeter],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.collapsed]': 'layout.railCollapsed()', '[class.focus]': 'layout.focus()' },
  template: `
    <aside class="rail" [class.open]="menuOpen()">
      <div class="top">
        <a class="brand" routerLink="/dashboard" [attr.aria-label]="'Ardiground home' | t">
          <svg width="30" height="30" viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path d="M8.2 8.4 23.6 8l.3 15.7-15.8.2-.1-15.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
            <path d="M12 8V3.4M16.2 8V3M20.4 8V3.5M12 24v4.7M16.2 24v5M20.4 24v4.6M8 12H3.3M8 16.2H3M8 20.3H3.5M24 12h4.8M24 16.2h5M24 20.3h4.6"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            <path d="M16 11.2c3-.1 5 2 4.9 4.8s-2.1 4.9-5 4.8-4.8-2-4.8-4.8 2-4.7 4.9-4.8Z" fill="var(--tangerine)" />
          </svg>
          <span class="word">{{ 'Ardiground' | t }}</span>
        </a>
        <button type="button" class="icon-btn toggle" data-testid="toggle-rail" [attr.aria-label]="layout.railCollapsed() ? ('Expand menu' | t) : ('Collapse menu' | t)"
          [attr.title]="layout.railCollapsed() ? ('Expand menu' | t) : ('Collapse menu' | t)" [attr.aria-expanded]="!layout.railCollapsed()" (click)="layout.toggleRail()">
          <app-icon name="sidebar" />
        </button>
        <button type="button" class="icon-btn menu" [attr.aria-label]="'Menu' | t" [attr.aria-expanded]="menuOpen()"
          (click)="menuOpen.set(!menuOpen())">
          <app-icon name="menu" />
        </button>
      </div>
      <nav [attr.aria-label]="'Main' | t">
        @for (item of nav; track item.path) {
          <a [routerLink]="item.path" routerLinkActive="on" [attr.title]="(item.label) | t" (click)="menuOpen.set(false)">
            <app-icon [name]="item.icon" />
            <span class="text">{{ item.label | t }}</span>
          </a>
        }
        @if (auth.account()?.organization; as org) {
          <a routerLink="/organization" routerLinkActive="on" data-testid="nav-organization" [attr.title]="org.name" (click)="menuOpen.set(false)">
            <app-icon name="building" />
            <span class="text">{{ 'Organization' | t }}</span>
          </a>
        }
      </nav>
      <app-ai-meter class="ai-meter" [compact]="true" />
      <div class="who">
        @if (auth.user(); as user) {
          @if (user.avatar_url) {
            <img [src]="user.avatar_url" alt="" width="30" height="30" />
          } @else {
            <span class="initial" aria-hidden="true">{{ user.username[0].toUpperCase() | t }}</span>
          }
          <div class="id">
            <span class="handle">{{ user.display_name ?? user.username | t }}</span>
            <span class="account mono">{{ user.username | t }}</span>
          </div>
          <button type="button" class="icon-btn" [attr.aria-label]="'Sign out' | t" [title]="'Sign out' | t" (click)="signOut()">
            <app-icon name="logout" />
          </button>
        }
      </div>
    </aside>
    <main>
      @if (offline.offline()) {
        <p class="banner banner-warn desktop-error" role="status" data-testid="offline-banner">
          <span>
            {{ "You're offline. Projects you've opened before still work here: your changes are saved on this computer and sync when you're back online. AI, sharing and new projects need internet." | t }}
            @if (offline.state()?.pending; as pending) { <strong>{{ '{count} project(s) waiting to sync.' | t: { count: pending } }}</strong> }
          </span>
        </p>
      }
      @if (offline.note(); as note) {
        <p class="banner banner-info desktop-error" role="status" data-testid="offline-note">
          {{ note.text | t: note.params ?? {} }}
          <button type="button" class="icon-btn" [attr.aria-label]="'Close' | t" (click)="offline.note.set(null)">×</button>
        </p>
      }
      @if (desktop.error(); as message) {
        <p class="banner banner-error desktop-error" role="alert" data-testid="desktop-open-error">
          {{ message | t }}
          <button type="button" class="icon-btn" [attr.aria-label]="'Close' | t" (click)="desktop.error.set(null)">×</button>
        </p>
      }
      @if (trial(); as tr) {
        <p class="banner banner-info desktop-error" role="status" data-testid="trial-banner">
          <span>
            {{ 'Evaluation for {name} until {date}.' | t: { name: auth.account()?.organization?.name ?? '', date: (tr.ends_at | localDate) } }}
            @if (!tr.downloads) { {{ 'You can design, check and preview everything here; downloads are not part of the evaluation.' | t }} }
          </span>
          <button type="button" class="icon-btn" [attr.aria-label]="'Close' | t" (click)="hideTrial()">×</button>
        </p>
      }
      <router-outlet />
    </main>
  `,
  styles: `
    .desktop-error { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 12px 16px 0; }
    :host {
      display: grid; grid-template-columns: 220px minmax(0, 1fr); min-height: 100vh;
      /* The menu slides between wide and narrow; its labels fade (below). */
      transition: grid-template-columns 240ms var(--ease);
    }
    .rail {
      position: sticky; top: 0; z-index: 30; display: flex; flex-direction: column; height: 100vh;
      padding: 14px 10px 10px; background: var(--bg-2); overflow-x: hidden;
      border-right: 1.5px solid var(--border);
      transition: padding 240ms var(--ease);
    }
    /* Labels fade out before they are removed, and fade in once the menu has room again. */
    .word, .text, .id, .ai-meter {
      white-space: nowrap;
      transition: opacity 160ms var(--ease) 90ms, display 160ms allow-discrete;
      @starting-style { opacity: 0; }
    }
    .top { display: flex; align-items: center; justify-content: space-between; }
    .brand {
      display: flex; align-items: center; gap: 9px; padding: 2px 6px 14px; color: var(--vanilla);
    }
    .brand:hover { text-decoration: none; }
    .word { font: 700 23px/1 var(--hand); }
    .menu { display: none; }
    nav { display: flex; flex-direction: column; gap: 2px; }
    nav a {
      display: flex; align-items: center; gap: 11px; padding: 8px 10px; border-radius: var(--radius);
      color: var(--text-2); font-size: 13.5px;
      transition: background-color var(--fast) var(--ease), color var(--fast) var(--ease), transform var(--fast) var(--ease), padding 240ms var(--ease);
    }
    nav a:hover { background: var(--surface); color: var(--text); text-decoration: none; transform: translateX(2px); }
    nav a.on { background: var(--tangerine); color: var(--ink); font-weight: 650; }
    nav a.on:hover { background: var(--tangerine); color: var(--ink); }
    .ai-meter { display: block; margin: auto 0 6px; }
    .ai-meter + .who { margin-top: 0; }
    .who {
      display: flex; align-items: center; gap: 9px; margin-top: auto; padding: 12px 4px 2px;
      background: var(--squiggle) left top repeat-x;
    }
    .who img, .initial { flex: none; width: 30px; height: 30px; border-radius: 50%; }
    .initial {
      display: grid; place-items: center; background: var(--sunflower); color: var(--ink); font: 700 15px var(--hand);
    }
    .id { display: flex; flex: 1; flex-direction: column; min-width: 0; line-height: 1.25; }
    .handle, .account { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .handle { font-size: 13px; font-weight: 600; }
    .account { color: var(--text-3); font-size: 11px; }
    main { min-width: 0; }
    :host(.focus) { display: block; }
    :host(.focus) .rail { display: none; }

    @media (min-width: 1121px) {
      :host(.collapsed) { grid-template-columns: 60px minmax(0, 1fr); }
      :host(.collapsed) .rail { padding-inline: 8px; align-items: center; }
      :host(.collapsed) .top { flex-direction: column; gap: 4px; padding-bottom: 8px; }
      :host(.collapsed) .word, :host(.collapsed) .text, :host(.collapsed) .id, :host(.collapsed) .ai-meter {
        display: none; opacity: 0; transition-delay: 0s;
      }
      :host(.collapsed) .ai-meter + .who { margin-top: auto; }
      :host(.collapsed) .brand { padding: 2px 0; }
      :host(.collapsed) nav a { padding: 9px; }
      :host(.collapsed) nav a:hover { transform: none; }
      :host(.collapsed) .who { flex-direction: column; }
    }

    /* Tablet and small laptop: labels fold away and the rail keeps every destination. */
    @media (max-width: 1120px) {
      :host { grid-template-columns: 60px minmax(0, 1fr); }
      .rail { padding-inline: 8px; align-items: center; }
      .word, .text, .id, .ai-meter { display: none; }
      .ai-meter + .who { margin-top: auto; }
      .brand { padding-inline: 0; }
      nav a { padding: 9px; }
      nav a:hover { transform: none; }
      .who { flex-direction: column; }
      .toggle { display: none; }
    }
    @media (max-width: 720px) {
      :host { display: block; }
      .rail { position: static; align-items: stretch; height: auto; padding: 8px 12px; border-right: 0; border-bottom: 1.5px solid var(--border); }
      .brand { padding: 2px 0; }
      .word { display: inline; }
      .menu { display: inline-grid; }
      nav, .who { display: none; }
      .open nav, .open .who { display: flex; }
      .open .ai-meter { display: block; margin-top: 8px; }
      .open .text, .open .id { display: inline-flex; }
      .open nav { margin-top: 6px; }
      .open .who { flex-direction: row; margin-top: 8px; }
    }
    @media (prefers-reduced-motion: reduce) {
      :host, .rail, nav a, .word, .text, .id, .ai-meter { transition: none; }
    }
  `,
})
export class Shell implements OnInit, OnDestroy {
  protected readonly auth = inject(AuthService);
  /** In the desktop app, project files opened from Explorer arrive here once someone is signed in. */
  protected readonly desktop = inject(DesktopFiles);
  private readonly aiUsage = inject(AiUsageService);
  /** In the desktop app, its menu's commands (New project, Settings, Sign out…) arrive here. */
  private readonly desktopMenu = inject(DesktopMenu);
  /** In the desktop app, whether it's working offline. */
  protected readonly offline = inject(DesktopOffline);
  private navigations?: Subscription;

  ngOnInit(): void {
    void this.desktop.start();
    this.desktopMenu.start();
    this.offline.start();
    this.aiUsage.refresh(true);
    this.navigations = this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) this.aiUsage.refresh();
    });
    // Someone who opened an invite link while signed out comes back to it after signing in.
    const invite = pendingInvite();
    if (invite) {
      rememberInvite(null);
      void this.router.navigate(['/join', invite]);
    }
  }

  ngOnDestroy(): void {
    this.desktop.pause();
    this.desktopMenu.stopListening();
    this.navigations?.unsubscribe();
  }

  protected readonly layout = inject(LayoutState);
  private readonly router = inject(Router);
  protected readonly nav = NAV;
  protected readonly menuOpen = signal(false);
  private readonly trialHidden = signal(readFlag(TRIAL_BANNER_KEY));
  /** A running evaluation, until the person closes the banner for this session. */
  protected readonly trial = computed(() => {
    const trial = this.auth.account()?.trial;
    return trial && !trial.ended && !this.trialHidden() ? trial : null;
  });

  protected hideTrial(): void {
    this.trialHidden.set(true);
    try {
      sessionStorage.setItem(TRIAL_BANNER_KEY, '1');
    } catch {
      // Storage can be blocked: it stays hidden until the page reloads.
    }
  }

  protected signOut(): void {
    this.auth.logout().subscribe(() => void this.router.navigate(['/login']));
  }
}
