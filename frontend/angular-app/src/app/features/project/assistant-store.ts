import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AiApi, AIStatus, apiErrorMessage, GenerateKind, Proposal, ProjectVersion, ProjectsApi, WorkspaceApi, WorkspaceTab } from '../../core/api';
import { ProjectStore } from './project-store';

/** Conversation and proposal state for Ask Ardiground. Every change goes through review. */
@Injectable()
export class AssistantStore {
  private readonly api = inject(WorkspaceApi);
  private readonly ai = inject(AiApi);
  private readonly projects = inject(ProjectsApi);
  private readonly store = inject(ProjectStore);

  readonly open = signal(false);
  readonly proposals = signal<Proposal[]>([]);
  readonly versions = signal<ProjectVersion[]>([]);
  readonly status = signal<AIStatus | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly lastRequest = signal<{ message: string; tab: WorkspaceTab } | null>(null);

  readonly pending = computed(() => this.proposals().find((p) => p.status === 'pending') ?? null);
  readonly canAsk = computed(
    () => this.status()?.available === true && this.store.isOwner() && !this.busy(),
  );

  init(projectId: string): void {
    this.proposals.set([]);
    this.error.set(null);
    this.ai.status().subscribe({ next: (status) => this.status.set(status) });
    if (this.store.isOwner()) {
      this.api.proposals(projectId).subscribe({ next: (items) => this.proposals.set(items) });
      this.refreshVersions(projectId);
    }
  }

  refreshVersions(projectId: string): void {
    this.projects.versions(projectId).subscribe({ next: (items) => this.versions.set(items) });
  }

  async ask(message: string, tab: WorkspaceTab, showPanel = true): Promise<void> {
    const project = this.store.project();
    if (!project || !this.canAsk()) return;
    if (showPanel) this.open.set(true);
    this.busy.set(true);
    this.error.set(null);
    this.lastRequest.set({ message, tab });
    try {
      if (!(await this.store.settled())) {
        this.error.set('Your latest edits are not saved yet, so I can’t base a change on them.');
        return;
      }
      const proposal = await firstValueFrom(this.api.propose(project.id, { message, tab }));
      this.upsert(proposal);
      this.lastRequest.set(null);
    } catch (error) {
      this.error.set(apiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  /** Regenerate and sync always go through the same review as any other change. */
  async generate(kind: GenerateKind): Promise<void> {
    const project = this.store.project();
    if (!project || this.busy() || !this.store.isOwner()) return;
    this.open.set(true);
    await this.run(async () => {
      if (!(await this.store.settled())) throw new Error('unsaved');
      this.upsert(await firstValueFrom(this.api.generate(project.id, kind)));
    });
  }

  retry(): void {
    const last = this.lastRequest();
    if (last) void this.ask(last.message, last.tab);
  }

  async apply(proposal: Proposal, acknowledgeErrors: boolean): Promise<void> {
    const project = this.store.project();
    if (!project) return;
    await this.run(async () => {
      if (!(await this.store.settled())) throw new Error('unsaved');
      this.upsert(
        await firstValueFrom(
          this.api.apply(project.id, proposal.id, { acknowledge_errors: acknowledgeErrors }),
        ),
      );
      this.store.adopt(await firstValueFrom(this.projects.get(project.id)));
      this.store.saver.reset();
      this.refreshVersions(project.id);
    });
  }

  async reject(proposal: Proposal): Promise<void> {
    const project = this.store.project();
    if (!project) return;
    await this.run(async () => {
      this.upsert(await firstValueFrom(this.api.reject(project.id, proposal.id)));
    });
  }

  /** Restoring writes a new revision, so this is also how an applied change is undone. */
  async restore(revision: number): Promise<void> {
    const project = this.store.project();
    if (!project) return;
    await this.run(async () => {
      await this.store.settled();
      const current = this.store.project()!;
      this.store.adopt(
        await firstValueFrom(
          this.projects.restore(project.id, revision, current.revision),
        ),
      );
      this.store.saver.reset();
      this.refreshVersions(project.id);
    });
  }

  private async run(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
    } catch (error) {
      this.error.set(apiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  private upsert(proposal: Proposal): void {
    this.proposals.update((items) => {
      const index = items.findIndex((p) => p.id === proposal.id);
      return index < 0 ? [...items, proposal] : items.map((p, i) => (i === index ? proposal : p));
    });
  }
}
