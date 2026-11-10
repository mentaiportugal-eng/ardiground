import { SkeletonCards, Spinner } from '../shared/loading';
import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { catchError, of, switchMap } from 'rxjs';
import { apiErrorMessage, ProjectExample, ProjectsApi, WorkspaceApi } from '../core/api';
import { desktopBridge } from '../core/desktop';
import { TEMPLATES } from '../core/templates';
import { TranslatePipe } from '../core/i18n';

@Component({
  selector: 'app-templates',
  imports: [RouterLink, TranslatePipe, SkeletonCards, Spinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1>{{ 'Examples and templates' | t }}</h1>
          <p>{{ 'Open a working example, or start from an idea and let the AI design it.' | t }}</p>
        </div>
      </header>

      <h2 class="section hand">{{ 'Ready-to-run examples' | t }}</h2>
      <p class="muted intro">{{ 'Circuit and code are included. Opening one makes your own copy to change.' | t }}</p>
      @if (error(); as message) {
        <p class="banner banner-error" role="alert">{{ message | t }}</p>
      }
      @if (!loaded() && !error()) {
        <div class="examples"><app-skeleton-cards [count]="3" [lines]="5" /></div>
      }
      <ul class="examples">
        @for (e of examples(); track e.id) {
          <li class="panel example" [attr.data-example]="e.id">
            <div class="top">
              <h3>{{ e.title | t }}</h3>
              @if (e.simulates) { <span class="badge badge-ok">{{ 'Runs in the simulator' | t }}</span> }
              @else { <span class="badge">{{ 'Compile only' | t }}</span> }
            </div>
            <p>{{ e.blurb | t }}</p>
            <dl>
              <dt>{{ 'Board' | t }}</dt><dd>{{ e.board_name | t }}</dd>
              <dt>{{ 'Parts' | t }}</dt><dd>{{ e.parts.join(', ') | t }}</dd>
              <dt>{{ 'Try this' | t }}</dt><dd>{{ e.try_this | t }}</dd>
            </dl>
            <button type="button" class="btn btn-primary" [disabled]="opening() !== null" [attr.aria-label]="('Open example: ' | t) + e.title" (click)="open(e)">
              @if (opening() === e.id) { <app-spinner /> }
              {{ opening() === e.id ? ('Preparing…' | t) : ('Open example' | t) }}
            </button>
          </li>
        } @empty {
          @if (loaded()) { <li class="muted">{{ 'No examples are available right now.' | t }}</li> }
        }
      </ul>

      <h2 class="section hand">{{ 'Start from an idea' | t }}</h2>
      <p class="muted intro">{{ 'These open in the AI Project Creator, which needs an AI key on this server.' | t }}</p>
      <ul class="grid">
        @for (t of templates; track t.id) {
          <li>
            <a class="sheet" routerLink="/create" [queryParams]="{ template: t.id }" [attr.data-template]="t.id">
              <h3>{{ t.title | t }}</h3>
              <p class="muted">{{ t.blurb | t }}</p>
              <span class="use hand">{{ 'use this idea →' | t }}</span>
            </a>
          </li>
        }
      </ul>
    </div>
  `,
  styles: `
    .section { margin: 22px 0 2px; font-size: 24px; }
    .intro { margin: 0 0 12px; font-size: 13.5px; }
    .banner { margin-bottom: 12px; }
    .examples { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 14px; margin: 0; padding: 0; list-style: none; }
    .example { display: flex; flex-direction: column; gap: 9px; padding: 15px 16px; }
    .example p { margin: 0; color: var(--text-2); font-size: 13.5px; }
    .top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
    h3 { margin: 0; font: 600 15.5px/1.3 var(--sans); }
    dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 12px; margin: 0 0 auto; font-size: 12.5px; }
    dt { color: var(--text-3); }
    dd { margin: 0; overflow-wrap: anywhere; }
    .example .btn { align-self: flex-start; margin-top: 3px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 16px; margin: 0; padding: 0; list-style: none; }
    .sheet {
      display: flex; flex-direction: column; gap: 6px; height: 100%; padding: 18px;
      border-radius: var(--radius-lg); background: var(--paper); color: var(--ink);
      transition: transform var(--fast) var(--ease);
    }
    .sheet ::selection { background: var(--highlight-on-paper); color: var(--ink); }
    .sheet:hover { text-decoration: none; transform: rotate(-0.6deg) translateY(-2px); }
    .sheet .muted { color: var(--ink); opacity: 0.8; }
    .use { margin-top: auto; padding-top: 8px; color: var(--deep-space); font-size: 17px; }
  `,
})
export class TemplatesPage implements OnInit {
  private readonly projects = inject(ProjectsApi);
  private readonly workspace = inject(WorkspaceApi);
  private readonly router = inject(Router);

  protected readonly templates = TEMPLATES;
  protected readonly examples = signal<ProjectExample[]>([]);
  protected readonly loaded = signal(false);
  protected readonly opening = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    this.projects.examples().subscribe({
      next: (list) => {
        this.examples.set(list);
        this.loaded.set(true);
      },
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error));
        this.loaded.set(true);
      },
    });
  }

  protected open(example: ProjectExample): void {
    this.opening.set(example.id);
    this.error.set(null);
    this.projects
      .openExample(example.id)
      .pipe(
        // Compile straight away so the simulator is ready. A server without a toolchain says so there.
        // The desktop app compiles with its own toolchain when Run or Compile is pressed instead.
        switchMap((project) =>
          desktopBridge()?.compile
            ? of(project)
            : this.workspace.compile(project.id).pipe(catchError(() => of(null)), switchMap(() => of(project))),
        ),
      )
      .subscribe({
        next: (project) => void this.router.navigate(['/projects', project.id, example.simulates ? 'playground' : 'circuit']),
        error: (error: unknown) => {
          this.opening.set(null);
          this.error.set(apiErrorMessage(error));
        },
      });
  }
}
