import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, signal } from '@angular/core';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, Router } from '@angular/router';
import { TranslatePipe } from '../core/i18n';

/**
 * Loading states, shared by the web app, the desktop app and the backoffice.
 * The shimmer itself is the global `.skeleton` class in styles.scss.
 */

/** A small spinning sketch circle, for buttons and inline waits. `label` is read out, not shown. */
@Component({
  selector: 'app-spinner',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3.2a8.8 8.8 0 1 1-8.6 7" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" />
    </svg>
    @if (label()) { <span class="visually-hidden">{{ label() | t }}</span> }
  `,
  host: { role: 'status', class: 'spinner' },
  styles: `
    :host { display: inline-flex; flex: none; vertical-align: -0.15em; }
    svg { animation: spin 0.8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { svg { animation-duration: 2.4s; } }
  `,
})
export class Spinner {
  readonly size = input(16);
  readonly label = input('');
}

/**
 * While `active`, the mouse pointer carries the sketch spinner on a small tag, so a long wait
 * (compiling) shows wherever the person is looking. The pointer itself turns to `progress`, which
 * still lets them click. Nothing shows on touch screens, where there is no pointer to follow.
 */
@Component({
  selector: 'app-busy-cursor',
  imports: [Spinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="tag"><app-spinner [size]="14" /></span>`,
  host: { 'aria-hidden': 'true', '[class.on]': 'active() && seen()' },
  styles: `
    :host {
      position: fixed; left: 0; top: 0; z-index: 2000; pointer-events: none;
      opacity: 0; transition: opacity var(--fast) var(--ease);
    }
    :host(.on) { opacity: 1; }
    .tag {
      display: inline-flex; padding: 4px; color: var(--accent);
      background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--radius);
      box-shadow: 0 4px 12px rgb(0 0 0 / 28%);
    }
    @media (hover: none) { :host { display: none; } }
  `,
})
export class BusyCursor {
  readonly active = input(false);
  /** Whether the pointer has been over the window since the page opened. */
  protected readonly seen = signal(false);

  constructor() {
    const host = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    const root = document.documentElement;
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      host.style.transform = `translate(${event.clientX + 14}px, ${event.clientY + 16}px)`;
      this.seen.set(true);
    };
    const leave = () => this.seen.set(false);
    window.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerleave', leave);
    effect(() => root.classList.toggle('busy-cursor', this.active()));
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('pointermove', move);
      document.removeEventListener('pointerleave', leave);
      root.classList.remove('busy-cursor');
    });
  }
}

/** Lines of placeholder text. The last line is shorter, like the end of a paragraph. */
@Component({
  selector: 'app-skeleton-lines',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (width of widths(); track $index) {
      <span class="skeleton line" [style.width]="width"></span>
    }
  `,
  host: { 'aria-hidden': 'true' },
  styles: `
    :host { display: flex; flex-direction: column; gap: 8px; }
    .line { display: block; height: 12px; }
  `,
})
export class SkeletonLines {
  readonly lines = input(3);
  protected readonly widths = computed(() =>
    Array.from({ length: this.lines() }, (_, i) => (i === this.lines() - 1 && i > 0 ? '58%' : `${92 - (i % 3) * 7}%`)),
  );
}

/**
 * Placeholder cards for a grid while it loads: a picture area on top (optional) and a few lines.
 * Put it where the real grid goes, with the same grid class, so nothing jumps when data arrives.
 */
@Component({
  selector: 'app-skeleton-cards',
  imports: [SkeletonLines, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="visually-hidden" role="status">{{ 'Loading…' | t }}</span>
    @for (_ of items(); track $index) {
      <div class="panel card" aria-hidden="true">
        @if (thumb()) { <span class="skeleton thumb" [style.height.px]="thumb()"></span> }
        <div class="body">
          <span class="skeleton title"></span>
          <app-skeleton-lines [lines]="lines()" />
        </div>
      </div>
    }
  `,
  host: { 'aria-busy': 'true' },
  styles: `
    :host { display: contents; }
    .card { display: flex; flex-direction: column; overflow: hidden; }
    .thumb { display: block; border-radius: 0; }
    .body { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px 16px; }
    .title { display: block; width: 55%; height: 16px; }
  `,
})
export class SkeletonCards {
  readonly count = input(6);
  readonly lines = input(2);
  /** Height of the picture area in pixels; 0 for none. */
  readonly thumb = input(0);
  protected readonly items = computed(() => Array.from({ length: this.count() }));
}

