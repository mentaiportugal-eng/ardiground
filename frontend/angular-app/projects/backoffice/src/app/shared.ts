import { inject, Pipe, PipeTransform } from '@angular/core';
import type { AdminAction } from '../../../../src/app/core/api';
import { I18n } from '../../../../src/app/core/i18n';

/** What an entry in the activity log says, in English; the template translates it. */
const ACTIONS: Record<string, string> = {
  grant_admin: '{actor} made {target} an admin',
  revoke_admin: "{actor} removed {target}'s admin access",
  disable_user: "{actor} disabled {target}'s account",
  enable_user: "{actor} enabled {target}'s account",
  sign_out_user: '{actor} signed {target} out everywhere',
  create_admin: '{actor} created the backoffice account {target}',
  set_password: "{actor} set {target}'s backoffice password",
  create_plan: '{actor} added the plan {target}',
  update_plan: '{actor} changed the plan {target}',
  change_organization_plan: "{actor} changed {target}'s plan",
  set_custom_limits: '{actor} set custom limits for {target}',
};

export function describeAction(action: AdminAction): string {
  return ACTIONS[action.action] ?? '{actor} changed {target}';
}

/** Whole numbers in the reader's language: `{{ 12345 | count }}` is "12,345" or "12.345". */
@Pipe({ name: 'count', pure: false })
export class CountPipe implements PipeTransform {
  private readonly i18n = inject(I18n);

  transform(value: number | null | undefined): string {
    return value === null || value === undefined ? '–' : value.toLocaleString(this.i18n.locale());
  }
}
