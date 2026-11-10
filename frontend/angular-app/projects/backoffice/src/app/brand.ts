import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '../../../../src/app/core/i18n';

/** The Ardiground chip with a "Backoffice" tag, so it's never mistaken for the main app. */
@Component({
  selector: 'bo-brand',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="brand" routerLink="/" [attr.aria-label]="'Ardiground Backoffice' | t">
      <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <path d="M8.2 8.4 23.6 8l.3 15.7-15.8.2-.1-15.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
        <path d="M12 8V3.4M16.2 8V3M20.4 8V3.5M12 24v4.7M16.2 24v5M20.4 24v4.6M8 12H3.3M8 16.2H3M8 20.3H3.5M24 12h4.8M24 16.2h5M24 20.3h4.6"
          stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        <path d="M16 11.2c3-.1 5 2 4.9 4.8s-2.1 4.9-5 4.8-4.8-2-4.8-4.8 2-4.7 4.9-4.8Z" fill="var(--tangerine)" />
      </svg>
      <span class="word">{{ 'Ardiground' | t }}</span>
      <span class="tag mono">{{ 'Backoffice' | t }}</span>
    </a>
  `,
  styles: `
    .brand { display: inline-flex; align-items: center; gap: 9px; color: var(--vanilla); }
    .brand:hover { text-decoration: none; }
    .word { font: 700 22px/1 var(--hand); }
    .tag {
      padding: 2px 8px; border: 1.5px solid var(--tangerine); border-radius: var(--radius);
      color: var(--tangerine); font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em;
    }
  `,
})
export class Brand {}
