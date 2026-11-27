import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslatePipe } from '../../../core/i18n';
import { Icon } from '../../../shared/icon';
import { PinFault, SimulationStore } from '../simulation-store';

/**
 * Try a fault on the circuit, without risking a board: short a pin to ground or to the supply
 * and run the code. If the code drives that pin against the fault, a real board would have been
 * damaged, and it is reported here.
 */
@Component({
  selector: 'app-fault-panel',
  imports: [TranslatePipe, Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (sim.rows().length) {
      <div class="faults" data-testid="faults">
        <p class="small muted">{{ 'Short a pin to ground or to the supply and run the code: if the code drives that pin against the fault, a real board would be damaged.' | t }}</p>
        <ul>
          @for (row of sim.rows(); track row.pin) {
            <li>
              <span class="mono small name">{{ row.signal | t }}</span>
              <select [attr.aria-label]="('Fault on ' | t) + row.signal" [attr.data-fault-pin]="row.signal" [value]="sim.faults()[row.pin] ?? ''" (change)="set(row, $any($event.target).value)">
                <option value="">{{ 'Normal' | t }}</option>
                <option value="ground" [selected]="sim.faults()[row.pin] === 'ground'">{{ 'Short to ground' | t }}</option>
                <option value="supply" [selected]="sim.faults()[row.pin] === 'supply'">{{ 'Short to supply' | t }}</option>
              </select>
            </li>
          }
        </ul>
        @if (sim.damage().length) {
          <div class="alert" role="alert" data-testid="damage">
            <strong><app-icon name="warn" [size]="15" /> {{ 'Would have damaged hardware' | t }}</strong>
            @for (d of sim.damage(); track d.pin) { <p class="small"><span class="mono">{{ d.time }}</span> {{ d.message | t }}</p> }
          </div>
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    ul { display: flex; flex-direction: column; gap: 4px; margin: 6px 0; padding: 0; list-style: none; }
    li { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    select { min-height: 28px; max-width: 150px; font-size: 12px; }
    p { margin: 0; }
    .alert { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border: 1px solid var(--danger-ink, #ff7a59); border-radius: 8px; background: rgb(255 122 89 / 10%); }
    .alert strong { display: flex; align-items: center; gap: 6px; color: var(--danger-ink, #ff7a59); font-size: 12.5px; }
  `,
})
export class FaultPanel {
  protected readonly sim = inject(SimulationStore);

  protected set(row: { pin: string; signal: string }, value: string): void {
    this.sim.setFault(row, value === 'ground' || value === 'supply' ? (value as PinFault) : null);
  }
}
