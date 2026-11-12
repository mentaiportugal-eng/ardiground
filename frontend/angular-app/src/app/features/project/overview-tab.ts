import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { apiErrorMessage, ProjectsApi } from '../../core/api';
import { Icon } from '../../shared/icon';
import { CircuitPreview } from './circuit/circuit-preview';
import { EnclosurePreview } from './model/enclosure-preview';
import { PART_LABEL_MAX, ProjectStore } from './project-store';
import { I18n, TranslatePipe } from '../../core/i18n';

const KEYWORDS = /\b(void|int|long|float|double|bool|char|const|unsigned|return|if|else|for|while|include|define|static|uint8_t|uint16_t|uint32_t)\b/g;

@Component({
  selector: 'app-overview-tab',
  imports: [RouterLink, Icon, CircuitPreview, EnclosurePreview, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.spec(); as spec) {
      <div class="grid enter">
        <section class="panel info">
          <div class="panel-title"><h2>{{ 'Project' | t }}</h2></div>
          <div class="panel-body stack">
            <label class="field">
              <span>{{ 'Name' | t }}</span>
              <input data-testid="project-name" maxlength="120" [value]="store.name()" [readOnly]="!owner()"
                (input)="store.name.set($any($event.target).value); store.touch()" />
              @if (!store.name().trim()) { <small class="invalid">{{ 'A project needs a name before it can be saved.' | t }}</small> }
            </label>
            <label class="field">
              <span>{{ 'Description' | t }}</span>
              <textarea data-testid="project-description" rows="2" maxlength="4000" [value]="store.description()"
                [readOnly]="!owner()" (input)="store.description.set($any($event.target).value); store.touch()"></textarea>
            </label>
            <label class="field">
              <span>{{ 'Requirements' | t }}</span>
              <textarea data-testid="project-requirements" rows="4" maxlength="4000" [value]="spec.requirements?.summary ?? ''"
                [readOnly]="!owner()" [placeholder]="'What should this build do? Inputs, outputs, power source, environment…' | t"
                (input)="store.setSummary($any($event.target).value)"></textarea>
            </label>
            @if (spec.requirements?.functional?.length) {
              <div data-testid="functional">
                <span class="label">{{ 'What it will do' | t }}</span>
                <ul class="notes">@for (r of spec.requirements?.functional; track r) { <li>{{ r | t }}</li> }</ul>
              </div>
            }
            <div class="meta">
              <label class="field short">
                <span>{{ 'Visibility' | t }}</span>
                <select [value]="store.visibility()" [disabled]="!owner()"
                  (change)="store.visibility.set($any($event.target).value); store.touch()">
                  <option value="private" [selected]="store.visibility() === 'private'">{{ 'Private' | t }}</option>
                  <option value="public" [selected]="store.visibility() === 'public'">{{ 'Public' | t }}</option>
                </select>
              </label>
              <div class="field">
                <span>{{ 'Status' | t }}</span>
                <span class="badge">{{ store.status() | t }}</span>
              </div>
              <div class="actions">
                <button class="btn" type="button" (click)="duplicate()">{{ 'Duplicate' | t }}</button>
                @if (owner()) {
                  <button class="btn" type="button" (click)="store.toggleArchive()">
                    {{ store.status() === 'archived' ? ('Restore' | t) : ('Archive' | t) }}
                  </button>
                  <button class="btn btn-danger" type="button" (click)="remove()">{{ 'Delete' | t }}</button>
                }
              </div>
            </div>
          </div>
        </section>

        <section class="panel hardware">
          <div class="panel-title">
            <h2>{{ 'Hardware' | t }}</h2>
            <a routerLink="/hardware" class="small">{{ 'Library' | t }}</a>
          </div>
          <div class="panel-body stack">
            <select [attr.aria-label]="'Development board' | t" data-testid="board-select" [value]="store.boardSlug()" [disabled]="!owner()"
              (change)="store.setBoard($any($event.target).value)">
              <option value="">{{ 'No board selected' | t }}</option>
              @for (board of store.boards(); track board.slug) {
                <option [value]="board.slug" [selected]="board.slug === store.boardSlug()">{{ board.name | t }}</option>
              }
            </select>
            @if (store.boardDetail(); as board) {
              <p class="small muted">{{ spec.board?.rationale ?? board.description | t }}</p>
              <a class="small" [routerLink]="['/hardware', board.slug]">{{ 'Specifications and sources' | t }}</a>
            }
            @if (store.multiBoard()) {
              <div class="count"><span class="label">{{ 'More boards' | t }}</span><span class="mono faint small">{{ store.extraBoards().length }}</span></div>
              <ul class="parts" data-testid="extra-boards">
                @for (b of store.projectBoards().slice(1); track b.id) {
                  <li><a [routerLink]="['/hardware', b.slug]">{{ b.title }}</a> <small class="catalogue-name">{{ 'with its own code' | t }}</small></li>
                }
              </ul>
            }
            <hr class="squiggle" />
            <div class="count"><span class="label">{{ 'Components' | t }}</span><span class="mono faint small">{{ store.partCount() | t }}</span></div>
            @if (store.parts().length) {
              <ul class="parts">
                @for (part of store.parts(); track part.instance_id) {
                  <li>
                    <a [routerLink]="['/hardware', part.slug]" [title]="(part.purpose ?? '') | t">
                      @if (part.label) {
                        <span class="own-name">{{ part.label }}</span>
                        <small class="catalogue-name">{{ store.nameOf(part.slug) | t }}</small>
                      } @else {
                        {{ store.nameOf(part.slug) | t }}
                      }
                      @if (part.purpose) { <small class="purpose">{{ part.purpose | t }}</small> }
                    </a>
                    <input type="number" min="1" max="1000" [attr.aria-label]="('Quantity of ' | t) + store.nameOf(part.slug)"
                      [value]="part.quantity" [readOnly]="!owner()"
                      (change)="store.setQuantity(part.instance_id, $any($event.target).valueAsNumber)" />
                    @if (owner()) {
                      <button type="button" class="icon-btn" [attr.aria-label]="('Remove ' | t) + store.partTitle(part)"
                        (click)="store.removePart(part.instance_id)"><app-icon name="x" [size]="14" /></button>
                      <input class="name-input" [attr.data-testid]="'part-name-' + part.instance_id" [maxLength]="labelMax"
                        [placeholder]="'Name it (optional)' | t" [attr.aria-label]="('Your name for ' | t) + store.nameOf(part.slug)"
                        [value]="part.label ?? ''" (change)="store.setLabel(part.instance_id, $any($event.target).value)"
                        (keydown.enter)="$any($event.target).blur()" />
                    }
                  </li>
                }
              </ul>
            } @else {
              <p class="small faint">{{ 'No components added.' | t }}</p>
            }
            @if (owner()) {
              <select [attr.aria-label]="'Add a component' | t" data-testid="add-component" [value]="''" (change)="add($any($event.target))">
                <option value="">{{ 'Add a component…' | t }}</option>
                @for (item of addable(); track item.slug) { <option [value]="item.slug">{{ item.name | t }}</option> }
              </select>
            }
            @if (spec.documentation?.warnings?.length || spec.documentation?.assumptions?.length) {
              <div data-testid="project-notes" class="small">
                @if (spec.documentation?.warnings?.length) {
                  <span class="label">{{ 'Check before building' | t }}</span>
                  <ul class="notes">@for (w of spec.documentation?.warnings; track w) { <li>{{ w | t }}</li> }</ul>
                }
                @if (spec.documentation?.assumptions?.length) {
                  <span class="label">{{ 'Assumptions' | t }}</span>
                  <ul class="notes">@for (a of spec.documentation?.assumptions; track a) { <li>{{ a | t }}</li> }</ul>
                }
              </div>
            }
          </div>
        </section>

        <a class="panel preview" routerLink="circuit" data-testid="circuit-preview">
          <div class="panel-title"><h2>{{ 'Circuit' | t }}</h2><span class="small faint mono">{{ store.connections().length | t }} {{ 'wires' | t }}</span></div>
          <app-circuit-preview />
        </a>

        <a class="panel preview" routerLink="model" data-testid="model-preview">
          <div class="panel-title"><h2>{{ 'Enclosure' | t }}</h2><app-icon name="cube" [size]="16" /></div>
          @defer (on viewport) {
            <app-enclosure-preview />
          } @placeholder {
            <div class="wait"></div>
          }
        </a>

        <a class="panel preview" routerLink="code" data-testid="code-preview">
          <div class="panel-title"><h2>{{ 'Arduino code' | t }}</h2><span class="small faint mono">{{ firstFile()?.path ?? ('none yet' | t) }}</span></div>
          @if (firstFile()) {
            <pre class="code"><code [innerHTML]="highlighted()"></code></pre>
          } @else {
            <p class="none small muted">{{ 'No code yet. Open the Code tab to generate it.' | t }}</p>
          }
        </a>

        <section class="panel sim" data-testid="sim-status">
          <div class="panel-title"><h2>{{ 'Simulation' | t }}</h2><span class="badge">{{ 'not available' | t }}</span></div>
          <p class="panel-body small muted">{{ store.capabilities()?.simulation?.reason | t }}</p>
        </section>
      </div>
    }
  `,
  styles: `
    .grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 14px; max-width: 1400px; padding: 16px 18px 28px; }
    .info { grid-column: span 4; }
    .hardware { grid-column: span 2; grid-row: span 2; }
    .preview { display: block; grid-column: span 2; color: inherit; overflow: hidden; transition: border-color var(--fast) var(--ease), transform var(--fast) var(--ease); }
    .preview:hover { border-color: var(--tangerine); text-decoration: none; transform: translateY(-1px); }
    .info + .hardware + .preview { grid-column: span 2; }
    .sim { grid-column: span 2; }
    .stack { display: flex; flex-direction: column; gap: 12px; }
    .meta { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 16px; }
    .short { width: 150px; }
    .actions { display: flex; gap: 7px; margin-left: auto; }
    .invalid { color: var(--danger-ink); font-size: 12px; }
    .notes { margin: 4px 0 8px; padding-left: 18px; color: var(--text-2); }
    .count { display: flex; justify-content: space-between; }
    .parts { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
    .parts li { display: grid; grid-template-columns: minmax(0, 1fr) 58px 26px; align-items: center; gap: 6px; font-size: 13px; }
    .parts a { overflow: hidden; color: var(--text); text-overflow: ellipsis; white-space: nowrap; }
    .parts input { min-height: 30px; padding: 3px 6px; font: 12px var(--mono); }
    .parts .icon-btn { width: 26px; height: 26px; }
    .purpose { display: block; overflow: hidden; color: var(--text-3); font-size: 11px; text-overflow: ellipsis; }
    .own-name { font-weight: 650; }
    .catalogue-name { display: block; overflow: hidden; color: var(--text-2); font-size: 11.5px; text-overflow: ellipsis; }
    .parts .name-input { grid-column: 1 / -1; margin-top: -3px; font: 12.5px var(--sans); }
    .code { height: 200px; margin: 0; padding: 4px 14px 12px; overflow: hidden; font: 11.5px/1.55 var(--mono); }
    .code :is(b) { color: var(--tangerine); font-weight: 500; }
    .code :is(i) { color: var(--text-3); font-style: normal; }
    .none { padding: 14px 16px 18px; }
    .wait { height: 200px; }
    @media (max-width: 1180px) {
      .info, .hardware { grid-column: span 6; grid-row: auto; }
      .preview, .sim, .info + .hardware + .preview { grid-column: span 3; }
    }
    @media (max-width: 720px) {
      .grid { padding: 12px; }
      .preview, .sim, .info + .hardware + .preview { grid-column: span 6; }
      .actions { margin-left: 0; }
    }
  `,
})
export class OverviewTab {
  protected readonly labelMax = PART_LABEL_MAX;
  protected readonly store = inject(ProjectStore);
  private readonly i18n = inject(I18n);
  private readonly projects = inject(ProjectsApi);
  private readonly router = inject(Router);

  protected readonly owner = this.store.isOwner;
  protected readonly addable = computed(() => {
    const used = new Set(this.store.parts().map((p) => p.slug));
    return this.store.catalogue().filter((c) => c.category !== 'board' && c.buildable && !used.has(c.slug));
  });
  protected readonly firstFile = computed(() => this.store.spec()?.firmware?.files?.[0] ?? null);
  protected readonly highlighted = computed(() => {
    const text = (this.firstFile()?.content ?? '').split('\n').slice(0, 14).join('\n');
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(KEYWORDS, '<b>$1</b>')
      .replace(/(\/\/.*)/g, '<i>$1</i>');
  });

  protected add(select: HTMLSelectElement): void {
    const slug = select.value;
    select.value = '';
    if (slug) this.store.addPart(slug);
  }

  protected duplicate(): void {
    const id = this.store.project()!.id;
    this.projects.duplicate(id).subscribe({
      next: (copy) => void this.router.navigate(['/projects', copy.id]),
      error: (error: unknown) => this.store.loadError.set(apiErrorMessage(error)),
    });
  }

  protected remove(): void {
    if (!confirm(this.i18n.t('Delete "{name}"? This cannot be undone.', { name: this.store.name() }))) return;
    this.store.saver.reset();
    this.projects.delete(this.store.project()!.id).subscribe({
      next: () => void this.router.navigate(['/projects']),
      error: (error: unknown) => this.store.loadError.set(apiErrorMessage(error)),
    });
  }
}
