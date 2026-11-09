import { Component, inject, input, OnInit, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { switchMap } from 'rxjs';
import { apiErrorMessage, ComponentSummary, ProjectsApi, ProjectSpec, ProjectSummary } from '../../core/api';
import { TranslatePipe } from '../../core/i18n';

/** Puts a product into one of the user's projects, as a new revision of that project's spec. */
@Component({
  selector: 'app-add-to-project',
  imports: [RouterLink, TranslatePipe],
  template: `
    <div class="scrim" (click)="closed.emit()"></div>
    <div class="dialog panel" role="dialog" aria-modal="true" aria-labelledby="add-title">
      <div class="panel-title"><h2 id="add-title">{{ 'Add' | t }} {{ item().name | t }} {{ 'to a project' | t }}</h2></div>
      <div class="panel-body">
        @if (error(); as message) {
          <p class="banner banner-error" role="alert">{{ message | t }}</p>
        }
        @if (added(); as project) {
          <p class="banner banner-info" role="status">{{ 'Added to' | t }} {{ project.name | t }}.</p>
          <div class="row">
            <a class="btn btn-primary" [routerLink]="['/projects', project.id]">{{ 'Open project' | t }}</a>
            <button type="button" class="btn" (click)="closed.emit()">{{ 'Done' | t }}</button>
          </div>
        } @else if (projects(); as list) {
          @if (list.length) {
            <label class="field">
              <span>{{ 'Project' | t }}</span>
              <select #choice [attr.aria-label]="'Project' | t" data-testid="add-to-project-select">
                @for (p of list; track p.id) { <option [value]="p.id">{{ p.name | t }}</option> }
              </select>
            </label>
            <div class="row">
              <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="add(choice.value)">
                {{ 'Add to project' | t }}
              </button>
              <button type="button" class="btn" (click)="closed.emit()">{{ 'Cancel' | t }}</button>
            </div>
          } @else {
            <p class="muted">{{ 'You don\\'t have a project yet.' | t }}</p>
            <div class="row">
              <a class="btn btn-primary" routerLink="/create">{{ 'Create a project' | t }}</a>
              <button type="button" class="btn" (click)="closed.emit()">{{ 'Cancel' | t }}</button>
            </div>
          }
        }
      </div>
    </div>
  `,
  styles: `
    .scrim { position: fixed; inset: 0; z-index: 40; background: rgb(0 0 0 / 0.45); }
    .dialog {
      position: fixed; z-index: 41; top: 18vh; left: 50%; width: min(440px, calc(100vw - 32px));
      transform: translateX(-50%);
    }
    .panel-body { display: flex; flex-direction: column; gap: 14px; }
    .row { display: flex; gap: 8px; }
  `,
})
export class AddToProject implements OnInit {
  private readonly api = inject(ProjectsApi);

  readonly item = input.required<ComponentSummary>();
  readonly closed = output<void>();

  protected readonly projects = signal<ProjectSummary[] | null>(null);
  protected readonly added = signal<ProjectSummary | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);

  ngOnInit(): void {
    this.api.list({ status: 'active', page_size: 100 }).subscribe({
      next: (page) => this.projects.set(page.items),
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }

  protected add(id: string): void {
    const project = this.projects()?.find((p) => p.id === id);
    if (!project) return;
    this.busy.set(true);
    this.error.set(null);
    this.api
      .get(id)
      .pipe(
        switchMap((detail) =>
          this.api.update(id, { expected_revision: detail.revision, spec: this.withItem(detail.spec) }),
        ),
      )
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.added.set(project);
        },
        error: (error: unknown) => {
          this.busy.set(false);
          this.error.set(error instanceof BoardTaken ? error.message : apiErrorMessage(error));
        },
      });
  }

  private withItem(spec: ProjectSpec): ProjectSpec {
    const slug = this.item().slug;
    if (this.item().category === 'board') {
      // Swapping a board can orphan wires, so that stays in the workspace where it can be reviewed.
      if (spec.board && spec.board.slug !== slug) throw new BoardTaken();
      return { ...spec, board: { slug, rationale: null } };
    }
    const components = spec.components ?? [];
    const taken = new Set(components.map((c) => c.instance_id));
    let n = 1;
    while (taken.has(`part${n}`)) n++;
    return {
      ...spec,
      components: [...components, { instance_id: `part${n}`, slug, quantity: 1, purpose: null }],
    };
  }
}

class BoardTaken extends Error {
  constructor() {
    super('This project already has a board. Change it from the project overview so wiring can be reviewed.');
  }
}
