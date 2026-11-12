import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, LibrariesApi, LibraryDependency, LibraryInfo } from '../../../core/api';
import { TranslatePipe } from '../../../core/i18n';
import { Icon } from '../../../shared/icon';
import { Spinner } from '../../../shared/loading';
import { ProjectStore } from '../project-store';

/** Kept in step with MAX_ADDED_LIBRARIES in backend/app/schemas/project_spec.py. */
export const MAX_ADDED_LIBRARIES = 15;

/** The Library Manager's names for a board family, from the board's recorded architecture. */
function architecturesFor(architecture: string | null | undefined): string[] {
  const value = (architecture ?? '').toLowerCase();
  if (value.includes('esp32')) return ['esp32'];
  if (value.includes('rp2040')) return ['rp2040', 'mbed_rp2040', 'mbed_nano'];
  if (value.includes('avr')) return ['avr'];
  return [];
}

/**
 * Finds a library in the Arduino Library Manager and adds it to the project, with everything it
 * needs, each at an exact version. The compilers install them when they build.
 */
@Component({
  selector: 'app-library-dialog',
  imports: [TranslatePipe, Icon, Spinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog class="libs" aria-labelledby="libs-title" (cancel)="$event.preventDefault(); closed.emit()" (click)="onBackdrop($event)" data-testid="library-dialog">
      <div class="box">
        <header>
          <h2 id="libs-title">{{ 'Add a library' | t }}</h2>
          <button type="button" class="icon-btn" [attr.aria-label]="'Close' | t" (click)="closed.emit()"><app-icon name="x" [size]="16" /></button>
        </header>
        <p class="small muted intro">{{ 'Search the Arduino Library Manager. A library is added at an exact version, with the libraries it needs.' | t }}</p>
        <label class="search">
          <app-icon name="search" [size]="16" />
          <input #query type="search" data-testid="library-search" [placeholder]="'Servo, NeoPixel, MPU6050…' | t" [attr.aria-label]="'Search libraries' | t"
            maxlength="80" autocomplete="off" spellcheck="false" (input)="onQuery(query.value)" />
          @if (searching()) { <app-spinner [size]="15" /> }
        </label>
        @if (notice(); as n) { <p class="small notice" [class.err]="n.error" role="status">{{ n.text | t: n.params }}</p> }

        <ul class="results" data-testid="library-results">
          @for (lib of results(); track lib.name) {
            <li>
              <div class="meta">
                <p class="name">{{ lib.name }} <span class="mono faint">{{ lib.version }}</span></p>
                @if (lib.author || lib.category) { <p class="small faint">{{ lib.author }}@if (lib.author && lib.category) { · }{{ lib.category ?? '' | t }}</p> }
                @if (lib.sentence) { <p class="small muted">{{ lib.sentence }}</p> }
                @if (!fitsBoard(lib)) { <p class="small warn">{{ 'Made for {list}; it may not work on this board.' | t: { list: lib.architectures.join(', ') } }}</p> }
              </div>
              <div class="act">
                @if (lib.provided) {
                  <span class="badge">{{ 'Included' | t }}</span>
                } @else if (addedNames().has(lib.name)) {
                  <span class="badge badge-ok">{{ 'Added' | t }}</span>
                } @else {
                  <select #version [attr.aria-label]="'Version of {name}' | t: { name: lib.name }">
                    @for (v of lib.versions; track v) { <option [value]="v" [selected]="v === lib.version">{{ v }}</option> }
                  </select>
                  <button type="button" class="btn btn-primary" data-testid="add-library" [disabled]="adding() !== null" (click)="add(lib, version.value)">
                    @if (adding() === lib.name) { <app-spinner [size]="14" /> } {{ 'Add' | t }}
                  </button>
                }
              </div>
            </li>
          } @empty {
            @if (searched() && !searching()) { <li class="small muted none">{{ 'No libraries match.' | t }}</li> }
          }
        </ul>
      </div>
    </dialog>
  `,
  styles: `
    .libs {
      width: min(640px, calc(100vw - 32px)); max-height: min(720px, calc(100vh - 48px)); padding: 0;
      border: 1.5px solid var(--border-strong); border-radius: var(--radius-lg); background: var(--surface); color: var(--text);
      box-shadow: 0 24px 60px rgb(0 0 0 / 45%);
    }
    .libs::backdrop { background: rgb(0 20 31 / 62%); backdrop-filter: blur(2px); }
    .libs[open] { display: flex; animation: pop var(--medium) var(--ease); }
    @keyframes pop { from { opacity: 0; transform: translateY(8px) scale(0.98); } }
    .box { display: flex; flex: 1; flex-direction: column; gap: 10px; min-height: 0; padding: 20px 22px 18px; }
    header { display: flex; align-items: center; justify-content: space-between; }
    h2 { margin: 0; font-size: 20px; }
    .intro { margin: 0; }
    .search { display: flex; align-items: center; gap: 8px; padding: 0 10px; border: 1.5px solid var(--border); border-radius: var(--radius); background: var(--bg-2); color: var(--text-2); }
    .search:focus-within { border-color: var(--tangerine); }
    .search input { flex: 1; min-height: 38px; border: 0; background: none; color: var(--text); outline: none; }
    .notice { margin: 0; color: var(--sunflower); }
    .notice.err { color: var(--danger-ink); }
    .results { display: flex; flex: 1; flex-direction: column; gap: 6px; min-height: 120px; margin: 0; padding: 0 4px 0 0; overflow-y: auto; list-style: none; }
    .results li { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; padding: 10px 12px; border: 1.5px dashed var(--border); border-radius: var(--radius); background: var(--bg-2); }
    .results li.none { justify-content: center; border-style: solid; }
    .meta { min-width: 0; }
    .meta p { margin: 0 0 2px; overflow-wrap: anywhere; }
    .name { font-weight: 600; }
    .warn { color: var(--sunflower); }
    .act { display: flex; flex: none; gap: 6px; align-items: center; }
    .act select { min-height: 32px; max-width: 110px; }
    .act .btn { min-height: 32px; }
    @media (max-width: 560px) { .results li { flex-direction: column; } }
    @media (prefers-reduced-motion: reduce) { .libs[open] { animation: none; } }
  `,
})
export class LibraryDialog {
  readonly open = input(false);
  readonly closed = output<void>();

  private readonly api = inject(LibrariesApi);
  private readonly store = inject(ProjectStore);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly results = signal<LibraryInfo[]>([]);
  protected readonly searching = signal(false);
  protected readonly searched = signal(false);
  protected readonly adding = signal<string | null>(null);
  protected readonly notice = signal<{ text: string; params?: Record<string, string | number>; error?: boolean } | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private latest = 0;

  /** Libraries already added to the board the Code tab shows. */
  private readonly added = computed(() => (this.store.firmware().libraries ?? []).filter((l) => l.added));
  protected readonly addedNames = computed(() => new Set(this.added().map((l) => l.name)));
  private readonly boardArchitectures = computed(() => architecturesFor(this.store.boardDetail()?.architecture));

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.open() && !dialog.open) {
        dialog.showModal();
        dialog.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
      } else if (!this.open() && dialog.open) {
        dialog.close();
      }
    });
  }

  protected fitsBoard(lib: LibraryInfo): boolean {
    const board = this.boardArchitectures();
    if (!board.length || !lib.architectures.length) return true;
    return lib.architectures.some((a) => a === '*' || board.includes(a.toLowerCase()));
  }

  protected onQuery(value: string): void {
    clearTimeout(this.timer);
    const query = value.trim();
    if (query.length < 2) {
      this.results.set([]);
      this.searched.set(false);
      this.searching.set(false);
      return;
    }
    this.searching.set(true);
    this.timer = setTimeout(() => void this.search(query), 300);
  }

  private async search(query: string): Promise<void> {
    const ticket = ++this.latest;
    try {
      const found = await firstValueFrom(this.api.search(query));
      if (ticket !== this.latest) return;
      if (!found.available) this.notice.set({ text: found.reason ?? 'The library catalogue isn’t available right now.', error: true });
      else if (this.notice()?.error) this.notice.set(null);
      this.results.set(found.libraries ?? []);
    } catch (error: unknown) {
      if (ticket === this.latest) this.notice.set({ text: apiErrorMessage(error), error: true });
    } finally {
      if (ticket === this.latest) {
        this.searching.set(false);
        this.searched.set(true);
      }
    }
  }

  /** Adds the library and anything it needs that the project doesn't have yet. */
  protected async add(lib: LibraryInfo, version: string): Promise<void> {
    this.adding.set(lib.name);
    this.notice.set(null);
    try {
      const { libraries } = await firstValueFrom(this.api.resolve(lib.name, version));
      const have = this.addedNames();
      const fresh: LibraryDependency[] = libraries
        .filter((l) => !l.provided && !have.has(l.name))
        .map((l) => ({ name: l.name, version: l.version, added: true, includes: l.includes }));
      if (this.added().length + fresh.length > MAX_ADDED_LIBRARIES) {
        this.notice.set({ text: 'A project can add at most {count} libraries.', params: { count: MAX_ADDED_LIBRARIES }, error: true });
        return;
      }
      this.store.patchFirmware((firmware) => ({ ...firmware, libraries: [...(firmware.libraries ?? []), ...fresh] }));
      const extra = fresh.filter((l) => l.name !== lib.name).map((l) => l.name);
      this.notice.set(
        extra.length
          ? { text: 'Added {name}, and the libraries it needs: {list}.', params: { name: lib.name, list: extra.join(', ') } }
          : { text: 'Added {name}.', params: { name: lib.name } },
      );
    } catch (error: unknown) {
      this.notice.set({ text: apiErrorMessage(error), error: true });
    } finally {
      this.adding.set(null);
    }
  }

  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.closed.emit();
  }
}
