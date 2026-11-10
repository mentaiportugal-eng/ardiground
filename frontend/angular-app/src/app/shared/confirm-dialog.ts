import { ChangeDetectionStrategy, Component, effect, ElementRef, input, output, viewChild } from '@angular/core';
import { TranslatePipe } from '../core/i18n';
import { Spinner } from './loading';

/**
 * A modal confirmation, for actions that can't be undone. It uses the native <dialog>, so focus
 * stays inside while it is open and Esc cancels. Show it by setting `open`.
 */
@Component({
  selector: 'app-confirm-dialog',
  imports: [TranslatePipe, Spinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog class="confirm" [attr.aria-labelledby]="'confirm-title'" (cancel)="$event.preventDefault(); busy() || cancelled.emit()"
      (click)="onBackdrop($event)" data-testid="confirm-dialog">
      <div class="box">
        @if (danger()) {
          <span class="mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3.8 6.3l16.4-.1M9.1 6.1V3.4l5.8-.1v2.9M6 6.4l.8 14.3 10.5-.1.7-14.2M10 10.2l.2 6.7M14.1 10.2l-.2 6.7" />
            </svg>
          </span>
        }
        <h2 id="confirm-title">{{ title() | t: params() }}</h2>
        @if (message()) { <p>{{ message() | t: params() }}</p> }
        <div class="actions">
          <button type="button" class="btn" data-testid="confirm-cancel" [disabled]="busy()" (click)="cancelled.emit()">{{ 'Cancel' | t }}</button>
          <button type="button" class="btn" [class.btn-danger-solid]="danger()" [class.btn-primary]="!danger()" data-testid="confirm-ok"
            [disabled]="busy()" (click)="confirmed.emit()">
            @if (busy()) { <app-spinner /> } {{ confirmLabel() | t }}
          </button>
        </div>
      </div>
    </dialog>
  `,
  styles: `
    .confirm {
      width: min(440px, calc(100vw - 32px)); padding: 0; border: 1.5px solid var(--border-strong); border-radius: var(--radius-lg);
      background: var(--surface); color: var(--text); box-shadow: 0 24px 60px rgb(0 0 0 / 45%);
    }
    .confirm::backdrop { background: rgb(0 20 31 / 62%); backdrop-filter: blur(2px); }
    .confirm[open] { animation: pop var(--medium) var(--ease); }
    @keyframes pop { from { opacity: 0; transform: translateY(8px) scale(0.98); } }
    .box { display: flex; flex-direction: column; gap: 10px; padding: 22px 22px 18px; }
    .mark { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%; background: rgb(214 40 40 / 16%); color: #ff6b6b; }
    h2 { margin: 2px 0 0; font-size: 20px; overflow-wrap: anywhere; }
    p { margin: 0; color: var(--text-2); }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
    .btn-danger-solid { border-color: var(--flag-red); background: var(--flag-red); color: #fff; }
    .btn-danger-solid:hover:not(:disabled) { filter: brightness(1.08); }
    @media (prefers-reduced-motion: reduce) { .confirm[open] { animation: none; } }
  `,
})
export class ConfirmDialog {
  readonly open = input(false);
  readonly title = input.required<string>();
  readonly message = input('');
  readonly params = input<Record<string, string | number>>({});
  readonly confirmLabel = input('Confirm');
  readonly danger = input(false);
  readonly busy = input(false);
  readonly confirmed = output<void>();
  readonly cancelled = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.open() && !dialog.open) {
        dialog.showModal();
        // Start on Cancel, so a stray Enter doesn't confirm a deletion.
        dialog.querySelector<HTMLButtonElement>('[data-testid="confirm-cancel"]')?.focus();
      } else if (!this.open() && dialog.open) {
        dialog.close();
      }
    });
  }

  /** A click on the dimmed backdrop (the dialog element itself, outside the box) cancels. */
  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement && !this.busy()) this.cancelled.emit();
  }
}
