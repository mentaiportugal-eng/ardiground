import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProjectSummary } from '../core/api';
import { I18n, LocalDatePipe, TranslatePipe } from '../core/i18n';

/**
 * A project shown like a file in a file browser: the project icon, its name as a file name in
 * Ardiground's project format (.ardg), and when it last changed. Board and parts are in the
 * hover text.
 */
@Component({
  selector: 'app-project-card',
  imports: [RouterLink, TranslatePipe, LocalDatePipe, NgTemplateOutlet],
  template: `
    @if (selectable()) {
      <button type="button" class="file" [class.selected]="selected()" [class.archived]="project().status === 'archived'"
        [attr.aria-pressed]="selected()" [attr.data-project]="project().id" [title]="hint()" (click)="toggled.emit()" (contextmenu)="openMenu($event)">
        <span class="tick" aria-hidden="true">@if (selected()) { <svg viewBox="0 0 12 10" width="12" height="10"><path d="M1.5 5.2l3 3L10.5 1.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg> }</span>
        <ng-container *ngTemplateOutlet="body" />
      </button>
    } @else {
      <a class="file" [class.archived]="project().status === 'archived'" [routerLink]="['/projects', project().id]" [title]="hint()" [attr.data-project]="project().id" (contextmenu)="openMenu($event)">
        <ng-container *ngTemplateOutlet="body" />
      </a>
    }
    <ng-template #body>
      <img class="icon" src="images/project-file.svg" alt="" width="68" height="80" loading="lazy" decoding="async" />
      <span class="name"><span class="base">{{ project().name | t }}</span><span class="ext">.ardg</span></span>
      <span class="meta">{{ project().updated_at | localDate: 'MMM d, y, HH:mm' }}</span>
      @if (project().status === 'archived') { <span class="badge">{{ 'archived' | t }}</span> }
    </ng-template>
  `,
  styles: `
    .file {
      display: flex; flex-direction: column; align-items: center; gap: 6px; height: 100%; padding: 14px 10px 12px;
      border: 1.5px solid transparent; border-radius: var(--radius-lg); color: inherit; text-align: center;
      transition: background-color var(--fast) var(--ease), border-color var(--fast) var(--ease);
    }
    button.file { position: relative; width: 100%; background: none; font: inherit; cursor: pointer; }
    .file:hover { background: var(--surface); border-color: var(--border); text-decoration: none; }
    .file.selected { background: var(--accent-dim); border-color: var(--tangerine); }
    .tick {
      position: absolute; top: 10px; left: 10px; display: grid; place-items: center; width: 20px; height: 20px;
      border: 1.5px solid var(--border-strong); border-radius: 5px 3px 6px 3px / 3px 6px 3px 5px; background: var(--bg-2); color: var(--ink);
    }
    .selected .tick { border-color: var(--tangerine); background: var(--tangerine); }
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
  /** Selection mode: the tile toggles instead of opening the project. */
  readonly selectable = input(false);
  readonly selected = input(false);
  readonly toggled = output<void>();
  /** True where a right click should offer actions on the project (the Projects page). */
  readonly actions = input(false);
  /** A right click: where the pointer is, for the page to show its action menu. */
  readonly menu = output<{ x: number; y: number }>();

  protected openMenu(event: MouseEvent): void {
    if (!this.actions()) return;
    event.preventDefault();
    this.menu.emit({ x: event.clientX, y: event.clientY });
  }
  private readonly i18n = inject(I18n);

  protected readonly hint = computed(() => {
    const p = this.project();
    const board = p.board?.name ?? this.i18n.t('No board selected');
    const parts = `${p.component_count} ${this.i18n.t(p.component_count === 1 ? 'component' : 'components')}`;
    return `${p.name}.ardg · ${board} · ${parts}`;
  });
}
