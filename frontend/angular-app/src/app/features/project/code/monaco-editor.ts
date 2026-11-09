import {
  ChangeDetectionStrategy,
  Component,
  effect,
  ElementRef,
  input,
  OnDestroy,
  OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslatePipe } from '../../../core/i18n';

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
          base: 'vs-dark',
          inherit: true,
          rules: [
            { token: 'keyword', foreground: 'f77f00' },
            { token: 'comment', foreground: '9fb0a0' },
            { token: 'string', foreground: 'fcbf49' },
            { token: 'number', foreground: '38bdf8' },
          ],
          colors: {
            'editor.background': '#00263b',
            'editor.foreground': '#eae2b7',
            'editorLineNumber.foreground': '#6f8a8c',
            'editor.selectionBackground': '#f77f0055',
            'editorCursor.foreground': '#f77f00',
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
  }

  ngOnInit(): void {
    loadMonaco().then(
      (monaco) => {
        if (this.destroyed) return;
        const editor = monaco.editor.create(this.host().nativeElement, {
          value: this.value(),
          language: 'cpp',
          theme: 'ardiground',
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
      },
      () => this.failed.set(true),
    );
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.editor()?.dispose();
  }
}
