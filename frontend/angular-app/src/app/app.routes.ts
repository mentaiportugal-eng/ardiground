import { Routes } from '@angular/router';
import { authGuard, choosingGuard, closedGuard, guestGuard, landingMatch } from './core/auth';
import { Shell } from './shell/shell';

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [guestGuard],
    title: 'Sign in · Ardiground',
    loadComponent: () => import('./pages/login').then((m) => m.LoginPage),
  },
  {
    // GitHub's Redirect URI. Open to everyone: the person isn't signed in until it has run.
    path: 'auth/github/callback',
    title: 'Sign in · Ardiground',
    loadComponent: () => import('./pages/github-callback').then((m) => m.GithubCallbackPage),
  },
  {
    // New accounts choose Individual or Enterprise here, once.
    path: 'welcome',
    canActivate: [choosingGuard],
    title: 'Welcome · Ardiground',
    loadComponent: () => import('./pages/welcome').then((m) => m.WelcomePage),
  },
  {
    // The organization's evaluation ended, or the server is by invitation and they have none.
    path: 'closed',
    canActivate: [closedGuard],
    title: 'Ardiground',
    loadComponent: () => import('./pages/closed').then((m) => m.ClosedPage),
  },
  {
    // An invite link. Open to everyone: it asks signed-out people to sign in first.
    path: 'join/:token',
    title: 'Join an organization · Ardiground',
    loadComponent: () => import('./pages/join').then((m) => m.JoinPage),
  },
  {
    // Signed-out visitors: what Ardiground is, its features and plans.
    path: '',
    pathMatch: 'full',
    canMatch: [landingMatch],
    title: 'Ardiground · From an idea to a working prototype',
    loadComponent: () => import('./pages/landing').then((m) => m.LandingPage),
  },
  {
    path: '',
    component: Shell,
    canActivate: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      {
        path: 'dashboard',
        title: 'Home · Ardiground',
        loadComponent: () => import('./pages/dashboard').then((m) => m.DashboardPage),
      },
      {
        path: 'projects',
        title: 'My Projects · Ardiground',
        loadComponent: () => import('./pages/projects').then((m) => m.ProjectsPage),
      },
      { path: 'projects/new', pathMatch: 'full', redirectTo: 'create' },
      {
        path: 'create',
        title: 'AI Project Creator · Ardiground',
        loadComponent: () => import('./pages/ai-create').then((m) => m.AiCreatePage),
      },
      {
        path: 'create/board',
        title: 'AI Board Designer · Ardiground',
        loadComponent: () => import('./pages/ai-board').then((m) => m.AiBoardPage),
      },
      {
        path: 'create/:draftId',
        title: 'AI Project Creator · Ardiground',
        loadComponent: () => import('./pages/ai-create').then((m) => m.AiCreatePage),
      },
      {
        path: 'projects/:id',
        title: 'Project · Ardiground',
        loadComponent: () => import('./features/project/workspace').then((m) => m.ProjectWorkspacePage),
        children: [
          {
            path: '',
            pathMatch: 'full',
            loadComponent: () => import('./features/project/overview-tab').then((m) => m.OverviewTab),
          },
          {
            path: 'circuit',
            loadComponent: () => import('./features/project/circuit/circuit-route').then((m) => m.CircuitRoute),
          },
          {
            path: 'code',
            loadComponent: () => import('./features/project/code/code-tab').then((m) => m.CodeTab),
          },
          {
            path: 'model',
            loadComponent: () => import('./features/project/model/model-tab').then((m) => m.ModelTab),
          },
          {
            path: 'playground',
            loadComponent: () => import('./features/project/playground-tab').then((m) => m.PlaygroundTab),
          },
          {
            path: 'documentation',
            loadComponent: () => import('./features/project/documentation-tab').then((m) => m.DocumentationTab),
          },
        ],
      },
      {
        path: 'hardware',
        title: 'Hardware Library · Ardiground',
        loadComponent: () => import('./pages/hardware-list').then((m) => m.HardwareListPage),
      },
      {
        path: 'hardware/compare',
        title: 'Compare hardware · Ardiground',
        loadComponent: () => import('./pages/hardware-compare').then((m) => m.HardwareComparePage),
      },
      {
        path: 'hardware/contribute',
        title: 'Contribute hardware data · Ardiground',
        loadComponent: () => import('./pages/hardware-contribute').then((m) => m.HardwareContributePage),
      },
      {
        path: 'hardware/:slug',
        title: 'Component · Ardiground',
        loadComponent: () => import('./pages/hardware-detail').then((m) => m.HardwareDetailPage),
      },
      {
        path: 'templates',
        title: 'Examples · Ardiground',
        loadComponent: () => import('./pages/templates').then((m) => m.TemplatesPage),
      },
      {
        path: 'community',
        title: 'Community · Ardiground',
        loadComponent: () => import('./pages/community').then((m) => m.CommunityPage),
      },
      {
        path: 'challenges',
        title: 'Challenges · Ardiground',
        loadComponent: () => import('./pages/challenges').then((m) => m.ChallengesPage),
      },
      {
        path: 'challenges/:id',
        title: 'Challenge · Ardiground',
        loadComponent: () => import('./pages/challenge').then((m) => m.ChallengePage),
      },
      {
        path: 'organization',
        title: 'Organization · Ardiground',
        loadComponent: () => import('./pages/organization').then((m) => m.OrganizationPage),
      },
      {
        path: 'settings',
        title: 'Settings · Ardiground',
        loadComponent: () => import('./pages/settings').then((m) => m.SettingsPage),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
