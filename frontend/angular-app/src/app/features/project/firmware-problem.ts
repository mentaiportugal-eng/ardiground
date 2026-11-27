import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '../../core/i18n';
import { Icon } from '../../shared/icon';
import { AssistantStore } from './assistant-store';
import { ProjectStore } from './project-store';
import { SimulationStore } from './simulation-store';

/**
 * Shown instead of a running circuit when the firmware has errors. It lists them, with the
 * compiler's output, and hands them to Ask Ardiground to fix; the person reviews the proposal
 * before anything changes.
 */
@Component({
  selector: 'app-firmware-problem',
  imports: [RouterLink, Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (sim.firmwareProblems().length) {
      <section class="fw" role="alert" data-testid="firmware-problem">
        <h3><app-icon name="warn" [size]="16" /> {{ "The firmware has errors, so the circuit can't run until they're fixed." | t }}</h3>
        <ul>
          @for (problem of sim.firmwareProblems(); track $index) {
            <li>
              @if (problem.board) { <strong>{{ problem.board }}: </strong> }{{ problem.message | t }}
              @if (problem.output) {
                <details>
                  <summary class="small">{{ 'Compiler output' | t }}</summary>
                  <pre class="mono small">{{ problem.output }}</pre>
                </details>
              }
            </li>
          }
        </ul>
        <div class="actions">
          @if (store.isOwner()) {
            <button type="button" class="btn btn-primary" data-testid="fix-firmware" [disabled]="!assistant.canAsk()" (click)="fix()">
              <app-icon name="chat" [size]="15" /> {{ (assistant.busy() ? 'Asking…' : 'Fix with AI') | t }}
            </button>
          }
          <a class="btn" [routerLink]="['/projects', store.project()?.id, 'code']">{{ 'Open the code' | t }}</a>
        </div>
        @if (store.isOwner() && assistant.status(); as ai) {
          @if (!ai.available) {
            <p class="small faint">{{ "Ask Ardiground isn't available:" | t }} {{ ai.reason | t }}</p>
          }
        }
        @if (assistant.pending()) {
          <p class="small faint">{{ 'A proposed change is waiting for your review in Ask Ardiground.' | t }}</p>
        }
      </section>
    }
  `,
  styles: `
    :host { display: block; }
    .fw { margin: 0; padding: 10px 12px; border: 1px solid rgb(247 127 0 / 55%); border-radius: 10px; background: rgb(247 127 0 / 8%); }
    h3 { display: flex; align-items: center; gap: 7px; margin: 0 0 6px; font: 600 13px/1.35 var(--sans); color: var(--danger-ink); }
    ul { display: flex; flex-direction: column; gap: 6px; margin: 0 0 8px; padding-left: 18px; font-size: 12.5px; }
    pre { max-height: 140px; margin: 4px 0 0; padding: 6px 8px; overflow: auto; border-radius: 6px; background: var(--bg-2); white-space: pre-wrap; }
    summary { cursor: pointer; color: var(--text-2); }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
    p { margin: 6px 0 0; }
  `,
})
export class FirmwareProblemPanel {
  protected readonly sim = inject(SimulationStore);
  protected readonly assistant = inject(AssistantStore);
  protected readonly store = inject(ProjectStore);

  protected fix(): void {
    void this.assistant.ask(this.sim.firmwareFixRequest(), 'code');
  }
}
