import { Spinner } from '../../../shared/loading';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { saveText } from '../../../core/files';
import { Icon } from '../../../shared/icon';
import { AssistantStore } from '../assistant-store';
import { ProjectStore } from '../project-store';
import { MonacoEditorComponent } from './monaco-editor';
import { I18n, TranslatePipe } from '../../../core/i18n';

const IMPROVEMENTS = [
  { label: 'Performance', request: 'Improve the performance of this code.' },
  { label: 'Bug fixes', request: 'Find and fix bugs in this code.' },
  { label: 'Explain it', request: 'Explain what this code does. Do not change it.' },
  { label: 'New feature', request: '' },
  { label: 'Refactor', request: 'Refactor this code for readability without changing its behaviour.' },
  { label: 'Save memory', request: 'Reduce the RAM and flash this code uses.' },
];
const GENERATE =
  'Generate complete Arduino code for this project, using its board, components and wiring. ' +
  'Say what is still unknown.';
const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

@Component({
  selector: 'app-code-tab',
  imports: [Icon, MonacoEditorComponent, TranslatePipe, Spinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="layout enter">
      <aside class="files" [attr.aria-label]="'Source files' | t">
        <h2>{{ 'Files' | t }}</h2>
        <ul>
          @for (f of files(); track f.path) {
            <li [class.on]="f.path === activePath()">
              <button type="button" class="file mono" (click)="selected.set(f.path)">{{ f.path | t }}</button>
              @if (store.isOwner()) {
                <button type="button" class="icon-btn mini" [attr.aria-label]="('Delete ' | t) + f.path" (click)="deleteFile(f.path)"><app-icon name="x" [size]="13" /></button>
              }
            </li>
          } @empty {
            <li class="small faint none">{{ 'No source files yet.' | t }}</li>
          }
        </ul>
        @if (store.isOwner()) {
          <form (submit)="addFile($event, newName)">
            <input #newName [attr.aria-label]="'New file name' | t" [placeholder]="'helpers.h' | t" data-testid="new-file" maxlength="80" />
            <button type="submit" class="btn">{{ 'New' | t }}</button>
          </form>
          @if (fileError(); as e) { <p class="small err">{{ e | t }}</p> }
        }
      </aside>

      <section class="main">
        <div class="toolbar">
          <button type="button" class="btn btn-primary" data-testid="generate-code" [disabled]="!assistant.canAsk()"
            [title]="assistant.canAsk() ? '' : ('Needs a configured AI key and project ownership' | t)" (click)="generate()">
            <app-icon name="pencil" [size]="15" /> {{ files().length ? ('Regenerate code' | t) : ('Generate code' | t) }}
          </button>
          <button type="button" class="btn" [disabled]="!canCompile()" data-testid="compile" [title]="(compileReason()) | t" (click)="store.compile()">@if (store.compiling()) { <app-spinner [size]="15" /> } @else { <app-icon name="play" [size]="15" /> } {{ store.compiling() ? ('Compiling…' | t) : ('Compile' | t) }}</button>
          @if (firmwareStatus(); as s) { <span [class]="s.css" data-testid="firmware-status">{{ s.text | t }}</span> }
          <button type="button" class="btn" [disabled]="!active()" data-testid="copy-code" (click)="copy()"><app-icon name="copy" [size]="15" /> {{ copied() ? ('Copied' | t) : ('Copy' | t) }}</button>
          <button type="button" class="btn" [disabled]="!active()" data-testid="download-code" (click)="download()"><app-icon name="download" [size]="15" /> {{ 'Download' | t }}</button>
          <span class="spacer"></span>
          <details class="improve" #menu>
            <summary class="btn" data-testid="improve-menu"><app-icon name="chat" [size]="15" /> {{ 'Ask AI to improve this code' | t }}</summary>
            <div class="menu">
              @for (item of improvements; track item.label) {
                <button type="button" [disabled]="!assistant.canAsk() || !active()" (click)="improve(item.request, menu)">{{ item.label | t }}</button>
              }
            </div>
          </details>
        </div>

        <div class="editor">
          @if (active(); as file) {
            <app-monaco-editor [fileKey]="file.path" [value]="file.content ?? ''" [readOnly]="!store.isOwner()" (changed)="edit(file.path, $event)" />
          } @else {
            <div class="blank empty">
              <h2>{{ 'No code yet' | t }}</h2>
              <p>{{ 'Generate a sketch from this project, or create a file on the left.' | t }}</p>
            </div>
          }
        </div>

        <div class="output">
          <div class="out-tabs" role="tablist">
            <button type="button" role="tab" [class.on]="pane() === 'build'" [attr.aria-selected]="pane() === 'build'" (click)="pane.set('build')">{{ 'Compile output' | t }}</button>
            <button type="button" role="tab" data-testid="pane-checks" [class.on]="pane() === 'checks'" [attr.aria-selected]="pane() === 'checks'" (click)="pane.set('checks')">{{ 'Circuit checks' | t }}</button>
            <button type="button" role="tab" [class.on]="pane() === 'setup'" [attr.aria-selected]="pane() === 'setup'" (click)="pane.set('setup')">{{ 'Setup' | t }}</button>
            <button type="button" role="tab" [class.on]="pane() === 'serial'" [attr.aria-selected]="pane() === 'serial'" (click)="pane.set('serial')">{{ 'Serial monitor' | t }}</button>
          </div>
          <div class="small muted out" data-testid="code-output">
            @if (pane() === 'build') {
              @if (store.compileError(); as e) { <p class="err">{{ e | t }}</p> }
              @if (buildMessage(); as m) { <p>{{ m | t }}</p> }
              @if (buildSize(); as size) { <p class="mono">{{ size | t }}</p> }
              @if (buildOutput(); as output) { <pre class="log">{{ output }}</pre> }
            } @else if (pane() === 'checks') {
              @for (c of firmwareChecks(); track $index) { <p [class]="'check-' + c.severity">{{ c.message | t }}</p> } @empty { <p>{{ 'No findings.' | t }}</p> }
            } @else if (pane() === 'setup') {
              @if (libraries().length) { <p>{{ 'Libraries:' | t }} <span class="mono">{{ libraries().join(', ') | t }}</span></p> }
              <ol class="steps">@for (step of setupSteps(); track step) { <li>{{ step | t }}</li> }</ol>
              @if (!setupSteps().length && !libraries().length) { <p>{{ 'Nothing recorded yet.' | t }}</p> }
            } @else {
              {{ 'Run the Playground to see serial output from the simulator. Connected-board serial isn\\'t available yet.' | t }}
            }
          </div>
        </div>
      </section>
    </div>
  `,
  styles: `
    :host { display: block; height: 100%; }
    .layout { display: grid; grid-template-columns: 200px minmax(0, 1fr); height: 100%; min-height: 480px; }
    .files { display: flex; flex-direction: column; gap: 7px; padding: 10px 12px; background: var(--bg-2); border-right: 1.5px solid var(--border); }
    ul { display: flex; flex: 1; flex-direction: column; gap: 2px; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
    li { display: flex; align-items: center; border-radius: var(--radius); }
    li.on { background: var(--surface-2); }
    .none { padding: 4px; }
    .file { flex: 1; min-width: 0; padding: 5px 7px; overflow: hidden; border: 0; background: none; color: var(--text-2); font-size: 12px; text-align: left; text-overflow: ellipsis; cursor: pointer; }
    li.on .file { color: var(--text); }
    .mini { width: 22px; height: 22px; }
    form { display: flex; gap: 5px; }
    form input { min-height: 30px; padding: 3px 7px; font: 12px var(--mono); }
    form .btn { min-height: 30px; padding: 0 9px; }
    .err { color: var(--danger-ink); }
    .main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; padding: 7px 10px; }
    .spacer { flex: 1; }
    .improve { position: relative; }
    .improve summary { list-style: none; }
    .improve summary::-webkit-details-marker { display: none; }
    .menu { position: absolute; top: calc(100% + 4px); right: 0; z-index: 20; display: flex; flex-direction: column; min-width: 180px; padding: 5px; border: 1.5px solid var(--border-strong); border-radius: var(--radius); background: var(--bg-2); }
    .menu button { padding: 6px 9px; border: 0; border-radius: var(--radius); background: none; color: var(--text); font: 13px var(--sans); text-align: left; cursor: pointer; }
    .menu button:hover:not(:disabled) { background: var(--surface-2); }
    .menu button:disabled { color: var(--text-3); cursor: not-allowed; }
    .editor { flex: 1; min-height: 200px; }
    .blank { margin: 30px; }
    .output { flex: none; background: var(--bg-2); border-top: 1.5px solid var(--border); }
    .out-tabs { display: flex; gap: 2px; padding: 3px 8px 0; }
    .out-tabs button { padding: 4px 10px; border: 0; border-bottom: 2.5px solid transparent; background: none; color: var(--text-2); font: 12.5px var(--sans); cursor: pointer; }
    .out-tabs .on { border-color: var(--tangerine); color: var(--text); }
    .out { display: flex; flex-direction: column; gap: 3px; min-height: 54px; max-height: 170px; padding: 7px 18px; overflow-y: auto; }
    .log { margin: 3px 0 0; font: 11.5px/1.5 var(--mono); white-space: pre-wrap; }
    .steps { margin: 2px 0; padding-left: 18px; }
    .check-error { color: var(--danger-ink); }
    @media (max-width: 720px) {
      .layout { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto 70vh; height: auto; }
      .files { border-right: 0; }
    }
  `,
})
export class CodeTab {
  protected readonly store = inject(ProjectStore);
  private readonly i18n = inject(I18n);
  protected readonly assistant = inject(AssistantStore);

  protected readonly improvements = IMPROVEMENTS;
  protected readonly selected = signal<string | null>(null);
  protected readonly pane = signal<'build' | 'checks' | 'setup' | 'serial'>('build');
  protected readonly copied = signal(false);
  protected readonly fileError = signal<string | null>(null);
  protected readonly files = computed(() => this.store.spec()?.firmware?.files ?? []);
  protected readonly activePath = computed(() => {
    const files = this.files();
    return files.find((f) => f.path === this.selected())?.path ?? files[0]?.path ?? null;
  });
  protected readonly active = computed(() => this.files().find((f) => f.path === this.activePath()) ?? null);
  protected readonly compileReason = computed(() => this.store.capabilities()?.compile.reason ?? '');
  protected readonly canCompile = computed(
    () => this.store.capabilities()?.compile.available === true && !!this.active() && !this.store.compiling() && this.store.isOwner(),
  );
  protected readonly buildMessage = computed(() => this.store.build()?.message ?? this.store.validation()?.build.message ?? '');
  protected readonly buildSize = computed(() => this.store.build()?.size ?? this.store.validation()?.build.size ?? null);
  protected readonly buildOutput = computed(() => this.store.build()?.output ?? this.store.validation()?.build.output ?? '');
  protected readonly firmwareChecks = computed(() => this.store.validation()?.firmware.checks ?? []);
  protected readonly libraries = computed(() => (this.store.spec()?.firmware?.libraries ?? []).map((l) => l.name));
  protected readonly setupSteps = computed(() => this.store.spec()?.firmware?.setup_instructions ?? []);
  protected readonly firmwareStatus = computed(() => {
    const status = this.store.validation()?.firmware.status;
    if (!status || status === 'none') return null;
    const css = status === 'valid' ? 'badge badge-ok' : status === 'error' ? 'badge badge-error' : 'badge badge-warn';
    return { css, text: status === 'valid' ? 'matches circuit' : status === 'error' ? 'out of step with circuit' : 'check warnings' };
  });

  private setFiles(files: { path: string; content: string }[]): void {
    this.store.patchSpec((spec) => ({ ...spec, firmware: { ...spec.firmware, files } }));
  }

  protected edit(path: string, content: string): void {
    this.setFiles(this.files().map((f) => (f.path === path ? { ...f, content } : f)));
  }

  protected addFile(event: Event, input: HTMLInputElement): void {
    event.preventDefault();
    const path = input.value.trim();
    if (!path) return;
    if (!SAFE_NAME.test(path) || path.includes('..')) {
      this.fileError.set('Use letters, numbers, dots, dashes and underscores.');
      return;
    }
    if (this.files().some((f) => f.path === path)) {
      this.fileError.set('That file already exists.');
      return;
    }
    this.fileError.set(null);
    this.setFiles([...this.files(), { path, content: '' }]);
    this.selected.set(path);
    input.value = '';
  }

  protected deleteFile(path: string): void {
    if (confirm(this.i18n.t('Delete {name}?', { name: path }))) this.setFiles(this.files().filter((f) => f.path !== path));
  }

  protected generate(): void {
    void this.assistant.ask(GENERATE, 'code');
  }

  protected improve(request: string, menu: HTMLDetailsElement): void {
    menu.open = false;
    if (request) void this.assistant.ask(request, 'code');
    else this.assistant.open.set(true);
  }

  protected copy(): void {
    void navigator.clipboard.writeText(this.active()?.content ?? '').then(() => {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1800);
    });
  }

  protected download(): void {
    const file = this.active();
    if (file) saveText(file.path, file.content ?? '');
  }
}
