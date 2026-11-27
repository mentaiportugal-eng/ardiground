import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProjectSummary } from '../core/api';
import { I18n, LocalDatePipe, TranslatePipe } from '../core/i18n';

/**
 * A project as a card: a small board drawing with the board's name, the project name, when it
 * last changed and how many parts it has.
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
      <span class="thumb" aria-hidden="true">
        <svg viewBox="0 0 120 72" width="120" height="72">
          <rect x="34" y="14" width="52" height="44" rx="4" class="pcb" />
          <rect x="50" y="26" width="20" height="20" rx="2" class="ic" />
          <path d="M34 24H18M34 36H12M34 48H20M86 24h14M86 36h20M86 48h12M56 14V6M64 14V8M56 58v8M64 58v6" class="trace" />
          <circle cx="18" cy="24" r="2.4" class="pad" /><circle cx="12" cy="36" r="2.4" class="pad" /><circle cx="20" cy="48" r="2.4" class="pad" />
          <circle cx="100" cy="24" r="2.4" class="pad" /><circle cx="106" cy="36" r="2.4" class="pad" /><circle cx="98" cy="48" r="2.4" class="pad" />
        </svg>
        @if (project().board; as board) { <span class="board">{{ board.name | t }}</span> }
      </span>
      <span class="info">
        <span class="name">{{ project().name | t }}</span>
        <span class="meta">
          <span>{{ project().updated_at | localDate: 'MMM d, y' }}</span>
          <span class="dot-sep">·</span>
          <span>{{ project().component_count }} {{ (project().component_count === 1 ? 'component' : 'components') | t }}</span>
          @if (project().status === 'archived') { <span class="badge">{{ 'archived' | t }}</span> }
        </span>
      </span>
    </ng-template>
  `,
  styles: `
    .file {
      display: flex; flex-direction: column; height: 100%; overflow: hidden;
      border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-sm);
      color: inherit; text-align: left;
      transition: border-color var(--fast) var(--ease), box-shadow var(--fast) var(--ease), transform var(--fast) var(--ease);
    }
    button.file { position: relative; width: 100%; padding: 0; font: inherit; cursor: pointer; }
    .file:hover { border-color: var(--border-strong); box-shadow: var(--shadow); text-decoration: none; transform: translateY(-1px); }
    .file.selected { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-dim); }
    .tick {
      position: absolute; top: 10px; left: 10px; z-index: 1; display: grid; place-items: center; width: 20px; height: 20px;
      border: 1px solid var(--border-strong); border-radius: 4px; background: var(--surface); color: #fff;
    }
    .selected .tick { border-color: var(--accent); background: var(--accent); }
    .file:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .thumb {
      position: relative; display: grid; place-items: center; height: 108px; border-bottom: 1px solid var(--border);
      background: radial-gradient(circle, color-mix(in srgb, var(--text) 10%, transparent) 1px, transparent 1.2px) 0 0 / 14px 14px, var(--canvas);
    }
    .thumb svg { width: 120px; height: auto; }
    .pcb { fill: color-mix(in srgb, var(--accent) 12%, var(--surface)); stroke: color-mix(in srgb, var(--accent) 55%, transparent); stroke-width: 1.2; }
    .ic { fill: var(--text); opacity: 0.82; }
    .trace { fill: none; stroke: color-mix(in srgb, var(--accent) 55%, transparent); stroke-width: 1.4; stroke-linecap: round; }
    .pad { fill: var(--surface); stroke: color-mix(in srgb, var(--accent) 70%, transparent); stroke-width: 1.3; }
    .board {
      position: absolute; right: 8px; bottom: 8px; max-width: calc(100% - 16px); overflow: hidden; padding: 1px 7px;
      border: 1px solid var(--border); border-radius: var(--radius-pill); background: var(--surface);
      color: var(--text-2); font: 500 10.5px/1.6 var(--mono); text-overflow: ellipsis; white-space: nowrap;
    }
    .info { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px 12px; min-width: 0; }
    .name {
      display: -webkit-box; overflow: hidden; font-size: 13.5px; font-weight: 600; line-height: 1.3;
      overflow-wrap: anywhere; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
    }
    .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; color: var(--text-3); font-size: 11.5px; }
    .archived .thumb { opacity: 0.5; filter: grayscale(0.8); }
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
