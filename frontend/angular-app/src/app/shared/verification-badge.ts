import { Component, computed, input } from '@angular/core';
import { ComponentSummary } from '../core/api';
import { TranslatePipe } from '../core/i18n';

const LABELS: Record<ComponentSummary['verification_status'], { text: string; css: string; tip: string }> = {
  verified_manufacturer: {
    text: 'Verified by manufacturer',
    css: 'badge badge-ok',
    tip: "Taken from the manufacturer's own published data.",
  },
  verified_datasheet: {
    text: 'Verified from datasheet',
    css: 'badge badge-ok',
    tip: 'Key values were traced to a datasheet.',
  },
  community: {
    text: 'Community submitted',
    css: 'badge badge-info',
    tip: 'Added by a contributor and accepted by a reviewer. Not manufacturer data.',
  },
  pending_review: { text: 'Pending review', css: 'badge', tip: 'Not checked against a source yet.' },
  incomplete: {
    text: 'Incomplete',
    css: 'badge badge-warn',
    tip: 'Recorded values are sourced, but expected values are missing.',
  },
  deprecated: { text: 'Deprecated', css: 'badge badge-error', tip: 'No longer recommended for new designs.' },
};

@Component({
  selector: 'app-verification-badge',
  imports: [TranslatePipe],
  template: `<span [class]="label().css" [title]="(label().tip) | t">{{ label().text | t }}</span>`,
})
export class VerificationBadge {
  readonly status = input.required<ComponentSummary['verification_status']>();
  protected readonly label = computed(() => LABELS[this.status()]);
}
