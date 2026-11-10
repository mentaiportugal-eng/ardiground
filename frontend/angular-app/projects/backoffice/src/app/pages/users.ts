import { SkeletonRows } from '../../../../../src/app/shared/loading';
import { ChangeDetectionStrategy, Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable } from 'rxjs';
import { AdminApi, AdminUser, AdminUserFilter, AdminUserPage, AdminUserUpdate, apiErrorMessage } from '../../../../../src/app/core/api';
import { LocalDatePipe, TranslatePipe } from '../../../../../src/app/core/i18n';
import { CountPipe } from '../shared';

type Pending = { user: AdminUser; kind: 'revoke' | 'disable' | 'sign-out' };

const CONFIRM: Record<Pending['kind'], { question: string; button: string }> = {
  revoke: { question: "Remove {name}'s admin access?", button: 'Remove admin' },
  disable: { question: "Disable {name}'s account? They are signed out everywhere and can't sign in again until it's enabled.", button: 'Disable' },
  'sign-out': { question: 'Sign {name} out on every device?', button: 'Sign out everywhere' },
};

@Component({
  selector: 'app-admin-users',
  imports: [TranslatePipe, LocalDatePipe, CountPipe, SkeletonRows],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="filters">
      <input type="search" [placeholder]="'Search username, name or email' | t" [attr.aria-label]="'Search users' | t"
        [value]="q()" (input)="onSearch($any($event.target).value)" />
      <select [attr.aria-label]="'Show' | t" [value]="which()" (change)="onFilter($any($event.target).value)">
        <option value="all" [selected]="which() === 'all'">{{ 'Everyone' | t }}</option>
        <option value="admins" [selected]="which() === 'admins'">{{ 'Admins' | t }}</option>
        <option value="disabled" [selected]="which() === 'disabled'">{{ 'Disabled' | t }}</option>
      </select>
    </div>

    @if (error(); as message) {
      <p class="banner banner-error" role="alert">{{ message | t }}</p>
    }
    @if (notice(); as message) {
      <p class="banner banner-info" role="status">{{ message.text | t: message.params }}</p>
    }

    @if (!data() && !error()) {
      <div class="panel"><app-skeleton-rows [count]="8" [avatar]="true" /></div>
    }
    @if (data(); as result) {
      <p class="faint small total">{{ (result.total === 1 ? '{count} person' : '{count} people') | t: { count: (result.total | count) } }}</p>
      @if (result.items.length) {
        <div class="table-wrap panel">
          <table>
            <thead>
              <tr>
                <th scope="col">{{ 'Person' | t }}</th>
                <th scope="col">{{ 'Joined' | t }}</th>
                <th scope="col">{{ 'Last sign-in' | t }}</th>
                <th scope="col" class="num">{{ 'Projects' | t }}</th>
                <th scope="col" class="num">{{ 'AI tokens, 7 days' | t }}</th>
                <th scope="col"><span class="visually-hidden">{{ 'Actions' | t }}</span></th>
              </tr>
            </thead>
            <tbody>
              @for (user of result.items; track user.id) {
                <tr [class.off]="user.disabled_at" [attr.data-user]="user.username">
                  <td>
                    <div class="who">
                      @if (user.avatar_url) {
                        <img [src]="user.avatar_url" alt="" width="30" height="30" />
                      } @else {
                        <span class="initial" aria-hidden="true">{{ user.username[0].toUpperCase() | t }}</span>
                      }
                      <div class="id">
                        <span class="name">
                          {{ user.display_name ?? user.username | t }}
                          @if (user.is_you) { <span class="badge">{{ 'You' | t }}</span> }
                          @if (user.is_admin) { <span class="badge badge-accent">{{ 'Admin' | t }}</span> }
                          @if (user.disabled_at) { <span class="badge badge-warn">{{ 'Disabled' | t }}</span> }
                        </span>
                        <span class="mono faint small">{{ user.username | t }}@if (user.email) { · {{ user.email | t }} }</span>
                      </div>
                    </div>
                  </td>
                  <td class="small date">{{ user.created_at | localDate }}</td>
                  <td class="small date">{{ user.last_sign_in_at ? (user.last_sign_in_at | localDate: 'MMM d, y, HH:mm') : ('Never' | t) }}</td>
                  <td class="num mono">{{ user.project_count | count }}</td>
                  <td class="num mono">{{ user.ai_tokens_7d | count }}</td>
                  <td class="actions">
                    @if (pending()?.user?.id === user.id) {
                      <div class="confirm" role="group" [attr.aria-label]="'Confirm' | t">
                        <span class="small">{{ confirmText().question | t: { name: user.username } }}</span>
                        <div class="buttons">
                          <button type="button" class="btn btn-danger" [disabled]="busy()" (click)="confirm()">{{ confirmText().button | t }}</button>
                          <button type="button" class="btn" [disabled]="busy()" (click)="pending.set(null)">{{ 'Cancel' | t }}</button>
                        </div>
                      </div>
                    } @else if (!user.is_you) {
                      <div class="buttons">
                        @if (user.is_admin) {
                          <button type="button" class="btn" [disabled]="busy()" (click)="ask(user, 'revoke')">{{ 'Remove admin' | t }}</button>
                        } @else {
                          <button type="button" class="btn" [disabled]="busy() || !!user.disabled_at" (click)="change(user, { is_admin: true })">{{ 'Make admin' | t }}</button>
                        }
                        @if (user.disabled_at) {
                          <button type="button" class="btn" [disabled]="busy()" (click)="change(user, { disabled: false })">{{ 'Enable' | t }}</button>
                        } @else {
                          <button type="button" class="btn" [disabled]="busy()" (click)="ask(user, 'disable')">{{ 'Disable' | t }}</button>
                          <button type="button" class="btn" [disabled]="busy()" (click)="ask(user, 'sign-out')">{{ 'Sign out everywhere' | t }}</button>
                        }
                      </div>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (result.total > result.page_size) {
          <nav class="pager" [attr.aria-label]="'Pages' | t">
            <button class="btn" type="button" [disabled]="page() <= 1" (click)="goTo(page() - 1)">{{ 'Previous' | t }}</button>
            <span class="mono faint">{{ page() | t }} / {{ lastPage(result) | t }}</span>
            <button class="btn" type="button" [disabled]="page() >= lastPage(result)" (click)="goTo(page() + 1)">{{ 'Next' | t }}</button>
          </nav>
        }
      } @else {
        <div class="empty"><h2>{{ 'No matching people' | t }}</h2><p>{{ 'Try a different search or filter.' | t }}</p></div>
      }
    }
  `,
  styles: `
    .filters { display: grid; grid-template-columns: minmax(0, 1fr) 160px; gap: 10px; margin-bottom: 14px; }
    .banner { margin-bottom: 14px; }
    .total { margin: 0 0 8px; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { padding: 10px 12px; color: var(--text-2); font-size: 12px; font-weight: 500; text-align: left; white-space: nowrap; background: var(--squiggle) left bottom repeat-x; }
    td { padding: 10px 12px; vertical-align: middle; border-top: 1px dashed var(--border); }
    tbody tr:first-child td { border-top: 0; }
    tr.off .who, tr.off td:not(.actions) { opacity: 0.6; }
    .num, .date { text-align: right; white-space: nowrap; }
    .date { text-align: left; }
    .who { display: flex; align-items: center; gap: 10px; min-width: 220px; }
    .who img, .initial { flex: none; width: 30px; height: 30px; border-radius: 50%; }
    .initial { display: grid; place-items: center; background: var(--sunflower); color: var(--ink); font: 700 15px var(--hand); }
    .id { display: flex; flex-direction: column; min-width: 0; line-height: 1.35; }
    .name { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-weight: 600; }
    .actions { width: 1%; }
    .buttons { display: flex; flex-wrap: nowrap; justify-content: flex-end; gap: 6px; }
    .buttons .btn { min-height: 30px; padding: 0 10px; font-size: 12.5px; white-space: nowrap; }
    .confirm { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; max-width: 320px; margin-left: auto; text-align: right; }
    .pager { display: flex; align-items: center; justify-content: center; gap: 14px; margin-top: 18px; }
    @media (max-width: 720px) { .filters { grid-template-columns: 1fr; } }
  `,
})
export class AdminUsersPage implements OnInit, OnDestroy {
  private readonly admin = inject(AdminApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private timer?: ReturnType<typeof setTimeout>;

  protected readonly q = signal('');
  protected readonly which = signal<AdminUserFilter>('all');
  protected readonly page = signal(1);
  protected readonly data = signal<AdminUserPage | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<{ text: string; params: Record<string, string> } | null>(null);
  protected readonly pending = signal<Pending | null>(null);
  protected readonly busy = signal(false);

  ngOnInit(): void {
    const which = this.route.snapshot.queryParamMap.get('which');
    if (which === 'admins' || which === 'disabled') this.which.set(which);
    this.fetch();
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }

  protected confirmText(): { question: string; button: string } {
    const pending = this.pending();
    return pending ? CONFIRM[pending.kind] : { question: '', button: '' };
  }

  protected lastPage(result: AdminUserPage): number {
    return Math.max(1, Math.ceil(result.total / result.page_size));
  }

  protected onSearch(value: string): void {
    this.q.set(value);
    this.page.set(1);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fetch(), 250);
  }

  protected onFilter(value: AdminUserFilter): void {
    this.which.set(value);
    this.page.set(1);
    void this.router.navigate([], { queryParams: { which: value === 'all' ? null : value }, replaceUrl: true });
    this.fetch();
  }

  protected goTo(page: number): void {
    this.page.set(page);
    this.fetch();
  }

  protected ask(user: AdminUser, kind: Pending['kind']): void {
    this.notice.set(null);
    this.pending.set({ user, kind });
  }

  protected confirm(): void {
    const pending = this.pending();
    if (!pending) return;
    if (pending.kind === 'revoke') this.change(pending.user, { is_admin: false });
    else if (pending.kind === 'disable') this.change(pending.user, { disabled: true });
    else this.signOut(pending.user);
  }

  protected change(user: AdminUser, change: AdminUserUpdate): void {
    this.run(user, this.admin.updateUser(user.id, change), () => {
      if (change.is_admin === true) return '{name} is now an admin.';
      if (change.is_admin === false) return '{name} is no longer an admin.';
      return change.disabled ? "{name}'s account is disabled." : "{name}'s account is enabled.";
    });
  }

  private signOut(user: AdminUser): void {
    this.run(user, this.admin.signOutUser(user.id), () => '{name} was signed out everywhere.');
  }

  private run(user: AdminUser, request: Observable<unknown>, done: () => string): void {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    request.subscribe({
      next: () => {
        this.busy.set(false);
        this.pending.set(null);
        this.notice.set({ text: done(), params: { name: user.username } });
        this.fetch();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.pending.set(null);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  private fetch(): void {
    this.admin.users(this.q().trim(), this.which(), this.page()).subscribe({
      next: (data) => {
        this.error.set(null);
        this.data.set(data);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }
}
