import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ProjectStore } from '../project-store';
import { CircuitCanvas } from './circuit-canvas';
import { autoPositions, buildUnits, buildWires } from './circuit-model';
import { TranslatePipe } from '../../../core/i18n';

/** Read-only view of the same project circuit the editor uses. */
@Component({
  selector: 'app-circuit-preview',
  imports: [CircuitCanvas, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (units().length) {
      <app-circuit-canvas [units]="units()" [wires]="wires()" [positions]="positions()" [interactive]="false" [showBreadboard]="false" />
    } @else {
      <p class="none small muted">{{ 'Choose a board to start the circuit.' | t }}</p>
    }
  `,
  styles: `
    :host { display: block; height: 200px; }
    .none { padding: 14px 16px; }
  `,
})
export class CircuitPreview {
  private readonly store = inject(ProjectStore);
  protected readonly units = computed(() => {
    const spec = this.store.spec();
    return spec ? buildUnits(spec, this.store.details()) : [];
  });
  protected readonly wires = computed(() => buildWires(this.store.connections(), this.units()));
  protected readonly positions = computed(() =>
    autoPositions(this.units(), this.store.spec()?.circuit_layout?.positions ?? {}),
  );
}
