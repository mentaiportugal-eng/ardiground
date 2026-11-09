import { computed, Injectable, signal } from '@angular/core';

export interface TrayItem {
  slug: string;
  name: string;
}

export const MAX_COMPARE = 4;

/** Products picked for comparison. It survives moving between library pages and product pages. */
@Injectable({ providedIn: 'root' })
export class CompareTray {
  readonly items = signal<TrayItem[]>([]);
  readonly full = computed(() => this.items().length >= MAX_COMPARE);
  readonly slugs = computed(() => this.items().map((i) => i.slug));

  has(slug: string): boolean {
    return this.items().some((i) => i.slug === slug);
  }

  toggle(item: TrayItem): void {
    if (this.has(item.slug)) this.items.update((list) => list.filter((i) => i.slug !== item.slug));
    else if (!this.full()) this.items.update((list) => [...list, item]);
  }

  clear(): void {
    this.items.set([]);
  }
}
