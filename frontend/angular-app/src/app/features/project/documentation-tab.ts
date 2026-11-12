import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { saveText } from '../../core/files';
import { Icon } from '../../shared/icon';
import { ProjectStore } from './project-store';
import { TranslatePipe } from '../../core/i18n';

/** The bill of materials and wiring table are generated from the specification on every render. */
@Component({
  selector: 'app-documentation-tab',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.spec(); as spec) {
      <div class="wrap enter">
        <div class="head">
          <p class="muted">{{ 'Generated from this project. Your notes are saved with it.' | t }}</p>
          <button class="btn" type="button" data-testid="download-docs" (click)="download()">
            <app-icon name="download" [size]="15" /> {{ 'Download Markdown' | t }}
          </button>
        </div>

        <section class="panel">
          <div class="panel-title"><h2>{{ 'Parts list' | t }}</h2></div>
          <div class="panel-body">
            <table data-testid="bom">
              <thead><tr><th>{{ 'Part' | t }}</th><th>{{ 'Qty' | t }}</th><th>{{ 'Purpose' | t }}</th></tr></thead>
              <tbody>
                @for (row of bom(); track row.name) {
                  <tr><td>{{ row.name | t }}</td><td class="mono">{{ row.quantity | t }}</td><td class="muted">{{ row.purpose | t }}</td></tr>
                } @empty {
                  <tr><td colspan="3" class="faint">{{ 'Nothing selected yet.' | t }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel">
          <div class="panel-title"><h2>{{ 'Wiring' | t }}</h2></div>
          <div class="panel-body">
            <table data-testid="wiring">
              <thead><tr><th>{{ 'From' | t }}</th><th>{{ 'To' | t }}</th></tr></thead>
              <tbody>
                @for (row of wiring(); track $index) {
                  <tr><td class="mono">{{ row.from | t }}</td><td class="mono">{{ row.to | t }}</td></tr>
                } @empty {
                  <tr><td colspan="2" class="faint">{{ 'No wires yet. Use the Circuit tab.' | t }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel">
          <div class="panel-title"><h2>{{ 'Notes' | t }}</h2></div>
          <div class="panel-body">
            <textarea data-testid="doc-notes" rows="10" maxlength="50000" [attr.aria-label]="'Project notes' | t" [readOnly]="!store.isOwner()"
              [value]="spec.documentation?.notes ?? ''" [placeholder]="'Build notes, things you learned, what to try next…' | t"
              (input)="setNotes($any($event.target).value)"></textarea>
          </div>
        </section>

        @if (spec.documentation?.warnings?.length || spec.documentation?.assumptions?.length) {
          <section class="panel">
            <div class="panel-title"><h2>{{ 'Warnings and assumptions' | t }}</h2></div>
            <ul class="panel-body list small">
              @for (w of spec.documentation?.warnings; track w) { <li>{{ w | t }}</li> }
              @for (a of spec.documentation?.assumptions; track a) { <li class="muted">{{ a | t }}</li> }
            </ul>
          </section>
        }
      </div>
    }
  `,
  styles: `
    .wrap { display: flex; flex-direction: column; gap: 14px; max-width: 980px; padding: 16px 18px 28px; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { color: var(--text-3); font-size: 12px; font-weight: 500; text-align: left; }
    th, td { padding: 4px 12px 4px 0; vertical-align: top; }
    .list { margin: 0; padding-left: 32px; }
  `,
})
export class DocumentationTab {
  protected readonly store = inject(ProjectStore);

  protected readonly bom = computed(() => {
    const spec = this.store.spec();
    const rows = (spec?.components ?? []).map((c) => ({
      // A part the person named keeps its catalogue name too, which is what to buy.
      name: c.label ? `${c.label} (${this.store.nameOf(c.slug)})` : this.store.nameOf(c.slug),
      quantity: c.quantity ?? 1,
      purpose: c.purpose ?? '',
    }));
    // Every board is bought too: the main one, then the others, by their catalogue names.
    const boards = (spec?.boards ?? []).map((b) => ({
      name: b.label ? `${b.label} (${this.store.nameOf(b.slug)})` : this.store.nameOf(b.slug),
      quantity: 1,
      purpose: 'Development board, with its own code',
    }));
    return spec?.board
      ? [{ name: this.store.nameOf(spec.board.slug), quantity: 1, purpose: 'Development board' }, ...boards, ...rows]
      : rows;
  });

  protected readonly wiring = computed(() =>
    this.store.connections().map((c) => ({ from: this.endLabel(c.source), to: this.endLabel(c.target) })),
  );

  private endLabel(end: { instance_id: string; pin: string; unit?: number }): string {
    if (end.instance_id === 'board') return this.store.multiBoard() ? `${this.store.nameOf(this.store.boardSlug())} ${end.pin}` : `Board ${end.pin}`;
    const board = this.store.projectBoards().find((b) => b.id === end.instance_id);
    if (board) return `${board.title} ${end.pin}`;
    const part = this.store.parts().find((p) => p.instance_id === end.instance_id);
    const name = part ? this.store.partTitle(part) : end.instance_id;
    const unit = (part?.quantity ?? 1) > 1 ? ` #${(end.unit ?? 0) + 1}` : '';
    return `${name}${unit} ${end.pin}`;
  }

  protected setNotes(notes: string): void {
    this.store.patchSpec((spec) => ({ ...spec, documentation: { ...spec.documentation, notes } }));
  }

  protected download(): void {
    const spec = this.store.spec();
    if (!spec) return;
    const lines = [
      `# ${this.store.name()}`,
      '',
      this.store.description(),
      '',
      '## Parts',
      '',
      ...this.bom().map((r) => `- ${r.quantity} × ${r.name}${r.purpose ? `: ${r.purpose}` : ''}`),
      '',
      '## Wiring',
      '',
      ...this.wiring().map((w) => `- ${w.from} → ${w.to}`),
      '',
      '## Notes',
      '',
      spec.documentation?.notes ?? '',
      '',
    ];
    const slug = this.store.name().trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'project';
    saveText(`${slug}.md`, lines.join('\n'), 'text/markdown');
  }
}
