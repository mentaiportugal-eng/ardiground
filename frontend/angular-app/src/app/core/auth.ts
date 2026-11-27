import { HttpClient, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { CanActivateFn, CanMatchFn, Router } from '@angular/router';
import { catchError, firstValueFrom, Observable, of, tap, throwError } from 'rxjs';
import { API, AuthStatus } from './api';
import { desktopBridge } from './desktop';

const ME_URL = `${API}/auth/me`;
// A wrong password is a 401 too, but it isn't an expired session.
const PASSWORD_URL = `${API}/auth/password`;

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly status = signal<AuthStatus | null>(null);

  readonly user = computed(() => this.status()?.user ?? null);
  /** Individual or enterprise, the plan and the organization. Null when signed out. */
  readonly account = computed(() => this.status()?.account ?? null);
  readonly githubConfigured = computed(() => this.status()?.github_configured ?? false);
  readonly apiUnavailable = signal(false);

  load(): Observable<AuthStatus | null> {
    return this.http.get<AuthStatus>(ME_URL).pipe(
      tap((status) => {
        this.apiUnavailable.set(false);
        this.status.set(status);
      }),
      catchError(() => {
        this.apiUnavailable.set(true);
        this.status.set(null);
        return of(null);
      }),
    );
  }

  logout(): Observable<void> {
    return this.http.post<void>(`${API}/auth/logout`, {}).pipe(tap(() => this.clear()));
  }

  clear(): void {
    this.status.set(null);
  }
}

/** Pages still open when the workspace is closed: the organization, to see it or leave it. */
const OPEN_WHEN_CLOSED = ['/organization'];

export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const status = await firstValueFrom(auth.load());
  if (!status?.authenticated) return router.createUrlTree(['/login']);
  // An evaluation that ended, or a server open by invitation only.
  const closed = (status.account?.access ?? 'ok') !== 'ok';
  if (closed && !OPEN_WHEN_CLOSED.some((path) => state.url.startsWith(path))) return router.createUrlTree(['/closed']);
  // A new account picks Individual or Enterprise once, before anything else.
  return status.account?.needs_choice && !closed ? router.createUrlTree(['/welcome']) : true;
};

/** For the welcome page: signed in, and not yet chosen. */
export const choosingGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const status = await firstValueFrom(auth.load());
  if (!status?.authenticated) return router.createUrlTree(['/login']);
  if ((status.account?.access ?? 'ok') !== 'ok') return router.createUrlTree(['/closed']);
  return status.account?.needs_choice ? true : router.createUrlTree(['/dashboard']);
};

/** For the closed page: signed in, and the workspace is closed to them. */
export const closedGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const status = await firstValueFrom(auth.load());
  if (!status?.authenticated) return router.createUrlTree(['/login']);
  return (status.account?.access ?? 'ok') !== 'ok' ? true : router.createUrlTree(['/dashboard']);
};

export const guestGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const status = await firstValueFrom(auth.load());
  return status?.authenticated ? router.createUrlTree(['/dashboard']) : true;
};

/**
 * The landing page at "/", for people who aren't signed in, in a browser. Signed-in people get
 * their dashboard there, and the desktop app goes straight to signing in.
 */
export const landingMatch: CanMatchFn = async () => {
  if (desktopBridge()) return false;
  const status = await firstValueFrom(inject(AuthService).load());
  return !status?.authenticated;
};

export const sessionExpiredInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return next(request).pipe(
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse && error.status === 401 && request.url !== ME_URL && request.url !== PASSWORD_URL) {
        auth.clear();
        void router.navigate(['/login'], { queryParams: { error: 'session_expired' } });
      }
      return throwError(() => error);
    }),
  );
};
