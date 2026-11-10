import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../../../src/app/core/auth';

/**
 * Lets only admins past. The server enforces the same rule on every /api/v1/admin request;
 * this only spares people pages that can't load.
 */
const adminGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const status = await firstValueFrom(auth.load());
  if (!status?.authenticated) return router.createUrlTree(['/login']);
  return status.user?.is_admin ? true : router.createUrlTree(['/not-admin']);
};

/** Signed-in people skip the sign-in page. */
const signedOutGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const status = await firstValueFrom(auth.load());
  if (!status?.authenticated) return true;
  return router.createUrlTree([status.user?.is_admin ? '/' : '/not-admin']);
};

const signedInGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const status = await firstValueFrom(auth.load());
  return status?.authenticated ? true : inject(Router).createUrlTree(['/login']);
};

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [signedOutGuard],
    title: 'Sign in · Ardiground Backoffice',
    loadComponent: () => import('./login').then((m) => m.LoginPage),
  },
  {
    // The callback registered with GitHub for the backoffice: {BACKOFFICE_BASE_URL}/auth/github/callback.
    path: 'auth/github/callback',
    title: 'Sign in · Ardiground Backoffice',
    loadComponent: () => import('../../../../src/app/pages/github-callback').then((m) => m.GithubCallbackPage),
  },
  {
    path: 'not-admin',
    canActivate: [signedInGuard],
    title: 'No access · Ardiground Backoffice',
    loadComponent: () => import('./not-admin').then((m) => m.NotAdminPage),
  },
  {
    path: '',
    canActivate: [adminGuard],
    loadComponent: () => import('./layout').then((m) => m.Layout),
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'Overview · Ardiground Backoffice',
        loadComponent: () => import('./pages/overview').then((m) => m.AdminOverviewPage),
      },
      {
        path: 'users',
        title: 'Users · Ardiground Backoffice',
        loadComponent: () => import('./pages/users').then((m) => m.AdminUsersPage),
      },
      {
        path: 'organizations',
        title: 'Organizations · Ardiground Backoffice',
        loadComponent: () => import('./pages/organizations').then((m) => m.AdminOrganizationsPage),
      },
      {
        path: 'plans',
        title: 'Plans · Ardiground Backoffice',
        loadComponent: () => import('./pages/plans').then((m) => m.AdminPlansPage),
      },
      {
        path: 'projects',
        title: 'Projects · Ardiground Backoffice',
        loadComponent: () => import('./pages/projects').then((m) => m.AdminProjectsPage),
      },
      {
        path: 'activity',
        title: 'Activity · Ardiground Backoffice',
        loadComponent: () => import('./pages/activity').then((m) => m.AdminActivityPage),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
