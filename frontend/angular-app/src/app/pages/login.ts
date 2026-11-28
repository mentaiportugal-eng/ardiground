import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth';
import { desktopBridge } from '../core/desktop';
import { LanguagePicker, TranslatePipe } from '../core/i18n';

/** How often to check again while the API can't be reached, such as while it starts. */
const RETRY_MS = 4000;

const ERRORS: Record<string, string> = {
  access_denied: 'GitHub authorization was declined, so you were not signed in.',
  invalid_state: 'That sign-in attempt expired or could not be verified. Please try again.',
  github_error: 'GitHub could not complete the sign-in. Please try again.',
  github_not_configured: 'GitHub sign-in is not configured on this server yet.',
  session_expired: 'Your session expired. Please sign in again.',
  account_disabled: 'This account has been disabled. Contact an Ardiground admin if you think this is a mistake.',
};

/** The four steps of the sketch and the hand-drawn arrows between them. */
const ARROWS = [
  { shaft: 'M178 104c44-22 86-20 127 2', head: 'M292 90l14 16-20 7' },
  { shaft: 'M394 232c6 30-14 44-50 56', head: 'M364 272l-22 17 25 11' },
  { shaft: 'M216 410c8 26 30 44 62 50', head: 'M262 443l18 18-23 11' },
];
const STEP_MS = 1600;
// Idea, then each arrow and the step it reaches, then a pause on the case before starting over.
const STEPS = 5;

