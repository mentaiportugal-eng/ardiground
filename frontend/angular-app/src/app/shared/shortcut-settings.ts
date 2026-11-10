import { ChangeDetectionStrategy, Component, computed, HostListener, inject, signal } from '@angular/core';
import { comboOf, displayCombo, SHORTCUTS, ShortcutId, Shortcuts } from '../core/shortcuts';
import { TranslatePipe } from '../core/i18n';

/**
 * The keyboard shortcuts, in Settings. Everyone sees them; in the desktop app each one can be
 * changed: press Change, then the new keys (Esc cancels, Backspace turns it off).
 */
@Component({
  selector: 'app-shortcut-settings',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (keys.customizable) {
      <p class="small muted intro">{{ 'Press Change, then the keys you want. Esc cancels; Backspace turns a shortcut off.' | t }}</p>
    } @else {
      <p class="small muted intro">{{ 'Shortcuts can be changed in the Ardiground desktop app.' | t }}</p>
    }
    @for (group of groups(); track group.name) {
      <h3>{{ group.name | t }}</h3>
      <ul class="list">
        @for (s of group.items; track s.id) {
          <li [attr.data-shortcut]="s.id" [class.recording]="recording() === s.id">
            <span class="label">{{ s.label | t }}</span>
            @if (recording() === s.id) {
              <span class="keys waiting" role="status">{{ 'Press the new keys…' | t }}</span>
            } @else {
              <kbd [class.off]="!s.combo">{{ s.combo ? show(s.combo) : ('Off' | t) }}</kbd>
            }
            @if (keys.customizable) {
              <span class="actions">
                @if (recording() === s.id) {
                  <button type="button" class="btn small-btn" (click)="stop()">{{ 'Cancel' | t }}</button>
                } @else {
                  <button type="button" class="btn small-btn" [attr.data-testid]="'change-' + s.id" (click)="start(s.id)">{{ 'Change' | t }}</button>
                  @if (s.changed) { <button type="button" class="btn small-btn" (click)="keys.reset(s.id)">{{ 'Reset' | t }}</button> }
                }
              </span>
            }
          </li>
          @if (warning()?.id === s.id) {
            <li class="warn" role="alert">
              {{ '{keys} is already used by "{other}". Press it again to use it here anyway, or choose other keys.' | t: { keys: show(warning()!.combo), other: (warning()!.other | t) } }}
            </li>
          }
        }
      </ul>
    }
    @if (keys.customizable && anyChanged()) {
      <div class="reset-all"><button type="button" class="btn" (click)="keys.reset(); stop()">{{ 'Reset all shortcuts' | t }}</button></div>
    }
  `,
  styles: `
    .intro { margin: 0 0 6px; }
    h3 { margin: 14px 0 6px; color: var(--text-2); font-size: 13px; }
    .list { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
    .list li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 10px; padding: 6px 0; }
    .list li + li { border-top: 1px dashed var(--border); }
    .list li.recording { color: var(--tangerine); }
    kbd {
      min-width: 34px; padding: 2px 8px; border: 1.5px solid var(--border-strong); border-bottom-width: 3px; border-radius: 6px;
      background: var(--bg-2); color: var(--text); font: 600 12px var(--mono); text-align: center;
    }
    kbd.off { color: var(--text-3); font-weight: 400; }
    .waiting { color: var(--tangerine); font-size: 12.5px; }
    .actions { display: flex; gap: 6px; }
    .small-btn { min-height: 28px; padding: 0 10px; font-size: 12px; }
    .list li.warn { display: block; padding: 6px 10px; border: 0; border-left: 3px solid var(--sunflower); background: var(--bg-2); color: var(--text-2); font-size: 12.5px; }
    .reset-all { display: flex; justify-content: flex-end; margin-top: 12px; }
  `,
})
export class ShortcutSettings {
  protected readonly keys = inject(Shortcuts);
  protected readonly recording = signal<ShortcutId | null>(null);
  protected readonly warning = signal<{ id: ShortcutId; combo: string; other: string } | null>(null);

  protected readonly groups = computed(() => {
    const all = this.keys.all();
    return [...new Set(SHORTCUTS.map((s) => s.group))].map((name) => ({ name, items: all.filter((s) => s.group === name) }));
  });
  protected readonly anyChanged = computed(() => this.keys.all().some((s) => s.changed));

  protected show(combo: string): string {
    return displayCombo(combo);
  }

  protected start(id: ShortcutId): void {
    this.warning.set(null);
    this.recording.set(id);
    this.keys.recording.set(true);
  }

  protected stop(): void {
    this.recording.set(null);
    this.keys.recording.set(false);
  }

  @HostListener('window:keydown', ['$event'])
  protected capture(event: KeyboardEvent): void {
    const id = this.recording();
    if (!id) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') return this.stop();
    if (event.key === 'Backspace' || event.key === 'Delete') {
      this.keys.set(id, '');
      return this.stop();
    }
    const combo = comboOf(event);
    if (!combo) return; // a modifier on its own: wait for the rest
    const clash = this.keys.conflict(id, combo);
    const warned = this.warning();
    if (clash && !(warned?.id === id && warned.combo === combo)) {
      // First press: explain the clash. Pressing the same keys again takes them from the other.
      this.warning.set({ id, combo, other: clash.label });
      return;
    }
    if (clash) this.keys.set(clash.id, '');
    this.keys.set(id, combo);
    this.warning.set(null);
    this.stop();
  }
}
