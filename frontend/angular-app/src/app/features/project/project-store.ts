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
  ExtraBoard,
  Firmware,
  HardwareApi,
  MAIN_BOARD,
  ProjectDetail,
  ProjectsApi,
  ProjectSpec,
  ProjectValidation,
  WorkspaceApi,
} from '../../core/api';
import { Autosave } from '../../core/autosave';
import { desktopBridge } from '../../core/desktop';
import { summarizeChecks } from './project-checks';

const AUTOSAVE_DELAY_MS = 700;
/** Boards a project can have besides its main one (the API allows the same). */
export const MAX_EXTRA_BOARDS = 3;
const EMPTY_FIRMWARE: Firmware = { files: [], libraries: [], setup_instructions: [] };

/** A board of the project, as the tabs list them: the main board first. */
export interface ProjectBoard {
  id: string;
  slug: string;
  title: string;
  isMain: boolean;
}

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
  readonly extraBoards = computed<ExtraBoard[]>(() => this.spec()?.boards ?? []);
  /** Every board, the main one first. Empty until a main board is chosen. */
  readonly projectBoards = computed<ProjectBoard[]>(() => {
    const spec = this.spec();
    if (!spec?.board) return [];
    const main = { id: MAIN_BOARD, slug: spec.board.slug, title: this.nameOf(spec.board.slug), isMain: true };
    return [main, ...(spec.boards ?? []).map((b) => ({ id: b.instance_id, slug: b.slug, title: this.partTitle(b), isMain: false }))];
  });
  readonly multiBoard = computed(() => this.extraBoards().length > 0);
  /** Library parts plugged into an industrial board, as the parts a test attaches to its controller. */
  readonly customModules = computed<ComponentInstance[]>(() =>
    (this.spec()?.custom_board?.parts ?? [])
      .filter((p) => !!p.module)
      .map((p) => ({ instance_id: p.instance_id, slug: p.module!, quantity: 1, label: null, purpose: p.purpose ?? null })),
  );
  /**
   * The boards a test runs: the project's boards, or on an industrial board its controller,
   * which compiles and simulates as the development board it stands in for.
   */
  readonly testBoards = computed<ProjectBoard[]>(() => {
    const boards = this.projectBoards();
    if (boards.length) return boards;
    const custom = this.spec()?.custom_board;
    const mcu = custom?.blocks?.find((b) => b.instance_id === custom.mcu);
    return mcu ? [{ id: MAIN_BOARD, slug: mcu.block, title: mcu.label || 'Controller', isMain: true }] : [];
  });
  /** The board the Code tab edits and compiles. Shared by the tabs, so Compile means the same board. */
  readonly activeBoard = signal<string>(MAIN_BOARD);
  readonly activeBoardSlug = computed(() => this.boardSlugOf(this.activeBoard()));
  readonly activeBoardDetail = computed(() => this.details()[this.activeBoardSlug()] ?? null);
  readonly activeBoardTitle = computed(() => this.projectBoards().find((b) => b.id === this.activeBoard())?.title ?? '');
  /** The active board's code. */
  readonly firmware = computed<Firmware>(() => this.firmwareOf(this.activeBoard()));
  /** The active board's code checks and build status, from the latest validation. */
  readonly activeChecks = computed(() => {
    const validation = this.validation();
    if (!validation) return null;
    if (this.activeBoard() === MAIN_BOARD) return { firmware: validation.firmware, build: validation.build };
    return validation.boards?.find((b) => b.instance_id === this.activeBoard()) ?? null;
  });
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
  /** Every check, grouped for the project panel and the top bar's count. */
  readonly checks = computed(() => summarizeChecks(this.validation()));
  /** The latest compile result of each board, by board id. */
  readonly builds = signal<Readonly<Record<string, Build | null>>>({});
  /** The active board's latest compile result. */
  readonly build = computed(() => this.builds()[this.activeBoard()] ?? null);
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
    // A removed board can't stay active.
    effect(() => {
      const ids = this.projectBoards().map((b) => b.id);
      if (ids.length && !ids.includes(this.activeBoard())) this.activeBoard.set(MAIN_BOARD);
    });
  }

  ngOnDestroy(): void {
    this.validateSub.unsubscribe();
  }

  revalidate(): void {
    this.validate$.next();
  }

  /** Saves first, because the server compiles the stored project. Compiles the active board's code. */
  async compile(board = this.activeBoard()): Promise<Build | null> {
    const project = this.project();
    if (!project || this.compiling()) return null;
    this.compiling.set(true);
    this.compileError.set(null);
    try {
      if (!(await this.settled())) {
        this.compileError.set('Your latest edits are not saved yet.');
        return null;
      }
      const build = await this.runCompile(project.id, board);
      this.builds.update((all) => ({ ...all, [board]: build }));
      this.revalidate();
      return build;
    } catch (error) {
      this.compileError.set(apiErrorMessage(error));
      return null;
    } finally {
      this.compiling.set(false);
    }
  }

  /**
   * In the desktop app, compiles with its own toolchain: the server hands out the checked job
   * and records the result. Elsewhere the server compiles.
   */
  private async runCompile(projectId: string, board: string): Promise<Build> {
    const desktop = desktopBridge();
    if (!desktop?.compile) return firstValueFrom(this.workspace.compile(projectId, board));
    const { job, build } = await firstValueFrom(this.workspace.compileJob(projectId, board));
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
      }, board),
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
    if (this.project()?.id !== project.id) {
      this.activeBoard.set(MAIN_BOARD);
      this.builds.set({});
    }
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

  // ---- Boards

  boardSlugOf(id: string): string {
    if (id === MAIN_BOARD) return this.boardSlug();
    return this.extraBoards().find((b) => b.instance_id === id)?.slug ?? '';
  }

  firmwareOf(id: string): Firmware {
    const spec = this.spec();
    if (!spec) return EMPTY_FIRMWARE;
    if (id === MAIN_BOARD) return { ...EMPTY_FIRMWARE, ...spec.firmware };
    const extra = spec.boards?.find((b) => b.instance_id === id);
    return { ...EMPTY_FIRMWARE, ...extra?.firmware };
  }

  /** Changes one board's code: the active board's unless another is named. */
  patchFirmware(change: (firmware: Firmware) => Firmware, board = this.activeBoard()): void {
    this.patchSpec((spec) => {
      if (board === MAIN_BOARD) return { ...spec, firmware: change({ ...EMPTY_FIRMWARE, ...spec.firmware }) };
      return {
        ...spec,
        boards: (spec.boards ?? []).map((b) =>
          b.instance_id === board ? { ...b, firmware: change({ ...EMPTY_FIRMWARE, ...b.firmware }) } : b,
        ),
      };
    });
  }

  /** Adds another board, with no code yet. Returns its id, or null when the project can't take one. */
  addBoard(slug: string): string | null {
    const spec = this.spec();
    if (!spec?.board || (spec.boards?.length ?? 0) >= MAX_EXTRA_BOARDS) return null;
    const taken = new Set([...this.parts().map((p) => p.instance_id), ...this.extraBoards().map((b) => b.instance_id)]);
    let n = 2;
    while (taken.has(`board${n}`)) n++;
    const instance_id = `board${n}`;
    this.patchSpec((current) => ({
      ...current,
      boards: [...(current.boards ?? []), { instance_id, slug, label: null, rationale: null, firmware: EMPTY_FIRMWARE }],
    }));
    return instance_id;
  }

  /** Removing a board removes its wires and its code. */
  removeBoard(id: string): void {
    if (id === MAIN_BOARD) return;
    this.patchSpec((spec) => {
      const positions = { ...(spec.circuit_layout?.positions ?? {}) };
      delete positions[`${id}:0`];
      return {
        ...spec,
        boards: (spec.boards ?? []).filter((b) => b.instance_id !== id),
        connections: (spec.connections ?? []).filter((c) => c.source.instance_id !== id && c.target.instance_id !== id),
        circuit_layout: { show_breadboard: false, ...spec.circuit_layout, positions },
      };
    });
    this.builds.update(({ [id]: _, ...rest }) => rest);
  }

  /** Swaps another board for a different one, keeping its code and the wires whose pins still exist. */
  setExtraBoard(id: string, slug: string): void {
    const pins = new Set(this.details()[slug]?.pins.map((p) => p.name));
    this.patchSpec((spec) => ({
      ...spec,
      boards: (spec.boards ?? []).map((b) => (b.instance_id === id ? { ...b, slug } : b)),
      connections: (spec.connections ?? []).filter((c) =>
        [c.source, c.target].every((end) => end.instance_id !== id || pins.has(end.pin)),
      ),
    }));
  }

  /** The person's own name for another board; empty clears it. */
  setBoardLabel(id: string, value: string): void {
    const label = value.trim().slice(0, PART_LABEL_MAX) || null;
    this.patchSpec((spec) => ({
      ...spec,
      boards: (spec.boards ?? []).map((b) => (b.instance_id === id && (b.label ?? null) !== label ? { ...b, label } : b)),
    }));
  }

  addPart(slug: string, purpose: string | null = null): string {
    const taken = new Set([...this.parts().map((p) => p.instance_id), ...this.extraBoards().map((b) => b.instance_id)]);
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

  /**
   * For a part whose value the person sets (a resistor's ohms, a power source's volts): what it
   * sets, its range and default. Null for every other part.
   */
  settableOf(slug: string): { label: string; unit: string; min: number; max: number; default: number } | null {
    const specs = this.details()[slug]?.specifications ?? [];
    const settable = specs.find((s) => s.key === 'settable');
    const fallback = specs.find((s) => s.key === 'default_value');
    if (!settable || !fallback || settable.numeric_min === null || settable.numeric_max === null || fallback.numeric_min === null) return null;
    const target = specs.find((s) => s.key === settable.value);
    return {
      label: target?.label ?? 'Value',
      unit: settable.unit ?? '',
      min: Number(settable.numeric_min),
      max: Number(settable.numeric_max),
      default: Number(fallback.numeric_min),
    };
  }

  /** The value a part has in this project: the one the person set, else the part's default. */
  valueOf(part: { slug: string; value?: number | null }): number | null {
    const settable = this.settableOf(part.slug);
    return settable ? (part.value ?? settable.default) : null;
  }

  /** Sets a part's value (ohms, volts). Cleared back to the default when it is the default. */
  setValue(instanceId: string, value: number): void {
    if (!Number.isFinite(value) || value < 0) return;
    this.patchSpec((spec) => ({
      ...spec,
      components: (spec.components ?? []).map((c) => (c.instance_id === instanceId ? { ...c, value } : c)),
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
