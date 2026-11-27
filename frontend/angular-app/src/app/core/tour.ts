import { Injectable, signal } from '@angular/core';

/** One stop on a tour: the element marked data-tour="target", and what to say about it. */
export interface TourStep {
  target: string;
  title: string;
  text: string;
}

export interface Tour {
  id: string;
  steps: readonly TourStep[];
}

const SEEN_KEY = 'ardiground.toursSeen';

function readSeen(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Short guided tours of a page. A page registers its tour while it is open; the first time,
 * a small card offers it, and the menu's help button replays it whenever wanted.
 */
@Injectable({ providedIn: 'root' })
export class TourService {
  /** The tour of the page that is open, for the help button. */
  readonly available = signal<Tour | null>(null);
  /** A tour offered because it hasn't been seen yet. */
  readonly offer = signal<Tour | null>(null);
  /** The tour being shown, and at which step. */
  readonly active = signal<{ tour: Tour; index: number } | null>(null);
  private seen = new Set(readSeen());

  /**
   * Called by a page when it opens. Automated browsers (end-to-end tests) aren't offered tours,
   * so the card never covers what a test clicks; the help button still works there.
   */
  register(tour: Tour, autoOffer = !navigator.webdriver): void {
    this.available.set(tour);
    if (autoOffer && !this.seen.has(tour.id) && !this.active()) this.offer.set(tour);
  }

  /** Called by the page when it closes. */
  unregister(id: string): void {
    if (this.available()?.id === id) this.available.set(null);
    if (this.offer()?.id === id) this.offer.set(null);
    if (this.active()?.tour.id === id) this.active.set(null);
  }

  start(tour: Tour | null = this.available()): void {
    if (!tour?.steps.length) return;
    this.offer.set(null);
    this.active.set({ tour, index: 0 });
  }

  next(): void {
    const a = this.active();
    if (!a) return;
    if (a.index + 1 >= a.tour.steps.length) this.end();
    else this.active.set({ ...a, index: a.index + 1 });
  }

  back(): void {
    const a = this.active();
    if (a && a.index > 0) this.active.set({ ...a, index: a.index - 1 });
  }

  /** Finishes or skips the tour; either way it isn't offered again. */
  end(): void {
    const id = this.active()?.tour.id ?? this.offer()?.id;
    this.active.set(null);
    this.offer.set(null);
    if (id) this.markSeen(id);
  }

  /** "Not now" on the offer: it isn't offered again, the help button still has it. */
  decline(): void {
    const id = this.offer()?.id;
    this.offer.set(null);
    if (id) this.markSeen(id);
  }

  private markSeen(id: string): void {
    this.seen.add(id);
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify([...this.seen]));
    } catch {
      // Without storage it may be offered again next visit.
    }
  }
}
