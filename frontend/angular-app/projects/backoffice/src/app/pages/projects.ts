import { SkeletonRows } from '../../../../../src/app/shared/loading';
import { ChangeDetectionStrategy, Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { AdminApi, AdminProjectPage, apiErrorMessage } from '../../../../../src/app/core/api';
import { LocalDatePipe, TranslatePipe } from '../../../../../src/app/core/i18n';
import { CountPipe } from '../shared';

/**
 * Every project, whoever owns it. Read only: project contents stay private to their owner,
 * so this lists names and numbers but doesn't open them.
 */
@Component({
  selector: 'app-admin-projects',
  imports: [TranslatePipe, LocalDatePipe, CountPipe, SkeletonRows],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="filters">
      <input type="search" [placeholder]="'Search project name or owner' | t" [attr.aria-label]="'Search projects' | t"
        [value]="q()" (input)="onSearch($any($event.target).value)" />
    </div>
    @if (error(); as message) {
      <p class="banner banner-error" role="alert">{{ message | t }}</p>
    }
    @if (!data() && !error()) {
      <div class="panel"><app-skeleton-rows [count]="8" [avatar]="false" /></div>
    }
    @if (data(); as result) {
      <p class="faint small total">{{ (result.total === 1 ? '{count} project' : '{count} projects') | t: { count: (result.total | count) } }}</p>
      @if (result.items.length) {
        <div class="table-wrap panel">
          <table>
            <thead>
              <tr>
                <th scope="col">{{ 'Project' | t }}</th>
                <th scope="col">{{ 'Owner' | t }}</th>
                <th scope="col">{{ 'Status' | t }}</th>
                <th scope="col" class="num">{{ 'Components' | t }}</th>
                <th scope="col" class="num">{{ 'Revision' | t }}</th>
                <th scope="col">{{ 'Created' | t }}</th>
                <th scope="col">{{ 'Last modified' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @for (p of result.items; track p.id) {
                <tr>
                  <td class="name">{{ p.name | t }}</td>
                  <td class="mono small">{{ p.owner_username | t }}</td>
                  <td>
                    <span class="badge" [class.badge-ok]="p.status === 'active'">{{ (p.status === 'active' ? 'Active' : 'Archived') | t }}</span>
                    @if (p.visibility === 'public') { <span class="badge badge-info">{{ 'Public' | t }}</span> }
                  </td>
                  <td class="num mono">{{ p.component_count | count }}</td>
                  <td class="num mono">{{ p.revision | count }}</td>
                  <td class="small">{{ p.created_at | localDate }}</td>
                  <td class="small">{{ p.updated_at | localDate: 'MMM d, y, HH:mm' }}</td>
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
        <div class="empty"><h2>{{ 'No matching projects' | t }}</h2><p>{{ 'Try a different search.' | t }}</p></div>
      }
    }
  `,
  styles: `
    .filters { margin-bottom: 14px; }
    .filters input { width: 100%; }
    .banner { margin-bottom: 14px; }
    .total { margin: 0 0 8px; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { padding: 10px 12px; color: var(--text-2); font-size: 12px; font-weight: 500; text-align: left; white-space: nowrap; background: var(--squiggle) left bottom repeat-x; }
    td { padding: 10px 12px; border-top: 1px dashed var(--border); white-space: nowrap; }
    tbody tr:first-child td { border-top: 0; }
    td.name { font-weight: 600; white-space: normal; min-width: 180px; }
    td .badge + .badge { margin-left: 4px; }
    .num { text-align: right; }
    .pager { display: flex; align-items: center; justify-content: center; gap: 14px; margin-top: 18px; }
  `,
})
export class AdminProjectsPage implements OnInit, OnDestroy {
  private readonly admin = inject(AdminApi);
  private timer?: ReturnType<typeof setTimeout>;
  protected readonly q = signal('');
  protected readonly page = signal(1);
  protected readonly data = signal<AdminProjectPage | null>(null);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    this.fetch();
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }

  protected lastPage(result: AdminProjectPage): number {
    return Math.max(1, Math.ceil(result.total / result.page_size));
  }

  protected onSearch(value: string): void {
    this.q.set(value);
    this.page.set(1);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fetch(), 250);
  }

  protected goTo(page: number): void {
    this.page.set(page);
    this.fetch();
  }

  private fetch(): void {
    this.admin.projects(this.q().trim(), this.page()).subscribe({
      next: (data) => {
        this.error.set(null);
        this.data.set(data);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }
}
