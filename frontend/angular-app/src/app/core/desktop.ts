import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, CompileJob, ProjectsApi } from './api';

/** Shown when a file turns out to be a project the person already has. */
export const ALREADY_OPEN = 'You already have this project, so it opened instead of making another copy.';

/** A project file handed over by the desktop app. */
export interface DesktopFile {
  name: string;
  bytes: Uint8Array;
  /** Identifies this opened file to the desktop app, to keep the project in it. */
  fileId?: string;
  /** The project this file already belongs to, when it hasn't changed since. */
  projectId?: string | null;
}

/** How writing a project into one of its files went. */
export interface LinkedWrite {
  name: string;
  status: 'written' | 'changed' | 'missing' | 'failed';
}

/** What the desktop app's preload script offers. Absent in a normal browser. */
export interface DesktopBridge {
  saveFile(name: string, bytes: ArrayBuffer): Promise<string | null>;
  takePendingFiles(): Promise<DesktopFile[]>;
  onOpenFile(callback: (file: DesktopFile) => void): () => void;
  /** Working offline: whether the server answers, and changes waiting to sync. */
  offlineState?(): Promise<{ online: boolean; pending: number } | null>;
  onOfflineState?(callback: (state: { online: boolean; pending: number; synced?: number; copies?: string[]; signIn?: boolean }) => void): () => void;
  /** The app's version, its server and the operating system. */
  info?(): Promise<{ version: string; server: string | null; platform: string }>;
  /** Absent in desktop builds made before menus were translated. */
  setLanguage?(language: string): Promise<void>;
  /** Project files kept in step with their project. Absent in builds made before they were. */
  linkFile?(fileId: string, projectId: string): Promise<boolean>;
  linkedFiles?(projectId: string): Promise<string[]>;
  writeLinked?(projectId: string, bytes: ArrayBuffer): Promise<LinkedWrite[]>;
  onBeforeClose?(callback: () => void): () => void;
  closeReady?(): Promise<void>;
  /** Commands chosen in the desktop app's menu. Absent in builds made before the menu had them. */
  onMenuCommand?(callback: (command: string) => void): () => void;
  setMenuState?(state: { project: boolean; shortcuts: Record<string, string> }): Promise<void>;
  /** Compiles with the desktop app's own toolchain. Absent in builds made before it had one. */
  compile?(job: CompileJob): Promise<DesktopCompileResult>;
}

/** What the desktop app's compiler answers. */
export interface DesktopCompileResult {
  status: 'passed' | 'failed' | 'unavailable';
  message: string;
  output: string;
  size?: string | null;
  hex?: string | null;
}

export function desktopBridge(): DesktopBridge | null {
  return typeof window !== 'undefined' ? ((window as unknown as { ardigroundDesktop?: DesktopBridge }).ardigroundDesktop ?? null) : null;
}

/**
 * Opens project files the desktop app receives, such as one double-clicked in Explorer.
 * Files wait until someone is signed in, then each becomes a new project.
 */
@Injectable({ providedIn: 'root' })
export class DesktopFiles {
  private readonly projects = inject(ProjectsApi);
  private readonly router = inject(Router);
  private readonly bridge = desktopBridge();
  private readonly queue: DesktopFile[] = [];
  private active = false;
  private stop?: () => void;
  private stopClose?: () => void;
  /** Work to finish before the desktop window closes, such as saving the open project. */
  private readonly beforeClose = new Set<() => Promise<unknown>>();
  readonly error = signal<string | null>(null);

  /** Runs `work` before the window closes. Returns a function that removes it. */
  onBeforeClose(work: () => Promise<unknown>): () => void {
    this.beforeClose.add(work);
    return () => this.beforeClose.delete(work);
  }

  /** Called by the signed-in shell: from now on, files open as they arrive. */
  async start(): Promise<void> {
    if (!this.bridge || this.active) return;
    this.active = true;
    this.stopClose ??= this.bridge.onBeforeClose?.(() => {
      const work = [...this.beforeClose].map((run) => run().catch(() => undefined));
      void Promise.all(work).finally(() => this.bridge?.closeReady?.());
    });
    this.stop ??= this.bridge.onOpenFile((file) => {
      this.queue.push(file);
      void this.drain();
    });
    this.queue.push(...(await this.bridge.takePendingFiles()));
    await this.drain();
  }

  private async ownsProject(id: string): Promise<boolean> {
    try {
      return (await firstValueFrom(this.projects.get(id))).is_owner === true;
    } catch {
      return false;
    }
  }

  pause(): void {
    this.active = false;
  }

  private async drain(): Promise<void> {
    while (this.active && this.queue.length) {
      const file = this.queue.shift()!;
      try {
        // A file that already belongs to a project, unchanged since, reopens that project.
        if (file.projectId && (await this.ownsProject(file.projectId))) {
          this.error.set(null);
          await this.router.navigate(['/projects', file.projectId]);
          continue;
        }
        const opened = new File([file.bytes as BlobPart], file.name, { type: 'application/vnd.ardiground.project+zip' });
        const { project, existing } = await firstValueFrom(this.projects.openFile(opened));
        // From now on the project is kept in this file.
        if (file.fileId) await this.bridge?.linkFile?.(file.fileId, project.id);
        this.error.set(null);
        await this.router.navigate(['/projects', project.id], existing ? { state: { notice: ALREADY_OPEN } } : {});
      } catch (error: unknown) {
        this.error.set(apiErrorMessage(error));
      }
    }
  }
}
