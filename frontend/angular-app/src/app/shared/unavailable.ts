import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Icon, IconName } from './icon';
import { TranslatePipe } from '../core/i18n';

/**
 * The honest state for a feature whose backend does not exist yet. It explains what is missing
 * and never offers a control that looks like it works.
 */
@Component({
  selector: 'app-unavailable',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="box" data-testid="unavailable">
      <app-icon [name]="icon()" [size]="26" />
      <div>
        <h3>{{ heading() | t }}</h3>
        <p class="muted">{{ reason() | t }}</p>
        <ng-content />
      </div>
    </div>
  `,
  styles: `
    .box {
      display: flex; gap: 14px; padding: 16px; border: 1.5px dashed var(--border-strong);
      border-radius: var(--radius-lg); color: var(--text-2);
    }
    h3 { margin-bottom: 3px; color: var(--text); }
    p { font-size: 13px; }
  `,
})
export class Unavailable {
  readonly heading = input.required<string>();
  readonly reason = input.required<string>();
  readonly icon = input<IconName>('warn');
}
