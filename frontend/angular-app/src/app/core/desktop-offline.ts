import { computed, Injectable, signal } from '@angular/core';
import { desktopBridge } from './desktop';

/** What the desktop app reports about working offline (desktop/src/offline-mode.js). */
export interface OfflineState {
  online: boolean;
  pending: number;
  synced?: number;
  copies?: string[];
  signIn?: boolean;
}

/**
 * In the desktop app: whether the server can be reached, and the offline changes waiting to
 * sync. Empty in a browser, which has no offline mode.
 */
@Injectable({ providedIn: 'root' })
export class DesktopOffline {
  private readonly bridge = desktopBridge();
  readonly state = signal<OfflineState | null>(null);
  /** A one-off note after a sync, until it's dismissed. */
  readonly note = signal<{ text: string; params?: Record<string, string | number> } | null>(null);
  readonly offline = computed(() => this.state()?.online === false);
  private started = false;

  start(): void {
    if (!this.bridge?.onOfflineState || this.started) return;
    this.started = true;
    void this.bridge.offlineState?.().then((state) => state && this.state.set(state));
    this.bridge.onOfflineState((state) => {
      const before = this.state();
      this.state.set(state);
      if (state.copies?.length) {
        this.note.set({
          text: '{names} changed online while you were offline, so your offline version was saved as a separate project.',
          params: { names: state.copies.join(', ') },
        });
      } else if (state.synced && before?.pending && !state.pending) {
        this.note.set({ text: 'Your offline changes are synced.' });
      } else if (state.signIn) {
        this.note.set({ text: 'Sign in again to sync the changes you made offline.' });
      }
    });
  }
}
