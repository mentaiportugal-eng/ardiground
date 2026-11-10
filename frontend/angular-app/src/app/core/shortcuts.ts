import { computed, Injectable, signal } from '@angular/core';
import { desktopBridge } from './desktop';

/**
 * Keyboard shortcuts. Everyone gets the defaults below; in the desktop app people can change
 * them in Settings (kept on this computer). A combination is written like "Mod+Shift+Z", where
 * Mod is Ctrl (⌘ on a Mac).
 */
export const SHORTCUTS = [
  { id: 'circuit.select', group: 'Circuit editor', label: 'Select tool', keys: 'V' },
  { id: 'circuit.move', group: 'Circuit editor', label: 'Move tool', keys: 'M' },
  { id: 'circuit.wire', group: 'Circuit editor', label: 'Wire tool', keys: 'W' },
  { id: 'circuit.delete-tool', group: 'Circuit editor', label: 'Delete tool', keys: 'X' },
  { id: 'circuit.component', group: 'Circuit editor', label: 'Add a component', keys: 'A' },
  { id: 'circuit.rotate', group: 'Circuit editor', label: 'Rotate the selected part', keys: 'R' },
  { id: 'circuit.undo', group: 'Circuit editor', label: 'Undo', keys: 'Mod+Z' },
  { id: 'circuit.redo', group: 'Circuit editor', label: 'Redo', keys: 'Mod+Shift+Z' },
  { id: 'circuit.zoom-in', group: 'Circuit editor', label: 'Zoom in', keys: '=' },
  { id: 'circuit.zoom-out', group: 'Circuit editor', label: 'Zoom out', keys: '-' },
  { id: 'circuit.fit', group: 'Circuit editor', label: 'Fit to screen', keys: 'F' },
  { id: 'circuit.library', group: 'Circuit editor', label: 'Show or hide the library', keys: 'L' },
  { id: 'circuit.maximize', group: 'Circuit editor', label: 'Maximize or restore', keys: 'Shift+F' },
  { id: 'workspace.run', group: 'Project', label: 'Run the simulation', keys: 'F5' },
  { id: 'workspace.overview', group: 'Project', label: 'Overview tab', keys: 'Alt+1' },
  { id: 'workspace.circuit', group: 'Project', label: 'Circuit tab', keys: 'Alt+2' },
  { id: 'workspace.code', group: 'Project', label: 'Code tab', keys: 'Alt+3' },
  { id: 'workspace.model', group: 'Project', label: '3D Model tab', keys: 'Alt+4' },
  { id: 'workspace.playground', group: 'Project', label: 'Playground tab', keys: 'Alt+5' },
  { id: 'workspace.documentation', group: 'Project', label: 'Documentation tab', keys: 'Alt+6' },
] as const;

export type ShortcutId = (typeof SHORTCUTS)[number]['id'];

const STORAGE_KEY = 'ardiground.shortcuts';
const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock']);
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** The key part of a combination, as written: letters upper case, named keys as the browser names them. */
function keyName(event: KeyboardEvent): string {
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3);
  if (/^Digit\d$/.test(event.code)) return event.code.slice(5);
  if (event.code === 'Equal' || event.code === 'NumpadAdd') return '=';
  if (event.code === 'Minus' || event.code === 'NumpadSubtract') return '-';
  return event.key.length === 1 ? event.key.toUpperCase() : event.key;
}

/** The combination a key press makes, or null for a bare modifier. */
export function comboOf(event: KeyboardEvent): string | null {
  if (MODIFIERS.has(event.key)) return null;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('Mod');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  parts.push(keyName(event));
  return parts.join('+');
}

/** How a combination reads on this computer: "Ctrl+Shift+Z", or "⌘⇧Z" on a Mac. */
export function displayCombo(combo: string): string {
  if (!combo) return '';
  return combo
    .split('+')
    .map((part) => (part === 'Mod' ? (IS_MAC ? '⌘' : 'Ctrl') : part === 'Shift' && IS_MAC ? '⇧' : part === 'Alt' && IS_MAC ? '⌥' : part))
    .join(IS_MAC ? '' : '+');
}

/** True when the key press is happening in a field, where letters are typing, not commands. */
export function typingIn(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  return !!target?.closest?.('input, textarea, select, [contenteditable="true"], .monaco-editor');
}

@Injectable({ providedIn: 'root' })
export class Shortcuts {
  /** Only the desktop app lets people change shortcuts. */
  readonly customizable = !!desktopBridge();
  /** True while Settings is waiting for a new key: shortcuts don't fire then. */
  readonly recording = signal(false);
  private readonly overrides = signal<Partial<Record<ShortcutId, string>>>(this.customizable ? this.load() : {});

  readonly all = computed(() =>
    SHORTCUTS.map((s) => ({ ...s, combo: this.overrides()[s.id] ?? s.keys, changed: s.id in this.overrides() })),
  );

  combo(id: ShortcutId): string {
    return this.overrides()[id] ?? SHORTCUTS.find((s) => s.id === id)!.keys;
  }

  /** "Wire (W)": for tooltips. */
  hint(label: string, id: ShortcutId): string {
    const combo = this.combo(id);
    return combo ? `${label} (${displayCombo(combo)})` : label;
  }

  matches(event: KeyboardEvent, id: ShortcutId): boolean {
    const combo = this.combo(id);
    return !!combo && comboOf(event) === combo;
  }

  /** Which other shortcut already uses a combination, if any. */
  conflict(id: ShortcutId, combo: string): (typeof SHORTCUTS)[number] | undefined {
    return SHORTCUTS.find((s) => s.id !== id && this.combo(s.id) === combo);
  }

  /** Sets a shortcut; an empty combination turns it off. */
  set(id: ShortcutId, combo: string): void {
    if (!this.customizable) return;
    const defaults = SHORTCUTS.find((s) => s.id === id)!.keys;
    this.overrides.update((current) => {
      const next = { ...current };
      if (combo === defaults) delete next[id];
      else next[id] = combo;
      return next;
    });
    this.save();
  }

  reset(id?: ShortcutId): void {
    this.overrides.update((current) => {
      if (!id) return {};
      const next = { ...current };
      delete next[id];
      return next;
    });
    this.save();
  }

  private load(): Partial<Record<ShortcutId, string>> {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
      const known = new Set<string>(SHORTCUTS.map((s) => s.id));
      return Object.fromEntries(
        Object.entries(saved).filter(([id, combo]) => known.has(id) && typeof combo === 'string'),
      ) as Partial<Record<ShortcutId, string>>;
    } catch {
      return {};
    }
  }

  private save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.overrides()));
    } catch {
      // Not remembered after a restart, but still used now.
    }
  }
}
