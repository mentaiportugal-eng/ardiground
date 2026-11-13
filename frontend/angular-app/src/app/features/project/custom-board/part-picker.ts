import { ChangeDetectionStrategy, Component, DestroyRef, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, distinctUntilChanged, of, Subject, switchMap } from 'rxjs';
import { apiErrorMessage, CustomBoardApi, LibraryFootprint, LibrarySymbol } from '../../../core/api';
import { TranslatePipe } from '../../../core/i18n';
import { Icon } from '../../../shared/icon';
import { Spinner } from '../../../shared/loading';

export interface PickedPart {
  symbol: string;
  footprint: string;
  value: string;
  reference: string;
}

/** Finds a part in KiCad's library, then a footprint for it. Footprints are suggested from the
 * part's own footprint filters and pin count. */
@Component({
  selector: 'app-part-picker',
  imports: [Icon, Spinner, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="picker" data-testid="part-picker">
      @if (!chosen()) {
        <label class="search"><app-icon name="search" [size]="15" />
          <input #q type="search" data-testid="part-search" maxlength="120" autocomplete="off" spellcheck="false"
            [placeholder]="'Search KiCad’s library: 10k resistor, LM358, RS-485, optocoupler…' | t"
            [attr.aria-label]="'Search parts' | t" (input)="symbols$.next(q.value)" />
          @if (searching()) { <app-spinner [size]="14" /> }
        </label>
        @if (error(); as e) { <p class="small err">{{ e | t }}</p> }
        <ul class="results" data-testid="part-results">
          @for (s of symbols(); track s.lib_id) {
            <li><button type="button" (click)="choose(s)">
              <span class="mono name">{{ s.lib_id }}</span>
              <span class="small muted">{{ s.description }}</span>
              <span class="small faint">{{ '{count} pins' | t: { count: s.pins } }}@if (s.units > 1) { · {{ '{count} units' | t: { count: s.units } }} }</span>
            </button></li>
          }
        </ul>
      } @else {
        @let s = chosen()!;
        <div class="chosen">
          <div><span class="mono name">{{ s.lib_id }}</span> <span class="small muted">{{ s.description }}</span></div>
          <button class="btn" type="button" (click)="chosen.set(null)">{{ 'Change part' | t }}</button>
        </div>
        <label class="field"><span>{{ 'Value' | t }}</span>
          <input #value data-testid="part-value" maxlength="500" [placeholder]="valueHint()" /></label>
        <div class="field"><span>{{ 'Footprint' | t }}</span>
          <label class="search"><app-icon name="search" [size]="15" />
            <input #fq type="search" data-testid="footprint-search" maxlength="120" autocomplete="off" spellcheck="false"
              [placeholder]="'Filter footprints: 0603, SOIC, THT…' | t" (input)="footprints$.next(fq.value)" /></label>
          <ul class="results small-list" data-testid="footprint-results">
            @for (f of footprints(); track f.lib_id) {
              <li><button type="button" [class.on]="footprint() === f.lib_id" (click)="footprint.set(f.lib_id)">
                <span class="mono">{{ f.lib_id }}</span>
                <span class="small faint">{{ f.mounting === 'tht' ? ('Through-hole' | t) : ('Surface mount' | t) }} · {{ '{count} pads' | t: { count: f.pads } }}</span>
              </button></li>
            } @empty { <li class="small faint">{{ 'No footprint matches. Try fewer words.' | t }}</li> }
          </ul>
        </div>
        <div class="actions">
          <button class="btn" type="button" (click)="cancel.emit()">{{ 'Cancel' | t }}</button>
          <button class="btn btn-primary" type="button" data-testid="add-part" [disabled]="!footprint()"
            (click)="picked.emit({ symbol: s.lib_id, footprint: footprint()!, value: value.value, reference: s.reference })">
            <app-icon name="plus" [size]="14" /> {{ 'Add to the board' | t }}</button>
        </div>
      }
    </div>
  `,
  styles: `
    .picker { display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 1.5px dashed var(--border-strong); border-radius: var(--radius); background: var(--bg-2); margin-bottom: 12px; }
    .search { display: flex; align-items: center; gap: 8px; padding: 0 10px; border: 1.5px solid var(--border); border-radius: var(--radius); background: var(--surface); }
    .search:focus-within { border-color: var(--tangerine); }
    .search input { flex: 1; min-height: 36px; border: 0; background: none; color: var(--text); outline: none; }
    .results { display: flex; flex-direction: column; gap: 4px; max-height: 280px; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
    .small-list { max-height: 200px; }
    .results button { display: flex; flex-direction: column; gap: 2px; width: 100%; padding: 6px 10px; border: 1.5px solid transparent; border-radius: var(--radius); background: var(--surface); color: inherit; text-align: left; cursor: pointer; font: inherit; }
    .results button:hover, .results button.on { border-color: var(--tangerine); }
    .name { font-weight: 600; }
    .chosen { display: flex; gap: 10px; align-items: center; justify-content: space-between; }
    .actions { display: flex; gap: 8px; justify-content: flex-end; }
    .err { color: var(--danger-ink); margin: 0; }
  `,
})
export class PartPicker {
  readonly picked = output<PickedPart>();
  readonly cancel = output<void>();
  private readonly api = inject(CustomBoardApi);

  protected readonly symbols = signal<LibrarySymbol[]>([]);
  protected readonly footprints = signal<LibraryFootprint[]>([]);
  protected readonly chosen = signal<LibrarySymbol | null>(null);
  protected readonly footprint = signal<string | null>(null);
  protected readonly searching = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly symbols$ = new Subject<string>();
  protected readonly footprints$ = new Subject<string>();

  constructor() {
    const destroy = inject(DestroyRef);
    this.symbols$
      .pipe(
        debounceTime(250),
        distinctUntilChanged(),
        switchMap((q) => {
          this.searching.set(q.trim().length > 1);
          if (q.trim().length < 2) return of([] as LibrarySymbol[]);
          return this.api.searchSymbols(q).pipe(catchError((e) => (this.error.set(apiErrorMessage(e)), of([] as LibrarySymbol[]))));
        }),
        takeUntilDestroyed(destroy),
      )
      .subscribe((found) => {
        this.searching.set(false);
        this.symbols.set(found);
      });
    this.footprints$
      .pipe(
        debounceTime(200),
        switchMap((q) => {
          const s = this.chosen();
          if (!s) return of([] as LibraryFootprint[]);
          return this.api.searchFootprints(q, s.footprint_filters, s.pins).pipe(catchError(() => of([] as LibraryFootprint[])));
        }),
        takeUntilDestroyed(destroy),
      )
      .subscribe((found) => {
        const s = this.chosen();
        // The library's own default first, when it names one.
        const first = s?.footprint ? [{ lib_id: s.footprint, description: '', pads: s.pins, mounting: '' } as LibraryFootprint] : [];
        this.footprints.set([...first, ...found.filter((f) => f.lib_id !== s?.footprint)]);
        if (!this.footprint() && this.footprints().length) this.footprint.set(this.footprints()[0].lib_id);
      });
  }

  protected choose(s: LibrarySymbol): void {
    this.chosen.set(s);
    this.footprint.set(s.footprint || null);
    this.footprints$.next('');
  }

  protected valueHint(): string {
    const s = this.chosen();
    return s ? s.lib_id.split(':')[1] : '';
  }
}
