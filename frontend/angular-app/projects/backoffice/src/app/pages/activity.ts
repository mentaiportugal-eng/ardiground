import { SkeletonRows } from '../../../../../src/app/shared/loading';
import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { AdminActionPage, AdminApi, apiErrorMessage } from '../../../../../src/app/core/api';
import { LocalDatePipe, TranslatePipe } from '../../../../../src/app/core/i18n';
import { describeAction } from '../shared';

/** Every change made in the backoffice or with the admin command line, newest first. */
@Component({
  selector: 'app-admin-activity',
  imports: [TranslatePipe, LocalDatePipe, SkeletonRows],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as message) {
      <p class="banner banner-error" role="alert">{{ message | t }}</p>
    }
    @if (!data() && !error()) {
      <div class="panel"><app-skeleton-rows [count]="8" /></div>
    }
    @if (data(); as result) {
      @if (result.items.length) {
        <ol class="log panel" data-testid="admin-activity">
          @for (a of result.items; track a.id) {
            <li>
              <span class="when mono small faint">{{ a.created_at | localDate: 'MMM d, y, HH:mm' }}</span>
              <span>{{ describe(a) | t: { actor: a.actor_username, target: a.target_label } }}</span>
            </li>
          }
        </ol>
        @if (result.total > result.page_size) {
          <nav class="pager" [attr.aria-label]="'Pages' | t">
            <button class="btn" type="button" [disabled]="page() <= 1" (click)="goTo(page() - 1)">{{ 'Previous' | t }}</button>
            <span class="mono faint">{{ page() | t }} / {{ lastPage(result) | t }}</span>
            <button class="btn" type="button" [disabled]="page() >= lastPage(result)" (click)="goTo(page() + 1)">{{ 'Next' | t }}</button>
          </nav>
        }
      } @else {
        <div class="empty"><h2>{{ 'No admin changes yet' | t }}</h2><p>{{ 'Changes to accounts made here are listed, with who made them.' | t }}</p></div>
      }
    }
  `,
  styles: `
    .banner { margin-bottom: 14px; }
    .log { margin: 0; padding: 4px 0; list-style: none; }
    .log li { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 14px; padding: 10px 16px; font-size: 13.5px; }
    .log li + li { border-top: 1px dashed var(--border); }
    .when { white-space: nowrap; }
    .pager { display: flex; align-items: center; justify-content: center; gap: 14px; margin-top: 18px; }
    @media (max-width: 720px) { .log li { grid-template-columns: 1fr; gap: 2px; } }
  `,
})
export class AdminActivityPage implements OnInit {
  private readonly admin = inject(AdminApi);
  protected readonly page = signal(1);
  protected readonly data = signal<AdminActionPage | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly describe = describeAction;

  ngOnInit(): void {
    this.fetch();
  }

  protected lastPage(result: AdminActionPage): number {
    return Math.max(1, Math.ceil(result.total / result.page_size));
  }

  protected goTo(page: number): void {
    this.page.set(page);
    this.fetch();
  }

  private fetch(): void {
    this.admin.activity(this.page()).subscribe({
      next: (data) => {
        this.error.set(null);
        this.data.set(data);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }
}
