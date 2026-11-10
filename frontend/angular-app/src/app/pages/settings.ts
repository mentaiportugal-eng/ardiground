import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../core/auth';
import { LanguagePicker, LocalDatePipe, TranslatePipe } from '../core/i18n';

@Component({
  selector: 'app-settings',
  imports: [TranslatePipe, LocalDatePipe, LanguagePicker, RouterLink],
  template: `
    <div class="page narrow">
      <header class="page-head"><div><h1>{{ 'Settings' | t }}</h1><p>{{ 'Your account comes from GitHub.' | t }}</p></div></header>
      <section class="panel">
        <div class="panel-title"><h2>{{ 'Language' | t }}</h2></div>
        <div class="panel-body"><app-language-picker /></div>
      </section>
      @if (auth.user(); as user) {
        <section class="panel">
          <div class="panel-title"><h2>{{ 'Account' | t }}</h2></div>
          <dl class="panel-body">
            <dt>{{ 'GitHub username' | t }}</dt><dd class="mono">{{ user.username | t }}</dd>
            <dt>{{ 'Name' | t }}</dt><dd>{{ user.display_name ?? ('Not set' | t) }}</dd>
            <dt>{{ 'Public email' | t }}</dt><dd>{{ user.email ?? ('Not public' | t) }}</dd>
            <dt>{{ 'Member since' | t }}</dt><dd>{{ user.created_at | localDate: 'MMM d, y' }}</dd>
          </dl>
        </section>
      }
      @if (auth.account(); as account) {
        <section class="panel" data-testid="account-type">
          <div class="panel-title"><h2>{{ 'Account type' | t }}</h2></div>
          <div class="panel-body">
            <dl>
              <dt>{{ 'Type' | t }}</dt><dd>{{ (account.type === 'enterprise' ? 'Enterprise' : 'Individual') | t }}</dd>
              <dt>{{ 'Plan' | t }}</dt><dd>{{ account.plan.name | t }}</dd>
              @if (account.organization; as org) {
                <dt>{{ 'Organization' | t }}</dt><dd>{{ org.name }}</dd>
              }
            </dl>
            <a class="btn org-link" routerLink="/organization">
              {{ (account.organization ? 'Manage organization' : 'Create an organization') | t }}
            </a>
          </div>
        </section>
      }
    </div>
  `,
  styles: `
    .narrow { max-width: 620px; }
    dl { display: grid; grid-template-columns: 160px minmax(0, 1fr); gap: 9px; margin: 0; }
    dt { color: var(--text-2); }
    dd { margin: 0; }
    section + section { margin-top: 16px; }
    .org-link { margin-top: 14px; }
  `,
})
export class SettingsPage {
  protected readonly auth = inject(AuthService);
}
