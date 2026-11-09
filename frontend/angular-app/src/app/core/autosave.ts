import { signal } from '@angular/core';
import { Observable } from 'rxjs';

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';

export interface AutosaveOptions {
  delayMs: number;
  save: () => Observable<unknown>;
  isConflict: (error: unknown) => boolean;
  describeError: (error: unknown) => string;
}

/**
 * Debounced autosave that runs at most one request at a time. Edits made while a save is in
 * flight trigger exactly one follow-up save, so the last edit always reaches the server.
 */
export class Autosave {
  readonly state = signal<SaveState>('idle');
  readonly errorMessage = signal<string | null>(null);

  private timer?: ReturnType<typeof setTimeout>;
  private inFlight = false;
  private pendingAfterFlight = false;

  constructor(private readonly options: AutosaveOptions) {}

  get hasUnsavedChanges(): boolean {
    const state = this.state();
    return state === 'dirty' || state === 'saving' || state === 'error';
  }

  markDirty(): void {
    if (this.state() === 'conflict') return;
    this.state.set('dirty');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.options.delayMs);
  }

  flush(): void {
    clearTimeout(this.timer);
    if (this.state() === 'conflict') return;
    if (this.inFlight) {
      this.pendingAfterFlight = true;
      return;
    }
    this.inFlight = true;
    this.state.set('saving');
    this.options.save().subscribe({
      next: () => this.finish('saved'),
      error: (error: unknown) => {
        const conflict = this.options.isConflict(error);
        this.errorMessage.set(this.options.describeError(error));
        this.pendingAfterFlight = conflict ? false : this.pendingAfterFlight;
        this.finish(conflict ? 'conflict' : 'error');
      },
    });
  }

  reset(): void {
    clearTimeout(this.timer);
    this.pendingAfterFlight = false;
    this.errorMessage.set(null);
    this.state.set('idle');
  }

  dispose(): void {
    if (this.state() === 'dirty') this.flush();
    clearTimeout(this.timer);
  }

  private finish(result: SaveState): void {
    this.inFlight = false;
    if (result === 'saved') this.errorMessage.set(null);
    if (this.pendingAfterFlight && result !== 'conflict') {
      this.pendingAfterFlight = false;
      this.flush();
      return;
    }
    this.state.set(result);
  }
}
