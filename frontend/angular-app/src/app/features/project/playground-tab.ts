import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { Icon } from '../../shared/icon';
import { SonarControl } from './simulator/sonar-control';
import { FaultPanel } from './simulator/fault-panel';
import { DriveArena } from './simulator/drive-arena';
import { FirmwareProblemPanel } from './firmware-problem';
import { Unavailable } from '../../shared/unavailable';
import { ProjectStore } from './project-store';
import { SimulationStore } from './simulation-store';
import { TranslatePipe } from '../../core/i18n';
import { apiErrorMessage, ProjectsApi } from '../../core/api';
import { saveBlob } from '../../core/files';
import { firstValueFrom } from 'rxjs';

const UNSUPPORTED_CATEGORIES = new Set(['display', 'sensor']);

/**
 * Runs the project's compiled firmware in the browser on an emulated ATmega328. Controls enable
 * only when a real build of the current code exists; nothing here invents a result.
 */
@Component({
  selector: 'app-playground-tab',
  imports: [Icon, Unavailable, TranslatePipe, SonarControl, FirmwareProblemPanel, FaultPanel, DriveArena],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap enter">
      <div class="controls" role="toolbar" [attr.aria-label]="'Simulation controls' | t">
        <button class="btn btn-primary" type="button" data-testid="sim-start" [disabled]="!sim.canRun() || sim.running()" (click)="sim.start()"><app-icon name="play" [size]="15" /> {{ 'Start simulation' | t }}</button>
        <button class="btn" type="button" data-testid="sim-stop" [disabled]="!sim.running()" (click)="sim.stop()"><app-icon name="stop" [size]="15" /> {{ 'Stop' | t }}</button>
        <button class="btn" type="button" data-testid="sim-restart" [disabled]="!sim.canRun() || !sim.started()" (click)="sim.restart()"><app-icon name="restart" [size]="15" /> {{ 'Restart' | t }}</button>
        @if (sim.running()) { <span class="badge badge-ok" data-testid="sim-running">{{ (sim.engine() === 'api' ? 'running your sketch' : 'running your compiled code') | t }}</span> }
      </div>

      @if (sim.blocker(); as why) {
        <app-unavailable icon="terminal" heading="Simulation can't run yet" [reason]="why" />
        <app-firmware-problem />
      } @else if (!sim.apiLimits() && unsupported().length) {
        <p class="banner banner-warn small" data-testid="sim-limits">
          {{ 'Not simulated:' | t }} {{ unsupported().join(', ') | t }}{{ '. Their pins still run, but nothing answers them, so code that waits for one may stall.' | t }}
        </p>
      }

      @if (sim.motorDrives().length) {
        <section class="panel drive" data-testid="drive-panel">
          <div class="panel-title"><h2>{{ 'Drive it' | t }}</h2></div>
          <div class="panel-body"><app-drive-arena /></div>
        </section>
      }

      @if (wokwiReady()) {
        <section class="panel wokwi" data-testid="wokwi-export">
          <div class="panel-title"><h2>{{ 'Simulate it in Wokwi' | t }}</h2></div>
          <div class="panel-body">
            <p class="small">{{ 'Wokwi is an online simulator of the real chip, Wi-Fi included. Download this project as Wokwi files, then paste them into the new Wokwi project that opens. The download has a README with the steps.' | t }}</p>
            <p class="small faint">{{ 'Wokwi is a separate service, free for personal use. Parts without a Wokwi match are listed in the README to add by hand.' | t }}</p>
            <button class="btn btn-primary" type="button" data-testid="wokwi-download" [disabled]="exporting()" (click)="exportToWokwi()">
              <app-icon name="download" [size]="15" /> {{ exporting() ? ('Exporting…' | t) : ('Export for Wokwi' | t) }}
            </button>
            @if (wokwiError(); as e) { <p class="small err" role="alert">{{ e | t }}</p> }
          </div>
        </section>
      }

      @if (screenList().length) {
        <section class="panel screens" data-testid="sim-screens">
          <div class="panel-title"><h2>{{ 'Displays' | t }}</h2></div>
          <div class="panel-body shots">
            @for (screen of screenList(); track screen.key) {
              <figure>
                <img [src]="screen.picture" [alt]="('Simulated display: ' | t) + screen.title" [attr.data-screen]="screen.key" />
                <figcaption class="small muted">{{ screen.title }}</figcaption>
              </figure>
            }
          </div>
        </section>
      }

      <div class="cols">
        <section class="panel">
          <div class="panel-title"><h2>{{ 'Pins' | t }}</h2></div>
          <div class="panel-body">
            @if (sim.rows().length) {
              <ul class="pins" data-testid="sim-pins">
                @for (row of sim.rows(); track row.pin) {
                  <li [attr.data-sim-pin]="row.signal">
                    <span class="led" [class]="'led ' + sim.stateOf(row.pin)"></span>
                    <span class="mono small name">{{ row.signal | t }}@if (sim.multiBoard()) { <span class="faint board-of">{{ boardTitle(row.board) }}</span> }</span>
                    <span class="faint small mono">{{ sim.stateOf(row.pin) | t }}</span>
                    @if (row.isButton) {
                      <button type="button" class="btn press" [disabled]="!sim.running()" [attr.data-sim-press]="row.signal"
                        (pointerdown)="sim.press(row, true)" (pointerup)="sim.press(row, false)" (pointerleave)="sim.press(row, false)">{{ 'Hold' | t }}</button>
                    }
                  </li>
                }
              </ul>
            } @else {
              <p class="small faint">{{ 'No signal pins are wired yet.' | t }}</p>
            }
            @if (sim.sonars().length) {
              <h3 class="sonar-title small">{{ 'Proximity sensor' | t }}</h3>
              <app-sonar-control />
            }
            <h3 class="sonar-title small">{{ 'Try a fault' | t }}</h3>
            <app-fault-panel />
          </div>
        </section>

        <section class="panel">
          <div class="panel-title"><h2>{{ 'Test status' | t }}</h2></div>
          <dl class="panel-body">
            <dt>{{ 'Simulated' | t }}</dt><dd><span class="badge" [class.badge-ok]="sim.started()">{{ sim.started() ? ('ran this session' | t) : ('never run' | t) }}</span></dd>
            <dt>{{ 'Physically tested' | t }}</dt><dd><span class="badge">{{ 'not recorded' | t }}</span></dd>
          </dl>
          <p class="note small faint">{{ 'A simulation result is not proof that real hardware works. They\\'ll always be tracked separately.' | t }}</p>
        </section>

        <section class="panel">
          <div class="panel-title"><h2>{{ 'Ready to simulate?' | t }}</h2></div>
          <ul class="panel-body ready" data-testid="readiness">
            @for (item of readiness(); track item.label) {
              <li [class.done]="item.done"><app-icon [name]="item.done ? 'check' : 'minus'" [size]="15" /> {{ item.label | t }}</li>
            }
          </ul>
        </section>

        <section class="panel">
          <div class="panel-title"><h2>{{ 'Simulator limits' | t }}</h2></div>
          <p class="panel-body small muted" [attr.data-testid]="sim.apiLimits() ? 'sim-api' : null">{{ (sim.apiLimits() ?? store.capabilities()?.simulation?.limits) | t }}</p>
        </section>

        <section class="panel output">
          <div class="panel-title"><h2>{{ 'Serial monitor' | t }}</h2></div>
          <pre class="serial" data-testid="sim-serial">{{ sim.serial() || 'Nothing has been printed.' }}</pre>
        </section>
      </div>
    </div>
  `,
  styles: `
    .sonar-title { margin: 12px 0 2px; color: var(--text-2); font-weight: 600; }
    .wrap { display: flex; flex-direction: column; gap: 14px; max-width: 1100px; padding: 16px 18px 28px; }
    .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .shots { display: flex; flex-wrap: wrap; gap: 16px; }
    .shots figure { margin: 0; }
    .shots img { display: block; width: 320px; max-width: 100%; aspect-ratio: 160 / 128; border: 6px solid #10141a; border-radius: 6px; background: #000; image-rendering: pixelated; }
    .shots figcaption { margin-top: 4px; }
    .wokwi .panel-body { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
    .wokwi p { margin: 0; }
    .err { color: var(--danger-ink); }
    .cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
    .output { grid-column: 1 / -1; }
    .ready { display: flex; flex-direction: column; gap: 7px; margin: 0; list-style: none; color: var(--text-3); font-size: 13px; }
    .ready li { display: flex; align-items: center; gap: 8px; }
    .ready .done { color: var(--success); }
    .pins { display: flex; flex-direction: column; gap: 7px; margin: 0; padding: 0; list-style: none; }
    .pins li { display: flex; align-items: center; gap: 8px; }
    .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .board-of { margin-left: 6px; font-family: var(--sans); }
    .led { flex: none; width: 12px; height: 12px; border: 1.5px solid var(--border-strong); border-radius: 50%; }
    .led.high { border-color: var(--success); background: var(--success); }
    .led.low { background: var(--ink); }
    .press { min-height: 26px; padding: 0 10px; font-size: 12px; }
    .serial { min-height: 90px; max-height: 260px; margin: 0; padding: 10px 16px 14px; overflow: auto; font: 12px/1.5 var(--mono); white-space: pre-wrap; }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 8px 14px; margin: 0; font-size: 13px; }
    dt { color: var(--text-2); }
    dd { margin: 0; }
    .note { padding: 0 16px 14px; }
    @media (max-width: 720px) { .cols { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class PlaygroundTab implements OnInit {
  protected readonly store = inject(ProjectStore);
  protected readonly sim = inject(SimulationStore);
  private readonly projects = inject(ProjectsApi);

  // ---- Boards the built-in simulator can't run can be exported to Wokwi instead.
  protected readonly exporting = signal(false);
  protected readonly wokwiError = signal<string | null>(null);
  protected readonly wokwiReady = computed(() => {
    const caps = this.store.capabilities();
    const board = this.store.boardSlug();
    return !!caps && !!board && (caps.wokwi_boards ?? []).includes(board) && !caps.simulation.boards.includes(board);
  });

  protected async exportToWokwi(): Promise<void> {
    const project = this.store.project();
    if (!project || this.exporting()) return;
    this.exporting.set(true);
    this.wokwiError.set(null);
    try {
      await this.store.settled();
      const response = await firstValueFrom(this.projects.wokwiFiles(project.id));
      const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'wokwi.zip';
      saveBlob(name, response.body!);
      const target = response.headers.get('x-wokwi-new-project');
      // Only Wokwi's own address is opened; in the desktop app it opens in the browser.
      if (target?.startsWith('https://wokwi.com/')) window.open(target, '_blank', 'noopener');
    } catch (error: unknown) {
      this.wokwiError.set(apiErrorMessage(error));
    } finally {
      this.exporting.set(false);
    }
  }

  /** The simulated displays, with the part's name. */
  protected readonly screenList = computed(() =>
    Object.entries(this.sim.screens()).map(([key, picture]) => {
      const part = this.store.parts().find((p) => p.instance_id === key.split(':')[0]);
      return { key, picture, title: part ? this.store.partTitle(part) : key };
    }),
  );

  protected readonly unsupported = computed(() =>
    [...this.store.parts(), ...this.store.customModules()]
      .filter((p) => p.slug !== 'seeed-grove-4-digit-display' && p.slug !== 'hc-sr04')
      .filter((p) => UNSUPPORTED_CATEGORIES.has(this.store.catalogue().find((c) => c.slug === p.slug)?.category ?? ''))
      .map((p) => this.store.partTitle(p)),
  );
  protected readonly readiness = computed(() => {
    const spec = this.store.spec();
    const report = this.store.validation();
    return [
      { label: 'A board is selected', done: this.store.testBoards().length > 0 },
      { label: 'Components are selected', done: this.store.parts().length + this.store.customModules().length > 0 },
      { label: 'Circuit is wired', done: (spec?.connections?.length ?? 0) > 0 || this.store.customModules().length > 0 },
      {
        label: 'Circuit has no validation errors',
        done: !!report && report.circuit.status !== 'errors' && report.circuit.status !== 'no_board',
      },
      ...(this.sim.multiBoard() ? this.boardChecks() : [
        { label: 'Code exists', done: (spec?.firmware?.files?.length ?? 0) > 0 },
        // The Arduino-API simulator builds the sketch itself when it starts.
        ...(this.sim.engine() === 'api' ? [] : [{ label: 'Current code is compiled', done: !!this.sim.build()?.hex }]),
        { label: 'This board can be simulated', done: this.sim.supported() },
      ]),
    ];
  });

  /** With several boards, each board's code and build count. */
  private boardChecks(): { label: string; done: boolean }[] {
    const boards = this.store.testBoards();
    const engines = this.sim.engines();
    const builds = this.sim.builds();
    return [
      { label: 'Every board has code', done: boards.every((b) => (this.store.firmwareOf(b.id).files?.length ?? 0) > 0) },
      { label: 'Every board\'s current code is compiled', done: boards.every((b) => engines[b.id] === 'api' || !!builds[b.id]?.hex) },
      { label: 'Every board can be simulated', done: this.sim.supported() },
    ];
  }

  protected boardTitle(id: string): string {
    return this.store.testBoards().find((b) => b.id === id)?.title ?? '';
  }

  ngOnInit(): void {
    void this.sim.loadBuild();
  }
}
