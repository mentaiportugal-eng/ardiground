import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProjectSummary } from '../core/api';
import { LocalDatePipe, TranslatePipe } from '../core/i18n';

const MAX_NODES = 12;

/** The thumbnail is drawn from the project's real data: one node per component, up to a cap. */
@Component({
  selector: 'app-project-card',
  imports: [RouterLink, TranslatePipe, LocalDatePipe],
  template: `
    <a class="card" [routerLink]="['/projects', project().id]">
      <svg class="thumb" viewBox="0 0 280 72" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <rect x="16" y="20" width="44" height="32" rx="3" class="chip"
          [class.chip-set]="project().board" />
        @for (node of nodes(); track node.x) {
          <path class="wire" [attr.d]="'M60 36 H' + (node.x - 16) + ' L' + node.x + ' ' + node.y" />
          <circle class="node" [attr.cx]="node.x" [attr.cy]="node.y" r="3.5" />
        }
      </svg>
      <div class="body">
        <div class="top">
          <h3>{{ project().name | t }}</h3>
          @if (project().status === 'archived') {
            <span class="badge">{{ 'archived' | t }}</span>
          }
        </div>
        <p class="meta mono">
          <span>{{ project().board?.name ?? ('No board selected' | t) }}</span>
        </p>
        <p class="meta foot">
          <span>{{ project().component_count | t }} {{ 'component' | t }}{{ project().component_count === 1 ? '' : 's' | t }}</span>
          <span>{{ project().updated_at | localDate: 'MMM d, y, HH:mm' }}</span>
        </p>
      </div>
    </a>
  `,
  styles: `
    .card {
      display: block; height: 100%; overflow: hidden; border: 1px solid var(--border);
      border-radius: var(--radius); background: var(--surface); color: inherit;
      transition: border-color 120ms;
    }
    .card:hover { border-color: var(--accent); text-decoration: none; }
    .thumb { display: block; width: 100%; height: 72px; border-bottom: 1px solid var(--border); background: var(--bg-2); }
    .chip { fill: none; stroke: var(--border-strong); stroke-dasharray: 3 3; }
    .chip-set { fill: var(--accent-dim); stroke: var(--accent); stroke-dasharray: none; }
    .wire { fill: none; stroke: var(--border-strong); }
    .node { fill: var(--gold); }
    .body { padding: 12px 14px; }
    .top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    h3 { overflow: hidden; margin: 0; font-size: 14px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
    .meta { margin-top: 3px; color: var(--text-2); font-size: 12px; }
    .foot { display: flex; justify-content: space-between; gap: 8px; margin-top: 10px; color: var(--text-3); }
  `,
})
export class ProjectCard {
  readonly project = input.required<ProjectSummary>();

  protected readonly nodes = computed(() => {
    const count = Math.min(this.project().component_count, MAX_NODES);
    return Array.from({ length: count }, (_, i) => ({
      x: 108 + i * 13.5,
      y: i % 2 === 0 ? 20 : 52,
    }));
  });
}