/** Placeholder file tiles (icon, name, date), for the project grids. */
@Component({
  selector: 'app-skeleton-files',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="visually-hidden" role="status">{{ 'Loading…' | t }}</span>
    @for (_ of items(); track $index) {
      <div class="tile" aria-hidden="true">
        <span class="skeleton icon"></span>
        <span class="skeleton name"></span>
        <span class="skeleton date"></span>
      </div>
    }
  `,
  host: { 'aria-busy': 'true' },
  styles: `
    :host { display: contents; }
    .tile { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 14px 10px 12px; }
    .icon { display: block; width: 68px; height: 80px; margin-bottom: 2px; border-radius: 8px; }
    .name { display: block; width: 70%; height: 13px; }
    .date { display: block; width: 45%; height: 10px; }
  `,
})
export class SkeletonFiles {
  readonly count = input(8);
  protected readonly items = computed(() => Array.from({ length: this.count() }));
}

/** Placeholder table rows, for lists such as the backoffice's users and projects. */
@Component({
  selector: 'app-skeleton-rows',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="visually-hidden" role="status">{{ 'Loading…' | t }}</span>
    @for (_ of items(); track $index) {
      <div class="row" aria-hidden="true">
        @if (avatar()) { <span class="skeleton avatar"></span> }
        <span class="cells">
          <span class="skeleton main"></span>
          <span class="skeleton sub"></span>
        </span>
        <span class="skeleton side"></span>
      </div>
    }
  `,
  host: { 'aria-busy': 'true' },
  styles: `
    :host { display: block; }
    .row { display: flex; align-items: center; gap: 12px; padding: 12px 14px; }
    .row + .row { border-top: 1px dashed var(--border); }
    .avatar { flex: none; width: 30px; height: 30px; border-radius: 50%; }
    .cells { display: flex; flex: 1; flex-direction: column; gap: 6px; }
    .main { display: block; width: min(260px, 60%); height: 13px; }
    .sub { display: block; width: min(180px, 40%); height: 10px; }
    .side { flex: none; width: 90px; height: 13px; }
  `,
})
export class SkeletonRows {
  readonly count = input(6);
  readonly avatar = input(false);
  protected readonly items = computed(() => Array.from({ length: this.count() }));
}

/**
 * A thin Tangerine bar along the top of the window while the app moves to another page and
 * loads its code. It appears only if the move takes longer than a moment.
 */
@Component({
  selector: 'app-route-progress',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (visible()) { <div class="bar" role="progressbar" aria-label="Loading page"></div> }`,
  styles: `
    :host { position: fixed; inset: 0 0 auto; z-index: 1000; height: 3px; pointer-events: none; }
    .bar {
      height: 100%; background: linear-gradient(90deg, transparent, var(--tangerine) 30%, var(--sunflower) 70%, transparent);
      background-size: 200% 100%; animation: travel 1.1s ease-in-out infinite;
    }
    @keyframes travel { from { background-position: 100% 0; } to { background-position: -100% 0; } }
    @media (prefers-reduced-motion: reduce) { .bar { animation: none; background: var(--tangerine); } }
  `,
})
export class RouteProgress {
  protected readonly visible = signal(false);

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const subscription = inject(Router).events.subscribe((event) => {
      if (event instanceof NavigationStart) {
        clearTimeout(timer);
        timer = setTimeout(() => this.visible.set(true), 150);
      } else if (event instanceof NavigationEnd || event instanceof NavigationCancel || event instanceof NavigationError) {
        clearTimeout(timer);
        this.visible.set(false);
      }
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(timer);
      subscription.unsubscribe();
    });
  }
}
