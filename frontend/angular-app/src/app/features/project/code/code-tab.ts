import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { Spinner } from '../../../shared/loading';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { saveText } from '../../../core/files';
import { desktopBridge } from '../../../core/desktop';
import { Icon } from '../../../shared/icon';
import { AssistantStore } from '../assistant-store';
import { ProjectStore } from '../project-store';
import { MAIN_BOARD } from '../../../core/api';
import { MonacoEditorComponent } from './monaco-editor';
import { TranslatePipe } from '../../../core/i18n';
import { LibraryDialog } from './library-dialog';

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
/** Where another board's code starts: the pin header is written from the wiring (Sync Circuit and Code). */
const STARTER_SKETCH = '#include "ardiground_pins.h"\n\nvoid setup() {\n}\n\nvoid loop() {\n}\n';
const OUTPUT_HEIGHT_KEY = 'ardiground.code-output-height';

function readOutputHeight(fallback: number): number {
  try {
    const saved = Number(localStorage.getItem(OUTPUT_HEIGHT_KEY));
    return Number.isFinite(saved) && saved >= 40 ? saved : fallback;
  } catch {
    return fallback;
  }
}

/** The kinds of file the compiler builds (see backend/app/firmware/services/arduino_compiler.py). */
const SOURCE_EXTENSIONS = ['.ino', '.h', '.hpp', '.c', '.cpp'];

/** What a new file starts with: a header guard for headers, Arduino for C and C++ sources. */
function starterFor(path: string): string {
  if (path.endsWith('.h') || path.endsWith('.hpp')) return '#pragma once\n\n';
  if (path.endsWith('.c') || path.endsWith('.cpp')) return '#include <Arduino.h>\n\n';
  return '';
}