@Component({
  selector: 'app-login',
  imports: [TranslatePipe, LanguagePicker],
  template: `
    <div class="wrap">
      <section class="pitch" aria-hidden="true">
        <svg viewBox="0 0 560 520" fill="none" class="sketch" [class.still]="still">
          <g stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
            <g class="node" [class.on]="lit() === 0">
              <path stroke="currentColor" d="M92 150c0-15-20-23-20-48a39 39 0 0 1 39-39c23 0 39 17 39 39 1 25-19 33-20 48" />
              <path stroke="currentColor" d="M93 150h37M96 166c11 3 22 3 33 0" />
              <text x="111" y="208" text-anchor="middle" class="caption">{{ 'your idea' | t }}</text>
            </g>
            <g class="node" [class.on]="lit() === 1">
              <path stroke="currentColor" d="M340 66l106 -2 3 94-108 3-1-95Z" />
              <path stroke="currentColor" d="M366 66V44M394 66V42M422 65V43M366 160v22M394 160v23M422 160v22M340 90h-22M340 136h-23M449 90h22M449 136h23" />
              <circle cx="394" cy="112" r="14" style="fill: var(--accent)" stroke="none" />
              <text x="394" y="222" text-anchor="middle" class="caption" transform="rotate(-3 394 222)">{{ 'the right parts' | t }}</text>
            </g>
            <g class="node" [class.on]="lit() === 2">
              <path stroke="currentColor" d="M120 276l190-3 3 112-192 4-1-113Z" />
              <path stroke="currentColor" d="M150 312l28 22-28 22M198 358h54" />
              <text x="216" y="260" text-anchor="middle" class="caption">{{ 'working code' | t }}</text>
            </g>
            <g class="node" [class.on]="lit() === 3">
              <path stroke="currentColor" d="M352 424l86-34 74 34-84 38-76-38ZM352 424l1 40 75 40 1-42M429 504l83-38-1-42" />
              <text x="432" y="374" text-anchor="middle" class="caption" transform="rotate(2 432 374)">{{ 'a case for it' | t }}</text>
            </g>
            @for (arrow of arrows; track $index) {
              <g class="arrow" [class.drawn]="drawn($index)" [class.past]="lit() > $index + 1">
                <path pathLength="1" [attr.d]="arrow.shaft" />
                <path pathLength="1" class="head" [attr.d]="arrow.head" />
              </g>
            }
          </g>
        </svg>
      </section>
      <section class="card">
        <div class="lang"><app-language-picker /></div>
        @if (version(); as v) { <p class="version faint" data-testid="app-version">{{ 'Ardiground {version}' | t: { version: v } }}</p> }
        <h1><span class="scribble">{{ 'Sign in to Ardiground' | t }}</span></h1>
        <p class="muted">
          {{ 'From idea to code, circuit, simulation and physical prototype in one workspace.' | t }}
        </p>
        @if (message(); as text) {
          <p class="banner banner-error" role="alert">{{ text | t }}</p>
        }
        @if (auth.apiUnavailable()) {
          <p class="banner banner-error" role="alert">{{ 'The Ardiground API is not reachable.' | t }}</p>
        }
        <a class="btn btn-primary go" href="/api/v1/auth/github/login">{{ 'Continue with GitHub' | t }}</a>
        <p class="faint small">
          {{ 'Ardiground asks only for your public GitHub profile. Your access token stays on the server and is never sent to the browser.' | t }}
        </p>
      </section>
    </div>
  `,
  styles: `
    /* In the desktop app, its version, across from the language picker. */
    .version { position: absolute; left: 48px; bottom: 26px; margin: 0; font-size: 12.5px; }
    /* Out of the way of signing in: the bottom-right corner of the panel. */
    .lang { position: absolute; right: 24px; bottom: 20px; display: flex; justify-content: flex-end; }
    .wrap { display: grid; grid-template-columns: 1fr minmax(360px, 460px); min-height: 100vh; }
    .pitch {
      display: grid; place-items: center; padding: 32px; border-right: 1px solid var(--border); color: var(--text);
      background: radial-gradient(circle, color-mix(in srgb, var(--text) 9%, transparent) 1px, transparent 1.2px) 0 0 / 18px 18px,
        linear-gradient(140deg, var(--surface) 45%, color-mix(in srgb, var(--accent) 8%, var(--surface)));
    }
    .sketch { width: min(560px, 100%); overflow: visible; }
    .caption { fill: currentColor; stroke: none; font: 600 17px var(--sans); letter-spacing: -0.01em; }
    .node { color: var(--text); transition: color 450ms ease, filter 450ms ease; }
    .node.on { color: var(--accent); filter: drop-shadow(0 0 7px color-mix(in srgb, var(--accent) 55%, transparent)); }
    .arrow path { stroke: var(--accent); stroke-dasharray: 1; stroke-dashoffset: 1; transition: stroke-dashoffset 750ms cubic-bezier(.45, .05, .35, 1), opacity 400ms ease; }
    .arrow .head { transition-duration: 220ms; }
    .arrow.drawn path { stroke-dashoffset: 0; }
    .arrow.drawn .head { transition-delay: 700ms; }
    .arrow.past { opacity: .35; }
    .still .arrow path { stroke-dashoffset: 0; transition: none; }
    .still .node { transition: none; }
    .card { position: relative; display: flex; flex-direction: column; justify-content: center; gap: 16px; padding: 48px; background: var(--bg); }
    .go { align-self: stretch; min-height: 40px; }
    .small { font-size: 12px; }
    @media (max-width: 860px) {
      .wrap { display: block; }
      .pitch { display: none; }
      .card { min-height: 100vh; padding: 32px 16px; }
      .lang { right: 16px; bottom: 16px; }
      .version { left: 16px; bottom: 22px; }
    }
  `,
})
export class LoginPage {
  protected readonly auth = inject(AuthService);
  /** The desktop app's version; empty in a browser. */
  protected readonly version = signal<string | null>(null);
  protected readonly arrows = ARROWS;
  /** People who ask for less motion see the whole flow at once. */
  protected readonly still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly step = signal(0);
  /** The one step that is lit, or -1 when nothing is. */
  protected readonly lit = computed(() => (this.still ? -1 : Math.min(this.step(), ARROWS.length)));

  private readonly router = inject(Router);

  constructor() {
    void desktopBridge()?.info?.().then((info) => this.version.set(info.version));
    const destroyed = inject(DestroyRef);
    // If the API couldn't be reached when this page opened, keep checking: the banner goes away
    // by itself once it answers, and someone already signed in goes straight on.
    const retry = setInterval(() => {
      if (!this.auth.apiUnavailable()) return;
      this.auth.load().subscribe((status) => {
        if (status?.authenticated) void this.router.navigateByUrl('/dashboard');
      });
    }, RETRY_MS);
    destroyed.onDestroy(() => clearInterval(retry));
    if (this.still) return;
    const timer = setInterval(() => this.step.update((s) => (s + 1) % STEPS), STEP_MS);
    destroyed.onDestroy(() => clearInterval(timer));
  }

  protected drawn(index: number): boolean {
    return this.still || this.step() > index;
  }

  /** Bound from the ?error= query parameter. */
  readonly error = input<string>();
  protected readonly message = computed(() => {
    const code = this.error();
    return code ? (ERRORS[code] ?? 'Sign-in failed. Please try again.') : null;
  });
}
