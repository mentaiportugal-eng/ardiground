import { HttpClient, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { tap } from 'rxjs';
import { AIUsage, API } from './api';

const USAGE_URL = `${API}/account/ai-usage`;
/** Requests that spend AI tokens; when one finishes, the meter refreshes. */
const SPENDS_AI = /\/api\/v1\/(ai\/|projects\/[^/]+\/(assistant\/proposals|generate\/))/;

/**
 * The signed-in person's AI use against their plan's 24-hour limit, shared by the sidebar meter
 * and Settings. It refreshes when asked, and after any request that spends AI tokens.
 */
@Injectable({ providedIn: 'root' })
export class AiUsageService {
  private readonly http = inject(HttpClient);
  private lastLoad = 0;
  private timer?: ReturnType<typeof setTimeout>;
  readonly usage = signal<AIUsage | null>(null);

  /** 0 to 100, or null when the plan sets no per-person limit. */
  readonly percent = computed(() => {
    const u = this.usage();
    if (!u || u.limit_24h == null) return null;
    return u.limit_24h === 0 ? 100 : Math.min(100, Math.round((u.used_24h / u.limit_24h) * 100));
  });

  /** ok, then warn from 75%, then full. */
  readonly level = computed(() => {
    const u = this.usage();
    if (!u) return 'ok';
    if (u.exhausted || u.paused_for_everyone) return 'full';
    return (this.percent() ?? 0) >= 75 ? 'warn' : 'ok';
  });

  /** Loads now, unless it loaded in the last few seconds (page changes come in bursts). */
  refresh(force = false): void {
    if (!force && Date.now() - this.lastLoad < 5000) return;
    this.lastLoad = Date.now();
    this.http.get<AIUsage>(USAGE_URL).subscribe({ next: (u) => this.usage.set(u), error: () => undefined });
  }

  /** After an AI request: wait a moment so the server has recorded the tokens, then reload. */
  refreshSoon(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(true), 400);
  }

  clear(): void {
    this.usage.set(null);
  }
}

/** Refreshes the AI meter whenever a request that spends tokens comes back. */
export const aiUsageInterceptor: HttpInterceptorFn = (request, next) => {
  if (request.method !== 'POST' || !SPENDS_AI.test(request.url)) return next(request);
  const usage = inject(AiUsageService);
  return next(request).pipe(
    tap({
      next: (event) => event instanceof HttpResponse && usage.refreshSoon(),
      error: () => usage.refreshSoon(),
    }),
  );
};
