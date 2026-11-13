import { ALREADY_OPEN } from '../core/desktop';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { Icon } from '../shared/icon';
import { SkeletonFiles, Spinner } from '../shared/loading';
import { Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Router, RouterLink } from '@angular/router';
import { apiErrorMessage, CustomBoardApi, ProjectPage, ProjectQuery, ProjectsApi, ProjectSpec, ProjectSummary, StarterKind } from '../core/api';
import { withMonitoringCode } from '../features/project/custom-board/custom-board-model';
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
  imports: [RouterLink, ProjectCard, TranslatePipe, SkeletonFiles, Spinner, Icon, ConfirmDialog],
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
          <div class="board-menu">
            <button type="button" class="btn" data-testid="new-custom-board" [disabled]="creatingBoard()" aria-haspopup="menu"
              [attr.aria-expanded]="boardMenu()" (click)="boardMenu.set(!boardMenu())" (keydown.escape)="boardMenu.set(false)">
              @if (creatingBoard()) { <app-spinner /> } @else { <app-icon name="chip" [size]="15" /> }
              {{ 'New custom board' | t }}</button>
            @if (boardMenu()) {
              <div class="menu" role="menu" (keydown.escape)="boardMenu.set(false)">
                <button type="button" role="menuitem" data-testid="new-board-industrial" (click)="newCustomBoard('industrial')">
                  <strong>{{ 'Industrial controller' | t }}</strong>
                  <span>{{ 'ATmega328P on 24 V, with 5 V and 3.3 V supplies and screw terminals.' | t }}</span></button>
                <button type="button" role="menuitem" data-testid="new-board-monitoring" (click)="newCustomBoard('monitoring')">
                  <strong>{{ 'Monitoring controller' | t }}</strong>
                  <span>{{ 'ESP32 with sensors, alarm relays, GSM alarms and battery backup, and its code.' | t }}</span></button>
              </div>
            }
          </div>
          <a class="btn btn-primary" routerLink="/create">{{ 'New project' | t }}</a>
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
              <app-project-card [project]="project" [selectable]="selecting()" [selected]="isChosen(project.id)" (toggled)="toggle(project.id)" />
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
            <a class="btn btn-primary" routerLink="/create">{{ 'New project' | t }}</a>
          </div>
        }
      }
    </div>
  `,
  styles: `
    .board-menu { position: relative; }
    .board-menu .menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 30; width: 320px; display: flex; flex-direction: column; gap: 2px;
      padding: 6px; border: 1.5px solid var(--border-strong); border-radius: var(--radius); background: var(--surface); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35); }
    .board-menu .menu button { display: flex; flex-direction: column; gap: 2px; padding: 9px 11px; border: 0; border-radius: calc(var(--radius) - 2px);
      background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
    .board-menu .menu button:hover, .board-menu .menu button:focus-visible { background: var(--surface-2); outline: none; }
    .board-menu .menu span { color: var(--text-2); font-size: 13px; }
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
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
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
  protected readonly creatingBoard = signal(false);
  protected readonly boardMenu = signal(false);
  private readonly customBoards = inject(CustomBoardApi);

  /** A new project holding a working custom board to start from, opened in the board builder.
   * A monitoring controller comes with its code. */
  protected async newCustomBoard(kind: StarterKind): Promise<void> {
    this.boardMenu.set(false);
    this.openError.set(null);
    this.creatingBoard.set(true);
    try {
      const name = kind === 'monitoring' ? 'Monitoring controller' : 'Custom board';
      const [project, board] = await Promise.all([
        firstValueFrom(this.projects.create({ name: this.i18n.t(name), description: '', visibility: 'private' })),
        firstValueFrom(this.customBoards.starter(kind)),
      ]);
      let spec: ProjectSpec = { ...project.spec, custom_board: board };
      if (kind === 'monitoring') spec = withMonitoringCode(spec, await firstValueFrom(this.customBoards.monitoringCode(board)));
      await firstValueFrom(this.projects.update(project.id, { expected_revision: project.revision, spec }));
      await this.router.navigate(['/projects', project.id, 'circuit']);
    } catch (error) {
      this.openError.set(apiErrorMessage(error));
    } finally {
      this.creatingBoard.set(false);
    }
  }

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
