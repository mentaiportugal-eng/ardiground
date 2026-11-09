import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { apiErrorMessage, ProjectsApi, ProjectStats, ProjectSummary } from '../core/api';
import { AuthService } from '../core/auth';
import { ProjectCard } from '../shared/project-card';
import { TranslatePipe } from '../core/i18n';

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, ProjectCard, TranslatePipe],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1><span class="scribble">{{ 'Welcome back,' | t }} {{ auth.user()?.display_name ?? auth.user()?.username | t }}</span></h1>
          <p>{{ 'Here\\'s what\\'s on your bench.' | t }}</p>
        </div>
        <a class="btn btn-primary" routerLink="/create">{{ 'New project' | t }}</a>
      </header>

      @if (error(); as message) {
        <p class="banner banner-error" role="alert">{{ message | t }}</p>
      }

      @if (stats(); as s) {
        <dl class="stats">
          <div><dt>{{ 'Projects' | t }}</dt><dd class="mono">{{ s.total | t }}</dd></div>
          <div><dt>{{ 'Active' | t }}</dt><dd class="mono">{{ s.active | t }}</dd></div>
          <div><dt>{{ 'Archived' | t }}</dt><dd class="mono">{{ s.archived | t }}</dd></div>
          <div><dt>{{ 'Boards in use' | t }}</dt><dd class="mono">{{ s.boards_in_use | t }}</dd></div>
        </dl>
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
            <a class="btn btn-primary" routerLink="/create">{{ 'New project' | t }}</a>
          </div>
        }
      }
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
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 14px; }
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
