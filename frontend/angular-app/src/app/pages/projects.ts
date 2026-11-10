import { SkeletonCards, Spinner } from '../shared/loading';
import { Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { apiErrorMessage, ProjectPage, ProjectQuery, ProjectsApi } from '../core/api';
import { ProjectCard } from '../shared/project-card';
import { TranslatePipe } from '../core/i18n';

const PAGE_SIZE = 24;
const SORTS: Record<string, Pick<ProjectQuery, 'sort' | 'order'>> = {
  recent: { sort: 'updated_at', order: 'desc' },
  created: { sort: 'created_at', order: 'desc' },
  name: { sort: 'name', order: 'asc' },
};

@Component({
  selector: 'app-projects',
  imports: [RouterLink, ProjectCard, TranslatePipe, SkeletonCards, Spinner],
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
          <a class="btn btn-primary" routerLink="/create">{{ 'New project' | t }}</a>
        </div>
      </header>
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
        <div class="grid"><app-skeleton-cards [count]="6" [thumb]="72" /></div>
      }
      @if (data(); as result) {
        @if (result.items.length) {
          <div class="grid">
            @for (project of result.items; track project.id) {
              <app-project-card [project]="project" />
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
    .head-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .head-actions label { cursor: pointer; }
    .head-actions label:focus-within { outline: 2px solid var(--sunflower); outline-offset: 2px; }
    .head-actions .busy { opacity: 0.6; pointer-events: none; }
    .filters { display: grid; grid-template-columns: minmax(0, 1fr) 140px 160px; gap: 10px; margin-bottom: 18px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 14px; }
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

  /** Opens a `.ardg` file as a new private project and goes to it. */
  protected openFile(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.openError.set(null);
    this.opening.set(true);
    this.projects.openFile(file).subscribe({
      next: (project) => void this.router.navigate(['/projects', project.id]),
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
