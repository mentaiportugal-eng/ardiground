import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  ElementRef,
  input,
  OnDestroy,
  OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslatePipe } from '../../../core/i18n';
import { LayoutState } from '../../../core/layout-state';

interface MonacoEditor {
  getValue(): string;
  setValue(value: string): void;
  updateOptions(options: Record<string, unknown>): void;
  onDidChangeModelContent(listener: () => void): void;
  dispose(): void;
}
interface Monaco {
  editor: {
    create(element: HTMLElement, options: Record<string, unknown>): MonacoEditor;
    defineTheme(name: string, theme: Record<string, unknown>): void;
    setTheme(name: string): void;
  };
}
type AmdRequire = ((deps: string[], ok: (m: Monaco) => void, fail: (e: unknown) => void) => void) & {
  config(options: Record<string, unknown>): void;
};

const VS = 'vendor/vs';
let loading: Promise<Monaco> | null = null;

/** Monaco ships its own AMD loader, copied into the build, so it never enters the app bundle. */
function loadMonaco(): Promise<Monaco> {
  loading ??= new Promise<Monaco>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `${VS}/loader.js`;
    script.onerror = () => reject(new Error('Monaco could not be loaded'));
    script.onload = () => {
      const amd = (window as unknown as { require: AmdRequire }).require;
      amd.config({ paths: { vs: new URL(VS, document.baseURI).href.replace(/\/$/, '') } });
      amd(['vs/editor/editor.main'], (monaco) => {
        monaco.editor.defineTheme('ardiground', {
          base: 'vs',
          inherit: true,
          rules: [
            { token: 'keyword', foreground: 'c25700' },
            { token: 'comment', foreground: '8a867c' },
            { token: 'string', foreground: '15803d' },
            { token: 'number', foreground: '0369a1' },
          ],
          colors: {
            'editor.background': '#ffffff',
            'editor.foreground': '#1d1c19',
            'editorLineNumber.foreground': '#b3afa5',
            'editor.lineHighlightBackground': '#f7f5f0',
            'editor.selectionBackground': '#ef730033',
            'editorCursor.foreground': '#ef7300',
          },
        });
        monaco.editor.defineTheme('ardiground-dark', {
          base: 'vs-dark',
          inherit: true,
          rules: [
            { token: 'keyword', foreground: 'fbae5c' },
            { token: 'comment', foreground: '87857c' },
            { token: 'string', foreground: '86d39b' },
            { token: 'number', foreground: '7cc7f2' },
          ],
          colors: {
            'editor.background': '#1e1e1c',
            'editor.foreground': '#ecebe6',
            'editorLineNumber.foreground': '#5f5d56',
            'editor.lineHighlightBackground': '#242422',
            'editor.selectionBackground': '#f78a1d44',
            'editorCursor.foreground': '#f78a1d',
          },
        });
        resolve(monaco);
      }, reject);
    };
    document.head.appendChild(script);
  });
  return loading;
}

@Component({
  selector: 'app-monaco-editor',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div #host class="host" [hidden]="failed()" data-testid="monaco"></div>
    @if (failed()) {
      <textarea class="fallback" [attr.aria-label]="'Code' | t" spellcheck="false" [value]="value()" [readOnly]="readOnly()"
        (input)="changed.emit($any($event.target).value)"></textarea>
    }
  `,
  styles: `
    :host { display: block; height: 100%; }
    .host { height: 100%; }
    .fallback { height: 100%; border: 0; border-radius: 0; font: 13px/1.5 var(--mono); resize: none; }
  `,
})
export class MonacoEditorComponent implements OnInit, OnDestroy {
  readonly value = input.required<string>();
  readonly fileKey = input.required<string>();
  readonly readOnly = input(false);
  readonly changed = output<string>();

  protected readonly failed = signal(false);
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private readonly editor = signal<MonacoEditor | null>(null);
  private applying = false;
  private destroyed = false;
  private readonly layout = inject(LayoutState);
  private readonly monaco = signal<Monaco | null>(null);
  private readonly themeName = () => (this.layout.theme() === 'dark' ? 'ardiground-dark' : 'ardiground');

  constructor() {
    // Follows file switches and applied proposals, without echoing the user's own typing back.
    effect(() => {
      const editor = this.editor();
      this.fileKey();
      const value = this.value();
      if (editor && editor.getValue() !== value) {
        this.applying = true;
        editor.setValue(value);
        this.applying = false;
      }
    });
    effect(() => this.editor()?.updateOptions({ readOnly: this.readOnly() }));
    // Follows the light/dark switch in the main menu.
    effect(() => this.monaco()?.editor.setTheme(this.themeName()));
  }

  ngOnInit(): void {
    loadMonaco().then(
      (monaco) => {
        if (this.destroyed) return;
        const editor = monaco.editor.create(this.host().nativeElement, {
          value: this.value(),
          language: 'cpp',
          theme: this.themeName(),
          readOnly: this.readOnly(),
          automaticLayout: true,
          minimap: { enabled: false },
          fontFamily: 'JetBrains Mono Variable, monospace',
          fontSize: 13,
          scrollBeyondLastLine: false,
        });
        editor.onDidChangeModelContent(() => {
          if (!this.applying) this.changed.emit(editor.getValue());
        });
        this.editor.set(editor);
        this.monaco.set(monaco);
      },
      () => this.failed.set(true),
    );
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.editor()?.dispose();
  }
}
