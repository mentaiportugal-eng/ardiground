import { Component, input } from '@angular/core';
import { ComponentSummary } from '../core/api';
import { TranslatePipe } from '../core/i18n';

/** Shows a licensed product photo when one is verified, otherwise a labelled illustration. */
@Component({
  selector: 'app-hardware-image',
  imports: [TranslatePipe],
  template: `
    <figure [class.compact]="compact()" [class.thumb]="thumb()">
      @if (item().image_url; as url) {
        <img [src]="'/' + url" [alt]="(item().name) | t" loading="lazy" />
        @if (!compact() && !thumb()) {
          <figcaption>
            <a [href]="item().image_source_url" target="_blank" rel="noopener noreferrer">
              {{ item().image_credit | t }}, {{ item().image_license | t }}
            </a>
          </figcaption>
        }
      } @else {
        <svg viewBox="0 0 120 72" role="img" [attr.aria-label]="('Illustration of ' | t) + item().name">
          @switch (item().category) {
            @case ('board') {
              <rect x="18" y="12" width="84" height="48" rx="3" class="line" />
              <rect x="50" y="26" width="20" height="20" class="fill" />
              <path class="line" d="M24 18h72M24 54h72" stroke-dasharray="2 4" />
            }
            @case ('display') {
              <rect x="26" y="12" width="68" height="48" rx="3" class="line" />
              <rect x="33" y="18" width="54" height="36" class="fill" />
            }
            @case ('input') {
              <rect x="42" y="20" width="36" height="36" rx="3" class="line" />
              <circle cx="60" cy="38" r="11" class="fill" />
            }
            @case ('actuator') {
              <circle cx="60" cy="36" r="22" class="line" />
              <circle cx="60" cy="36" r="9" class="fill" />
            }
            @default {
              <rect x="34" y="18" width="52" height="36" rx="3" class="line" />
              <path class="line" d="M46 54v12M60 54v12M74 54v12" />
            }
          }
        </svg>
        @if (!compact() && !thumb()) {
          <figcaption>{{ 'Illustration, no verified photo yet' | t }}</figcaption>
        }
      }
    </figure>
  `,
  styles: `
    figure { margin: 0; }
    img, svg {
      display: block; width: 100%; height: 132px; border: 1px solid var(--border);
      border-radius: var(--radius); background: var(--bg-2); object-fit: contain;
    }
    .compact img, .compact svg { height: 64px; }
    .thumb img, .thumb svg { width: 42px; height: 42px; }
    figcaption { margin-top: 5px; color: var(--text-3); font-size: 11px; }
    figcaption a { color: inherit; }
    .line { fill: none; stroke: var(--border-strong); stroke-width: 1.5; }
    .fill { fill: var(--accent-dim); stroke: var(--accent); }
  `,
})
export class HardwareImage {
  readonly item = input.required<ComponentSummary>();
  readonly compact = input(false);
  readonly thumb = input(false);
}
