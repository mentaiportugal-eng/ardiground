import { ALREADY_OPEN } from '../core/desktop';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { Icon } from '../shared/icon';
import { SkeletonFiles, Spinner } from '../shared/loading';
import { Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Router } from '@angular/router';
import { apiErrorMessage, ProjectPage, ProjectQuery, ProjectsApi, ProjectSummary } from '../core/api';
import { NewProjectDialog } from '../shared/new-project-dialog';
import { ProjectCard } from '../shared/project-card';
import { I18n, TranslatePipe } from '../core/i18n';

const PAGE_SIZE = 24;
const SORTS: Record<string, Pick<ProjectQuery, 'sort' | 'order'>> = {
  recent: { sort: 'updated_at', order: 'desc' },
  created: { sort: 'created_at', order: 'desc' },
  name: { sort: 'name', order: 'asc' },
};

@Component({
  selector: 'app-projects',
  imports: [ProjectCard, TranslatePipe, SkeletonFiles, Spinner, Icon, ConfirmDialog, NewProjectDialog],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1>{{ 'My Projects' | t }}</h1>
          <p>{{ data()?.total ?? '–' | t }} {{ data()?.total === 1 ? 'project' : 'projects' | t }}</p>
        </div>
        <div class="head-actions">
          <label class="btn" [class.busy]="opening()" data-testid="open-file">
            <input class="visually-hidden" type="file" accept=".ardg,application/vnd.ardiground.project+zip" [disabled]="opening()"
              (change)="openFile($any($event.target))" />
            @if (opening()) { <app-spinner /> }
            {{ opening() ? ('Opening…' | t) : ('Open project file' | t) }}
          </label>
          <button type="button" class="btn" data-testid="select-mode" [class.on]="selecting()" [disabled]="!data()?.items?.length && !selecting()"
            (click)="selecting() ? stopSelecting() : startSelecting()">{{ selecting() ? ('Done' | t) : ('Select' | t) }}</button>
          <button type="button" class="btn btn-primary" data-testid="new-project" (click)="newOpen.set(true)">{{ 'New project' | t }}</button>
        </div>
      </header>

      @if (selecting()) {
        <div class="select-bar panel" role="toolbar" [attr.aria-label]="'Selected projects' | t" data-testid="select-bar" (keydown.escape)="stopSelecting()">
          @if (renaming(); as project) {
            <form class="rename" (submit)="$event.preventDefault(); rename(project.id, newName.value)">
              <label class="visually-hidden" for="rename-input">{{ 'New name' | t }}</label>
              <input #newName id="rename-input" data-testid="rename-input" [value]="project.name" maxlength="120" required [disabled]="busy()" (keydown.escape)="renaming.set(null)" />
              <span class="ext mono">.ardg</span>
              <button type="button" class="btn" [disabled]="busy()" (click)="renaming.set(null)">{{ 'Cancel' | t }}</button>
              <button type="submit" class="btn btn-primary" [disabled]="busy()">@if (busy()) { <app-spinner /> } {{ 'Save' | t }}</button>
            </form>
          } @else {
            <span class="count">{{ (chosen().length === 1 ? '1 selected' : '{count} selected') | t: { count: chosen().length } }}</span>
            <span class="bar-actions">
              <button type="button" class="btn" (click)="allOnPage() ? clearSelection() : selectPage()">{{ (allOnPage() ? 'Clear selection' : 'Select all') | t }}</button>
              <button type="button" class="btn" data-testid="rename-selected" [disabled]="chosen().length !== 1" (click)="startRename()">{{ 'Rename' | t }}</button>
              <button type="button" class="btn btn-danger" data-testid="delete-selected" [disabled]="!chosen().length" (click)="confirmDelete.set(true)">{{ 'Delete' | t }}</button>
              <button type="button" class="icon-btn close-select" data-testid="close-select" [attr.aria-label]="'Cancel selection' | t" [title]="'Cancel selection' | t" (click)="stopSelecting()">
                <app-icon name="x" [size]="16" />
              </button>
            </span>
          }
        </div>
      }
      @if (menu(); as m) {
        <div class="ctx-backdrop" (click)="menu.set(null)" (contextmenu)="$event.preventDefault(); menu.set(null)"></div>
        <ul class="ctx" role="menu" data-testid="project-menu" [style.left.px]="m.x" [style.top.px]="m.y" (keydown.escape)="menu.set(null)">
          <li role="none"><button type="button" role="menuitem" data-testid="menu-open" (click)="menuOpen(m.project)">{{ 'Open' | t }}</button></li>
          <li role="none"><button type="button" role="menuitem" data-testid="menu-rename" (click)="menuRename(m.project)">{{ 'Rename' | t }}</button></li>
          <li role="none"><button type="button" role="menuitem" data-testid="menu-select" (click)="menuSelect(m.project)">{{ 'Select' | t }}</button></li>
          <li role="none"><button type="button" role="menuitem" class="danger" data-testid="menu-delete" (click)="menuDelete(m.project)">{{ 'Delete' | t }}</button></li>
        </ul>
      }
      <app-confirm-dialog [open]="confirmDelete()" [danger]="true" [busy]="busy()" confirmLabel="Delete"
        [title]="chosen().length === 1 ? 'Delete {name}?' : 'Delete {count} projects?'"
        [message]="deleteMessage()"
        [params]="{ name: (chosen()[0]?.name ?? '') + '.ardg', count: chosen().length }"
        (confirmed)="deleteSelected()" (cancelled)="confirmDelete.set(false)" />
      @if (openError(); as message) {
        <p class="banner banner-error" role="alert" data-testid="open-file-error">{{ message | t }}</p>
      }

      <div class="filters">
        <input type="search" [placeholder]="'Search name or description' | t" [attr.aria-label]="'Search projects' | t"
          [value]="q()" (input)="onSearch($any($event.target).value)" />
        <select [attr.aria-label]="'Status' | t" [value]="status()" (change)="onStatus($any($event.target).value)">
          <option value="active">{{ 'Active' | t }}</option>
          <option value="archived">{{ 'Archived' | t }}</option>
          <option value="">{{ 'All' | t }}</option>
        </select>
        <select [attr.aria-label]="'Sort' | t" [value]="sort()" (change)="onSort($any($event.target).value)">
          <option value="recent">{{ 'Last modified' | t }}</option>
          <option value="created">{{ 'Newest' | t }}</option>
          <option value="name">{{ 'Name' | t }}</option>
        </select>
      </div>

      @if (error(); as message) {
        <p class="banner banner-error" role="alert">{{ message | t }}</p>
      }

      @if (!data() && !error()) {
        <div class="grid"><app-skeleton-files [count]="12" /></div>
      }
      @if (data(); as result) {
        @if (result.items.length) {
          <div class="grid">
            @for (project of result.items; track project.id) {
              <app-project-card [project]="project" [selectable]="selecting()" [selected]="isChosen(project.id)" [actions]="true" (toggled)="toggle(project.id)" (menu)="showMenu(project, $event)" />
            }
          </div>
          @if (result.total > result.page_size) {
            <nav class="pager" [attr.aria-label]="'Pages' | t">
              <button class="btn" type="button" [disabled]="page() <= 1" (click)="goTo(page() - 1)">{{ 'Previous' | t }}</button>
              <span class="mono faint">{{ page() | t }} / {{ lastPage(result) | t }}</span>
              <button class="btn" type="button" [disabled]="page() >= lastPage(result)" (click)="goTo(page() + 1)">{{ 'Next' | t }}</button>
            </nav>
          }
        } @else if (q() || status() !== 'active') {
          <div class="empty"><h2>{{ 'No matching projects' | t }}</h2><p>{{ 'Try a different search or status.' | t }}</p></div>
        } @else {
          <div class="empty">
            <h2>{{ 'No projects yet' | t }}</h2>
            <p>{{ 'Describe an idea to get started.' | t }}</p>
            <button type="button" class="btn btn-primary" data-testid="new-project" (click)="newOpen.set(true)">{{ 'New project' | t }}</button>
          </div>
        }
      }
    </div>
    <app-new-project-dialog [open]="newOpen()" (closed)="newOpen.set(false)" />
  `,
  styles: `
    .ctx-backdrop { position: fixed; inset: 0; z-index: 90; }
    .ctx {
      position: fixed; z-index: 91; min-width: 170px; margin: 0; padding: 4px; list-style: none;
      background: var(--bg-2); border: 1px solid var(--border-strong); border-radius: var(--radius-lg); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
    }
    .ctx button { display: block; width: 100%; padding: 8px 12px; border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .ctx button:hover, .ctx button:focus-visible { background: var(--surface); }
    .ctx .danger { color: #f87171; }
    .head-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .head-actions .btn.on { border-color: var(--tangerine); color: var(--tangerine); }
    .select-bar {
      position: sticky; top: 8px; z-index: 5; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 10px; margin-bottom: 14px; padding: 10px 14px; border-color: var(--tangerine);
    }
    .select-bar .count, .select-bar .question { font-weight: 600; }
    .bar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .close-select { margin-left: 4px; }
    .rename { display: flex; flex: 1; flex-wrap: wrap; align-items: center; gap: 8px; }
    .rename input { flex: 1; min-width: 200px; }
    .rename .ext { color: var(--text-3); }
    .head-actions label { cursor: pointer; }
    .head-actions label:focus-within { outline: 2px solid var(--sunflower); outline-offset: 2px; }
    .head-actions .busy { opacity: 0.6; pointer-events: none; }
    .filters { display: grid; grid-template-columns: minmax(0, 1fr) 140px 160px; gap: 10px; margin-bottom: 18px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 14px; }
    .pager { display: flex; align-items: center; justify-content: center; gap: 14px; margin-top: 22px; }
    .banner { margin-bottom: 16px; }
    @media (max-width: 720px) { .filters { grid-template-columns: 1fr 1fr; } .filters input { grid-column: 1 / -1; } }
  `,
})
export class ProjectsPage implements OnInit, OnDestroy {
  private readonly projects = inject(ProjectsApi);
  private readonly router = inject(Router);
  protected readonly opening = signal(false);
  protected readonly openError = signal<string | null>(null);
  protected readonly newOpen = signal(false);

  /** Opens a `.ardg` file as a new private project and goes to it. */
  protected openFile(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.openError.set(null);
    this.opening.set(true);
    this.projects.openFile(file).subscribe({
      next: ({ project, existing }) =>
        void this.router.navigate(['/projects', project.id], existing ? { state: { notice: ALREADY_OPEN } } : {}),
      error: (error: unknown) => {
        this.opening.set(false);
        this.openError.set(apiErrorMessage(error));
      },
    });
  }
  private timer?: ReturnType<typeof setTimeout>;

  protected readonly q = signal('');
  protected readonly status = signal<'active' | 'archived' | ''>('active');
  protected readonly sort = signal('recent');
  protected readonly page = signal(1);
  protected readonly data = signal<ProjectPage | null>(null);
  private readonly i18n = inject(I18n);

  // ---- Selection mode: tiles toggle instead of opening; the bar renames and deletes.
  protected readonly selecting = signal(false);
  private readonly selectedIds = signal<ReadonlySet<string>>(new Set());
  protected readonly renaming = signal<ProjectSummary | null>(null);
  protected readonly confirmDelete = signal(false);
  protected readonly deleteMessage = computed(() =>
    this.chosen().length === 1
      ? "The project, its versions and its builds are deleted. This can't be undone."
      : "These projects, their versions and their builds are deleted. This can't be undone.",
  );
  protected readonly busy = signal(false);
  protected readonly chosen = computed(() => (this.data()?.items ?? []).filter((p) => this.selectedIds().has(p.id)));
  protected readonly allOnPage = computed(() => {
    const items = this.data()?.items ?? [];
    return items.length > 0 && items.every((p) => this.selectedIds().has(p.id));
  });

  // ---- Right click on a project: Open, Rename, Select or Delete it.
  protected readonly menu = signal<{ project: ProjectSummary; x: number; y: number } | null>(null);

  protected showMenu(project: ProjectSummary, at: { x: number; y: number }): void {
    // Keep the menu inside the window.
    this.menu.set({ project, x: Math.min(at.x, window.innerWidth - 190), y: Math.min(at.y, window.innerHeight - 190) });
  }

  protected menuOpen(project: ProjectSummary): void {
    this.menu.set(null);
    void this.router.navigate(['/projects', project.id]);
  }

  protected menuSelect(project: ProjectSummary): void {
    this.menu.set(null);
    this.selecting.set(true);
    this.selectedIds.set(new Set([project.id]));
  }

  protected menuRename(project: ProjectSummary): void {
    this.menuSelect(project);
    this.startRename();
  }

  protected menuDelete(project: ProjectSummary): void {
    this.menuSelect(project);
    this.confirmDelete.set(true);
  }

  protected startSelecting(): void {
    this.selecting.set(true);
  }

  protected stopSelecting(): void {
    this.selecting.set(false);
    this.clearSelection();
  }

  protected isChosen(id: string): boolean {
    return this.selectedIds().has(id);
  }

  protected toggle(id: string): void {
    const next = new Set(this.selectedIds());
    if (!next.delete(id)) next.add(id);
    this.selectedIds.set(next);
    this.renaming.set(null);
    this.confirmDelete.set(false);
  }

  protected selectPage(): void {
    this.selectedIds.set(new Set((this.data()?.items ?? []).map((p) => p.id)));
  }

  protected clearSelection(): void {
    this.selectedIds.set(new Set());
    this.renaming.set(null);
    this.confirmDelete.set(false);
  }

  protected startRename(): void {
    const [project] = this.chosen();
    if (project) this.renaming.set(project);
    setTimeout(() => (document.getElementById('rename-input') as HTMLInputElement | null)?.select());
  }

  protected async rename(id: string, name: string): Promise<void> {
    const project = this.chosen().find((p) => p.id === id);
    const trimmed = name.trim().replace(/\.ardg$/i, '');
    if (!project || !trimmed || trimmed === project.name) {
      this.renaming.set(null);
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.projects.update(id, { expected_revision: project.revision, name: trimmed }));
      // A finished rename starts a fresh selection, so a later Delete can't catch it by surprise.
      this.clearSelection();
      this.fetch();
    } catch (error: unknown) {
      this.error.set(apiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async deleteSelected(): Promise<void> {
    const targets = this.chosen();
    this.busy.set(true);
    this.error.set(null);
    const failed: string[] = [];
    for (const project of targets) {
      try {
        await firstValueFrom(this.projects.delete(project.id));
      } catch {
        failed.push(project.name);
      }
    }
    this.busy.set(false);
    this.confirmDelete.set(false);
    this.selectedIds.set(new Set(targets.filter((p) => failed.includes(p.name)).map((p) => p.id)));
    if (failed.length) this.error.set(this.i18n.t('Some projects could not be deleted: {names}', { names: failed.join(', ') }));
    else this.stopSelecting();
    this.fetch();
  }
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    this.fetch();
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }

  protected lastPage(result: ProjectPage): number {
    return Math.max(1, Math.ceil(result.total / result.page_size));
  }

  protected onSearch(value: string): void {
    this.q.set(value);
    this.page.set(1);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fetch(), 250);
  }

  protected onStatus(value: 'active' | 'archived' | ''): void {
    this.status.set(value);
    this.goTo(1);
  }

  protected onSort(value: string): void {
    this.sort.set(value);
    this.goTo(1);
  }

  protected goTo(page: number): void {
    this.page.set(page);
    this.fetch();
  }

  private fetch(): void {
    this.projects
      .list({
        q: this.q(),
        status: this.status(),
        ...SORTS[this.sort()],
        page: this.page(),
        page_size: PAGE_SIZE,
      })
      .subscribe({
        next: (data) => {
          this.error.set(null);
          this.data.set(data);
        },
        error: (error: unknown) => this.error.set(apiErrorMessage(error)),
      });
  }
}
