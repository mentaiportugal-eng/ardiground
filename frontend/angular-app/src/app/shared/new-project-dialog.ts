import { ChangeDetectionStrategy, Component, effect, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { apiErrorMessage, StarterKind } from '../core/api';
import { TranslatePipe } from '../core/i18n';
import { ProjectStarter } from '../core/project-starter';
import { Icon } from './icon';
import { Spinner } from './loading';

type Method = 'ai' | 'manual';
type Kind = 'dev' | 'industrial';

const STARTERS: { kind: StarterKind | 'blank'; title: string; blurb: string }[] = [
  { kind: 'blank', title: 'Custom PCB', blurb: 'An empty board of your own: choose its shape and size, then add blocks, parts and connectors.' },
  { kind: 'industrial', title: 'Industrial controller', blurb: 'ATmega328P on 24 V, with 5 V and 3.3 V supplies and screw terminals.' },
  { kind: 'monitoring', title: 'Monitoring controller', blurb: 'ESP32 with sensors, alarm relays, GSM alarms and battery backup, and its code.' },
];

/**
 * Where every new project starts: describe it to the AI or build it by hand, on a development
 * board or an industrial board of your own. Parts can be added to the circuit afterwards either way.
 */
@Component({
  selector: 'app-new-project-dialog',
  imports: [TranslatePipe, Icon, Spinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog class="np" aria-labelledby="np-title" data-testid="new-project-dialog"
      (cancel)="$event.preventDefault(); busy() || closed.emit()" (click)="onBackdrop($event)">
      <div class="box">
        <h2 id="np-title">{{ 'New project' | t }}</h2>

        <div class="group" role="radiogroup" [attr.aria-label]="'How do you want to start?' | t">
          <span class="label">{{ 'How do you want to start?' | t }}</span>
          <div class="choices">
            <button type="button" role="radio" class="choice" data-testid="method-ai" [attr.aria-checked]="method() === 'ai'" [class.on]="method() === 'ai'" (click)="method.set('ai')">
              <app-icon name="bulb" [size]="18" />
              <span><strong>{{ 'Describe it to AI' | t }}</strong><small>{{ 'Say what you want to build. The AI picks the parts and draws the circuit.' | t }}</small></span>
            </button>
            <button type="button" role="radio" class="choice" data-testid="method-manual" [attr.aria-checked]="method() === 'manual'" [class.on]="method() === 'manual'" (click)="method.set('manual')">
              <app-icon name="pencil" [size]="18" />
              <span><strong>{{ 'Build it by hand' | t }}</strong><small>{{ 'Start empty, or from a working board, and add the parts yourself.' | t }}</small></span>
            </button>
          </div>
        </div>

        <div class="group" role="radiogroup" [attr.aria-label]="'What kind of board?' | t">
          <span class="label">{{ 'What kind of board?' | t }}</span>
          <div class="choices">
            <button type="button" role="radio" class="choice" data-testid="type-dev" [attr.aria-checked]="kind() === 'dev'" [class.on]="kind() === 'dev'" (click)="kind.set('dev')">
              <app-icon name="chip" [size]="18" />
              <span><strong>{{ 'Development board' | t }}</strong><small>{{ 'Arduino, ESP32 or Pico with modules and parts, wired and simulated here.' | t }}</small></span>
            </button>
            <button type="button" role="radio" class="choice" data-testid="type-industrial" [attr.aria-checked]="kind() === 'industrial'" [class.on]="kind() === 'industrial'" (click)="kind.set('industrial')">
              <app-icon name="circuit" [size]="18" />
              <span><strong>{{ 'Industrial board' | t }}</strong><small>{{ 'Your own PCB: reviewed blocks for power, controller, sensors and relays, checked and exported to KiCad.' | t }}</small></span>
            </button>
          </div>
        </div>

        @if (method() === 'manual' && kind() === 'industrial') {
          <div class="group" data-testid="starters">
            <span class="label">{{ 'Start from' | t }}</span>
            <div class="starters">
              @for (s of starters; track s.kind) {
                <button type="button" class="starter" [attr.data-testid]="'new-board-' + s.kind" [disabled]="busy()" (click)="start(s.kind)">
                  <strong>{{ s.title | t }}</strong><span>{{ s.blurb | t }}</span>
                </button>
              }
            </div>
          </div>
        }

        @if (error(); as message) { <p class="banner banner-error small" role="alert">{{ message | t }}</p> }

        <div class="actions">
          <button type="button" class="btn" data-testid="new-project-cancel" [disabled]="busy()" (click)="closed.emit()">{{ 'Cancel' | t }}</button>
          @if (!(method() === 'manual' && kind() === 'industrial')) {
            <button type="button" class="btn btn-primary" data-testid="new-project-continue" [disabled]="busy()" (click)="proceed()">
              @if (busy()) { <app-spinner /> } {{ (method() === 'ai' ? 'Continue' : 'Create project') | t }}
            </button>
          }
        </div>
      </div>
    </dialog>
  `,
  styles: `
    .np {
      width: min(640px, calc(100vw - 24px)); max-height: calc(100vh - 24px); padding: 0; overflow: auto; border: 1.5px solid var(--border-strong);
      border-radius: var(--radius-lg); background: var(--surface); color: var(--text); box-shadow: 0 24px 60px rgb(0 0 0 / 45%);
    }
    .np::backdrop { background: rgb(0 20 31 / 62%); backdrop-filter: blur(2px); }
    .box { display: flex; flex-direction: column; gap: 16px; padding: 20px 22px 18px; }
    h2 { margin: 0; font-size: 21px; }
    .group { display: flex; flex-direction: column; gap: 8px; }
    .choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .choice, .starter {
      display: flex; align-items: flex-start; gap: 10px; padding: 11px 12px; border: 1.5px solid var(--border); border-radius: 12px; background: var(--bg-2);
      color: var(--text); font: inherit; text-align: left; cursor: pointer; transition: border-color var(--fast) var(--ease), background-color var(--fast) var(--ease);
    }
    .choice:hover, .starter:hover:not(:disabled) { border-color: var(--border-strong); }
    .choice.on { border-color: var(--accent, var(--tangerine)); background: var(--accent-dim, rgb(247 127 0 / 12%)); }
    .choice app-icon { flex: none; margin-top: 2px; color: var(--accent, var(--tangerine)); }
    .choice span, .starter { flex-direction: column; }
    .choice span { display: flex; flex-direction: column; gap: 3px; }
    small, .starter span { color: var(--text-2); font-size: 12px; line-height: 1.4; }
    .starters { display: flex; flex-direction: column; gap: 6px; }
    .starter { gap: 2px; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
    p { margin: 0; }
    @media (max-width: 560px) { .choices { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class NewProjectDialog {
  readonly open = input(false);
  readonly closed = output<void>();

  private readonly starter = inject(ProjectStarter);
  private readonly router = inject(Router);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly starters = STARTERS;
  protected readonly method = signal<Method>('ai');
  protected readonly kind = signal<Kind>('dev');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.open() && !dialog.open) {
        this.error.set(null);
        dialog.showModal();
      } else if (!this.open() && dialog.open) {
        dialog.close();
      }
    });
  }

  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement && !this.busy()) this.closed.emit();
  }

  /** The AI paths open their own page; building by hand on a development board makes an empty project. */
  protected async proceed(): Promise<void> {
    if (this.method() === 'ai') {
      this.closed.emit();
      await this.router.navigate([this.kind() === 'industrial' ? '/create/board' : '/create']);
      return;
    }
    await this.run(() => this.starter.blank());
  }

  protected start(kind: StarterKind | 'blank'): Promise<void> {
    return this.run(() => (kind === 'blank' ? this.starter.emptyBoard() : this.starter.customBoard(kind)));
  }

  private async run(make: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await make();
      this.closed.emit();
    } catch (error) {
      this.error.set(apiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
