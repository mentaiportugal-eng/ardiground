import { computed, effect, inject, Injectable, OnDestroy, signal } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, firstValueFrom, filter, forkJoin, of, Subject, switchMap, tap } from 'rxjs';
import {
  apiErrorCode,
  apiErrorMessage,
  Build,
  Capabilities,
  ComponentDetail,
  ComponentInstance,
  ComponentSummary,
  Connection,
  HardwareApi,
  ProjectDetail,
  ProjectsApi,
  ProjectSpec,
  ProjectValidation,
  WorkspaceApi,
} from '../../core/api';
import { Autosave } from '../../core/autosave';
import { desktopBridge } from '../../core/desktop';

const AUTOSAVE_DELAY_MS = 700;

export const SAVE_LABELS = {
  idle: 'All changes saved',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  saved: 'Saved',
  error: 'Not saved',
  conflict: 'Changed elsewhere',
} as const;

/**
 * The single working copy of one project, shared by every workspace tab. Tabs read and patch
 * `spec`; the store owns autosave, revisions and the rules that keep references consistent.
 */
@Injectable()
export class ProjectStore implements OnDestroy {
  private readonly projects = inject(ProjectsApi);
  private readonly hardware = inject(HardwareApi);
  private readonly workspace = inject(WorkspaceApi);

  readonly project = signal<ProjectDetail | null>(null);
  readonly loadError = signal<string | null>(null);
  readonly catalogue = signal<ComponentSummary[]>([]);
  readonly details = signal<Record<string, ComponentDetail>>({});
  readonly capabilities = signal<Capabilities | null>(null);

  readonly name = signal('');
  readonly description = signal('');
  readonly visibility = signal<'private' | 'public'>('private');
  readonly status = signal<'active' | 'archived'>('active');
  readonly spec = signal<ProjectSpec | null>(null);

  readonly isOwner = computed(() => this.project()?.is_owner === true);
  readonly boards = computed(() => this.catalogue().filter((c) => c.category === 'board'));
  readonly boardSlug = computed(() => this.spec()?.board?.slug ?? '');
  readonly boardDetail = computed(() => this.details()[this.boardSlug()] ?? null);
  readonly parts = computed<ComponentInstance[]>(() => this.spec()?.components ?? []);
  readonly connections = computed<Connection[]>(() => this.spec()?.connections ?? []);
  readonly partCount = computed(() => this.parts().reduce((sum, p) => sum + (p.quantity ?? 1), 0));

  readonly saver = new Autosave({
    delayMs: AUTOSAVE_DELAY_MS,
    save: () => this.persist(),
    isConflict: (error) => apiErrorCode(error) === 'revision_conflict',
    describeError: apiErrorMessage,
  });
  readonly saveLabel = computed(() => SAVE_LABELS[this.saver.state()]);
  private readonly saveState$ = toObservable(this.saver.state);

  /** Wiring, firmware and build checks for the working copy, shared by every tab. */
  readonly validation = signal<ProjectValidation | null>(null);
  readonly build = signal<Build | null>(null);
  readonly compiling = signal(false);
  readonly compileError = signal<string | null>(null);
  private readonly validate$ = new Subject<void>();
  private readonly validateSub = this.validate$
    .pipe(
      debounceTime(220),
      switchMap(() => {
        const project = this.project();
        const spec = this.spec();
        return project && spec
          ? this.workspace.validateProject(project.id, spec).pipe(catchError(() => of(null)))
          : of(null);
      }),
    )
    .subscribe((result) => this.validation.set(result));

  constructor() {
    effect(() => {
      if (this.spec()) this.validate$.next();
    });
  }

  ngOnDestroy(): void {
    this.validateSub.unsubscribe();
  }

  revalidate(): void {
    this.validate$.next();
  }

  /** Saves first, because the server compiles the stored project. */
  async compile(): Promise<void> {
    const project = this.project();
    if (!project || this.compiling()) return;
    this.compiling.set(true);
    this.compileError.set(null);
    try {
      if (!(await this.settled())) {
        this.compileError.set('Your latest edits are not saved yet.');
        return;
      }
      this.build.set(await this.runCompile(project.id));
      this.revalidate();
    } catch (error) {
      this.compileError.set(apiErrorMessage(error));
    } finally {
      this.compiling.set(false);
    }
  }

  /**
   * In the desktop app, compiles with its own toolchain: the server hands out the checked job
   * and records the result. Elsewhere the server compiles.
   */
  private async runCompile(projectId: string): Promise<Build> {
    const desktop = desktopBridge();
    if (!desktop?.compile) return firstValueFrom(this.workspace.compile(projectId));
    const { job, build } = await firstValueFrom(this.workspace.compileJob(projectId));
    if (!job) return build!;
    const result = await desktop.compile(job);
    if (result.status === 'unavailable') {
      return { status: 'unavailable', message: result.message, output: result.output, size: null, hex: null, source_hash: job.source_hash };
    }
    return firstValueFrom(
      this.workspace.recordBuild(projectId, {
        source_hash: job.source_hash,
        status: result.status,
        message: result.message,
        output: result.output,
        size: result.size ?? null,
        hex: result.hex ?? null,
      }),
    );
  }

  confirmCheck(key: string): void {
    this.patchSpec((spec) => ({
      ...spec,
      confirmed_checks: [...new Set([...(spec.confirmed_checks ?? []), key])],
    }));
  }

