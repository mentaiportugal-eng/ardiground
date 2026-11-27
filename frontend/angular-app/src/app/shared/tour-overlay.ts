import { ChangeDetectionStrategy, Component, computed, effect, HostListener, inject, OnDestroy, signal } from '@angular/core';
import { TranslatePipe } from '../core/i18n';
import { TourService } from '../core/tour';
import { Icon } from './icon';

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const GAP = 12;
const CARD_W = 320;
const PAD = 6;

/**
 * The tour on screen: everything dimmed except the element of the current step, with a card
 * beside it. Follows the element while the page lays out or scrolls; a step whose element
 * isn't on the page is passed over.
 */
@Component({
  selector: 'app-tour-overlay',
  imports: [TranslatePipe, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (tours.active(); as a) {
      <div class="catch" (click)="$event.stopPropagation()"></div>
      @if (box(); as b) {
        <div class="spot" [style.top.px]="b.top - pad" [style.left.px]="b.left - pad" [style.width.px]="b.width + pad * 2" [style.height.px]="b.height + pad * 2"></div>
      }
      <div class="card" role="dialog" aria-modal="true" [attr.aria-label]="step()?.title | t" data-testid="tour-card"
        [style.top.px]="cardPos().top" [style.left.px]="cardPos().left">
        <span class="eyebrow">{{ '{n} of {total}' | t: { n: a.index + 1, total: a.tour.steps.length } }}</span>
        <h3>{{ step()?.title | t }}</h3>
        <p>{{ step()?.text | t }}</p>
        <div class="dots" aria-hidden="true">
          @for (s of a.tour.steps; track $index) { <span [class.on]="$index === a.index"></span> }
        </div>
        <div class="actions">
          <button type="button" class="btn ghost" data-testid="tour-skip" (click)="tours.end()">{{ 'Skip' | t }}</button>
          <span class="grow"></span>
          @if (a.index > 0) { <button type="button" class="btn" data-testid="tour-back" (click)="tours.back()">{{ 'Back' | t }}</button> }
          <button type="button" class="btn btn-primary" data-testid="tour-next" (click)="tours.next()">
            {{ (a.index + 1 === a.tour.steps.length ? 'Done' : 'Next') | t }}
          </button>
        </div>
      </div>
    } @else if (tours.offer(); as offer) {
      <aside class="offer" role="dialog" [attr.aria-label]="'Take a quick tour' | t" data-testid="tour-offer">
        <span class="offer-icon"><app-icon name="academy" [size]="18" /></span>
        <div class="offer-text">
          <strong>{{ 'New here?' | t }}</strong>
          <span>{{ 'A quick tour shows where everything is on this page.' | t }}</span>
          <div class="offer-actions">
            <button type="button" class="btn" data-testid="tour-decline" (click)="tours.decline()">{{ 'Not now' | t }}</button>
            <button type="button" class="btn btn-primary" data-testid="tour-accept" (click)="tours.start(offer)">{{ 'Take the tour' | t }}</button>
          </div>
        </div>
        <button type="button" class="icon-btn close" [attr.aria-label]="'Close' | t" (click)="tours.decline()"><app-icon name="x" [size]="14" /></button>
      </aside>
    }
  `,
  styles: `
    .catch { position: fixed; inset: 0; z-index: 1000; }
    .spot {
      position: fixed; z-index: 1001; border-radius: 10px; pointer-events: none;
      box-shadow: 0 0 0 9999px rgb(20 18 14 / 55%), 0 0 0 2px var(--accent);
      transition: top 220ms var(--ease), left 220ms var(--ease), width 220ms var(--ease), height 220ms var(--ease);
    }
    .card {
      position: fixed; z-index: 1002; width: 320px; max-width: calc(100vw - 24px); padding: 16px;
      border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-lg);
      transition: top 220ms var(--ease), left 220ms var(--ease);
    }
    h3 { margin: 6px 0 4px; font-size: 15px; font-weight: 650; }
    p { color: var(--text-2); font-size: 13px; line-height: 1.5; }
    .dots { display: flex; gap: 5px; margin: 12px 0; }
    .dots span { width: 6px; height: 6px; border-radius: 3px; background: var(--border-strong); transition: width 160ms var(--ease); }
    .dots .on { width: 18px; background: var(--accent); }
    .actions { display: flex; align-items: center; gap: 6px; }
    .grow { flex: 1; }
    .ghost { border-color: transparent; background: none; box-shadow: none; color: var(--text-3); }
    .offer {
      position: fixed; right: 20px; bottom: 20px; z-index: 900; display: flex; gap: 12px; width: 340px; max-width: calc(100vw - 32px);
      padding: 14px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-lg);
      animation: fade-up var(--medium) var(--ease);
    }
    .offer-icon { display: grid; flex: none; width: 34px; height: 34px; place-items: center; border-radius: var(--radius); background: var(--accent-dim); color: var(--accent-text); }
    .offer-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: 13px; }
    .offer-text span { color: var(--text-2); }
    .offer-actions { display: flex; gap: 6px; margin-top: 10px; }
    .close { flex: none; width: 26px; height: 26px; }
  `,
})
export class TourOverlay implements OnDestroy {
  protected readonly tours = inject(TourService);
  protected readonly pad = PAD;
  protected readonly box = signal<Box | null>(null);
  private frame = 0;

  protected readonly step = computed(() => {
    const a = this.tours.active();
    return a ? a.tour.steps[a.index] : null;
  });

  /** Below the element when there is room, otherwise above, else beside; always on screen. */
  protected readonly cardPos = computed(() => {
    const b = this.box();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardH = 210;
    if (!b) return { top: vh / 2 - cardH / 2, left: vw / 2 - CARD_W / 2 };
    let top: number;
    let left = b.left + b.width / 2 - CARD_W / 2;
    if (b.top + b.height + GAP + cardH < vh) top = b.top + b.height + GAP + PAD;
    else if (b.top - GAP - cardH > 0) top = b.top - GAP - cardH - PAD;
    else {
      // A tall element: put the card at its side.
      top = Math.max(12, b.top + 12);
      left = b.left + b.width + GAP + PAD + CARD_W < vw ? b.left + b.width + GAP + PAD : b.left - GAP - PAD - CARD_W;
    }
    return { top: Math.min(Math.max(12, top), vh - cardH - 12), left: Math.min(Math.max(12, left), vw - CARD_W - 12) };
  });

  constructor() {
    effect(() => {
      const step = this.step();
      cancelAnimationFrame(this.frame);
      if (!step) {
        this.box.set(null);
        return;
      }
      const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
      if (!el || !el.getClientRects().length) {
        // Not on this page (or hidden right now): move on rather than point at nothing.
        queueMicrotask(() => this.tours.next());
        return;
      }
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      this.follow(el);
    });
  }

  /** Keeps the spotlight on the element while the page moves. */
  private follow(el: HTMLElement): void {
    const r = el.getBoundingClientRect();
    const now = { top: r.top, left: r.left, width: r.width, height: r.height };
    const was = this.box();
    if (!was || was.top !== now.top || was.left !== now.left || was.width !== now.width || was.height !== now.height) this.box.set(now);
    this.frame = requestAnimationFrame(() => this.follow(el));
  }

  @HostListener('window:keydown', ['$event'])
  protected keys(event: KeyboardEvent): void {
    if (!this.tours.active()) return;
    if (event.key === 'Escape') this.tours.end();
    else if (event.key === 'ArrowRight') this.tours.next();
    else if (event.key === 'ArrowLeft') this.tours.back();
    else return;
    event.preventDefault();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.frame);
  }
}
