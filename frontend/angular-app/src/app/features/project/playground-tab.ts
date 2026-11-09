import { ChangeDetectionStrategy, Component, computed, inject, OnInit } from '@angular/core';
import { Icon } from '../../shared/icon';
import { Unavailable } from '../../shared/unavailable';
import { ProjectStore } from './project-store';
import { SimulationStore } from './simulation-store';
import { TranslatePipe } from '../../core/i18n';

const UNSUPPORTED_CATEGORIES = new Set(['display', 'sensor']);

/**
 * Runs the project's compiled firmware in the browser on an emulated ATmega328. Controls enable
 * only when a real build of the current code exists; nothing here invents a result.
 */
@Component({
  selector: 'app-playground-tab',
  imports: [Icon, Unavailable, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap enter">
      <div class="controls" role="toolbar" [attr.aria-label]="'Simulation controls' | t">
        <button class="btn btn-primary" type="button" data-testid="sim-start" [disabled]="!sim.canRun() || sim.running()" (click)="sim.start()"><app-icon name="play" [size]="15" /> {{ 'Start simulation' | t }}</button>
        <button class="btn" type="button" data-testid="sim-stop" [disabled]="!sim.running()" (click)="sim.stop()"><app-icon name="stop" [size]="15" /> {{ 'Stop' | t }}</button>
        <button class="btn" type="button" data-testid="sim-restart" [disabled]="!sim.canRun() || !sim.started()" (click)="sim.restart()"><app-icon name="restart" [size]="15" /> {{ 'Restart' | t }}</button>
        @if (sim.running()) { <span class="badge badge-ok" data-testid="sim-running">{{ 'running your compiled code' | t }}</span> }
      </div>

      @if (sim.blocker(); as why) {
        <app-unavailable icon="terminal" heading="Simulation can't run yet" [reason]="why" />
      } @else if (unsupported().length) {
        <p class="banner banner-warn small" data-testid="sim-limits">
          {{ 'Not simulated:' | t }} {{ unsupported().join(', ') | t }}{{ '. Their pins still run, but nothing answers them, so code that waits for one may stall.' | t }}
        </p>
      }

      <div class="cols">
        <section class="panel">
          <div class="panel-title"><h2>{{ 'Pins' | t }}</h2></div>
          <div class="panel-body">
            @if (sim.rows().length) {
              <ul class="pins" data-testid="sim-pins">
                @for (row of sim.rows(); track row.signal) {
                  <li [attr.data-sim-pin]="row.signal">
                    <span class="led" [class]="'led ' + sim.stateOf(row.pin)"></span>
                    <span class="mono small name">{{ row.signal | t }}</span>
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
          <p class="panel-body small muted">{{ store.capabilities()?.simulation?.limits | t }}</p>
        </section>

        <section class="panel output">
          <div class="panel-title"><h2>{{ 'Serial monitor' | t }}</h2></div>
          <pre class="serial" data-testid="sim-serial">{{ sim.serial() || 'Nothing has been printed.' }}</pre>
        </section>
      </div>
    </div>
  `,
  styles: `
    .wrap { display: flex; flex-direction: column; gap: 14px; max-width: 1100px; padding: 16px 18px 28px; }
    .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
    .output { grid-column: 1 / -1; }
    .ready { display: flex; flex-direction: column; gap: 7px; margin: 0; list-style: none; color: var(--text-3); font-size: 13px; }
    .ready li { display: flex; align-items: center; gap: 8px; }
    .ready .done { color: var(--success); }
    .pins { display: flex; flex-direction: column; gap: 7px; margin: 0; padding: 0; list-style: none; }
    .pins li { display: flex; align-items: center; gap: 8px; }
    .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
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

  protected readonly unsupported = computed(() =>
    this.store
      .parts()
      .filter((p) => p.slug !== 'seeed-grove-4-digit-display')
      .filter((p) => UNSUPPORTED_CATEGORIES.has(this.store.catalogue().find((c) => c.slug === p.slug)?.category ?? ''))
      .map((p) => this.store.nameOf(p.slug)),
  );
  protected readonly readiness = computed(() => {
    const spec = this.store.spec();
    const report = this.store.validation();
    return [
      { label: 'A board is selected', done: !!spec?.board },
      { label: 'Components are selected', done: (spec?.components?.length ?? 0) > 0 },
      { label: 'Circuit is wired', done: (spec?.connections?.length ?? 0) > 0 },
      {
        label: 'Circuit has no validation errors',
        done: !!report && report.circuit.status !== 'errors' && report.circuit.status !== 'no_board',
      },
      { label: 'Code exists', done: (spec?.firmware?.files?.length ?? 0) > 0 },
      { label: 'Current code is compiled', done: !!this.sim.build()?.hex },
      { label: 'This board can be simulated', done: this.sim.supported() },
    ];
  });

  ngOnInit(): void {
    void this.sim.loadBuild();
  }
}
