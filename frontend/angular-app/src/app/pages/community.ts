import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Unavailable } from '../shared/unavailable';
import { TranslatePipe } from '../core/i18n';

@Component({
  selector: 'app-community',
  imports: [RouterLink, Unavailable, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1>{{ 'Community' | t }}</h1>
          <p>{{ 'A place to find and remix projects other makers have published.' | t }}</p>
        </div>
      </header>
      <app-unavailable icon="people" heading="Community isn't open yet"
        reason="Ardiground has no public project directory so far. You can still share one project by making it public and sending its link.">
        <p class="next"><a routerLink="/projects">{{ 'Go to My Projects' | t }}</a></p>
      </app-unavailable>
    </div>
  `,
  styles: `.next { margin-top: 8px; font-size: 13px; }`,
})
export class CommunityPage {}
