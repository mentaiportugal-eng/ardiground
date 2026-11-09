import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ProjectStore } from '../project-store';
import { buildEnclosure, fullConfig } from './enclosure-geometry';
import { EnclosureViewer } from './enclosure-viewer';

@Component({
  selector: 'app-enclosure-preview',
  imports: [EnclosureViewer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-enclosure-viewer [model]="model()" [caseColor]="color()" [interactive]="false" />`,
  styles: `:host { display: block; height: 200px; pointer-events: none; }`,
})
export class EnclosurePreview {
  private readonly store = inject(ProjectStore);
  private readonly config = computed(() => fullConfig(this.store.spec()?.enclosure));
  protected readonly color = computed(() => this.config().colors.case ?? '#eae2b7');
  protected readonly model = computed(() => {
    const resolved = this.store.validation()?.model;
    return resolved ? buildEnclosure(this.config(), resolved) : null;
  });
}
