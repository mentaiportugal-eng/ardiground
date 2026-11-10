import { effect, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { AuthService } from './auth';
import { desktopBridge } from './desktop';
import { LayoutState } from './layout-state';
import { Shortcuts, SHORTCUTS } from './shortcuts';

/** Commands from the desktop app's menu that only an open project can carry out. */
export type ProjectMenuCommand =
  | 'tab-overview'
  | 'tab-circuit'
  | 'tab-code'
  | 'tab-model'
  | 'tab-playground'
  | 'tab-documentation'
  | 'compile'
  | 'run'
  | 'export';

const PROJECT_COMMANDS = new Set<string>([
  'tab-overview',
  'tab-circuit',
  'tab-code',
  'tab-model',
  'tab-playground',
  'tab-documentation',
  'compile',
  'run',
  'export',
]);

const PAGES: Record<string, string> = {
  'new-project': '/create',
  'go-home': '/dashboard',
  'go-create': '/create',
  'go-projects': '/projects',
  'go-hardware': '/hardware',
  'go-examples': '/templates',
  'go-community': '/community',
  settings: '/settings',
};

/**
 * The desktop app's menu (File, View, Project, Help). It sends commands here; this answers the
 * ones about pages and passes project commands to the open project. It also tells the menu
 * whether a project is open and which keys the project's commands use, so the menu matches.
 */
@Injectable({ providedIn: 'root' })
export class DesktopMenu {
  private readonly bridge = desktopBridge();
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly layout = inject(LayoutState);
  private readonly keys = inject(Shortcuts);
  private stop?: () => void;

  /** True while a project's workspace is open. */
  readonly projectOpen = signal(false);
  /** Project commands, for the open workspace to carry out. */
  readonly projectCommands = new Subject<ProjectMenuCommand>();

  constructor() {
    if (!this.bridge?.setMenuState) return;
    effect(() => {
      const shortcuts = Object.fromEntries(
        SHORTCUTS.filter((s) => s.id.startsWith('workspace.')).map((s) => [s.id, this.keys.combo(s.id)]),
      );
      void this.bridge!.setMenuState!({ project: this.projectOpen(), shortcuts });
    });
  }

  /** Called by the signed-in shell. */
  start(): void {
    if (!this.bridge?.onMenuCommand || this.stop) return;
    this.stop = this.bridge.onMenuCommand((command) => this.handle(command));
  }

  stopListening(): void {
    this.stop?.();
    this.stop = undefined;
  }

  private handle(command: string): void {
    if (PROJECT_COMMANDS.has(command)) {
      if (this.projectOpen()) this.projectCommands.next(command as ProjectMenuCommand);
      return;
    }
    const page = PAGES[command];
    if (page) {
      void this.router.navigateByUrl(page);
      return;
    }
    switch (command) {
      case 'toggle-sidebar':
        this.layout.toggleRail();
        break;
      case 'shortcuts':
        void this.router.navigateByUrl('/settings').then(() =>
          setTimeout(() => document.getElementById('shortcuts')?.scrollIntoView({ behavior: 'smooth', block: 'start' })),
        );
        break;
      case 'sign-out':
        this.auth.logout().subscribe(() => void this.router.navigate(['/login']));
        break;
    }
  }
}
