import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { ProjectStore } from '../project-store';
import { buildEnclosure, fullConfig } from './enclosure-geometry';
import { EnclosureViewer } from './enclosure-viewer';

@Component({
  selector: 'app-enclosure-preview',
  imports: [EnclosureViewer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-enclosure-viewer [model]="model()" [caseColor]="color()" [exploded]="exploded()" [apart]="apart()" [interactive]="true" />`,
  styles: `:host { display: block; width: 100%; height: 100%; }`,
})
export class EnclosurePreview {
  readonly exploded = input(true);
  readonly apart = input<number | null>(null);
  private readonly store = inject(ProjectStore);
  private readonly config = computed(() => fullConfig(this.store.spec()?.enclosure));
  protected readonly color = computed(() => this.config().colors.case ?? '#eae2b7');
  protected readonly model = computed(() => {
    const resolved = this.store.validation()?.model;
    return resolved ? buildEnclosure(this.config(), resolved) : null;
  });
}
