import { SkeletonFiles } from '../shared/loading';
import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { apiErrorMessage, ProjectsApi, ProjectStats, ProjectSummary } from '../core/api';
import { AuthService } from '../core/auth';
import { NewProjectDialog } from '../shared/new-project-dialog';
import { ProjectCard } from '../shared/project-card';
import { TranslatePipe } from '../core/i18n';

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, ProjectCard, TranslatePipe, SkeletonFiles, NewProjectDialog],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1><span class="scribble">{{ 'Welcome back,' | t }} {{ auth.user()?.display_name ?? auth.user()?.username | t }}</span></h1>
          <p>{{ 'Here\\'s what\\'s on your bench.' | t }}</p>
        </div>
        <button type="button" class="btn btn-primary" data-testid="new-project" (click)="newOpen.set(true)">{{ 'New project' | t }}</button>
      </header>

      @if (error(); as message) {
        <p class="banner banner-error" role="alert">{{ message | t }}</p>
      }

      @if (!stats() && !error()) {
        <dl class="stats" aria-hidden="true">
          @for (_ of [1, 2, 3, 4]; track $index) {
            <div><dt><span class="skeleton sk-label"></span></dt><dd><span class="skeleton sk-number"></span></dd></div>
          }
        </dl>
      }
      @if (stats(); as s) {
        <dl class="stats">
          <div><dt>{{ 'Projects' | t }}</dt><dd class="mono">{{ s.total | t }}</dd></div>
          <div><dt>{{ 'Active' | t }}</dt><dd class="mono">{{ s.active | t }}</dd></div>
          <div><dt>{{ 'Archived' | t }}</dt><dd class="mono">{{ s.archived | t }}</dd></div>
          <div><dt>{{ 'Boards in use' | t }}</dt><dd class="mono">{{ s.boards_in_use | t }}</dd></div>
        </dl>
      }

      @if (!recent() && !error()) {
        <div class="section-head"><span class="skeleton sk-heading"></span></div>
        <div class="grid"><app-skeleton-files [count]="6" /></div>
      }
      @if (recent(); as projects) {
        <div class="section-head">
          <h2>{{ 'Recent projects' | t }}</h2>
          @if (projects.length) {
            <a routerLink="/projects">{{ 'View all' | t }}</a>
          }
        </div>
        @if (projects.length) {
          <div class="grid">
            @for (project of projects; track project.id) {
              <app-project-card [project]="project" />
            }
          </div>
        } @else {
          <div class="empty">
            <h2>{{ 'Start your first project' | t }}</h2>
            <p>{{ 'Describe an idea and Ardiground will suggest compatible hardware.' | t }}</p>
            <button type="button" class="btn btn-primary" data-testid="new-project" (click)="newOpen.set(true)">{{ 'New project' | t }}</button>
          </div>
        }
      }
      <app-new-project-dialog [open]="newOpen()" (closed)="newOpen.set(false)" />
    </div>
  `,
  styles: `
    .stats {
      display: grid; grid-template-columns: repeat(4, 1fr); margin: 0 0 28px;
      border: 1.5px solid var(--border); border-radius: var(--radius-lg); background: var(--surface);
    }
    .stats div { padding: 12px 16px; }
    .stats div + div { border-left: 1.5px dashed var(--border); }
    dt { color: var(--text-2); font-size: 12px; }
    dd { margin: 2px 0 0; color: var(--sunflower); font-size: 24px; font-weight: 600; }
    .section-head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 12px; }
    .sk-label { display: block; width: 60%; height: 11px; margin-top: 3px; }
    .sk-number { display: block; width: 40px; height: 24px; margin-top: 6px; }
    .sk-heading { display: block; width: 160px; height: 20px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
    .banner { margin-bottom: 16px; }
    @media (max-width: 720px) {
      .stats { grid-template-columns: repeat(2, 1fr); }
      .stats div:nth-child(3) { border-left: 0; }
      .stats div:nth-child(n + 3) { border-top: 1px solid var(--border); }
    }
  `,
})
export class DashboardPage implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly projects = inject(ProjectsApi);

  protected readonly newOpen = signal(false);
  protected readonly stats = signal<ProjectStats | null>(null);
  protected readonly recent = signal<ProjectSummary[] | null>(null);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    forkJoin({
      stats: this.projects.stats(),
      recent: this.projects.list({ status: 'active', page_size: 6 }),
    }).subscribe({
      next: ({ stats, recent }) => {
        this.stats.set(stats);
        this.recent.set(recent.items);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }
}
