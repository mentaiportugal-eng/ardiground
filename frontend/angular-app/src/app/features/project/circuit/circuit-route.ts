import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CustomBoardTab } from '../custom-board/custom-board-tab';
import { ProjectStore } from '../project-store';
import { CircuitTab } from './circuit-tab';

/** The Circuit tab: the board designed for the project, or a dev board with modules. */
@Component({
  selector: 'app-circuit-route',
  imports: [CircuitTab, CustomBoardTab],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (custom()) {
      <app-custom-board-tab />
    } @else {
      <app-circuit-tab />
    }
  `,
  styles: `:host { display: block; height: 100%; }`,
})
export class CircuitRoute {
  private readonly store = inject(ProjectStore);
  protected readonly custom = computed(() => !!this.store.spec()?.custom_board);
}
