import { SkeletonCards } from '../shared/loading';
import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, debounceTime, EMPTY, Subject, switchMap } from 'rxjs';
import {
  apiErrorMessage,
  CategoryNode,
  ComponentSummary,
  HardwareApi,
  HardwareFacets,
  HardwareFilter,
  Suggestion,
} from '../core/api';
import { AddToProject } from '../features/hardware/add-to-project';
import { CompareTray } from '../features/hardware/compare-tray';
import { HardwareImage } from '../shared/hardware-image';
import { VerificationBadge } from '../shared/verification-badge';
import { TranslatePipe } from '../core/i18n';

const PAGE_SIZE = 24;
const VOLTAGES = [1.8, 3.3, 5, 12];
const FLAGS = ['simulation', 'has_cad', 'has_docs', 'ready'] as const;
const TEXT_KEYS = ['q', 'category', 'manufacturer', 'family', 'architecture'] as const;

@Component({
  selector: 'app-hardware-list',
  imports: [RouterLink, VerificationBadge, HardwareImage, AddToProject, TranslatePipe, SkeletonCards],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1>{{ 'Hardware Library' | t }}</h1>
          <p>{{ 'Every value links to where it came from. Anything a source doesn\\'t state stays blank.' | t }}</p>
        </div>
        <a class="btn" routerLink="/hardware/contribute">{{ 'Contribute data' | t }}</a>
      </header>

      <div class="layout">
        <details class="filters" [open]="filtersOpen">
          <summary>{{ 'Filters' | t }}</summary>
          <nav [attr.aria-label]="'Categories' | t">
            <h2 class="label">{{ 'Categories' | t }}</h2>
            <button type="button" class="cat" [class.on]="!filters().category" (click)="patch({ category: '' })">
              {{ 'All hardware' | t }}
            </button>
            @for (root of tree(); track root.slug) {
              <div class="cat-row">
                <button type="button" class="cat" [class.on]="filters().category === root.slug"
                  [class.none]="!root.count" (click)="patch({ category: root.slug })">
                  {{ root.name | t }} <span class="mono">{{ root.count | t }}</span>
                </button>
                @if (visibleChildren(root).length) {
                  <button type="button" class="more" [attr.aria-expanded]="isOpen(root)"
                    [attr.aria-label]="(isOpen(root) ? ('Collapse ' | t) : ('Expand ' | t)) + root.name" (click)="toggle(root)">
                    {{ isOpen(root) ? '−' : '+' | t }}
                  </button>
                }
              </div>
              @if (isOpen(root)) {
                @for (child of visibleChildren(root); track child.slug) {
                  <button type="button" class="cat child" [class.on]="filters().category === child.slug"
                    (click)="patch({ category: child.slug })">
                    {{ child.name | t }} <span class="mono">{{ child.count | t }}</span>
                  </button>
                }
              }
            }
          </nav>

          @if (!facets()) {
            <div class="group" aria-hidden="true">
              @for (_ of [1, 2, 3, 4]; track $index) {
                <span class="skeleton sk-field-label"></span><span class="skeleton sk-field"></span>
              }
            </div>
          }
          @if (facets(); as f) {
            <div class="group">
              <label class="field"><span>{{ 'Manufacturer' | t }}</span>
                <select [value]="filters().manufacturer ?? ''" (change)="patch({ manufacturer: $any($event.target).value })">
                  <option value="">{{ 'Any' | t }}</option>
                  @for (m of f.manufacturers; track m.value) {
                    <option [value]="m.value" [selected]="m.value === filters().manufacturer">{{ m.label | t }} ({{ m.count | t }})</option>
                  }
                </select>
              </label>
              <label class="field"><span>{{ 'Family' | t }}</span>
                <select [value]="filters().family ?? ''" (change)="patch({ family: $any($event.target).value })">
                  <option value="">{{ 'Any' | t }}</option>
                  @for (m of f.families; track m.value) {
                    <option [value]="m.value" [selected]="m.value === filters().family">{{ m.label | t }} ({{ m.count | t }})</option>
                  }
                </select>
              </label>
              <label class="field"><span>{{ 'Architecture' | t }}</span>
                <select [value]="filters().architecture ?? ''" (change)="patch({ architecture: $any($event.target).value })">
                  <option value="">{{ 'Any' | t }}</option>
                  @for (m of f.architectures; track m.value) {
                    <option [value]="m.value" [selected]="m.value === filters().architecture">{{ m.label | t }} ({{ m.count | t }})</option>
                  }
                </select>
              </label>
              <label class="field"><span>{{ 'Works at voltage' | t }}</span>
                <select [value]="filters().voltage ?? ''" (change)="patch({ voltage: number($any($event.target).value) })">
                  <option value="">{{ 'Any' | t }}</option>
                  @for (v of voltages; track v) {
                    <option [value]="v" [selected]="v === filters().voltage">{{ v | t }} {{ 'V' | t }}</option>
                  }
                </select>
              </label>
              <label class="field"><span>{{ 'At least this many GPIO' | t }}</span>
                <input type="number" min="0" max="1000" [value]="filters().min_gpio ?? ''"
                  (change)="patch({ min_gpio: number($any($event.target).value) })" />
              </label>
            </div>

            <fieldset class="group">
              <legend class="label">{{ 'Interfaces' | t }}</legend>
              <div class="chips">
                @for (i of f.interfaces; track i.value) {
                  <button type="button" class="chip mono" [class.on]="hasInterface(i.value)"
                    [attr.aria-pressed]="hasInterface(i.value)" (click)="toggleInterface(i.value)">{{ i.label | t }}</button>
                }
              </div>
            </fieldset>
          }

          <fieldset class="group">
            <legend class="label">{{ 'Must have' | t }}</legend>
            <label class="check"><input type="checkbox" [checked]="filters().ready" (change)="flag('ready', $any($event.target).checked)" /> {{ 'Can be wired in Ardiground' | t }}</label>
            <label class="check"><input type="checkbox" [checked]="filters().simulation" (change)="flag('simulation', $any($event.target).checked)" /> {{ 'Simulation support' | t }}</label>
            <label class="check"><input type="checkbox" [checked]="filters().has_cad" (change)="flag('has_cad', $any($event.target).checked)" /> {{ 'CAD files' | t }}</label>
            <label class="check"><input type="checkbox" [checked]="filters().has_docs" (change)="flag('has_docs', $any($event.target).checked)" /> {{ 'Documentation' | t }}</label>
          </fieldset>
          @if (active()) {
            <button type="button" class="btn" (click)="reset()">{{ 'Clear filters' | t }}</button>
          }
        </details>

        <div class="results">
          <div class="search" (focusout)="onBlur($event)">
            <input type="search" [placeholder]="'Search name, maker, model, interface, voltage…' | t" [attr.aria-label]="'Search hardware' | t"
              [value]="filters().q ?? ''" (input)="onSearch($any($event.target).value)" (keydown.escape)="suggestions.set([])" />
            @if (suggestions().length) {
              <ul class="suggest panel" [attr.aria-label]="'Suggestions' | t">
                @for (s of suggestions(); track s.slug) {
                  <li><a [routerLink]="['/hardware', s.slug]" [attr.aria-label]="('Suggested: ' | t) + s.name">
                    {{ s.name | t }} <span class="faint small">{{ s.manufacturer ?? ('Generic part' | t) }}</span>
                  </a></li>
                }
              </ul>
            }
          </div>

          @if (error(); as message) {
            <p class="banner banner-error" role="alert">{{ message | t }}</p>
          }

          @if (!items() && !error()) {
            <p class="count"><span class="skeleton sk-count"></span></p>
            <div class="grid"><app-skeleton-cards [count]="6" [thumb]="120" [lines]="3" /></div>
          }
          @if (items(); as list) {
            <p class="count muted" role="status">{{ total() | t }} {{ total() === 1 ? 'product' : 'products' | t }}</p>
            @if (list.length) {
              <div class="grid">
                @for (item of list; track item.slug) {
                  <article class="card panel">
                    <app-hardware-image [item]="item" [compact]="true" />
                    <div class="head">
                      <h2><a [routerLink]="['/hardware', item.slug]">{{ item.name | t }}</a></h2>
                      <app-verification-badge [status]="item.verification_status" />
                    </div>
                    <p class="maker muted">{{ item.manufacturer ?? ('Generic part' | t) }} · <span class="cap">{{ item.category | t }}</span></p>
                    <p class="desc">{{ item.description | t }}</p>
                    @if (item.highlights.length) {
                      <ul class="specs mono">@for (h of item.highlights; track h) { <li>{{ h | t }}</li> }</ul>
                    }
                    <p class="avail small">
                      <span [class.yes]="item.engineering_ready">{{ item.engineering_ready ? ('Can be wired' | t) : ('Reference only' | t) }}</span>
                      <span [class.yes]="item.has_datasheet">{{ 'Datasheet' | t }} {{ item.has_datasheet ? '✓' : '–' | t }}</span>
                      <span [class.yes]="item.has_cad">{{ 'CAD' | t }} {{ item.has_cad ? '✓' : '–' | t }}</span>
                      <span [class.yes]="item.has_docs">{{ 'Docs' | t }} {{ item.has_docs ? '✓' : '–' | t }}</span>
                    </p>
                    <div class="actions">
                      <a class="btn" [routerLink]="['/hardware', item.slug]" [attr.aria-label]="('View details: ' | t) + item.name">{{ 'View details' | t }}</a>
                      <button type="button" class="btn" [disabled]="!item.engineering_ready"
                        [title]="item.engineering_ready ? '' : ('No verified pinout yet, so this can\\'t be wired into a project.' | t)"
                        [attr.aria-label]="('Add to project: ' | t) + item.name" (click)="adding.set(item)">{{ 'Add to project' | t }}</button>
                      <button type="button" class="btn" [attr.aria-pressed]="tray.has(item.slug)"
                        [disabled]="tray.full() && !tray.has(item.slug)" [attr.aria-label]="('Compare: ' | t) + item.name"
                        (click)="tray.toggle({ slug: item.slug, name: item.name })">{{ tray.has(item.slug) ? ('Comparing' | t) : ('Compare' | t) }}</button>
                      @if (item.datasheet_url; as url) {
                        <a class="btn" [href]="url" target="_blank" rel="noopener noreferrer" [attr.aria-label]="('View datasheet: ' | t) + item.name">{{ 'View datasheet' | t }}</a>
                      }
                    </div>
                  </article>
                }
              </div>
              @if (pages() > 1) {
                <nav class="pager" [attr.aria-label]="'Pages' | t">
                  <button type="button" class="btn" [disabled]="page() <= 1" (click)="patch({ page: page() - 1 }, true)">{{ 'Previous' | t }}</button>
                  <span class="mono muted">{{ 'Page' | t }} {{ page() | t }} {{ 'of' | t }} {{ pages() | t }}</span>
                  <button type="button" class="btn" [disabled]="page() >= pages()" (click)="patch({ page: page() + 1 }, true)">{{ 'Next' | t }}</button>
                </nav>
              }
            } @else {
              <div class="empty"><h2>{{ 'Nothing matches' | t }}</h2><p>{{ 'Try fewer filters or a different search.' | t }}</p></div>
            }
          }
          <p class="credit faint small">
            {{ 'Includes data from' | t }} <a href="https://github.com/arduino/docs-content" target="_blank" rel="noopener noreferrer">{{ 'Arduino documentation' | t }}</a> {{ '(CC BY-SA 4.0) and' | t }} <a href="https://github.com/platformio" target="_blank" rel="noopener noreferrer">{{ 'PlatformIO board definitions' | t }}</a> {{ '(Apache-2.0). Each product page lists its sources.' | t }}
          </p>
        </div>
      </div>

      @if (tray.items().length) {
        <aside class="tray panel" [attr.aria-label]="'Comparison' | t">
          <span class="label">{{ 'Compare' | t }}</span>
          @for (t of tray.items(); track t.slug) {
            <button type="button" class="chip" [attr.aria-label]="('Remove from comparison: ' | t) + t.name"
              (click)="tray.toggle(t)">{{ t.name | t }} ×</button>
          }
          <span class="spacer"></span>
          <button type="button" class="btn" (click)="tray.clear()">{{ 'Clear' | t }}</button>
          @if (tray.items().length > 1) {
            <a class="btn btn-primary" routerLink="/hardware/compare" [queryParams]="{ slugs: tray.slugs() }">{{ 'Compare' | t }} {{ tray.items().length | t }}</a>
          } @else {
            <span class="faint small">{{ 'Pick one more' | t }}</span>
          }
        </aside>
      }

      @if (adding(); as item) {
        <app-add-to-project [item]="item" (closed)="adding.set(null)" />
      }
    </div>
  `,
  styles: `
    .layout { display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 20px; align-items: start; }
    .filters { display: flex; flex-direction: column; font-size: 13px; }
    .filters summary { display: none; }
    nav .label, legend.label { display: block; margin-bottom: 6px; }
    .cat-row { display: flex; align-items: center; }
    .cat {
      display: flex; flex: 1; justify-content: space-between; gap: 8px; width: 100%; min-height: 28px; padding: 3px 8px;
      border: 0; border-radius: var(--radius); background: none; color: var(--text-2);
      font: 13px var(--sans); text-align: left; cursor: pointer;
    }
    .cat:hover { background: var(--surface-2); }
    .cat.on { background: var(--accent-dim); color: var(--text); font-weight: 600; }
    .cat.none { color: var(--text-3); }
    .cat.child { padding-left: 22px; font-size: 12px; }
    .cat .mono { opacity: 0.75; font-size: 11px; }
    .more {
      width: 24px; height: 24px; flex: none; border: 0; border-radius: 4px; background: none;
      color: var(--text-2); font: 15px var(--mono); cursor: pointer;
    }
    .more:hover { background: var(--surface-2); }
    .group { display: flex; flex-direction: column; gap: 10px; margin: 16px 0 0; padding: 0; border: 0; }
    .chips { display: flex; flex-wrap: wrap; gap: 5px; }
    .chip {
      min-height: 26px; padding: 0 9px; border: 1px solid var(--border-strong); border-radius: 13px;
      background: none; color: var(--text-2); font-size: 12px; cursor: pointer;
    }
    .chip.on { border-color: var(--accent); background: var(--accent-dim); color: var(--text); }
    .group .field { gap: 4px; }
    .group select, .group input[type='number'] { min-height: 32px; padding-block: 5px; font-size: 13px; }
    .check { display: flex; align-items: center; gap: 8px; min-height: 26px; color: var(--text-2); cursor: pointer; }
    .check:hover { color: var(--text); }
    details.filters > .btn { margin-top: 14px; width: 100%; }
    .search { position: relative; }
    .search input { width: 100%; }
    .suggest {
      position: absolute; z-index: 20; top: calc(100% + 4px); left: 0; right: 0; margin: 0; padding: 4px; list-style: none;
    }
    .suggest a { display: block; padding: 6px 8px; border-radius: 4px; }
    .suggest a:hover { background: var(--surface-2); text-decoration: none; }
    .count { margin: 12px 0; font-size: 13px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
    .sk-count { display: inline-block; width: 110px; height: 12px; }
    .sk-field-label { display: block; width: 45%; height: 11px; }
    .sk-field { display: block; height: 32px; margin-bottom: 4px; border-radius: var(--radius); }
    .card { display: flex; flex-direction: column; gap: 7px; min-width: 0; padding: 12px; }
    .head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
    .head h2 { margin: 0; font: 600 14px/1.3 var(--sans); overflow-wrap: anywhere; }
    .maker { margin: 0; font-size: 12px; }
    .cap { text-transform: capitalize; }
    .desc {
      display: -webkit-box; margin: 0; overflow: hidden; color: var(--text-2); font-size: 12px;
      -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2;
    }
    .specs { margin: 0; padding: 0; color: var(--text-2); font-size: 11px; list-style: none; }
    .specs li { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .avail { display: flex; flex-wrap: wrap; gap: 4px 10px; margin: 0; color: var(--text-3); }
    .avail .yes { color: var(--text); }
    .actions { display: flex; flex-wrap: wrap; gap: 5px; margin-top: auto; padding-top: 4px; }
    .actions .btn { min-height: 28px; padding: 0 8px; font-size: 12px; }
    .pager { display: flex; align-items: center; justify-content: center; gap: 14px; margin: 18px 0 4px; }
    .credit { margin-top: 18px; }
    .credit a { color: inherit; text-decoration: underline; }
    .banner { margin: 12px 0 0; }
    .tray {
      position: sticky; z-index: 15; bottom: 12px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
      margin-top: 16px; padding: 8px 12px;
    }
    .spacer { flex: 1; }
    @media (max-width: 860px) {
      .layout { grid-template-columns: minmax(0, 1fr); }
      .filters summary { display: list-item; margin-bottom: 10px; font-weight: 600; cursor: pointer; }
    }
  `,
})
export class HardwareListPage implements OnInit {
  private readonly hardware = inject(HardwareApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  private readonly load = new Subject<void>();
  private readonly suggestInput = new Subject<string>();

  protected readonly tray = inject(CompareTray);
  protected readonly voltages = VOLTAGES;
  protected readonly filtersOpen = typeof matchMedia === 'undefined' || !matchMedia('(max-width: 860px)').matches;

  protected readonly filters = signal<HardwareFilter>({});
  protected readonly tree = signal<CategoryNode[]>([]);
  protected readonly facets = signal<HardwareFacets | null>(null);
  protected readonly items = signal<ComponentSummary[] | null>(null);
  protected readonly total = signal(0);
  protected readonly error = signal<string | null>(null);
  protected readonly suggestions = signal<Suggestion[]>([]);
  protected readonly adding = signal<ComponentSummary | null>(null);
  private readonly expanded = signal<ReadonlySet<string>>(new Set());

  protected readonly page = computed(() => this.filters().page ?? 1);
  protected readonly pages = computed(() => Math.ceil(this.total() / PAGE_SIZE));
  protected readonly active = computed(() => Object.keys(this.filters()).some((k) => k !== 'page'));

  ngOnInit(): void {
    this.filters.set(this.fromUrl());
    this.load
      .pipe(
        switchMap(() =>
          this.hardware.search({ ...this.filters(), page_size: PAGE_SIZE }).pipe(
            catchError((error: unknown) => {
              this.error.set(apiErrorMessage(error));
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe((result) => {
        this.error.set(null);
        this.items.set(result.items);
        this.total.set(result.total);
      });
    this.suggestInput
      .pipe(
        debounceTime(150),
        switchMap((q) => this.hardware.suggest(q).pipe(catchError(() => EMPTY))),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe((list) => this.suggestions.set(list));
    this.hardware.categoryTree().subscribe({ next: (tree) => this.tree.set(tree) });
    this.hardware.facets().subscribe({ next: (facets) => this.facets.set(facets) });
    this.load.next();
  }

  protected visibleChildren(node: CategoryNode): CategoryNode[] {
    return (node.children ?? []).filter((c) => c.count > 0);
  }

  protected isOpen(node: CategoryNode): boolean {
    const category = this.filters().category;
    return this.expanded().has(node.slug) || (node.children ?? []).some((c) => c.slug === category);
  }

  protected toggle(node: CategoryNode): void {
    this.expanded.update((set) => {
      const next = new Set(set);
      if (!next.delete(node.slug)) next.add(node.slug);
      return next;
    });
  }

  protected patch(change: Partial<HardwareFilter>, keepPage = false): void {
    const merged: HardwareFilter = { ...this.filters(), ...change };
    if (!keepPage) delete merged.page;
    for (const key of Object.keys(merged) as (keyof HardwareFilter)[]) {
      const value = merged[key];
      if (value === '' || value === undefined || value === false || (Array.isArray(value) && !value.length)) {
        delete merged[key];
      }
    }
    this.filters.set(merged);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { ...merged }, replaceUrl: true });
    this.load.next();
  }

  protected onSearch(q: string): void {
    this.patch({ q });
    if (q.trim().length >= 2) this.suggestInput.next(q);
    else this.suggestions.set([]);
  }

  protected onBlur(event: FocusEvent): void {
    const within = (event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null);
    if (!within) this.suggestions.set([]);
  }

  protected flag(key: (typeof FLAGS)[number], on: boolean): void {
    this.patch({ [key]: on });
  }

  protected number(text: string): number | undefined {
    return text === '' || Number.isNaN(Number(text)) ? undefined : Number(text);
  }

  protected hasInterface(value: string): boolean {
    return this.filters().interface?.includes(value) ?? false;
  }

  protected toggleInterface(value: string): void {
    const current = this.filters().interface ?? [];
    this.patch({
      interface: current.includes(value) ? current.filter((i) => i !== value) : [...current, value],
    });
  }

  protected reset(): void {
    this.filters.set({});
    void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    this.load.next();
  }

  private fromUrl(): HardwareFilter {
    const params = this.route.snapshot.queryParamMap;
    const result: HardwareFilter = {};
    for (const key of TEXT_KEYS) {
      const value = params.get(key);
      if (value) result[key] = value;
    }
    for (const key of FLAGS) if (params.get(key) === 'true') result[key] = true;
    const interfaces = params.getAll('interface');
    if (interfaces.length) result.interface = interfaces;
    for (const key of ['voltage', 'min_gpio', 'page'] as const) {
      const value = this.number(params.get(key) ?? '');
      if (value !== undefined) result[key] = value;
    }
    return result;
  }
}
