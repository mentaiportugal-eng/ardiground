import { displayCombo, ShortcutId, Shortcuts, typingIn } from '../../core/shortcuts';
import { SkeletonLines } from '../../shared/loading';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  HostListener,
  inject,
  input,
  OnDestroy,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, firstValueFrom, map } from 'rxjs';
import { apiErrorMessage, ProjectsApi, WorkspaceTab } from '../../core/api';
import { saveBlob } from '../../core/files';
import { LayoutState } from '../../core/layout-state';
import { DesktopMenu, ProjectMenuCommand } from '../../core/desktop-menu';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Icon, IconName } from '../../shared/icon';
import { AssistantPanel } from './assistant-panel';
import { AssistantStore } from './assistant-store';
import { ProjectStore } from './project-store';
import { SimulationStore } from './simulation-store';
import { LocalDatePipe, TranslatePipe } from '../../core/i18n';

const TABS: { path: string; label: string; icon: IconName; key: WorkspaceTab; shortcut: ShortcutId }[] = [
  { path: '.', label: 'Overview', icon: 'overview', key: 'overview', shortcut: 'workspace.overview' },
  { path: 'circuit', label: 'Circuit', icon: 'circuit', key: 'circuit', shortcut: 'workspace.circuit' },
  { path: 'code', label: 'Code', icon: 'code', key: 'code', shortcut: 'workspace.code' },
  { path: 'model', label: '3D Model', icon: 'cube', key: 'model', shortcut: 'workspace.model' },
  { path: 'playground', label: 'Playground', icon: 'terminal', key: 'playground', shortcut: 'workspace.playground' },
  { path: 'documentation', label: 'Documentation', icon: 'doc', key: 'documentation', shortcut: 'workspace.documentation' },
];

