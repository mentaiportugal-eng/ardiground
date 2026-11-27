import { Injectable, signal } from '@angular/core';

const RAIL_KEY = 'ardiground.rail-collapsed';
const THEME_KEY = 'ardiground.theme';

export type Theme = 'light' | 'dark';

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
  /** Light by default; index.html applies a saved choice before the first paint. */
  readonly theme = signal<Theme>(document.documentElement.dataset['theme'] === 'dark' ? 'dark' : 'light');

  toggleTheme(): void {
    const theme: Theme = this.theme() === 'dark' ? 'light' : 'dark';
    this.theme.set(theme);
    if (theme === 'dark') document.documentElement.dataset['theme'] = 'dark';
    else delete document.documentElement.dataset['theme'];
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Without storage the choice just lasts for this visit.
    }
  }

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
