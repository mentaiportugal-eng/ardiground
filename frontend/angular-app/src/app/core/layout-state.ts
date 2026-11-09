import { Injectable, signal } from '@angular/core';

const RAIL_KEY = 'ardiground.rail-collapsed';

function readRail(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) === '1';
  } catch {
    return false;
  }
}

/** Screen space choices that outlive a single page. */
@Injectable({ providedIn: 'root' })
export class LayoutState {
  /** The main menu shows icons only. */
  readonly railCollapsed = signal(readRail());
  /** One editor fills the window, without the main menu or the project header. */
  readonly focus = signal(false);

  toggleRail(): void {
    const collapsed = !this.railCollapsed();
    this.railCollapsed.set(collapsed);
    try {
      localStorage.setItem(RAIL_KEY, collapsed ? '1' : '0');
    } catch {
      // Without storage the choice just lasts for this visit.
    }
  }
}