@Component({
  selector: 'app-code-tab',
  imports: [Icon, MonacoEditorComponent, TranslatePipe, Spinner, ConfirmDialog, LibraryDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="layout enter">
      <aside class="files" [attr.aria-label]="'Source files' | t">
        <div class="files-head">
          <h2>{{ 'Files' | t }}</h2>
          @if (store.isOwner()) {
            <button type="button" class="icon-btn mini add" data-testid="add-file" [attr.aria-label]="'New file' | t" [title]="'New file' | t"
              [attr.aria-expanded]="creating()" (click)="startCreating()"><app-icon name="plus" [size]="15" /></button>
          }
        </div>
        @if (creating()) {
          <form class="new-file" (submit)="addFile($event, newName)">
            <input #newName id="new-file-name" [attr.aria-label]="'New file name' | t" [placeholder]="'helpers.h' | t" data-testid="new-file" maxlength="80"
              autocomplete="off" spellcheck="false" (keydown.escape)="stopCreating()" (input)="fileError.set(null)" />
            <button type="submit" class="btn">{{ 'Create' | t }}</button>
          </form>
          <p class="small faint hint">{{ 'Ends in .ino, .h, .hpp, .c or .cpp.' | t }}</p>
          @if (fileError(); as e) { <p class="small err" role="alert">{{ e | t }}</p> }
        }
        <ul>
          @for (f of files(); track f.path) {
            <li [class.on]="f.path === activePath()">
              <button type="button" class="file mono" (click)="selected.set(f.path)">{{ f.path | t }}</button>
              @if (store.isOwner()) {
                <button type="button" class="icon-btn mini" [attr.aria-label]="('Delete ' | t) + f.path" (click)="deleting.set(f.path)"><app-icon name="x" [size]="13" /></button>
              }
            </li>
          } @empty {
            <li class="small faint none">{{ 'No source files yet.' | t }}</li>
          }
        </ul>

        <div class="files-head libs-head">
          <h2>{{ 'Libraries' | t }}</h2>
          @if (store.isOwner()) {
            <button type="button" class="icon-btn mini add" data-testid="add-library-open" [attr.aria-label]="'Add a library' | t" [title]="'Add a library' | t"
              (click)="libraryDialog.set(true)"><app-icon name="plus" [size]="15" /></button>
          }
        </div>
        <ul class="libs" data-testid="project-libraries">
          @for (lib of addedLibraries(); track lib.name) {
            <li>
              <span class="lib" [title]="lib.name + ' ' + lib.version">{{ lib.name }} <span class="mono faint">{{ lib.version }}</span></span>
              @if (store.isOwner()) {
                <button type="button" class="icon-btn mini" [attr.aria-label]="'Remove {name}' | t: { name: lib.name }" (click)="removeLibrary(lib.name)"><app-icon name="x" [size]="13" /></button>
              }
            </li>
          }
          @for (name of providedLibraries(); track name) {
            <li><span class="lib faint" [title]="'Included with Ardiground' | t">{{ name }} <span class="tag">{{ 'included' | t }}</span></span></li>
          }
          @if (!addedLibraries().length && !providedLibraries().length) {
            <li class="small faint none">{{ 'None yet.' | t }}</li>
          }
        </ul>
      </aside>

      <section class="main">
        @if (store.multiBoard()) {
          <!-- Each board has its own code; everything below is for the chosen one. -->
          <div class="boards" role="tablist" [attr.aria-label]="'Board' | t" data-testid="code-boards">
            @for (b of store.projectBoards(); track b.id) {
              <button type="button" role="tab" [attr.data-board]="b.id" [class.on]="b.id === store.activeBoard()" [attr.aria-selected]="b.id === store.activeBoard()"
                (click)="store.activeBoard.set(b.id)"><app-icon name="chip" [size]="14" /> {{ b.title }}@if (b.isMain) { <span class="faint small">{{ 'main' | t }}</span> }</button>
            }
          </div>
        }
        <div class="toolbar">
          <button type="button" class="btn btn-primary" data-testid="generate-code" [disabled]="!assistant.canAsk() || !onMainBoard()"
            [title]="!onMainBoard() ? ('AI writes code for the main board for now. Write the code of this board here.' | t) : assistant.canAsk() ? '' : ('Needs a configured AI key and project ownership' | t)" (click)="generate()">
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
              @if (onMainBoard()) {
                <p>{{ 'Generate a sketch from this project, or create a file on the left.' | t }}</p>
              } @else {
                <p>{{ '{board} runs its own code. Start a sketch, then use Sync Circuit and Code to get its pin names.' | t: { board: store.activeBoardTitle() } }}</p>
                @if (store.isOwner()) { <button type="button" class="btn btn-primary" data-testid="start-sketch" (click)="startSketch()">{{ 'Start a sketch' | t }}</button> }
              }
            </div>
          }
        </div>

        <div class="resizer" role="separator" aria-orientation="horizontal" tabindex="0" data-testid="output-resizer"
          [attr.aria-label]="'Resize the output panel' | t" [title]="'Drag to resize. Double-click to reset.' | t"
          [attr.aria-valuenow]="outputHeight()" [attr.aria-valuemin]="minOutput" [class.dragging]="dragging()"
          (pointerdown)="startResize($event)" (keydown)="resizeWithKeys($event)" (dblclick)="setOutputHeight(defaultOutput)"></div>
        <div class="output">
          <div class="out-tabs" role="tablist">
            <button type="button" role="tab" [class.on]="pane() === 'build'" [attr.aria-selected]="pane() === 'build'" (click)="pane.set('build')">{{ 'Compile output' | t }}</button>
            <button type="button" role="tab" data-testid="pane-checks" [class.on]="pane() === 'checks'" [attr.aria-selected]="pane() === 'checks'" (click)="pane.set('checks')">{{ 'Circuit checks' | t }}</button>
            <button type="button" role="tab" [class.on]="pane() === 'setup'" [attr.aria-selected]="pane() === 'setup'" (click)="pane.set('setup')">{{ 'Setup' | t }}</button>
            <button type="button" role="tab" [class.on]="pane() === 'serial'" [attr.aria-selected]="pane() === 'serial'" (click)="pane.set('serial')">{{ 'Serial monitor' | t }}</button>
          </div>
          <div class="small muted out" data-testid="code-output" [style.height.px]="outputHeight()">
            @if (pane() === 'build') {
              @if (firstBuildNote()) { <p class="note" data-testid="esp32-first-build">{{ 'The first ESP32 build on this computer downloads its toolchain (about 2 GB) and can take a while. Later builds are much quicker.' | t }}</p> }
            @if (store.compileError(); as e) { <p class="err">{{ e | t }}</p> }
              @if (buildMessage(); as m) { <p>{{ m | t }}</p> }
              @if (buildSize(); as size) { <p class="mono">{{ size | t }}</p> }
              @if (buildOutput(); as output) { <pre class="log">{{ output }}</pre> }
            } @else if (pane() === 'checks') {
              @for (c of firmwareChecks(); track $index) { <p [class]="'check-' + c.severity">{{ c.message | t }}</p> } @empty { <p>{{ 'No findings.' | t }}</p> }
            } @else if (pane() === 'setup') {
              @if (libraries().length) { <p>{{ 'Libraries to install in the Arduino IDE:' | t }} <span class="mono">{{ libraries().join(', ') }}</span></p> }
              <ol class="steps">@for (step of setupSteps(); track step) { <li>{{ step | t }}</li> }</ol>
              @if (!setupSteps().length && !libraries().length) { <p>{{ 'Nothing recorded yet.' | t }}</p> }
            } @else {
              {{ 'Run the Playground to see serial output from the simulator. Connected-board serial isn\\'t available yet.' | t }}
            }
          </div>
        </div>
      </section>
    </div>
    <app-confirm-dialog [open]="!!deleting()" [danger]="true" confirmLabel="Delete" title="Delete {name}?"
      message="The file and its code are removed from this project. Undo it with the project's history." [params]="{ name: deleting() ?? '' }"
      (confirmed)="deleteFile()" (cancelled)="deleting.set(null)" />
    <app-library-dialog [open]="libraryDialog()" (closed)="libraryDialog.set(false)" />
  `,
  styles: `
    :host { display: block; height: 100%; }
    .layout { display: grid; grid-template-columns: 200px minmax(0, 1fr); height: 100%; min-height: 480px; }
    .files { display: flex; flex-direction: column; gap: 7px; padding: 10px 12px; background: var(--bg-2); border-right: 1.5px solid var(--border); }
    .libs-head { margin-top: 8px; padding-top: 8px; border-top: 1.5px dashed var(--border); }
    .libs { flex: none; max-height: 40%; }
    .libs li { padding: 3px 0 3px 7px; }
    .lib { flex: 1; min-width: 0; overflow: hidden; color: var(--text-2); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
    .tag { margin-left: 3px; color: var(--text-3); font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em; }
    ul { display: flex; flex: 1; flex-direction: column; gap: 2px; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
    li { display: flex; align-items: center; border-radius: var(--radius); }
    li.on { background: var(--surface-2); }
    .none { padding: 4px; }
    .file { flex: 1; min-width: 0; padding: 5px 7px; overflow: hidden; border: 0; background: none; color: var(--text-2); font-size: 12px; text-align: left; text-overflow: ellipsis; cursor: pointer; }
    li.on .file { color: var(--text); }
    .mini { width: 22px; height: 22px; }
    .files-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .add { color: var(--tangerine); }
    .new-file { display: flex; gap: 5px; }
    .hint { margin: -2px 0 0; }
    form { display: flex; gap: 5px; }
    form input { min-height: 30px; padding: 3px 7px; font: 12px var(--mono); }
    form .btn { min-height: 30px; padding: 0 9px; }
    .err { color: var(--danger-ink); }
    .note { color: var(--sunflower); }
    .main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
    .boards { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 10px 0; }
    .boards button {
      display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border: 1.5px solid var(--border);
      border-radius: var(--radius); background: transparent; color: var(--text-2); font: 500 13px var(--sans); cursor: pointer;
    }
    .boards button:hover { border-color: var(--border-strong); color: var(--text); }
    .boards button.on { border-color: var(--tangerine); background: var(--accent-dim); color: var(--text); }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; padding: 7px 10px; }
    .spacer { flex: 1; }
    .improve { position: relative; }
    .improve summary { list-style: none; }
    .improve summary::-webkit-details-marker { display: none; }
    .menu { position: absolute; top: calc(100% + 4px); right: 0; z-index: 20; display: flex; flex-direction: column; min-width: 180px; padding: 5px; border: 1.5px solid var(--border-strong); border-radius: var(--radius); background: var(--bg-2); }
    .menu button { padding: 6px 9px; border: 0; border-radius: var(--radius); background: none; color: var(--text); font: 13px var(--sans); text-align: left; cursor: pointer; }
    .menu button:hover:not(:disabled) { background: var(--surface-2); }
    .menu button:disabled { color: var(--text-3); cursor: not-allowed; }
    .editor { flex: 1; min-height: 120px; }
    .blank { margin: 30px; }
    .output { flex: none; background: var(--bg-2); border-top: 1.5px solid var(--border); }
    .out-tabs { display: flex; gap: 2px; padding: 3px 8px 0; }
    .out-tabs button { padding: 4px 10px; border: 0; border-bottom: 2.5px solid transparent; background: none; color: var(--text-2); font: 12.5px var(--sans); cursor: pointer; }
    .out-tabs .on { border-color: var(--tangerine); color: var(--text); }
    .out { display: flex; flex-direction: column; gap: 3px; padding: 7px 18px; overflow-y: auto; }
    /* The border between editor and output: drag it (or use the arrow keys) to resize. */
    .resizer {
      position: relative; flex: none; height: 7px; margin: -3px 0 -4px; z-index: 2; cursor: row-resize; touch-action: none;
    }
    .resizer::after {
      content: ''; position: absolute; left: 50%; top: 2px; width: 44px; height: 3px; margin-left: -22px;
      border-radius: 2px; background: var(--border-strong); opacity: 0; transition: opacity var(--fast) var(--ease), background-color var(--fast) var(--ease);
    }
    .resizer:hover::after, .resizer:focus-visible::after, .resizer.dragging::after { opacity: 1; background: var(--tangerine); }
    .resizer:focus-visible { outline: none; }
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
  protected readonly assistant = inject(AssistantStore);

  protected readonly improvements = IMPROVEMENTS;
  protected readonly selected = signal<string | null>(null);
  protected readonly pane = signal<'build' | 'checks' | 'setup' | 'serial'>('build');
  protected readonly copied = signal(false);
  protected readonly fileError = signal<string | null>(null);
  protected readonly creating = signal(false);

  // ---- Output panel height, resizable like the Arduino IDE's, and remembered.
  protected readonly minOutput = 40;
  protected readonly defaultOutput = 130;
  protected readonly outputHeight = signal(readOutputHeight(130));
  protected readonly dragging = signal(false);

  protected setOutputHeight(height: number): void {
    const main = document.querySelector<HTMLElement>('app-code-tab .main');
    // Leave the editor at least 120 px and the toolbar and tabs their room.
    const max = main ? Math.max(this.minOutput, main.clientHeight - 120 - 90) : 600;
    const value = Math.round(Math.min(Math.max(height, this.minOutput), max));
    this.outputHeight.set(value);
    try {
      localStorage.setItem(OUTPUT_HEIGHT_KEY, String(value));
    } catch {
      // Not remembered, but still applied.
    }
  }

  protected startResize(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.target as HTMLElement;
    const startY = event.clientY;
    const startHeight = this.outputHeight();
    handle.setPointerCapture(event.pointerId);
    this.dragging.set(true);
    document.body.style.cursor = 'row-resize';
    const move = (e: PointerEvent) => this.setOutputHeight(startHeight + (startY - e.clientY));
    const end = () => {
      this.dragging.set(false);
      document.body.style.cursor = '';
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  protected resizeWithKeys(event: KeyboardEvent): void {
    const step = event.shiftKey ? 80 : 20;
    if (event.key === 'ArrowUp') this.setOutputHeight(this.outputHeight() + step);
    else if (event.key === 'ArrowDown') this.setOutputHeight(this.outputHeight() - step);
    else if (event.key === 'Home') this.setOutputHeight(this.defaultOutput);
    else return;
    event.preventDefault();
  }
  protected readonly deleting = signal<string | null>(null);
  protected readonly files = computed(() => this.store.firmware().files ?? []);
  protected readonly onMainBoard = computed(() => this.store.activeBoard() === MAIN_BOARD);
  protected readonly activePath = computed(() => {
    const files = this.files();
    return files.find((f) => f.path === this.selected())?.path ?? files[0]?.path ?? null;
  });
  protected readonly active = computed(() => this.files().find((f) => f.path === this.activePath()) ?? null);
  /** The desktop app installs the ESP32 toolchain on the first ESP32 build, a long wait worth explaining. */
  protected readonly firstBuildNote = computed(
    () => !!desktopBridge()?.compile && this.store.compiling() && this.store.activeBoardSlug().startsWith('esp32'),
  );
  protected readonly compileReason = computed(() => this.store.capabilities()?.compile.reason ?? '');
  protected readonly canCompile = computed(
    () => this.store.capabilities()?.compile.available === true && !!this.active() && !this.store.compiling() && this.store.isOwner(),
  );
  protected readonly buildMessage = computed(() => this.store.build()?.message ?? this.store.activeChecks()?.build.message ?? '');
  protected readonly buildSize = computed(() => this.store.build()?.size ?? this.store.activeChecks()?.build.size ?? null);
  protected readonly buildOutput = computed(() => this.store.build()?.output ?? this.store.activeChecks()?.build.output ?? '');
  protected readonly firmwareChecks = computed(() => this.store.activeChecks()?.firmware.checks ?? []);
  protected readonly libraryDialog = signal(false);
  private readonly allLibraries = computed(() => this.store.firmware().libraries ?? []);
  protected readonly addedLibraries = computed(() => this.allLibraries().filter((l) => l.added));
  protected readonly providedLibraries = computed(() => this.allLibraries().filter((l) => !l.added).map((l) => l.name));
  protected readonly libraries = computed(() => this.allLibraries().map((l) => (l.version ? `${l.name} ${l.version}` : l.name)));

  protected removeLibrary(name: string): void {
    this.store.patchFirmware((firmware) => ({
      ...firmware,
      libraries: (firmware.libraries ?? []).filter((l) => !(l.added && l.name === name)),
    }));
  }
  protected readonly setupSteps = computed(() => this.store.firmware().setup_instructions ?? []);
  protected readonly firmwareStatus = computed(() => {
    const status = this.store.activeChecks()?.firmware.status;
    if (!status || status === 'none') return null;
    const css = status === 'valid' ? 'badge badge-ok' : status === 'error' ? 'badge badge-error' : 'badge badge-warn';
    return { css, text: status === 'valid' ? 'matches circuit' : status === 'error' ? 'out of step with circuit' : 'check warnings' };
  });

  private setFiles(files: { path: string; content: string }[]): void {
    this.store.patchFirmware((firmware) => ({ ...firmware, files }));
  }

  protected startSketch(): void {
    this.setFiles([{ path: 'main.ino', content: STARTER_SKETCH }]);
    this.selected.set('main.ino');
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
    if (!SOURCE_EXTENSIONS.some((ext) => path.toLowerCase().endsWith(ext))) {
      this.fileError.set('End the name in .ino, .h, .hpp, .c or .cpp.');
      return;
    }
    if (this.files().some((f) => f.path === path)) {
      this.fileError.set('That file already exists.');
      return;
    }
    this.fileError.set(null);
    this.setFiles([...this.files(), { path, content: starterFor(path) }]);
    this.selected.set(path);
    input.value = '';
    this.creating.set(false);
  }

  protected startCreating(): void {
    this.fileError.set(null);
    this.creating.set(true);
    // The field only exists once the template has updated.
    setTimeout(() => (document.getElementById('new-file-name') as HTMLInputElement | null)?.focus());
  }

  protected stopCreating(): void {
    this.creating.set(false);
    this.fileError.set(null);
  }

  protected deleteFile(): void {
    const path = this.deleting();
    if (path) this.setFiles(this.files().filter((f) => f.path !== path));
    this.deleting.set(null);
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