@Component({
  selector: 'app-project-workspace',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, Icon, AssistantPanel, TranslatePipe, LocalDatePipe, SkeletonLines],
  providers: [ProjectStore, AssistantStore, SimulationStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.loadError(); as message) {
      <div class="page">
        <p class="banner banner-error" role="alert">{{ message | t }}</p>
        <p class="back"><a routerLink="/projects">{{ 'Back to My Projects' | t }}</a></p>
      </div>
    }
    @if (!store.project() && !store.loadError()) {
      <div class="sk-workspace" aria-busy="true">
        <span class="visually-hidden" role="status">{{ 'Loading…' | t }}</span>
        <div class="sk-head" aria-hidden="true">
          <div class="sk-names"><span class="skeleton sk-crumb"></span><span class="skeleton sk-name"></span></div>
          <div class="sk-actions">@for (_ of [1, 2, 3]; track $index) { <span class="skeleton sk-button"></span> }</div>
        </div>
        <div class="sk-tabs" aria-hidden="true">@for (_ of [1, 2, 3, 4, 5, 6]; track $index) { <span class="skeleton sk-tab"></span> }</div>
        <div class="sk-panels" aria-hidden="true">
          <div class="panel sk-panel"><app-skeleton-lines [lines]="6" /></div>
          <div class="panel sk-panel"><app-skeleton-lines [lines]="4" /></div>
        </div>
      </div>
    }
    @if (store.project(); as p) {
      <div class="frame" [class.with-assistant]="assistant.open()">
        <div class="column">
          @if (!layout.focus()) {
          <header class="bar">
            <div class="id">
              <nav class="crumb small" [attr.aria-label]="'Breadcrumb' | t">
                <a routerLink="/projects">{{ 'My Projects' | t }}</a>
                <app-icon name="chevron" [size]="12" />
                <span>{{ tabLabel() | t }}</span>
              </nav>
              <div class="title">
                <h1>{{ store.name() || ('Untitled' | t) }}</h1>
                @if (store.status() === 'archived') { <span class="badge">{{ 'archived' | t }}</span> }
                @if (!p.is_owner) { <span class="badge badge-accent">{{ 'read-only' | t }}</span> }
              </div>
            </div>
            <div class="tools">
              @if (p.is_owner) {
                <span class="save" role="status">
                  <span [class]="'mono state state-' + store.saver.state()" data-testid="save-state">{{ store.saveLabel() | t }}</span>
                  <span class="faint when">{{ p.updated_at | localDate: 'MMM d, HH:mm' }} {{ '· rev' | t }} <span class="mono">{{ p.revision | t }}</span></span>
                </span>
              }
              <button class="btn" type="button" data-testid="export" [disabled]="exporting()" [title]="'Download as a .ardg project file' | t" (click)="exportProject()">
                <app-icon name="download" [size]="15" /> {{ exporting() ? ('Exporting…' | t) : ('Export' | t) }}
              </button>
              @if (exportNote(); as note) { <span class="small export-note" role="alert">{{ note | t }}</span> }
              <button class="btn" type="button" data-testid="share" (click)="shareOpen.set(!shareOpen())">
                <app-icon name="share" [size]="15" /> {{ 'Share' | t }}
              </button>
              @if (activeTab() === 'circuit') {
                <button class="btn" type="button" data-testid="run" [disabled]="simulation.busy()" [title]="keys.hint('Run' | t, 'workspace.run')" (click)="toggleRun()">
                  <app-icon [name]="simulation.running() ? 'stop' : 'play'" [size]="15" /> {{ simulation.running() ? ('Stop' | t) : simulation.busy() ? ('Compiling…' | t) : ('Run' | t) }}
                  @if (runKeys()) { <kbd class="key" data-testid="run-keys">{{ runKeys() }}</kbd> }
                </button>
              } @else {
                <a class="btn" data-testid="run" routerLink="playground" [title]="keys.hint('Run' | t, 'workspace.run')"><app-icon name="play" [size]="15" /> {{ 'Run' | t }}@if (runKeys()) { <kbd class="key" data-testid="run-keys">{{ runKeys() }}</kbd> }</a>
              }
              <button class="btn btn-primary ask" type="button" data-testid="assistant-toggle" [attr.aria-expanded]="assistant.open()"
                (click)="assistant.open.set(!assistant.open())">
                <app-icon name="chat" [size]="15" /> {{ 'Ask Ardiground' | t }}
              </button>
            </div>
          </header>

          @if (shareOpen()) {
            <div class="share banner banner-info enter" data-testid="share-panel">
              @if (store.visibility() === 'public') {
                <span>{{ 'Anyone signed in can open this link, read-only.' | t }}</span>
                <input readonly [attr.aria-label]="'Project link' | t" [value]="link()" />
                <button class="btn" type="button" (click)="copyLink()">{{ copied() ? ('Copied' | t) : ('Copy link' | t) }}</button>
              } @else {
                <span>{{ 'This project is private, so a link wouldn\\'t open for anyone else.' | t }}</span>
                @if (p.is_owner) {
                  <button class="btn" type="button" data-testid="make-public" (click)="makePublic()">{{ 'Make public' | t }}</button>
                }
              }
            </div>
          }

          <nav class="tabs" [attr.aria-label]="'Project workspace' | t">
            @for (tab of tabs; track tab.key) {
              <a [routerLink]="tab.path" routerLinkActive="on" [routerLinkActiveOptions]="{ exact: true }" ariaCurrentWhenActive="page" [title]="keys.hint(tab.label | t, tab.shortcut)">
                <app-icon [name]="tab.icon" [size]="16" /> {{ tab.label | t }}
              </a>
            }
          </nav>
          }

          @if (store.saver.errorMessage(); as message) {
            <div class="inline-alert banner banner-error" role="alert">
              {{ message | t }}
              @if (store.saver.state() === 'conflict') {
                <button class="btn" type="button" (click)="store.reload()">{{ 'Reload latest' | t }}</button>
              } @else {
                <button class="btn" type="button" (click)="store.saver.flush()">{{ 'Retry' | t }}</button>
              }
            </div>
          }

          <div class="outlet" tabindex="0"><router-outlet /></div>
        </div>
        @if (assistant.open()) {
          <app-assistant-panel class="assistant" [tab]="activeTab()" />
        }
      </div>
    }
  `,
  styles: `
    .key {
      margin-left: 2px; padding: 0 5px; border: 1px solid var(--border-strong); border-bottom-width: 2px; border-radius: 4px;
      color: var(--text-2); font: 600 10.5px/16px var(--mono);
    }
    .sk-workspace { display: flex; flex-direction: column; gap: 16px; padding: 14px 20px; }
    .sk-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
    .sk-names { display: flex; flex-direction: column; gap: 8px; }
    .sk-crumb { display: block; width: 120px; height: 11px; }
    .sk-name { display: block; width: 220px; height: 26px; }
    .sk-actions { display: flex; gap: 8px; }
    .sk-button { display: block; width: 86px; height: 36px; border-radius: var(--radius); }
    .sk-tabs { display: flex; gap: 18px; padding: 6px 4px 10px; }
    .sk-tab { display: block; width: 78px; height: 14px; }
    .sk-panels { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 16px; }
    .sk-panel { padding: 18px; min-height: 220px; }
    @media (max-width: 860px) { .sk-panels { grid-template-columns: 1fr; } .sk-actions { display: none; } }
    .export-note { max-width: 260px; color: var(--danger-ink); }
    :host { display: block; height: 100vh; }
    .frame { display: grid; grid-template-columns: minmax(0, 1fr); height: 100%; transition: grid-template-columns var(--medium) var(--ease); }
    .frame.with-assistant { grid-template-columns: minmax(0, 1fr) 370px; }
    .column { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
    .bar { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 9px 18px 7px; }
    .id { min-width: 0; }
    .crumb { display: flex; align-items: center; gap: 5px; color: var(--text-3); }
    .title { display: flex; align-items: center; gap: 10px; min-width: 0; }
    h1 { overflow: hidden; font-size: 25px; text-overflow: ellipsis; white-space: nowrap; }
    .tools { display: flex; flex: none; align-items: center; gap: 7px; }
    .save { display: flex; flex-direction: column; align-items: flex-end; margin-right: 6px; line-height: 1.25; }
    .state { font-size: 12px; color: var(--text-2); white-space: nowrap; }
    .when { font-size: 11px; white-space: nowrap; }
    .state-saved, .state-idle { color: var(--success); }
    .state-dirty, .state-saving { color: var(--sunflower); }
    .state-error, .state-conflict { color: var(--danger-ink); }
    .share { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 0 18px 8px; }
    .share input { flex: 1; min-width: 200px; font: 12px var(--mono); }
    .tabs { display: flex; flex: none; gap: 2px; padding: 0 12px; overflow-x: auto; background: var(--squiggle) left bottom repeat-x; }
    .tabs a {
      display: flex; align-items: center; gap: 7px; padding: 8px 12px 10px; color: var(--text-2); font-size: 13.5px;
      white-space: nowrap; transition: color var(--fast) var(--ease);
    }
    .tabs a:hover { color: var(--text); text-decoration: none; }
    /* The open tab is marked by colour alone: Tangerine text and icon, no underline. */
    .tabs a.on, .tabs a.on:hover { color: var(--tangerine); font-weight: 650; }
    .inline-alert { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 10px 18px 0; }
    .outlet { flex: 1; min-height: 0; overflow-y: auto; }
    .back { margin-top: 12px; }
    @media (max-width: 1320px) {
      .frame.with-assistant { grid-template-columns: minmax(0, 1fr); }
      .assistant { position: fixed; top: 0; right: 0; bottom: 0; z-index: 40; width: min(400px, 100vw); }
    }
    @media (max-width: 1180px) {
      .when { display: none; }
      .tools .btn:not(.ask) { width: 34px; padding: 0; font-size: 0; }
    }
    @media (max-width: 720px) {
      :host { height: auto; min-height: calc(100vh - 54px); }
      .frame { height: auto; }
      .bar { flex-direction: column; align-items: flex-start; }
      .tools { flex-wrap: wrap; }
      .outlet { overflow: visible; }
    }
  `,
})
export class ProjectWorkspacePage implements OnDestroy {
  protected readonly store = inject(ProjectStore);
  private readonly projects = inject(ProjectsApi);
  protected readonly exporting = signal(false);
  protected readonly exportNote = signal<string | null>(null);
  protected readonly assistant = inject(AssistantStore);
  protected readonly layout = inject(LayoutState);
  protected readonly simulation = inject(SimulationStore);
  private readonly router = inject(Router);

  /** Bound from the :id route parameter. */
  readonly id = input.required<string>();

  protected readonly tabs = TABS;
  protected readonly keys = inject(Shortcuts);
  private readonly desktopMenu = inject(DesktopMenu);
  /** In the desktop app, the Run button shows its keys (they may have been changed there). */
  protected readonly runKeys = computed(() => (this.keys.customizable && this.keys.combo('workspace.run') ? displayCombo(this.keys.combo('workspace.run')) : ''));
  protected readonly shareOpen = signal(false);
  protected readonly copied = signal(false);
  protected readonly link = computed(() => `${location.origin}/projects/${this.id()}`);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );
  protected readonly activeTab = computed<WorkspaceTab>(() => {
    const leaf = this.url().split(/[?#]/)[0].split('/')[3];
    return TABS.find((t) => t.path === leaf)?.key ?? 'overview';
  });
  protected readonly tabLabel = computed(() => TABS.find((t) => t.key === this.activeTab())!.label);

  constructor() {
    // The router reuses this component between projects, so follow the route parameter.
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.simulation.reset();
        this.store.saver.dispose();
        this.store.load(id);
      });
    });
    // The assistant needs to know ownership, which arrives with the project.
    const loadedId = computed(() => this.store.project()?.id);
    effect(() => {
      const id = loadedId();
      if (id) untracked(() => this.assistant.init(id));
    });
    // The desktop app's Project menu works on this project while it is open.
    this.desktopMenu.projectOpen.set(true);
    this.desktopMenu.projectCommands.pipe(takeUntilDestroyed()).subscribe((command) => this.menuCommand(command));
  }

  private menuCommand(command: ProjectMenuCommand): void {
    if (command === 'export') void this.exportProject();
    else if (command === 'run') this.run();
    else if (command === 'compile') {
      this.openTab('code');
      void this.store.compile();
    } else {
      const tab = TABS.find((t) => `tab-${t.key}` === command);
      if (tab) this.openTab(tab.path);
    }
  }

  /** Run: on the Circuit tab it starts or stops the simulation there; elsewhere it opens the Playground. */
  private run(): void {
    if (this.activeTab() === 'circuit') this.toggleRun();
    else this.openTab('playground');
  }

  protected toggleRun(): void {
    if (this.simulation.running()) this.simulation.stop();
    else void this.simulation.run();
  }

  ngOnDestroy(): void {
    this.desktopMenu.projectOpen.set(false);
    this.simulation.reset();
    this.store.saver.dispose();
  }

  @HostListener('window:keydown', ['$event'])
  protected workspaceKeys(event: KeyboardEvent): void {
    if (typingIn(event) || this.keys.recording()) return;
    if (this.keys.matches(event, 'workspace.run')) {
      event.preventDefault();
      this.run();
      return;
    }
    const tab = this.tabs.find((t) => this.keys.matches(event, t.shortcut));
    if (tab) {
      event.preventDefault();
      this.openTab(tab.path);
    }
  }

  private openTab(path: string): void {
    const id = this.store.project()?.id;
    if (id) void this.router.navigate(path === '.' ? ['/projects', id] : ['/projects', id, path]);
  }

  @HostListener('window:beforeunload', ['$event'])
  protected warnIfUnsaved(event: BeforeUnloadEvent): void {
    if (this.store.saver.hasUnsavedChanges) event.preventDefault();
  }

  /** Saves pending edits first, so the file always matches what is on screen. */
  protected async exportProject(): Promise<void> {
    const project = this.store.project();
    if (!project || this.exporting()) return;
    this.exportNote.set(null);
    this.exporting.set(true);
    try {
      const saver = this.store.saver;
      if (saver.state() === 'dirty') saver.flush();
      for (let waited = 0; saver.state() === 'saving' && waited < 15_000; waited += 100) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (saver.hasUnsavedChanges || saver.state() === 'conflict') {
        this.exportNote.set('Your latest changes could not be saved, so they were not exported.');
        return;
      }
      const response = await firstValueFrom(this.projects.projectFile(project.id));
      const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'project.ardg';
      saveBlob(name, response.body!);
    } catch (error: unknown) {
      this.exportNote.set(apiErrorMessage(error));
    } finally {
      this.exporting.set(false);
    }
  }

  protected makePublic(): void {
    this.store.visibility.set('public');
    this.store.touch();
  }

  protected copyLink(): void {
    void navigator.clipboard.writeText(this.link()).then(() => {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1800);
    });
  }
}
