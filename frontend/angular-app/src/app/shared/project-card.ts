import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProjectSummary } from '../core/api';
import { LocalDatePipe, TranslatePipe } from '../core/i18n';

/**
 * A project shown like a file in a file browser: the project icon, its name as a file name in
 * Ardiground's project format (.ardg), and when it last changed. Board and parts are in the
 * hover text.
 */
@Component({
  selector: 'app-project-card',
  imports: [RouterLink, TranslatePipe, LocalDatePipe],
  template: `
    <a class="file" [class.archived]="project().status === 'archived'" [routerLink]="['/projects', project().id]"
      [title]="project().name + '.ardg · ' + ((project().board?.name ?? 'No board selected') | t) + ' · ' + project().component_count + ' ' + ((project().component_count === 1 ? 'component' : 'components') | t)">
      <img class="icon" src="images/project-file.svg" alt="" width="68" height="80" loading="lazy" decoding="async" />
      <span class="name"><span class="base">{{ project().name | t }}</span><span class="ext">.ardg</span></span>
      <span class="meta">{{ project().updated_at | localDate: 'MMM d, y, HH:mm' }}</span>
      @if (project().status === 'archived') { <span class="badge">{{ 'archived' | t }}</span> }
    </a>
  `,
  styles: `
    .file {
      display: flex; flex-direction: column; align-items: center; gap: 6px; height: 100%; padding: 14px 10px 12px;
      border: 1.5px solid transparent; border-radius: var(--radius-lg); color: inherit; text-align: center;
      transition: background-color var(--fast) var(--ease), border-color var(--fast) var(--ease);
    }
    .file:hover { background: var(--surface); border-color: var(--border); text-decoration: none; }
    .file:focus-visible { outline: 2px solid var(--tangerine); outline-offset: 2px; }
    .icon { display: block; width: 68px; height: auto; margin-bottom: 4px; transition: transform var(--fast) var(--ease); }
    .file:hover .icon { transform: translateY(-2px); }
    .name {
      display: -webkit-box; overflow: hidden; max-width: 100%; font-size: 13.5px; font-weight: 600; line-height: 1.3;
      overflow-wrap: anywhere; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
    }
    .ext { color: var(--text-3); font-weight: 400; }
    .meta { color: var(--text-3); font-size: 11.5px; }
    .archived .icon { opacity: 0.45; filter: grayscale(0.6); }
  `,
})
export class ProjectCard {
  readonly project = input.required<ProjectSummary>();
}
