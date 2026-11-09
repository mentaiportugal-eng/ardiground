import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ChangeSummary, Proposal, WorkspaceTab } from '../../core/api';
import { diffLines } from '../../core/diff';
import { Icon } from '../../shared/icon';
import { AssistantStore } from './assistant-store';
import { ProjectStore } from './project-store';
import { LocalDatePipe, TranslatePipe } from '../../core/i18n';

const AREAS: { key: keyof ChangeSummary; label: string }[] = [
  { key: 'hardware', label: 'Hardware' },
  { key: 'circuit', label: 'Circuit' },
  { key: 'code', label: 'Code' },
  { key: 'model', label: '3D model' },
  { key: 'documentation', label: 'Documentation' },
];
const STATUS_TEXT: Record<Proposal['status'], string> = {
  pending: 'waiting for you',
  applied: 'applied',
  rejected: 'rejected',
  answered: 'answer',
};

@Component({
  selector: 'app-assistant-panel',
  imports: [Icon, TranslatePipe, LocalDatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <h2><app-icon name="chat" /> {{ 'Ask Ardiground' | t }}</h2>
      <button type="button" class="icon-btn" [attr.aria-label]="'Close Ask Ardiground' | t" (click)="assistant.open.set(false)">
        <app-icon name="x" />
      </button>
    </header>

    <div class="log" aria-live="polite" data-testid="assistant-log">
      @if (assistant.status(); as s) {
        @if (!s.available) {
          <p class="banner banner-warn small" data-testid="assistant-unavailable">
            {{ 'Ask Ardiground isn\\'t available:' | t }} {{ s.reason | t }} {{ 'Nothing below can run until a server key is set.' | t }}
          </p>
        }
      }
      @if (!assistant.proposals().length && !assistant.busy()) {
        <p class="hint hand">{{ 'Tell me what to change. I\\'ll show you exactly what I\\'d do first, and nothing moves until you apply it.' | t }}</p>
      }
      @for (p of assistant.proposals(); track p.id) {
        <article class="turn enter" [attr.data-status]="p.status">
          <p class="me">{{ p.message | t }}</p>
          <div class="reply">
            <span class="badge">{{ statusText[p.status] | t }}</span>
            @if (p.reply) { <p>{{ p.reply | t }}</p> }
            @for (area of areasOf(p); track area.key) {
              <div class="area">
                <span class="label">{{ area.label | t }}</span>
                <ul>@for (line of p.changes[area.key]; track line) { <li>{{ line | t }}</li> }</ul>
              </div>
            }
            @for (file of p.files; track file.path) {
              <details>
                <summary class="mono small">{{ file.path | t }}</summary>
                <pre class="diff">@for (line of diff(file.before, file.after); track $index) {<span [class]="line.kind">{{ marker[line.kind] }} {{ line.text }}
</span>}</pre>
              </details>
            }
            @if (p.status !== 'answered') {
              <div class="verify small" [attr.data-verify]="p.id">
                @if (p.firmware_report && p.firmware_report.status !== 'none') {
                  <span [class]="firmwareBadge(p.firmware_report.status)">{{ 'code vs circuit:' | t }} {{ p.firmware_report.status | t }}</span>
                }
                @if (p.compile_status) {
                  <span [class]="compileBadge(p.compile_status)" [title]="(p.compile_message ?? '') | t">{{ 'compile:' | t }} {{ p.compile_status | t }}</span>
                }
              </div>
            }
            @if (p.status === 'pending') {
              @if (errorsOf(p).length) {
                <div class="banner banner-error small">
                  <strong>{{ 'This would leave errors:' | t }}</strong>
                  <ul>@for (e of errorsOf(p); track e) { <li>{{ e | t }}</li> }</ul>
                  <label class="ack">
                    <input type="checkbox" data-testid="assistant-ack" [checked]="ack()" (change)="ack.set($any($event.target).checked)" />
                    {{ 'Apply it anyway' | t }}
                  </label>
                </div>
              }
              <div class="row">
                <button type="button" class="btn btn-primary" data-testid="apply-proposal"
                  [disabled]="assistant.busy() || (errorsOf(p).length > 0 && !ack())" (click)="assistant.apply(p, ack())">
                  {{ 'Apply changes' | t }}
                </button>
                <button type="button" class="btn" data-testid="reject-proposal" [disabled]="assistant.busy()" (click)="assistant.reject(p)">{{ 'Reject' | t }}</button>
              </div>
            }
            @if (p.status === 'applied' && p.applied_revision; as rev) {
              <div class="row">
                <span class="small faint">{{ 'Saved as revision' | t }} <span class="mono">{{ rev | t }}</span>.</span>
                <button type="button" class="btn" data-testid="undo-proposal" [disabled]="assistant.busy()"
                  (click)="assistant.restore(p.base_revision)">{{ 'Undo' | t }}</button>
              </div>
            }
          </div>
        </article>
      }
      @if (assistant.busy()) {
        <p class="thinking hand" role="status">{{ 'working on it…' | t }}</p>
      }
      @if (assistant.error(); as message) {
        <div class="banner banner-error small" role="alert">
          {{ message | t }}
          @if (assistant.lastRequest()) {
            <button type="button" class="btn retry" (click)="assistant.retry()">{{ 'Try again' | t }}</button>
          }
        </div>
      }
    </div>

    <details class="history">
      <summary class="small" (click)="refresh()"><app-icon name="history" [size]="15" /> {{ 'Previous revisions' | t }}</summary>
      <ul data-testid="revisions">
        @for (v of assistant.versions(); track v.revision) {
          <li>
            <span><span class="mono">{{ v.revision | t }}</span> · {{ v.note ?? ('Saved' | t) }}
              <span class="faint">{{ v.created_at | localDate: 'MMM d, HH:mm' }}</span></span>
            @if (v.revision !== store.project()?.revision && store.isOwner()) {
              <button type="button" class="link" [disabled]="assistant.busy()" (click)="assistant.restore(v.revision)">{{ 'Restore' | t }}</button>
            }
          </li>
        }
      </ul>
    </details>

    <form (submit)="send($event)">
      <textarea data-testid="assistant-input" rows="3" maxlength="2000" [attr.aria-label]="'Ask Ardiground' | t"
        [placeholder]="'Add an RGB LED that turns green when the timer runs…' | t"
        [value]="draft()" [disabled]="!store.isOwner()" (input)="draft.set($any($event.target).value)"
        (keydown.control.enter)="send($event)"></textarea>
      <button type="submit" class="btn btn-primary" data-testid="assistant-send" [disabled]="!canSend()">
        <app-icon name="send" [size]="15" /> {{ 'Ask' | t }}
      </button>
    </form>
  `,
  styles: `
    :host {
      display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--bg-2);
      border-left: 1.5px solid var(--border);
    }
    header { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px 8px; background: var(--squiggle) left bottom repeat-x; }
    h2 { display: flex; align-items: center; gap: 8px; }
    .log { display: flex; flex: 1; flex-direction: column; gap: 14px; min-height: 0; padding: 12px; overflow-y: auto; }
    .hint { color: var(--sunflower); font-size: 17px; line-height: 1.3; }
    .turn { display: flex; flex-direction: column; gap: 8px; }
    .me::selection, .me ::selection { background: var(--highlight-on-paper); color: var(--ink); }
    .me { align-self: flex-end; max-width: 90%; padding: 7px 11px; border-radius: var(--radius-lg); background: var(--paper); color: var(--ink); font-size: 13px; }
    .reply { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; font-size: 13px; }
    .area { width: 100%; }
    .area ul, .banner ul { margin: 3px 0 0; padding-left: 17px; }
    details { width: 100%; }
    summary { cursor: pointer; }
    .diff { max-height: 260px; margin: 6px 0 0; padding: 8px; overflow: auto; border-radius: var(--radius); background: var(--ink); font: 11.5px/1.5 var(--mono); }
    .diff span { display: block; white-space: pre; }
    .diff .add { color: var(--success); }
    .diff .remove { color: var(--danger-ink); }
    .diff .same { color: var(--text-3); }
    .row, .verify { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .ack { display: flex; gap: 6px; align-items: center; margin-top: 6px; }
    .ack input { width: auto; min-height: 0; }
    .retry { margin-top: 6px; }
    .thinking { color: var(--sunflower); font-size: 17px; animation: breathe 1.4s infinite; }
    @keyframes breathe { 50% { opacity: 0.45; } }
    .history { padding: 6px 12px; background: var(--squiggle) left top repeat-x; }
    .history summary { display: flex; align-items: center; gap: 6px; padding: 4px 0; color: var(--text-2); }
    .history ul { display: flex; flex-direction: column; gap: 5px; max-height: 170px; margin: 4px 0; padding: 0; overflow-y: auto; list-style: none; font-size: 12px; }
    .history li { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .link { flex: none; border: 0; background: none; color: var(--gold); font: 12px var(--sans); cursor: pointer; }
    form { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px 12px; }
    form .btn { align-self: flex-end; }
  `,
})
export class AssistantPanel {
  protected readonly assistant = inject(AssistantStore);
  protected readonly store = inject(ProjectStore);
  readonly tab = input.required<WorkspaceTab>();

  protected readonly statusText = STATUS_TEXT;
  protected readonly marker = { add: '+', remove: '-', same: ' ' };
  protected readonly draft = signal('');
  protected readonly ack = signal(false);
  protected readonly canSend = computed(() => this.assistant.canAsk() && this.draft().trim().length >= 2);

  protected areasOf(p: Proposal) {
    return AREAS.filter((a) => p.changes[a.key].length);
  }

  protected diff(before: string | null, after: string | null) {
    return diffLines(before ?? '', after ?? '');
  }

  protected firmwareBadge(status: string): string {
    return status === 'valid' ? 'badge badge-ok' : status === 'error' ? 'badge badge-error' : 'badge badge-warn';
  }

  protected compileBadge(status: string): string {
    return status === 'passed' ? 'badge badge-ok' : status === 'failed' ? 'badge badge-error' : 'badge';
  }

  protected errorsOf(p: Proposal): string[] {
    return (p.report?.checks ?? []).filter((c) => c.severity === 'error').map((c) => c.message);
  }

  protected refresh(): void {
    const id = this.store.project()?.id;
    if (id) this.assistant.refreshVersions(id);
  }

  protected send(event: Event): void {
    event.preventDefault();
    if (!this.canSend()) return;
    const message = this.draft().trim();
    this.draft.set('');
    this.ack.set(false);
    void this.assistant.ask(message, this.tab());
  }
}
