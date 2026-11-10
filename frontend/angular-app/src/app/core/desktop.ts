import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, CompileJob, ProjectsApi } from './api';

/** A project file handed over by the desktop app. */
export interface DesktopFile {
  name: string;
  bytes: Uint8Array;
}

/** What the desktop app's preload script offers. Absent in a normal browser. */
export interface DesktopBridge {
  saveFile(name: string, bytes: ArrayBuffer): Promise<string | null>;
  takePendingFiles(): Promise<DesktopFile[]>;
  onOpenFile(callback: (file: DesktopFile) => void): () => void;
  /** Absent in desktop builds made before menus were translated. */
  setLanguage?(language: string): Promise<void>;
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
  readonly error = signal<string | null>(null);

  /** Called by the signed-in shell: from now on, files open as they arrive. */
  async start(): Promise<void> {
    if (!this.bridge || this.active) return;
    this.active = true;
    this.stop ??= this.bridge.onOpenFile((file) => {
      this.queue.push(file);
      void this.drain();
    });
    this.queue.push(...(await this.bridge.takePendingFiles()));
    await this.drain();
  }

  pause(): void {
    this.active = false;
  }

  private async drain(): Promise<void> {
    while (this.active && this.queue.length) {
      const file = this.queue.shift()!;
      try {
        const opened = new File([file.bytes as BlobPart], file.name, { type: 'application/vnd.ardiground.project+zip' });
        const project = await firstValueFrom(this.projects.openFile(opened));
        this.error.set(null);
        await this.router.navigate(['/projects', project.id]);
      } catch (error: unknown) {
        this.error.set(apiErrorMessage(error));
      }
    }
  }
}
