import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { apiErrorMessage, ComponentDetail, HardwareApi } from '../core/api';
import { VerificationBadge } from '../shared/verification-badge';
import { TranslatePipe } from '../core/i18n';

const MISSING = 'Not stated';

@Component({
  selector: 'app-hardware-compare',
  imports: [RouterLink, VerificationBadge, TranslatePipe],
  template: `
    <div class="page">
      <p class="crumb"><a routerLink="/hardware">{{ 'Hardware Library' | t }}</a></p>
      <header class="page-head">
        <div>
          <h1>{{ 'Compare hardware' | t }}</h1>
          <p>{{ 'Values come from each product\\'s own sources. Labels can differ between sources.' | t }}</p>
        </div>
      </header>
      @if (error(); as message) {
        <p class="banner banner-error" role="alert">{{ message | t }}</p>
      }
      @if (items().length) {
        <div class="panel scroll" tabindex="0" role="region" [attr.aria-label]="'Comparison table' | t">
          <table>
            <thead>
              <tr>
                <td></td>
                @for (c of items(); track c.slug) {
                  <th scope="col"><a [routerLink]="['/hardware', c.slug]">{{ c.name | t }}</a></th>
                }
              </tr>
            </thead>
            <tbody>
              <tr><th scope="row">{{ 'Data quality' | t }}</th>
                @for (c of items(); track c.slug) { <td><app-verification-badge [status]="c.verification_status" /></td> }</tr>
              <tr><th scope="row">{{ 'Maker' | t }}</th>
                @for (c of items(); track c.slug) { <td>{{ c.manufacturer ?? ('Generic part' | t) }}</td> }</tr>
              <tr><th scope="row">{{ 'Can be wired' | t }}</th>
                @for (c of items(); track c.slug) { <td>{{ c.engineering_ready ? ('Yes' | t) : ('Not yet' | t) }}</td> }</tr>
              <tr><th scope="row">{{ 'Interfaces' | t }}</th>
                @for (c of items(); track c.slug) { <td class="mono">{{ c.interfaces_text || missing | t }}</td> }</tr>
              <tr><th scope="row">{{ 'Size' | t }}</th>
                @for (c of items(); track c.slug) { <td class="mono">{{ size(c) | t }}</td> }</tr>
              @for (row of rows(); track row.label) {
                <tr><th scope="row">{{ row.label | t }}</th>
                  @for (value of row.values; track $index) { <td class="mono" [class.faint]="value === missing">{{ value | t }}</td> }</tr>
              }
            </tbody>
          </table>
        </div>
      } @else if (loaded()) {
        <div class="empty"><h2>{{ 'Nothing to compare' | t }}</h2><p>{{ 'Pick two to four products in the library.' | t }}</p>
          <a class="btn" routerLink="/hardware">{{ 'Open the library' | t }}</a></div>
      }
    </div>
  `,
  styles: `
    .crumb { margin-bottom: 10px; font-size: 13px; }
    .scroll { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 8px 14px; border-bottom: 1px solid var(--border); font-size: 13px; text-align: left; vertical-align: top; }
    tbody th { color: var(--text-2); font-weight: 400; }
    thead th { min-width: 170px; font-weight: 600; }
    tr:last-child th, tr:last-child td { border-bottom: 0; }
  `,
})
export class HardwareComparePage implements OnInit {
  private readonly hardware = inject(HardwareApi);
  private readonly route = inject(ActivatedRoute);

  protected readonly missing = MISSING;
  protected readonly items = signal<ComponentDetail[]>([]);
  protected readonly error = signal<string | null>(null);
  protected readonly loaded = signal(false);

  protected readonly rows = computed(() => {
    const items = this.items();
    const labels = [...new Set(items.flatMap((c) => c.specifications.map((s) => s.label)))].sort();
    return labels.map((label) => ({
      label,
      values: items.map((c) => c.specifications.find((s) => s.label === label)?.value ?? MISSING),
    }));
  });

  ngOnInit(): void {
    const slugs = this.route.snapshot.queryParamMap.getAll('slugs');
    if (!slugs.length) {
      this.loaded.set(true);
      return;
    }
    this.hardware.compare(slugs).subscribe({
      next: (items) => {
        this.items.set(items);
        this.loaded.set(true);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }

  protected size(c: ComponentDetail): string {
    return c.length_mm != null && c.width_mm != null ? `${Number(c.length_mm)} × ${Number(c.width_mm)} mm` : MISSING;
  }
}
