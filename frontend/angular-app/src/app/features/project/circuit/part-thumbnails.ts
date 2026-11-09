import { Injectable, signal } from '@angular/core';
import type { ThumbJob } from './part-thumb-renderer';

/**
 * 3D pictures of catalogue parts for the library list. Each part is drawn once and kept as an
 * image, because browsers allow only a handful of live 3D canvases. Until a picture is ready, or
 * if the browser can't draw 3D, the list keeps showing the flat artwork.
 */
@Injectable({ providedIn: 'root' })
export class PartThumbnails {
  private readonly urls = signal<Record<string, string>>({});
  private readonly requested = new Set<string>();
  private readonly queue: ThumbJob[] = [];
  private draining = false;

  url(slug: string): string | undefined {
    return this.urls()[slug];
  }

  request(job: ThumbJob): void {
    if (this.requested.has(job.slug)) return;
    this.requested.add(job.slug);
    this.queue.push(job);
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      const { ThumbRenderer } = await import('./part-thumb-renderer');
      const renderer = new ThumbRenderer();
      try {
        while (this.queue.length) {
          const job = this.queue.shift()!;
          try {
            const url = await renderer.render(job);
            this.urls.update((all) => ({ ...all, [job.slug]: url }));
          } catch {
            // This part keeps its flat artwork.
          }
          // Lets the page respond between parts.
          await new Promise((resolve) => setTimeout(resolve));
        }
      } finally {
        renderer.dispose();
      }
    } catch {
      // No WebGL here: every part keeps its flat artwork.
    } finally {
      this.draining = false;
    }
  }
}