  load(id: string): void {
    this.loadError.set(null);
    forkJoin({
      project: this.projects.get(id),
      catalogue: this.hardware.search({ ready: true, page_size: 100 }),
      capabilities: this.workspace.capabilities(),
      details: this.hardware.details(),
    }).subscribe({
      next: ({ project, catalogue, capabilities, details }) => {
        this.catalogue.set(catalogue.items);
        this.capabilities.set(withDesktopCompiler(capabilities));
        this.details.set(Object.fromEntries(details.map((d) => [d.slug, d])));
        this.adopt(project);
        this.saver.reset();
      },
      error: (error: unknown) => this.loadError.set(apiErrorMessage(error)),
    });
  }

  /** Take the server's copy, for example after a proposal was applied or a revision restored. */
  adopt(project: ProjectDetail): void {
    this.project.set(project);
    this.name.set(project.name);
    this.description.set(project.description);
    this.visibility.set(project.visibility);
    this.status.set(project.status);
    this.spec.set(project.spec);
  }

  reload(): void {
    const current = this.project();
    if (current) this.load(current.id);
  }

  touch(): void {
    if (this.name().trim()) this.saver.markDirty();
  }

  patchSpec(change: (spec: ProjectSpec) => ProjectSpec): void {
    const spec = this.spec();
    if (!spec || !this.isOwner()) return;
    this.spec.set(change(spec));
    this.touch();
  }

  setSummary(summary: string): void {
    this.patchSpec((spec) => ({ ...spec, requirements: { ...spec.requirements, summary } }));
  }

  /** Changing the board keeps only the wires whose board pin exists on the new one. */
  setBoard(slug: string): void {
    const pins = new Set(this.details()[slug]?.pins.map((p) => p.name));
    this.patchSpec((spec) => ({
      ...spec,
      board: slug
        ? { slug, rationale: spec.board?.slug === slug ? spec.board.rationale : null }
        : null,
      connections: (spec.connections ?? []).filter((c) =>
        [c.source, c.target].every((end) => end.instance_id !== 'board' || pins.has(end.pin)),
      ),
    }));
  }

  addPart(slug: string, purpose: string | null = null): string {
    const taken = new Set(this.parts().map((p) => p.instance_id));
    let n = 1;
    while (taken.has(`part${n}`)) n++;
    const instance_id = `part${n}`;
    this.patchSpec((spec) => ({
      ...spec,
      components: [...(spec.components ?? []), { instance_id, slug, quantity: 1, purpose }],
    }));
    return instance_id;
  }

  /** Removing a part removes its wires, because the specification forbids dangling references. */
  removePart(instanceId: string): void {
    this.patchSpec((spec) => ({
      ...spec,
      components: (spec.components ?? []).filter((c) => c.instance_id !== instanceId),
      connections: (spec.connections ?? []).filter(
        (c) => c.source.instance_id !== instanceId && c.target.instance_id !== instanceId,
      ),
    }));
  }

  setQuantity(instanceId: string, quantity: number): void {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) return;
    this.patchSpec((spec) => ({
      ...spec,
      components: (spec.components ?? []).map((c) =>
        c.instance_id === instanceId ? { ...c, quantity } : c,
      ),
      connections: (spec.connections ?? []).filter((c) =>
        [c.source, c.target].every(
          (end) => end.instance_id !== instanceId || (end.unit ?? 0) < quantity,
        ),
      ),
    }));
  }

  nameOf(slug: string): string {
    return this.catalogue().find((c) => c.slug === slug)?.name ?? slug;
  }

  /**
   * Sets the person's own name for a part, or clears it when the text is empty. Only this
   * project's instance changes; the catalogue part keeps its name.
   */
  setLabel(instanceId: string, value: string): void {
    const label = value.trim().slice(0, PART_LABEL_MAX) || null;
    this.patchSpec((spec) => ({
      ...spec,
      components: (spec.components ?? []).map((c) =>
        c.instance_id === instanceId && (c.label ?? null) !== label ? { ...c, label } : c,
      ),
    }));
  }

  /** What a part is called in this project: its own name when it has one, else the catalogue's. */
  partTitle(part: { slug: string; label?: string | null }): string {
    return part.label || this.nameOf(part.slug);
  }

  toggleArchive(): void {
    this.status.update((s) => (s === 'archived' ? 'active' : 'archived'));
    this.saver.flush();
  }

  /** Resolves once nothing is waiting to save; false if the last save failed. */
  async settled(): Promise<boolean> {
    if (this.saver.state() === 'dirty') this.saver.flush();
    const state = await firstValueFrom(
      this.saveState$.pipe(filter((s) => s !== 'dirty' && s !== 'saving')),
    );
    return state !== 'error' && state !== 'conflict';
  }

  /** Sends the full working copy. The response only advances the revision, never the edits. */
  private persist() {
    const current = this.project()!;
    return this.projects
      .update(current.id, {
        expected_revision: current.revision,
        name: this.name(),
        description: this.description(),
        visibility: this.visibility(),
        status: this.status(),
        spec: this.spec()!,
      })
      .pipe(tap((saved) => this.project()?.id === saved.id && this.project.set(saved)));
  }
}

/** The desktop app compiles (and so simulates) with its own toolchain, whatever the server has. */
function withDesktopCompiler(capabilities: Capabilities): Capabilities {
  if (!desktopBridge()?.compile) return capabilities;
  return {
    ...capabilities,
    compile: { available: true, reason: null },
    simulation: { ...capabilities.simulation, available: true, reason: null },
  };
}

/** The longest name a person can give a part (the API allows the same). */
export const PART_LABEL_MAX = 60;
