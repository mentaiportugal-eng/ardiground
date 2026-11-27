import { SkeletonFiles } from '../shared/loading';
import { Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { TourService } from '../core/tour';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { apiErrorMessage, ProjectsApi, ProjectStats, ProjectSummary } from '../core/api';
import { AuthService } from '../core/auth';
import { NewProjectDialog } from '../shared/new-project-dialog';
import { ProjectCard } from '../shared/project-card';
import { LocalDatePipe, TranslatePipe } from '../core/i18n';
import { Icon, IconName } from '../shared/icon';

const HOME_TOUR = {
  id: 'home',
  steps: [
    { target: 'new-project', title: 'Start a project', text: 'Begin from scratch, open a ready example, or describe what you want and let the AI pick the parts.' },
    { target: 'recent', title: 'Your projects', text: 'The latest ones you worked on. Each card shows its board and how many parts it has.' },
    { target: 'shortcuts', title: 'Shortcuts', text: 'Straight to the AI creator, your own PCB, the parts library and what others shared.' },
    { target: 'menu', title: 'The menu', text: 'Everything is grouped here: your work, creating, learning with challenges, and the parts library.' },
    { target: 'help', title: 'This tour, any time', text: 'Pages with a tour show this button. Press it to see the tour again.' },
  ],
};

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, ProjectCard, TranslatePipe, LocalDatePipe, Icon, SkeletonFiles, NewProjectDialog],
  template: `
    <div class="page">
      <section class="hero">
        <div>
          <span class="eyebrow">{{ 'Overview' | t }} · {{ today | localDate: 'EEEE, d MMM' }}</span>
          <h1>{{ 'Welcome back,' | t }} {{ auth.user()?.display_name ?? auth.user()?.username | t }}</h1>
          <p>{{ 'Here\\'s what\\'s on your bench.' | t }}</p>
        </div>
        <div class="hero-actions" data-tour="new-project">
          <a class="btn" routerLink="/templates"><app-icon name="template" [size]="16" /> {{ 'Explore examples' | t }}</a>
          <button type="button" class="btn btn-primary" data-testid="new-project" (click)="newOpen.set(true)"><app-icon name="plus" [size]="16" /> {{ 'New project' | t }}</button>
        </div>
      </section>

      @if (error(); as message) {
        <p class="banner banner-error" role="alert">{{ message | t }}</p>
      }

      <div class="layout">
        <div class="main" data-tour="recent">
          @if (!recent() && !error()) {
            <div class="section-head"><span class="skeleton sk-heading"></span></div>
            <div class="grid"><app-skeleton-files [count]="6" /></div>
          }
          @if (recent(); as projects) {
            <div class="section-head">
              <span class="eyebrow">{{ 'Recent projects' | t }}</span>
              @if (projects.length) {
                <a class="more" routerLink="/projects">{{ 'View all' | t }} →</a>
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
        </div>

        <aside class="side">
          <section class="card">
            <span class="eyebrow">{{ 'Your bench' | t }}</span>
            @if (stats(); as s) {
              <dl class="stats">
                <div><dt>{{ 'Projects' | t }}</dt><dd>{{ s.total | t }}</dd></div>
                <div><dt>{{ 'Active' | t }}</dt><dd>{{ s.active | t }}</dd></div>
                <div><dt>{{ 'Archived' | t }}</dt><dd>{{ s.archived | t }}</dd></div>
                <div><dt>{{ 'Boards in use' | t }}</dt><dd>{{ s.boards_in_use | t }}</dd></div>
              </dl>
            } @else if (!error()) {
              <dl class="stats" aria-hidden="true">
                @for (_ of [1, 2, 3, 4]; track $index) {
                  <div><dt><span class="skeleton sk-label"></span></dt><dd><span class="skeleton sk-number"></span></dd></div>
                }
              </dl>
            }
          </section>

          <section class="card" data-tour="shortcuts">
            <span class="eyebrow">{{ 'Shortcuts' | t }}</span>
            <nav class="shortcuts">
              @for (s of shortcuts; track s.path) {
                <a [routerLink]="s.path">
                  <span class="sc-icon"><app-icon [name]="s.icon" [size]="18" /></span>
                  <span class="sc-text"><strong>{{ s.label | t }}</strong><span>{{ s.hint | t }}</span></span>
                </a>
              }
            </nav>
          </section>
        </aside>
      </div>
      <app-new-project-dialog [open]="newOpen()" (closed)="newOpen.set(false)" />
    </div>
  `,
  styles: `
    .hero {
      display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; margin-bottom: 24px; padding: 24px 26px;
      border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: var(--shadow-sm);
      background:
        radial-gradient(circle, color-mix(in srgb, var(--text) 9%, transparent) 1px, transparent 1.2px) 0 0 / 16px 16px,
        linear-gradient(120deg, var(--surface) 40%, color-mix(in srgb, var(--accent) 9%, var(--surface)));
    }
    .hero h1 { margin-top: 8px; font-size: 28px; }
    .hero p { margin-top: 4px; color: var(--text-2); }
    .hero-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 24px; align-items: start; }
    .section-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
    .more { font-size: 13px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 14px; }
    .side { display: flex; flex-direction: column; gap: 16px; }
    .card { padding: 16px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-sm); }
    .stats { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; margin: 12px 0 0; overflow: hidden; border: 1px solid var(--border); border-radius: var(--radius); background: var(--border); }
    .stats div { padding: 10px 12px; background: var(--surface); }
    dt { color: var(--text-3); font-size: 11.5px; }
    dd { margin: 2px 0 0; font: 650 22px/1.2 var(--sans); letter-spacing: -0.02em; }
    .shortcuts { display: flex; flex-direction: column; gap: 2px; margin-top: 10px; }
    .shortcuts a { display: flex; align-items: center; gap: 12px; padding: 8px; border-radius: var(--radius); color: var(--text); }
    .shortcuts a:hover { background: var(--surface-2); text-decoration: none; }
    .sc-icon { display: grid; flex: none; width: 34px; height: 34px; place-items: center; border-radius: var(--radius); background: var(--accent-dim); color: var(--accent-text); }
    .sc-text { display: flex; flex-direction: column; min-width: 0; line-height: 1.3; }
    .sc-text strong { font-size: 13px; font-weight: 600; }
    .sc-text span { color: var(--text-3); font-size: 12px; }
    .sk-label { display: block; width: 60%; height: 11px; margin-top: 3px; }
    .sk-number { display: block; width: 40px; height: 24px; margin-top: 6px; }
    .sk-heading { display: block; width: 160px; height: 14px; }
    .banner { margin-bottom: 16px; }
    @media (max-width: 1080px) { .layout { grid-template-columns: 1fr; } .side { display: grid; grid-template-columns: 1fr 1fr; } }
    @media (max-width: 720px) {
      .hero { flex-direction: column; align-items: flex-start; padding: 18px; }
      .side { grid-template-columns: 1fr; }
    }
  `,
})
export class DashboardPage implements OnInit, OnDestroy {
  private readonly tours = inject(TourService);
  protected readonly auth = inject(AuthService);
  private readonly projects = inject(ProjectsApi);

  protected readonly newOpen = signal(false);
  protected readonly today = new Date().toISOString();
  protected readonly shortcuts: { path: string; label: string; hint: string; icon: IconName }[] = [
    { path: '/create', label: 'AI Project Creator', hint: 'Describe it, get a project', icon: 'bulb' },
    { path: '/create/board', label: 'Custom PCB', hint: 'Design your own board', icon: 'chip' },
    { path: '/hardware', label: 'Hardware Library', hint: 'Parts with datasheet values', icon: 'cube' },
    { path: '/community', label: 'Community', icon: 'compass', hint: 'Projects others shared' },
  ];
  protected readonly stats = signal<ProjectStats | null>(null);
  protected readonly recent = signal<ProjectSummary[] | null>(null);
  protected readonly error = signal<string | null>(null);

  ngOnDestroy(): void {
    this.tours.unregister(HOME_TOUR.id);
  }

  ngOnInit(): void {
    this.tours.register(HOME_TOUR);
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
