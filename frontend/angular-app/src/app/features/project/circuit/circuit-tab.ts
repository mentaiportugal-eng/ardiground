import { SonarControl } from '../simulator/sonar-control';
import { FaultPanel } from '../simulator/fault-panel';
import { Oscilloscope } from '../simulator/oscilloscope';
import { formatVolts, isPwm, logicVoltage } from '../simulator/pin-trace';
import { ledReading, specLow } from '../simulator/led-meter';
import { FirmwareProblemPanel } from '../firmware-problem';
import { PartValue } from '../part-value';
import { comboOf, ShortcutId, Shortcuts, typingIn } from '../../../core/shortcuts';
import { Spinner } from '../../../shared/loading';
import { RouterLink } from '@angular/router';
import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, HostListener, inject, OnDestroy, signal, untracked, viewChild } from '@angular/core';
import { apiErrorMessage, ComponentDetail, ComponentSummary, Connection, CustomBoardApi, HardwareApi, ProjectSpec, Severity, StarterKind } from '../../../core/api';
import { EMPTY_BOARD, withMonitoringCode } from '../custom-board/custom-board-model';
import { firstValueFrom } from 'rxjs';
import { LayoutState } from '../../../core/layout-state';
import { Icon, IconName } from '../../../shared/icon';
import { AssistantStore } from '../assistant-store';
import { MAX_EXTRA_BOARDS, ProjectStore, PART_LABEL_MAX } from '../project-store';
import { SimulationStore } from '../simulation-store';
import { ToneOutput } from '../simulator/tone-output';
import { Circuit3D, type Circuit3DApi } from './circuit-3d';
import { PartThumbnails } from './part-thumbnails';
import { CircuitCanvas, CircuitTool, CircuitView, LivePart, Selection } from './circuit-canvas';
import {
  autoPositions,
  BOARD_ID,
  buildSchematicUnits,
  buildUnits,
  buildWires,
  hasConnection,
  makeConnection,
  PinEnd,
  Placement,
  removeUnit,
  schematicPositions,
  shortTitle,
  SimLink,
  simulationLinks,
  unitKey,
  WIRE_COLORS,
} from './circuit-model';
import { PartArt } from './part-art';
import { TranslatePipe } from '../../../core/i18n';
import { TourService } from '../../../core/tour';

type Snapshot = Pick<ProjectSpec, 'board' | 'components' | 'connections' | 'circuit_layout'>;
const RANK: Record<Severity, number> = { ok: 0, unknown: 1, warning: 2, error: 3 };
const GROUPS = [
  { key: 'pins', label: 'Pin configuration' },
  { key: 'voltage', label: 'Voltage compatibility' },
  { key: 'gpio', label: 'GPIO conflicts' },
  { key: 'ground', label: 'Ground connections' },
  { key: 'missing', label: 'Missing connections' },
  { key: 'power', label: 'Power' },
  { key: 'firmware', label: 'Code matches circuit' },
] as const;
const FILTERS: { id: string; label: string; categories: string[] }[] = [
  { id: 'all', label: 'All', categories: [] },
  { id: 'boards', label: 'Boards', categories: ['board'] },
  { id: 'sensors', label: 'Sensors', categories: ['sensor'] },
  { id: 'displays', label: 'Displays', categories: ['display'] },
  { id: 'actuators', label: 'Actuators', categories: ['actuator'] },
  { id: 'inputs', label: 'Inputs', categories: ['input'] },
  { id: 'outputs', label: 'Outputs', categories: ['output', 'display', 'actuator'] },
];
const RECORD_STATUS: Record<string, string> = {
  verified_manufacturer: 'Verified by the manufacturer',
  verified_datasheet: 'Verified from the datasheet',
  community: 'Community contribution',
  pending_review: 'Waiting for review',
  incomplete: 'Incomplete record',
  deprecated: 'Deprecated',
};
const SINGULAR: Record<string, string> = {
  board: 'Development board',
  display: 'Display',
  sensor: 'Sensor',
  input: 'Input',
  output: 'Output',
  actuator: 'Actuator',
};
const TOOLS: { id: CircuitTool; icon: IconName; label: string; shortcut: ShortcutId }[] = [
  { id: 'select', icon: 'cursor', label: 'Select', shortcut: 'circuit.select' },
  { id: 'move', icon: 'move', label: 'Move', shortcut: 'circuit.move' },
  { id: 'wire', icon: 'wire', label: 'Wire', shortcut: 'circuit.wire' },
];
const CIRCUIT_TOUR = {
  id: 'circuit',
  steps: [
    { target: 'views', title: 'One circuit, three views', text: 'Physical shows the real parts and wires, Schematic the symbols, and 3D the built board. Changes show in all of them.' },
    { target: 'tools', title: 'Tools', text: 'Select, move, wire, delete and rotate. Hover a tool to see its keyboard shortcut.' },
    { target: 'stage', title: 'The bench', text: 'Drag parts here from the library, then click one pin and another to wire them.' },
    { target: 'library', title: 'Parts library', text: 'Only parts with a verified pinout can be wired, so every connection can be checked.' },
    { target: 'checks', title: 'Checks', text: 'Ardiground checks pins, voltages, ground and power as you build. Open a group to see why.' },
    { target: 'run', title: 'Run it', text: 'Compiles the code and simulates the board. Pins get a voltmeter and an oscilloscope, and each LED shows its current.' },
    { target: 'assistant', title: 'Ask Ardiground', text: 'Ask about the circuit, or have the AI wire it or write the code.' },
  ],
};

const SEVERITY_BADGE: Record<Severity, string> = {
  ok: 'badge badge-ok',
  unknown: 'badge',
  warning: 'badge badge-warn',
  error: 'badge badge-error',
};
const SEVERITY_TEXT: Record<Severity, string> = { ok: 'ok', unknown: 'unconfirmed', warning: 'check', error: 'error' };
const STATUS_TEXT = { valid: 'Valid', warning: 'Warning', error: 'Error', requires_confirmation: 'Requires user confirmation' };

@Component({
  selector: 'app-circuit-tab',
  imports: [CircuitCanvas, Circuit3D, Icon, PartArt, RouterLink, TranslatePipe, Spinner, SonarControl, FirmwareProblemPanel, PartValue, FaultPanel, Oscilloscope],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="layout enter" [class.side-open]="sideOpen() && !locked()" [class.max]="layout.focus()">
      <section class="center">
        <div class="workbar">
          @if (locked()) {
            <span class="run-mode" data-testid="run-mode" role="status"><span class="pulse"></span> {{ sim.busy() ? ('Getting ready…' | t) : ('Running' | t) }}<span class="faint"> {{ '· editing is locked' | t }}</span></span>
            <button type="button" class="btn compact" data-testid="run-mode-stop" [disabled]="sim.busy()" (click)="sim.stop()"><app-icon name="stop" [size]="13" /> {{ 'Stop' | t }}</button>
          }
          <div class="views" role="radiogroup" data-tour="views" [attr.aria-label]="'Circuit view' | t">
            <button type="button" role="radio" data-testid="view-breadboard" [class.on]="view() === 'breadboard' && !threeD()" [attr.aria-checked]="view() === 'breadboard' && !threeD()" (click)="view.set('breadboard'); threeD.set(false)">{{ 'Physical' | t }}</button>
            <button type="button" role="radio" data-testid="view-schematic" [disabled]="locked()" [class.on]="view() === 'schematic' && !threeD()" [attr.aria-checked]="view() === 'schematic' && !threeD()" (click)="view.set('schematic'); threeD.set(false)">{{ 'Schematic' | t }}</button>
            <button type="button" role="radio" data-testid="view-3d" [class.on]="threeD()" [attr.aria-checked]="threeD()" (click)="view.set('breadboard'); threeD.set(true)">{{ '3D' | t }}</button>
          </div>
          @if (!locked()) {
          <div class="views surface" role="radiogroup" [attr.aria-label]="'Work surface' | t">
            <button type="button" role="radio" data-testid="surface-breadboard" [title]="'Lay the circuit out on a breadboard' | t" [class.on]="showBreadboard()" [attr.aria-checked]="showBreadboard()" [disabled]="!store.isOwner() || view() === 'schematic'" (click)="setBreadboard(true)">{{ 'Breadboard' | t }}</button>
            <button type="button" role="radio" data-testid="surface-direct" [title]="'Wire parts straight to each other' | t" [class.on]="!showBreadboard()" [attr.aria-checked]="!showBreadboard()" [disabled]="!store.isOwner() || view() === 'schematic'" (click)="setBreadboard(false)">{{ 'No breadboard' | t }}</button>
          </div>
          }
          <span class="grow"></span>
          @if (layout.focus()) { <span [class]="statusBadge()" data-testid="max-status">{{ statusText() | t }}</span> }
          @if (!locked()) {
          <details class="menu" #actions>
            <summary class="btn compact" data-testid="actions-menu">{{ 'Actions' | t }}</summary>
            <div class="menu-list" (click)="actions.open = false">
              @if (store.isOwner()) {
                <button type="button" data-testid="regenerate-circuit" [disabled]="assistant.busy() || !store.boardSlug()" (click)="assistant.generate('circuit')">{{ 'Regenerate Circuit' | t }}</button>
                <button type="button" data-testid="regenerate-code" [disabled]="assistant.busy() || !aiReady() || !store.connections().length" (click)="assistant.generate('code')">{{ 'Regenerate Code' | t }}{{ aiReady() ? '' : (' (needs AI key)' | t) }}</button>
                <button type="button" data-testid="sync" [disabled]="assistant.busy() || !hasCode()" (click)="assistant.generate('sync')">{{ 'Sync Circuit and Code' | t }}</button>
              }
              <button type="button" data-testid="validate-project" (click)="validateNow()">{{ 'Validate Project' | t }}</button>
              <button type="button" data-testid="compile" [disabled]="!canCompile()" [title]="(compileTitle()) | t" (click)="store.compile()">@if (store.compiling()) { <app-spinner [size]="14" /> } {{ store.compiling() ? ('Compiling…' | t) : ('Compile' | t) }}</button>
              <button type="button" data-testid="run-simulation" (click)="runSimulation()">{{ 'Run Simulation' | t }}</button>
            </div>
          </details>
          @if (layout.focus()) {
            <button type="button" class="btn compact" data-testid="circuit-run" [disabled]="sim.busy()" (click)="toggleRun()">{{ sim.running() ? ('Stop' | t) : sim.busy() ? ('Compiling…' | t) : ('Run' | t) }}</button>
          }
          <button type="button" class="btn btn-primary compact" data-testid="circuit-ask" (click)="assistant.open.set(true)"><app-icon name="chat" [size]="14" /> {{ 'Ask Ardiground' | t }}</button>
          }
        </div>
        <div class="work">
        <div class="toolbar" role="toolbar" data-tour="tools" aria-orientation="vertical" [attr.aria-label]="'Circuit tools' | t">
          @if (store.isOwner() && !locked()) {
            @for (t of tools; track t.id) {
              <button type="button" class="tool" [class.on]="tool() === t.id" [attr.aria-pressed]="tool() === t.id" [attr.aria-label]="(t.label) | t" [title]="keys.hint(t.label | t, t.shortcut)" (click)="setTool(t.id)">
                <app-icon [name]="t.icon" [size]="19" /><span class="tip">{{ t.label | t }}</span>
              </button>
            }
            <button type="button" class="tool" [attr.aria-label]="'Component' | t" [title]="keys.hint('Component' | t, 'circuit.component')" (click)="focusSearch(search)"><app-icon name="plus" [size]="19" /><span class="tip">{{ 'Component' | t }}</span></button>
            <button type="button" class="tool" [class.on]="tool() === 'delete'" [attr.aria-pressed]="tool() === 'delete'" [attr.aria-label]="'Delete' | t" [title]="keys.hint('Delete' | t, 'circuit.delete-tool')" (click)="setTool('delete')"><app-icon name="trash" [size]="19" /><span class="tip">{{ 'Delete' | t }}</span></button>
            <button type="button" class="tool" [attr.aria-label]="'Rotate' | t" [title]="keys.hint('Rotate' | t, 'circuit.rotate')" data-testid="rotate" [disabled]="!canRotate()" (click)="rotateSelected()"><app-icon name="restart" [size]="19" /><span class="tip">{{ 'Rotate' | t }}</span></button>
            <span class="sep" aria-hidden="true"></span>
            <button type="button" class="tool" [attr.aria-label]="'Undo' | t" [title]="keys.hint('Undo' | t, 'circuit.undo')" data-testid="undo" [disabled]="!past().length" (click)="undo()"><app-icon name="undo" [size]="19" /><span class="tip">{{ 'Undo' | t }}</span></button>
            <button type="button" class="tool" [attr.aria-label]="'Redo' | t" [title]="keys.hint('Redo' | t, 'circuit.redo')" data-testid="redo" [disabled]="!future().length" (click)="redo()"><app-icon name="redo" [size]="19" /><span class="tip">{{ 'Redo' | t }}</span></button>
            <span class="sep" aria-hidden="true"></span>
          }
          <button type="button" class="tool" [attr.aria-label]="'Zoom in' | t" [title]="keys.hint('Zoom in' | t, 'circuit.zoom-in')" [disabled]="show3d()" (click)="canvas()?.zoom(0.8)"><app-icon name="plus" [size]="19" /><span class="tip">{{ 'Zoom In' | t }}</span></button>
          <button type="button" class="tool" [attr.aria-label]="'Zoom out' | t" [title]="keys.hint('Zoom out' | t, 'circuit.zoom-out')" [disabled]="show3d()" (click)="canvas()?.zoom(1.25)"><app-icon name="minus" [size]="19" /><span class="tip">{{ 'Zoom Out' | t }}</span></button>
          <button type="button" class="tool" [attr.aria-label]="'Fit to screen' | t" [title]="keys.hint('Fit to screen' | t, 'circuit.fit')" [disabled]="show3d()" (click)="canvas()?.fit()"><app-icon name="fit" [size]="19" /><span class="tip">{{ 'Fit' | t }}</span></button>
          <span class="grow"></span>
          @if (!locked()) {
          <button type="button" class="tool" data-testid="toggle-library" [title]="keys.hint('Library' | t, 'circuit.library')" [class.on]="sideOpen()" [attr.aria-label]="(sideOpen() ? ('Hide' | t) : ('Show' | t)) + (' components library' | t)" [attr.aria-expanded]="sideOpen()" (click)="sideOpen.set(!sideOpen())"><app-icon name="chip" [size]="19" /><span class="tip">{{ 'Library' | t }}</span></button>
          }
          <button type="button" class="tool" data-testid="maximize" [title]="keys.hint((layout.focus() ? 'Restore' : 'Maximize') | t, 'circuit.maximize')" [attr.aria-label]="layout.focus() ? ('Restore' | t) : ('Maximize' | t)" [attr.aria-pressed]="layout.focus()" (click)="layout.focus.set(!layout.focus())"><app-icon [name]="layout.focus() ? 'minimize' : 'maximize'" [size]="19" /><span class="tip">{{ layout.focus() ? ('Restore' | t) : ('Maximize' | t) }}</span></button>
        </div>
        <div class="stage-col">

        @if (tool() === 'wire' && store.isOwner() && !locked()) {
          <div class="wire-colors" role="radiogroup" [attr.aria-label]="'Wire colour' | t" data-testid="wire-colors">
            <span class="label">{{ 'Wire colour' | t }}</span>
            @for (c of wireColors; track c.hex) {
              <button type="button" role="radio" class="dot" [class.on]="wireColor() === c.hex" [attr.aria-checked]="wireColor() === c.hex"
                [attr.aria-label]="c.name | t" [title]="c.name | t" [style.background]="c.hex" (click)="wireColor.set(c.hex)"></button>
            }
            <label class="dot custom" [class.on]="isCustom()" [title]="'Another colour' | t">
              <input type="color" [attr.aria-label]="'Another colour' | t" [value]="wireColor() ?? '#ffffff'" (input)="wireColor.set($any($event.target).value)" />
            </label>
            @if (!wireColor()) { <span class="small need" role="status">{{ 'Choose a colour, then draw the wire.' | t }}</span> }
          </div>
        }

        <div class="stage" data-tour="stage" [class.dropping]="dropping()" data-testid="circuit-stage" (dragover)="dragOver($event)" (dragleave)="dragLeave($event)" (drop)="drop($event)">
          @if (!show3d()) {
          <div class="counts" aria-hidden="true"><span><b>{{ store.partCount() }}</b> {{ 'Parts' | t }}</span><span><b>{{ store.connections().length }}</b> {{ 'Wires' | t }}</span></div>
          }
          @if (hint()) { <span class="hint hand">{{ hint() | t }}</span> }
          @if (notice(); as text) { <p class="notice banner banner-warn small" role="status">{{ text | t }}</p> }
          @if (show3d() && units().length) {
            @defer (on immediate) {
              <app-circuit-3d [units]="units()" [wires]="wires()" [positions]="positions()" [showBreadboard]="showBreadboard()" [modelUrls]="modelUrls()" [tool]="locked() ? 'select' : tool()" [selection]="selection()" [editable]="store.isOwner() && !locked()" [running]="locked()" [live]="liveParts()" [boardLeds]="boardLeds()" [partValues]="partValues()" (pressed)="pressPart($event)"
                (select)="selection.set($event)" (moved)="moveUnit($event)" (connect)="connect($event.a, $event.b)" (remove)="removeSelection($event)" (ready)="view3d = $event" />
            } @loading (minimum 200ms) {
              <p class="small faint loading-3d" role="status">{{ 'Loading 3D view…' | t }}</p>
            } @error {
              <p class="small faint loading-3d" role="alert">{{ 'The 3D view couldn\\'t be loaded. Reload the page to try again.' | t }}</p>
            }
          } @else if (units().length) {
            <app-circuit-canvas [mode]="view()" [units]="view() === 'schematic' ? schematicUnits() : units()" [wires]="wires()"
              [positions]="view() === 'schematic' ? schemaPositions() : positions()" [tool]="locked() ? 'select' : view() === 'schematic' ? safeTool() : tool()" [locked]="locked()" [selection]="selection()"
              [showBreadboard]="showBreadboard()" [editable]="store.isOwner() && !locked()" [live]="liveParts()" (pressed)="pressPart($event)" (select)="selection.set($event)" (moved)="moveUnit($event)"
              (connect)="connect($event.a, $event.b)" (remove)="removeSelection($event)" />
          } @else {
            <div class="blank empty"><h2>{{ 'Choose a board to begin' | t }}</h2><p>{{ 'Drag a board or a part here from the library. You can sketch with parts first and add a board later.' | t }}</p>
              @if (canStartCustom()) {
                <p class="custom-start">{{ 'Or design your own PCB: a microcontroller, power supply and connectors on one board, exported to KiCad.' | t }}</p>
                <div class="custom-starters">
                  <button class="btn" type="button" data-testid="start-custom-board" [disabled]="startingCustom()" (click)="startCustomBoard('industrial')">
                    <app-icon name="chip" [size]="15" /> {{ 'Design a custom board' | t }}</button>
                  <button class="btn" type="button" data-testid="start-monitoring-board" [disabled]="startingCustom()" (click)="startCustomBoard('monitoring')">
                    <app-icon name="chip" [size]="15" /> {{ 'Monitoring controller (ESP32)' | t }}</button>
                  <button class="btn" type="button" data-testid="start-blank-board" [disabled]="startingCustom()" (click)="startBlankBoard()">
                    <app-icon name="chip" [size]="15" /> {{ 'Empty PCB' | t }}</button>
                </div>
                @if (customError(); as e) { <p class="small">{{ e | t }}</p> }
              }
            </div>
          }

          @if (properties(); as p) {
            <aside class="inspect props enter" data-testid="part-properties" [attr.aria-label]="('Properties of ' | t) + p.name">
              <div class="props-head">
                <h3 class="hand">{{ p.name | t }}</h3>
                <button type="button" class="close" [attr.aria-label]="'Close properties' | t" (click)="closeProperties()">×</button>
              </div>
              @if (p.instanceId) {
                <label class="field own-name">
                  <span>{{ 'Name in this project' | t }}</span>
                  <input data-testid="part-name" [maxLength]="labelMax" [readOnly]="locked()" [placeholder]="(p.isBoard ? 'For example: Remote' : 'For example: Status LED') | t"
                    [value]="p.label" (change)="rename(p, $any($event.target).value)" (keydown.enter)="$any($event.target).blur()" />
                </label>
              }
              @if (p.instanceId && store.isOwner() && !locked()) { <app-part-value [instanceId]="p.instanceId" /> }
              <dl>
                <dt>{{ 'Maker' | t }}</dt><dd>{{ p.maker | t }}</dd>
                <dt>{{ 'Model' | t }}</dt><dd class="mono">{{ p.model | t }}</dd>
                <dt>{{ 'Type' | t }}</dt><dd>{{ p.type | t }}</dd>
                <dt>{{ 'Size' | t }}</dt><dd class="mono">{{ p.size | t }}</dd>
                <dt>{{ 'Status' | t }}</dt><dd>{{ p.status | t }}</dd>
                <dt>{{ 'Wiring' | t }}</dt><dd>{{ p.wiring | t }}</dd>
                <dt>{{ '3D' | t }}</dt><dd>{{ p.model3d | t }}</dd>
                @if (p.inProject) { <dt>{{ 'In project' | t }}</dt><dd>{{ p.inProject | t }}</dd> }
              </dl>
              @if (p.specs.length) {
                <h4 class="label">{{ 'Specifications' | t }}</h4>
                <dl>
                  @for (s of p.specs; track s.key) { <dt>{{ s.label | t }}</dt><dd class="mono">{{ s.value | t }}</dd> }
                </dl>
              }
              @if (p.pins.length) {
                <h4 class="label">{{ 'Pins (' | t }}{{ p.pins.length | t }})</h4>
                <p class="mono small pin-list">{{ p.pins.join(', ') | t }}</p>
              }
              <a class="small" [routerLink]="['/hardware', p.slug]">{{ 'Full details and sources' | t }}</a>
            </aside>
          } @else if (selectedWire(); as w) {
            <aside class="inspect enter" data-testid="wire-inspector" [attr.aria-label]="'Selected wire' | t">
              <h3 class="hand">{{ w.signal | t }}</h3>
              <dl>
                <dt>{{ 'From' | t }}</dt><dd class="mono">{{ w.source | t }}</dd>
                <dt>{{ 'To' | t }}</dt><dd class="mono">{{ w.target | t }}</dd>
                <dt>{{ 'Type' | t }}</dt><dd>{{ w.type | t }}</dd>
                <dt>{{ 'Voltage' | t }}</dt><dd class="mono">{{ w.voltage | t }}</dd>
                <dt>{{ 'Colour' | t }}</dt>
                <dd class="colour-edit">
                  @if (store.isOwner() && !locked()) {
                    @for (c of wireColors; track c.hex) {
                      <button type="button" class="dot small-dot" [class.on]="w.color === c.hex" [attr.aria-label]="('Make this wire ' | t) + (c.name | t)"
                        [title]="c.name | t" [style.background]="c.hex" (click)="recolour(w.index, c.hex)"></button>
                    }
                  } @else {
                    <span class="swatch" [style.background]="w.color"></span>
                  }
                </dd>
              </dl>
              @for (c of w.constraints; track c) { <p class="small constraint">{{ c | t }}</p> }
              @if (w.message) { <p class="small faint">{{ w.message | t }}</p> }
            </aside>
          }
        </div>
        </div>
        </div>

        @if (sim.panelOpen()) {
        <app-firmware-problem class="fw-slot" />
        <footer class="sim" [class.with-sonar]="sim.sonars().length > 0" data-testid="circuit-sim">
          <section class="card sim-pins">
            <h2>{{ 'Pins' | t }}</h2>
            <ul tabindex="0" role="group" [attr.aria-label]="'Pin states' | t">
              @for (row of sim.rows(); track row.pin) {
                <li [attr.data-live-pin]="row.signal">
                  <span [class]="'led ' + sim.stateOf(row.pin)"></span>
                  <span class="mono small name">{{ row.signal | t }}</span>
                  <span class="faint small mono">{{ sim.stateOf(row.pin) | t }}</span>
                  <span class="volts mono small" data-testid="pin-volts">@if (pinReadings()[row.pin]; as r) { {{ r.volts }}@if (r.avg) { <span class="faint"> {{ 'avg' | t }}</span> } }</span>
                  @if (row.isButton) {
                    <button type="button" class="btn hold" [disabled]="!sim.running()" (pointerdown)="sim.press(row, true)" (pointerup)="sim.press(row, false)" (pointerleave)="sim.press(row, false)">{{ 'Hold' | t }}</button>
                  }
                </li>
              }
            </ul>
          </section>
          @if (sim.rows().length) {
            <section class="card sim-scope" data-testid="oscilloscope">
              <h2>{{ 'Oscilloscope' | t }}</h2>
              <app-oscilloscope />
            </section>
          }
          @if (sim.sonars().length) {
            <section class="card sim-sonar">
              <h2>{{ 'Proximity sensor' | t }}</h2>
              <app-sonar-control />
            </section>
          }
          @if (sim.rows().length) {
            <section class="card sim-faults">
              <h2>{{ 'Try a fault' | t }}</h2>
              <app-fault-panel />
            </section>
          }
          <section class="card sim-log">
            <h2>
              {{ 'Circuit log' | t }}
              @if (sim.busy()) { <span class="badge badge-warn">{{ 'compiling' | t }}</span> }
              @else if (sim.running()) { <span class="badge badge-ok" data-testid="circuit-running">{{ (sim.engine() === 'api' ? 'running your sketch' : 'running your compiled code') | t }}</span> }
              @else { <span class="badge">{{ 'stopped' | t }}</span> }
              @if (playingHz(); as hz) { <span class="badge badge-accent" data-testid="circuit-tone">♪ {{ hz | t }} {{ 'Hz' | t }}</span> }
              <span class="grow"></span>
              <button type="button" class="btn compact" data-testid="circuit-sound" [attr.aria-pressed]="soundOn()" (click)="soundOn.set(!soundOn())">{{ soundOn() ? ('Sound on' | t) : ('Sound off' | t) }}</button>
              <button type="button" class="btn compact" data-testid="circuit-stop" [disabled]="!sim.running()" (click)="sim.stop()">{{ 'Stop' | t }}</button>
              <button type="button" class="btn compact" data-testid="circuit-restart" [disabled]="!sim.canRun() || sim.busy()" (click)="sim.restart()">{{ 'Restart' | t }}</button>
              <button type="button" class="icon-btn mini" [attr.aria-label]="'Close circuit log' | t" data-testid="circuit-log-close" (click)="sim.closePanel()"><app-icon name="x" [size]="14" /></button>
            </h2>
            @if (sim.problem(); as why) { <p class="banner banner-warn small" role="alert" data-testid="circuit-problem">{{ why | t }}</p> }
            <div class="log" #logBox role="log" [attr.aria-label]="'Circuit log' | t" tabindex="0" data-testid="circuit-log">
              @for (line of sim.log(); track line.id) {
                <div [class]="'line ' + line.kind"><span class="time">{{ line.time | t }}</span><span class="text">{{ line.text | t }}</span></div>
              } @empty { @if (!sim.problem()) { <p class="small faint">{{ 'Nothing has happened yet.' | t }}</p> } }
            </div>
            <p class="small faint caveat">{{ 'Simulated only. Not proof that real hardware works.' | t }}</p>
          </section>
        </footer>
        } @else if (!layout.focus()) {
        <footer class="details">
          <section class="card">
            <h2><app-icon name="circuit" [size]="18" /> {{ 'Circuit Details' | t }}</h2>
            <dl data-testid="circuit-details">
              <dt>{{ (store.multiBoard() ? 'Boards' : 'Board') | t }}</dt><dd>{{ boardsText() | t }}</dd>
              <dt>{{ 'Total components' | t }}</dt><dd class="mono">{{ store.partCount() | t }}</dd>
              <dt>{{ 'Connections' | t }}</dt><dd class="mono" data-testid="details-connections">{{ store.connections().length | t }}</dd>
              <dt>{{ 'Power' | t }}</dt><dd data-testid="power-summary">{{ powerText() | t }}</dd>
            </dl>
          </section>
          <section class="card validation" data-tour="checks">
            <h2>
              <app-icon name="check" [size]="18" /> {{ 'Validation' | t }}
              <span [class]="statusBadge()" data-testid="project-status">{{ statusText() | t }}</span>
              <span class="small state" [class.good]="store.validation()?.ready" data-testid="project-ready">{{ store.validation()?.ready ? ('Ready to build' | t) : ('Not ready yet' | t) }}</span>
            </h2>
            <div class="groups" data-testid="validation">
              @for (g of groupStates(); track g.key) {
                <button type="button" [class]="'group sev-' + g.severity" [class.open]="openGroup() === g.key" [attr.aria-expanded]="openGroup() === g.key"
                  [attr.data-group]="g.key" (click)="openGroup.set(openGroup() === g.key ? null : g.key)">
                  <app-icon [name]="g.severity === 'ok' ? 'check' : g.severity === 'unknown' ? 'minus' : 'warn'" [size]="13" /> {{ g.label | t }}
                </button>
              }
            </div>
            @if (openChecks().length) {
              <ul class="checks enter" data-testid="validation-details">
                @for (c of openChecks(); track $index) {
                  <li [class]="'sev-' + c.severity">
                    {{ c.message | t }}
                    @if (c.confirmKey; as key) {
                      @if (isConfirmed(key)) { <span class="badge badge-ok">{{ 'confirmed' | t }}</span> }
                      @else if (store.isOwner()) { <button type="button" class="btn confirm" [attr.data-confirm]="key" (click)="store.confirmCheck(key)">{{ 'I\\'ve handled this' | t }}</button> }
                    }
                  </li>
                }
              </ul>
            }
            <p class="small faint build" data-testid="build-state">
              @if (store.compileError(); as e) { <span class="err" role="alert">{{ e | t }}</span> }
              {{ store.validation()?.build?.message | t }}
            </p>
          </section>
        </footer>
        }
      </section>

      @if (!sideOpen() && !locked()) {
        <!-- Where the closed panel was, so it's obvious how to bring it back. -->
        <button type="button" class="reopen" data-testid="reopen-library" [attr.aria-label]="'Show components library' | t" [title]="'Show components library' | t" (click)="sideOpen.set(true)">
          <app-icon name="chip" [size]="18" /><span>{{ 'Library' | t }}</span>
        </button>
      }
      <aside class="side" data-tour="library" [attr.aria-label]="'Library and connections' | t">
        <div class="side-head">
        <div class="side-tabs" role="tablist">
          <button type="button" role="tab" data-testid="tab-library" [class.on]="sideTab() === 'library'" [attr.aria-selected]="sideTab() === 'library'" (click)="sideTab.set('library')">{{ 'Library' | t }}</button>
          <button type="button" role="tab" data-testid="tab-connections" [class.on]="sideTab() === 'connections'" [attr.aria-selected]="sideTab() === 'connections'" (click)="sideTab.set('connections')">{{ 'Connections' | t }} <span class="mono" data-testid="wire-count">{{ store.connections().length | t }}</span></button>
        </div>
          <button type="button" class="icon-btn close" [attr.aria-label]="'Close panel' | t" (click)="sideOpen.set(false)"><app-icon name="x" /></button>
        </div>

        <div class="tab-body" [hidden]="sideTab() !== 'library'">
          <label class="search">
            <app-icon name="search" [size]="15" />
            <input #search type="search" [placeholder]="'Search components…' | t" [attr.aria-label]="'Search components' | t" data-testid="part-search" [value]="query()" (input)="query.set($any($event.target).value)" />
          </label>
          <div class="filters" role="radiogroup" [attr.aria-label]="'Category' | t">
            @for (f of filters; track f.id) {
              <button type="button" role="radio" [class.on]="filter() === f.id" [attr.aria-checked]="filter() === f.id" [attr.data-filter]="f.id" (click)="filter.set(f.id)">{{ f.label | t }}</button>
            }
          </div>
          <div class="list">
            @for (item of paletteItems(); track item.slug) {
              <div class="item" [attr.data-palette]="item.slug" [class.used]="usage(item) > 0" [class.can-drag]="canDrag(item)" [attr.draggable]="canDrag(item) ? 'true' : null" (dragstart)="dragStart($event, item)" (dragend)="dragEnd()">
                @if (thumbs.url(item.slug); as picture) {
                  <img class="thumb thumb-3d" [src]="picture" alt="" draggable="false" />
                } @else {
                <svg class="thumb" [attr.viewBox]="thumbBox(item.slug)" aria-hidden="true">
                  @if (detailOf(item.slug); as d) {
                    <g appPartArt [art]="d.footprint.art" [width]="d.footprint.width" [height]="d.footprint.height" [pins]="[]" [category]="d.category" [seed]="d.slug" />
                  }
                </svg>
                }
                <button type="button" class="item-text" data-testid="palette-info" [title]="('Show properties of ' | t) + item.name" (click)="showProperties(item.slug)">
                  <span class="item-name" [title]="(item.name) | t">{{ item.name | t }}</span>
                  <span class="small faint">{{ categoryOf(item) | t }}@if (!item.engineering_ready) { {{ '· 3D only' | t }} }@if (usage(item)) { {{ '· in project ×' | t }}{{ usage(item) | t }} }</span>
                </button>
                @if (store.isOwner()) {
                  <button type="button" class="add" [disabled]="!item.engineering_ready || !item.buildable || boardFull(item)" [attr.aria-label]="(addLabel(item) | t) + item.name"
                    [title]="!item.engineering_ready ? ('Has a 3D model, but no verified pinout yet, so it cannot be wired' | t) : !item.buildable ? ('A bare chip that cannot be wired up directly' | t) : boardFull(item) ? ('A project can have up to 4 boards' | t) : item.category === 'board' && store.boardSlug() ? ('Adds another board, with its own code' | t) : ''" (click)="addFromPalette(item)">
                    @if (boardFull(item) && usage(item)) { <app-icon name="check" [size]="15" /> } @else { <app-icon name="plus" [size]="15" /> }
                  </button>
                }
              </div>
            } @empty { <p class="small faint">{{ 'No parts ready to wire match.' | t }}</p> }

            <!-- The rest of the catalogue: listed so people can find a part, but not addable until
                 its pins and electrical limits are verified from a source. -->
            @if (otherTotal() > 0) {
              <div class="others-head" data-testid="other-parts">
                <h3>{{ 'Not ready to wire yet' | t }} <span class="faint">{{ otherTotal() }}</span></h3>
                <p class="small faint">{{ "These parts have no verified pinout and electrical limits yet, so circuits using them can't be checked. Open one to see its data, or help verify it." | t }}</p>
              </div>
              @for (item of otherParts(); track item.slug) {
                <div class="item other" [attr.data-other]="item.slug">
                  <span class="thumb other-thumb" aria-hidden="true"><app-icon name="chip" [size]="22" /></span>
                  <a class="item-text" [routerLink]="['/hardware', item.slug]" [title]="item.name">
                    <span class="item-name">{{ item.name }}</span>
                    <span class="small faint">{{ categoryOf(item) | t }}@if (item.manufacturer) { · {{ item.manufacturer }} }</span>
                  </a>
                  <a class="verify small" [routerLink]="['/hardware/contribute']" [queryParams]="{ product: item.slug }"
                    [title]="'Send its datasheet values, so it can be wired' | t">{{ 'Help verify' | t }}</a>
                </div>
              }
              @if (otherParts().length < otherTotal()) {
                <button type="button" class="btn more" data-testid="more-parts" [disabled]="loadingOthers()" (click)="loadMoreOthers()">
                  @if (loadingOthers()) { <app-spinner [size]="14" /> } {{ 'Show more' | t }}
                </button>
              }
            } @else if (loadingOthers()) {
              <p class="small faint"><app-spinner [size]="13" /> {{ 'Searching the whole catalogue…' | t }}</p>
            }
          </div>
        </div>

        <div class="tab-body" [hidden]="sideTab() !== 'connections'">
          <div class="list">
            @for (row of rows(); track row.index) {
              <div class="conn" [class.selected]="isSelected(row.index)" [attr.data-connection]="row.index" (click)="selection.set({ kind: 'wire', index: row.index })">
                <div class="conn-top">
                  <span class="conn-name" [title]="(row.part) | t">{{ row.part | t }}</span>
                  <span [class]="badge(row.severity)">{{ text(row.severity) | t }}</span>
                </div>
                <div class="conn-pins mono small">
                  <span>{{ row.pin | t }}</span>
                  <app-icon name="chevron" [size]="11" />
                  @if (store.isOwner() && row.boardEnd) {
                    <select [attr.aria-label]="('Board pin for ' | t) + row.part + ' ' + row.pin" [value]="row.boardPin" (click)="$event.stopPropagation()" (change)="repin(row.index, $any($event.target).value)">
                      @for (pin of boardPins(); track pin.name) { <option [value]="pin.name" [selected]="pin.name === row.boardPin">{{ pin.name | t }}</option> }
                    </select>
                  } @else { <span>{{ row.boardPin | t }}</span> }
                  <span class="faint">{{ row.voltage | t }}</span>
                  @if (store.isOwner()) {
                    <button type="button" class="icon-btn mini" [attr.aria-label]="('Delete wire ' | t) + row.part + ' ' + row.pin" (click)="$event.stopPropagation(); deleteWire(row.index)"><app-icon name="x" [size]="13" /></button>
                  }
                </div>
                <div class="conn-meta small faint mono"><span class="swatch" [style.background]="row.color"></span><span>{{ row.signal | t }}</span></div>
              </div>
            } @empty { <p class="small faint">{{ 'No wires yet. Use the Wire tool, or add one below.' | t }}</p> }
          </div>
          @if (store.isOwner() && partPinOptions().length) {
            <form class="new" (submit)="addRow($event, partPin.value, boardPin.value) && (partPin.value = '')">
              <span class="label">{{ 'Add a connection' | t }}</span>
              <select #partPin [attr.aria-label]="'Component pin' | t" data-testid="new-part-pin">
                <option value="">{{ 'Component pin…' | t }}</option>
                @for (o of partPinOptions(); track o.value) { <option [value]="o.value">{{ o.label | t }}</option> }
              </select>
              <select #boardPin [attr.aria-label]="'Board pin' | t" data-testid="new-board-pin">
                @for (pin of boardPins(); track pin.name) { <option [value]="pin.name">{{ pin.name | t }}</option> }
              </select>
              <select #colour [attr.aria-label]="'Wire colour' | t" data-testid="new-wire-colour" (change)="wireColor.set(colour.value || null)">
                <option value="">{{ 'Wire colour…' | t }}</option>
                @for (c of wireColors; track c.hex) { <option [value]="c.hex" [selected]="wireColor() === c.hex">{{ c.name | t }}</option> }
              </select>
              <button type="submit" class="btn" data-testid="new-connection">{{ 'Connect' | t }}</button>
            </form>
          }
        </div>
      </aside>
    </div>
  `,
  styles: `
    :host { display: block; height: 100%; }
    .layout { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 310px; height: 100%; min-height: 560px; }
    .reopen {
      position: absolute; top: 50%; right: 0; z-index: 9; display: flex; flex-direction: column; align-items: center; gap: 6px;
      padding: 12px 6px; border: 1px solid var(--border); border-right: 0; border-radius: var(--radius-lg) 0 0 var(--radius-lg);
      background: var(--surface); color: var(--accent-text); font: 600 12.5px var(--sans); cursor: pointer;
      box-shadow: var(--shadow); transform: translateY(-50%);
      transition: background-color var(--fast) var(--ease), color var(--fast) var(--ease), padding var(--fast) var(--ease);
    }
    .reopen span { writing-mode: vertical-rl; transform: rotate(180deg); }
    .reopen:hover { padding-right: 10px; background: var(--accent-dim); }
    .reopen:focus-visible { outline: 2px solid var(--sunflower); outline-offset: 2px; }
    .center { display: flex; flex-direction: column; gap: 8px; min-width: 0; min-height: 0; padding: 8px 10px 10px; container: circ / inline-size; }
    .workbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 36px; }
    .work { display: flex; flex: 1; gap: 8px; min-height: 240px; }
    .stage-col { display: flex; flex: 1; flex-direction: column; gap: 8px; min-width: 0; min-height: 0; }
    .counts {
      position: absolute; bottom: 10px; left: 50%; z-index: 2; display: flex; overflow: hidden; transform: translateX(-50%);
      border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); box-shadow: var(--shadow-sm); pointer-events: none;
    }
    .counts span { padding: 5px 12px; color: var(--text-3); font: 500 10.5px/1.4 var(--mono); letter-spacing: 0.06em; text-transform: uppercase; }
    .counts span + span { border-left: 1px solid var(--border); }
    .counts b { margin-right: 4px; color: var(--text); font: 650 13px var(--sans); letter-spacing: 0; }
    .wire-colors { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; padding: 6px 10px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); }
    .dot { position: relative; display: inline-block; flex: none; width: 22px; height: 22px; padding: 0; border: 2px solid var(--border-strong); border-radius: 50%; cursor: pointer; }
    .dot.small-dot { width: 16px; height: 16px; margin-right: 3px; }
    .dot.on { border-color: var(--text); box-shadow: 0 0 0 2px var(--accent); }
    .dot.custom { overflow: hidden; background: conic-gradient(#d62828, #fcbf49, #22c55e, #38bdf8, #a78bfa, #d62828); }
    .dot.custom input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
    .wire-colors .need { color: var(--sunflower); }
    .colour-edit { display: flex; flex-wrap: wrap; align-items: center; }
    .toolbar {
      display: flex; flex: none; flex-direction: column; align-items: center; gap: 2px; width: 46px; padding: 6px 4px; overflow-y: auto;
      border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-sm);
    }
    .tool {
      position: relative; display: grid; flex: none; width: 36px; height: 36px; place-items: center; padding: 0; border: 1px solid transparent;
      border-radius: var(--radius); background: none; color: var(--text-2); cursor: pointer;
      transition: background-color var(--fast) var(--ease), color var(--fast) var(--ease);
    }
    .tool .tip { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .tool:hover:not(:disabled) { background: var(--surface-2); color: var(--text); }
    .tool.on { border-color: color-mix(in srgb, var(--accent) 40%, transparent); background: var(--accent-dim); color: var(--accent-text); }
    .tool:disabled { cursor: not-allowed; opacity: 0.42; }
    .tool.check { justify-content: center; }
    .tool.check input { margin: 2px 0 3px; }
    .sep { flex: none; width: 24px; height: 1px; margin: 4px 0; background: var(--border); }
    .grow { flex: 1; }
    .compact { min-height: 28px; padding: 0 10px; font-size: 12px; }
    .views { display: inline-flex; gap: 2px; padding: 3px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface-2); }
    .views button { padding: 4px 12px; border: 0; border-radius: 6px; background: none; color: var(--text-2); font: 500 12.5px var(--sans); cursor: pointer; }
    .views button:hover:not(:disabled):not(.on) { color: var(--text); }
    .views .on { background: var(--surface); box-shadow: var(--shadow-sm), inset 0 0 0 1px var(--border); color: var(--text); font-weight: 600; }
    .views button:disabled { cursor: not-allowed; opacity: 0.45; }
    .surface { align-self: center; }
    .menu { position: relative; }
    .menu summary { list-style: none; }
    .menu summary::-webkit-details-marker { display: none; }
    .menu-list { position: absolute; top: calc(100% + 4px); right: 0; z-index: 20; display: flex; flex-direction: column; min-width: 210px; padding: 5px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-lg); }
    .menu-list button { padding: 6px 9px; border: 0; border-radius: var(--radius); background: none; color: var(--text); font: 13px var(--sans); text-align: left; cursor: pointer; }
    .menu-list button:hover:not(:disabled) { background: var(--surface-2); }
    .menu-list button:disabled { color: var(--text-3); cursor: not-allowed; }
    .stage.dropping { border-color: var(--tangerine); box-shadow: inset 0 0 0 1.5px var(--tangerine); }
    .stage { position: relative; flex: 1; min-height: 0; overflow: hidden; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--canvas); }
    .hint { position: absolute; top: 10px; left: 14px; z-index: 2; padding: 3px 9px; border-radius: var(--radius); background: var(--surface); box-shadow: var(--shadow-sm); color: var(--text-2); font-size: 12.5px; pointer-events: none; }
    .notice { position: absolute; top: 42px; left: 10px; z-index: 2; }
    .blank { margin: 40px; }
    .inspect { position: absolute; right: 10px; bottom: 10px; z-index: 3; width: 260px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-lg); }
    .inspect h3 { font-size: 14px; font-weight: 650; }
    /* Below the view switch and Actions menu, which stay usable while it is open. */
    .props { top: 10px; bottom: auto; width: 290px; max-height: calc(100% - 20px); overflow-y: auto; z-index: 3; }
    .props-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
    .props h3 { margin: 0; overflow-wrap: anywhere; }
    .props .own-name { margin: 8px 0 4px; }
    .props .own-name input { min-height: 32px; padding-block: 5px; font-size: 13px; }
    .props h4 { margin: 9px 0 2px; }
    .props .close { flex: none; width: 24px; height: 24px; border: 0; border-radius: var(--radius); background: none; color: var(--text-2); font-size: 18px; line-height: 1; cursor: pointer; }
    .props .close:hover { background: var(--surface-2); color: var(--text); }
    .props a { display: inline-block; margin-top: 8px; }
    .pin-list { margin: 0; color: var(--text-2); overflow-wrap: anywhere; }
    button.item-text { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    button.item-text:hover .item-name { text-decoration: underline; }
    .inspect dl, .card dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 12px; margin: 3px 0 0; font-size: 12px; line-height: 1.35; }
    dt { color: var(--text-3); }
    dd { margin: 0; overflow-wrap: anywhere; }
    .swatch { display: inline-block; flex: none; width: 10px; height: 10px; border: 1px solid var(--border-strong); border-radius: 50%; }
    .constraint { margin-top: 4px; color: var(--sunflower); }
    .details { display: grid; grid-template-columns: minmax(280px, 1fr) minmax(0, 2fr); gap: 8px; }
    .sim {
      display: grid; flex: none; grid-auto-flow: column; grid-template-columns: minmax(180px, 230px) minmax(300px, 360px);
      grid-auto-columns: minmax(220px, 1fr); gap: 8px; height: clamp(170px, 30vh, 250px);
    }
    .sim .card { overflow-y: auto; }
    .volts { flex: none; min-width: 64px; color: var(--text); text-align: right; }
    .fw-slot { display: block; flex: none; margin-top: 8px; }
    .sim .card { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
    
    .sim-sonar, .sim-faults { overflow-y: auto; }
    .sim h2 { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 7px; }
    .sim h2 .btn, .sim h2 .badge { white-space: nowrap; }
    .sim-pins ul { display: flex; flex: 1; flex-direction: column; gap: 4px; min-height: 0; margin: 4px 0 0; padding: 0; overflow-y: auto; list-style: none; }
    .sim-pins li { display: flex; align-items: center; gap: 7px; min-height: 22px; }
    .sim-pins .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .led { flex: none; width: 11px; height: 11px; border: 1.5px solid var(--border-strong); border-radius: 50%; }
    .led.high { border-color: var(--success); background: var(--success); }
    .led.low { background: var(--ink); }
    .hold { min-height: 22px; padding: 0 8px; font-size: 11px; }
    .sim-log .banner { margin: 4px 0 0; }
    .log { flex: 1; min-height: 0; margin-top: 4px; overflow-y: auto; font: 12px/1.5 var(--mono); }
    .line { display: flex; gap: 10px; }
    .line .time { flex: none; width: 66px; color: var(--text-3); text-align: right; }
    .line .text { min-width: 0; overflow-wrap: anywhere; }
    .line.info .text { color: var(--text-3); }
    .line.pin .text { color: var(--text-2); }
    .line.serial .text { color: var(--sunflower); }
    .caveat { margin-top: 2px; }
    .run-mode { display: inline-flex; align-items: center; gap: 7px; margin: 0 4px; color: var(--text); font: 650 14px var(--sans); white-space: nowrap; }
    .run-mode .faint { font: 400 13px var(--sans); }
    .pulse { width: 10px; height: 10px; border-radius: 50%; background: var(--success); animation: run-pulse 1.1s ease-in-out infinite; }
    @keyframes run-pulse { 50% { opacity: 0.35; } }
    @media (prefers-reduced-motion: reduce) { .pulse { animation: none; } }
    .loading-3d { padding: 16px; }
    .float.over-3d .views { background: var(--surface); border-radius: var(--radius); }
    .float { position: absolute; top: 8px; right: 8px; z-index: 4; display: flex; align-items: center; gap: 2px; }
    .card { padding: 10px 14px 12px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-sm); }
    .card h2 { display: flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 650; }
    .state { font-family: var(--sans); font-weight: 400; color: var(--text-3); }
    .state.good { color: var(--success); }
    .groups { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
    .group { display: inline-flex; align-items: center; gap: 4px; min-height: 22px; padding: 0 7px; border: 1px solid var(--border-strong); border-radius: var(--radius-pill); background: none; color: var(--text-2); font: 12px var(--sans); cursor: pointer; }
    .group.sev-ok { border-color: var(--success); color: var(--success); }
    .group.sev-warning { border-color: var(--sunflower); color: var(--sunflower); }
    .group.sev-error { border-color: var(--error); background: var(--error); color: #fff; }
    .group.open { outline: 2px solid var(--accent-dim); outline-offset: 1px; }
    .checks { display: flex; flex-direction: column; gap: 3px; max-height: 92px; margin: 6px 0 0; padding: 0; overflow-y: auto; list-style: none; font-size: 12px; }
    .checks li { padding-left: 9px; border-left: 3px solid var(--border-strong); color: var(--text-2); }
    .checks .sev-error { border-color: var(--flag-red); color: var(--text); }
    .checks .sev-warning { border-color: var(--sunflower); }
    .checks .sev-ok { border-color: var(--success); }
    .confirm { min-height: 22px; margin-left: 8px; padding: 0 7px; font-size: 11px; }
    .build { margin-top: 3px; }
    .err { color: var(--danger-ink); }
    .side { display: flex; flex-direction: column; min-height: 0; background: var(--surface); border-left: 1px solid var(--border); }
    .side-head { display: flex; align-items: center; padding: 6px 10px 0; }
    .side-tabs { display: flex; align-items: center; }
    .side-tabs [role=tab] { padding: 8px 10px 9px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--text-3); font: 600 13px var(--sans); cursor: pointer; }
    .side-tabs [role=tab]:hover { color: var(--text); }
    .side-tabs .on { border-color: var(--accent); color: var(--text); }
    .close { margin-left: auto; }
    .tab-body { display: flex; flex: 1; flex-direction: column; min-height: 0; }
    .tab-body[hidden] { display: none; }
    .search { display: flex; align-items: center; gap: 7px; margin: 8px 12px 6px; color: var(--text-3); }
    .filters { display: flex; flex-wrap: wrap; gap: 3px; padding: 0 12px 6px; }
    .filters button { padding: 3px 10px; border: 1px solid var(--border); border-radius: var(--radius-pill); background: none; color: var(--text-2); font: 12px var(--sans); cursor: pointer; }
    .filters button:hover { border-color: var(--border-strong); color: var(--text); }
    .filters .on, .filters .on:hover { border-color: var(--accent); background: var(--accent-dim); color: var(--accent-text); font-weight: 600; }
    .list { display: flex; flex: 1; flex-direction: column; min-height: 0; padding: 2px 12px 12px; overflow-y: auto; }
    .item { display: grid; grid-template-columns: 52px minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 7px 6px; border-radius: var(--radius); }
    .item:hover { background: var(--surface-2); }
    .item.used .item-name { color: var(--accent-text); }
    .item.can-drag { cursor: grab; }
    .thumb { width: 52px; height: 42px; }
    .thumb-3d { display: block; border: 1px solid var(--border); border-radius: 6px; background: #f1f0ec; pointer-events: none; }
    .item-text { display: flex; flex-direction: column; min-width: 0; line-height: 1.25; }
    .item-name { overflow: hidden; font: 600 13px var(--sans); text-overflow: ellipsis; white-space: nowrap; }
    .others-head { margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--border); }
    .others-head h3 { margin: 0 0 4px; font-size: 14px; }
    .others-head p { margin: 0 0 4px; }
    .other .item-name { color: var(--text-2); }
    .other a.item-text { text-decoration: none; }
    .other-thumb { display: grid; place-items: center; width: 52px; height: 42px; border: 1px dashed var(--border); border-radius: var(--radius); color: var(--text-3); }
    .verify { color: var(--sunflower); white-space: nowrap; }
    .more { align-self: center; margin-top: 10px; }
    .add { display: grid; width: 28px; height: 28px; place-items: center; border: 1px solid var(--border-strong); border-radius: 50%; background: none; color: var(--text); cursor: pointer; transition: background-color var(--fast) var(--ease), color var(--fast) var(--ease); }
    .add:hover:not(:disabled) { border-color: var(--accent); background: var(--accent); color: var(--ink); }
    .add:disabled { cursor: not-allowed; opacity: 0.45; }
    .conn { margin-bottom: 7px; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius); cursor: pointer; transition: border-color var(--fast) var(--ease); }
    .conn:hover { border-color: var(--border-strong); }
    .conn.selected { border-color: var(--tangerine); }
    .conn-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .conn-name { overflow: hidden; font-size: 12.5px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
    .conn-pins { display: flex; align-items: center; gap: 5px; margin-top: 4px; }
    .conn-pins select { width: 92px; min-height: 26px; padding: 1px 4px; font: 11px var(--mono); }
    .conn-meta { display: flex; align-items: center; gap: 5px; margin-top: 3px; }
    .mini { width: 22px; height: 22px; margin-left: auto; }
    .new { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px 12px; border-top: 1px solid var(--border); }
    .new select { font-size: 12px; }
    @media (min-width: 1181px) {
      .layout:not(.side-open) { grid-template-columns: minmax(0, 1fr); }
      .layout:not(.side-open) .side { display: none; }
    }
    @media (max-width: 1180px) {
      .layout { position: relative; overflow-x: clip; grid-template-columns: minmax(0, 1fr); }
      .side { position: absolute; top: 0; right: 0; bottom: 0; z-index: 10; width: min(310px, 86vw); visibility: hidden; transform: translateX(100%); transition: transform var(--medium) var(--ease), visibility var(--medium); }
      .side-open .side { visibility: visible; transform: none; }
    }
    /* The room the circuit has, not the window: the library panel and the main menu take some. */
    @container circ (max-width: 1000px) {
      .sim, .sim.with-sonar { grid-auto-flow: row; grid-template-columns: repeat(2, minmax(0, 1fr)); height: auto; }
      .sim .card { max-height: 230px; }
      .sim-log { grid-column: 1 / -1; }
    }
    @container circ (max-width: 600px) {
      .sim, .sim.with-sonar { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 860px) {
      .sim, .sim.with-sonar { grid-template-columns: minmax(0, 1fr); height: auto; }
      .sim .card { max-height: 200px; }
      .details { grid-template-columns: minmax(0, 1fr); }
      .tool span { display: none; }
      .tool { min-width: 36px; }
      .tool.check span { display: inline; }
      .layout { height: auto; }
      .stage { height: 56vh; flex: none; }
    }
  `,
})
export class CircuitTab implements OnDestroy {
  protected readonly labelMax = PART_LABEL_MAX;
  protected readonly layout = inject(LayoutState);
  protected readonly keys = inject(Shortcuts);
  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('search');
  protected readonly store = inject(ProjectStore);
  protected readonly assistant = inject(AssistantStore);
  private readonly customBoards = inject(CustomBoardApi);
  protected readonly startingCustom = signal(false);
  protected readonly customError = signal<string | null>(null);
  /** A custom board replaces the dev board and modules, so it's offered only on an empty circuit. */
  protected readonly canStartCustom = computed(() => {
    const spec = this.store.spec();
    return this.store.isOwner() && !!spec && !spec.board && !spec.boards?.length && !spec.components?.length && !spec.connections?.length;
  });

  /** A working board to start from; a monitoring controller comes with its code. */
  /** An empty board of the person's own, to fill from the block and part libraries. */
  protected startBlankBoard(): void {
    this.store.patchSpec((spec) => ({ ...spec, custom_board: EMPTY_BOARD }));
  }

  protected async startCustomBoard(kind: StarterKind): Promise<void> {
    this.startingCustom.set(true);
    this.customError.set(null);
    try {
      const board = await firstValueFrom(this.customBoards.starter(kind));
      const made = kind !== 'industrial' ? await firstValueFrom(this.customBoards.monitoringCode(board)) : null;
      this.store.patchSpec((spec) => {
        const next = { ...spec, custom_board: board };
        return made ? withMonitoringCode(next, made) : next;
      });
    } catch (error) {
      this.customError.set(apiErrorMessage(error));
    } finally {
      this.startingCustom.set(false);
    }
  }
  protected readonly sim = inject(SimulationStore);
  private readonly logBox = viewChild<ElementRef<HTMLElement>>('logBox');
  private readonly tone = new ToneOutput();
  /** Compiling or running: the circuit can be used but not changed. */
  protected readonly locked = computed(() => this.sim.running() || this.sim.busy());
  protected readonly soundOn = signal(true);

  protected readonly canvas = viewChild(CircuitCanvas);
  protected readonly tools = TOOLS;
  protected readonly filters = FILTERS;
  protected readonly tool = signal<CircuitTool>('select');
  protected readonly selection = signal<Selection>(null);
  protected readonly query = signal('');

  // ---- The rest of the catalogue, searched on the server: parts not ready to wire.
  private readonly hardware = inject(HardwareApi);
  protected readonly otherParts = signal<ComponentSummary[]>([]);
  protected readonly otherTotal = signal(0);
  protected readonly loadingOthers = signal(false);
  private otherPage = 1;
  private otherSearch = 0;

  /** The category to search on the server: one only, else the list filters it here. */
  private otherCategory(): string | undefined {
    const categories = FILTERS.find((f) => f.id === this.filter())?.categories ?? [];
    return categories.length === 1 ? categories[0] : undefined;
  }

  private async searchOthers(append: boolean): Promise<void> {
    const ticket = ++this.otherSearch;
    this.loadingOthers.set(true);
    try {
      const page = await firstValueFrom(
        this.hardware.search({ q: this.query().trim() || undefined, category: this.otherCategory(), ready: false, page: this.otherPage, page_size: 25 }),
      );
      if (ticket !== this.otherSearch) return;
      const categories = FILTERS.find((f) => f.id === this.filter())?.categories ?? [];
      const items = page.items.filter((c) => !categories.length || categories.includes(c.category));
      this.otherParts.set(append ? [...this.otherParts(), ...items] : items);
      this.otherTotal.set(page.total);
    } catch {
      if (ticket === this.otherSearch && !append) {
        this.otherParts.set([]);
        this.otherTotal.set(0);
      }
    } finally {
      if (ticket === this.otherSearch) this.loadingOthers.set(false);
    }
  }

  protected loadMoreOthers(): void {
    this.otherPage++;
    void this.searchOthers(true);
  }
  protected readonly filter = signal('all');
  protected readonly sideOpen = signal(typeof matchMedia === 'undefined' || !matchMedia('(max-width: 1180px)').matches);
  protected readonly dropping = signal(false);
  protected readonly sideTab = signal<'library' | 'connections'>('library');
  protected readonly notice = signal<string | null>(null);
  protected readonly wireColors = WIRE_COLORS;
  /** The colour new wires get. Nothing is chosen at first: the person picks it before drawing. */
  protected readonly wireColor = signal<string | null>(null);
  protected readonly isCustom = computed(() => !!this.wireColor() && !WIRE_COLORS.some((c) => c.hex === this.wireColor()));
  protected readonly past = signal<Snapshot[]>([]);
  protected readonly future = signal<Snapshot[]>([]);
  protected readonly openGroup = signal<string | null>(null);
  protected readonly view = signal<CircuitView>('breadboard');
  protected readonly threeD = signal(false);
  protected readonly thumbs = inject(PartThumbnails);
  private readonly drawLibrary = effect(() => {
    const details = this.store.details();
    for (const item of this.paletteSource()) {
      const detail = details[item.slug];
      if (detail) {
        const { art, width, height, pins } = detail.footprint;
        this.thumbs.request({ slug: item.slug, art, width, height, pins, modelUrl: detail.model_url });
      }
    }
  });
  protected view3d: Circuit3DApi | null = null;
  protected readonly show3d = computed(() => this.threeD());
  /** Settable parts' values (a resistor's ohms) by instance id, for the 3D view's colour bands. */
  protected readonly partValues = computed(() => {
    const out: Record<string, number> = {};
    for (const c of this.store.spec()?.components ?? []) {
      const value = this.store.valueOf(c);
      if (value !== null) out[c.instance_id] = value;
    }
    return out;
  });
  /** The Uno's own LEDs, when it is the board being simulated. */
  protected readonly boardLeds = computed(() =>
    this.sim.running() ? { power: true, l: this.sim.stateOf('13') === 'high' } : null,
  );
  protected readonly modelUrls = computed(() =>
    Object.fromEntries(
      Object.values(this.store.details()).flatMap((d) => (d.model_url ? [[d.slug, d.model_url]] : [])),
    ) as Record<string, string>,
  );
  protected readonly report = computed(() => this.store.validation()?.circuit ?? null);

  private ownSpec: ProjectSpec | null = null;
  private dragged: ComponentSummary | null = null;

  protected readonly units = computed(() => {
    const spec = this.store.spec();
    return spec ? buildUnits(spec, this.store.details()) : [];
  });
  protected readonly wires = computed(() => buildWires(this.store.connections(), this.units()));
  protected readonly schematicUnits = computed(() => buildSchematicUnits(this.units(), this.wires()));
  protected readonly schemaPositions = computed(() => schematicPositions(this.schematicUnits()));
  protected readonly safeTool = computed<CircuitTool>(() => (this.tool() === 'delete' ? 'delete' : 'select'));
  private readonly savedPositions = computed(() => (this.store.spec()?.circuit_layout?.positions ?? {}) as Record<string, Placement>);
  protected readonly positions = computed(() => autoPositions(this.units(), this.savedPositions()));
  protected readonly showBreadboard = computed(() => this.store.spec()?.circuit_layout?.show_breadboard ?? false);
  protected readonly boardPins = computed(() => this.store.boardDetail()?.pins ?? []);
  protected readonly canRotate = computed(() => this.selection()?.kind === 'unit' && this.view() === 'breadboard');

  private readonly simLinks = computed(() =>
    simulationLinks(this.units(), this.wires(), this.sim.assignments()),
  );
  /** What each part is visibly doing. An LED needs its ground wire to light, as on a real board. */
  protected readonly liveParts = computed(() => {
    if (!this.sim.running()) return null;
    const sounding = this.sim.sounding();
    const screens = this.sim.screens();
    return {
      ...Object.fromEntries(
        this.simLinks().map((link) => [
          link.key,
          {
            lit: link.art === 'led' && link.grounded && this.sim.stateOf(link.pin) === 'high',
            sounding: link.art === 'buzzer' && link.grounded && sounding.has(link.pin),
            pressable: link.art === 'button',
            ...(link.art === 'tm1637' ? this.displayState(link) : {}),
            ...(link.art === 'led' && link.grounded ? { meter: this.ledMeter(link) } : {}),
          },
        ]),
      ),
      // Colour displays show what the sketch draws on them (unit keys are "instance:unit").
      ...Object.fromEntries(
        Object.entries(screens).map(([key, picture]) => [key, { lit: false, sounding: false, pressable: false, screen: picture }]),
      ),
    };
  });

  /** The pitch of a buzzer that is really wired up and sounding. */
  protected readonly playingHz = computed(() => {
    const live = this.liveParts();
    if (!live) return null;
    const buzzer = this.simLinks().find((l) => live[l.key]?.sounding);
    return buzzer ? (this.sim.toneHz()[buzzer.pin] ?? null) : null;
  });

  /** The current through a wired LED over the last 100 ms of emulated time, for its label. */
  private ledMeter(link: SimLink): LivePart['meter'] {
    const now = this.sim.simSeconds();
    const unit = this.units().find((u) => u.key === link.key);
    const led = unit ? this.store.details()[unit.slug] : undefined;
    const board = this.store.boardDetail()?.specifications;
    let ohms: number | null = null;
    if (link.resistor) {
      const part = this.store.spec()?.components?.find((c) => c.instance_id === link.resistor!.instanceId);
      ohms = (part ? this.store.valueOf(part) : null) ?? specLow(this.store.details()[link.resistor.slug]?.specifications, 'resistance');
      if (ohms === null) return null;
    }
    const m = this.sim.traces.measure(link.pin, Math.max(0, now - 0.1), now);
    // Fast switching (PWM) reads as its average, as a meter would; a slow blink reads as it is now.
    const duty = isPwm(m) ? (m.duty ?? 0) : m.level === 'high' ? 1 : 0;
    const reading = ledReading(
      {
        logic: logicVoltage(board),
        forward: specLow(led?.specifications, 'forward_voltage'),
        maxMa: specLow(led?.specifications, 'forward_current_max'),
        pinLimitMa: specLow(board, 'ioh'),
        ohms,
      },
      duty,
    );
    return reading ? { text: reading.text, level: reading.level } : null;
  }

  /** Dark until the firmware switches it on, and only if the module has its ground wire. */
  private displayState(link: SimLink): { segments: readonly number[] | null; brightness: number } {
    const state = this.sim.displays()[link.signal.replace(/_(CLK|DIO)$/, '')];
    return { segments: state?.on && link.grounded ? state.segments.slice(0, 4) : null, brightness: state?.brightness ?? 0 };
  }

  protected readonly hint = computed(() => {
    switch (this.tool()) {
      case 'wire':
        return 'click a pin, then the pin it goes to';
      case 'move':
        return this.view() === 'breadboard' ? 'drag parts around' : '';
      case 'delete':
        return 'click what you want gone';
      default:
        return '';
    }
  });

  /** Wireable parts, then parts that only have a 3D model so far. */
  protected readonly paletteSource = computed<ComponentSummary[]>(() => {
    const ready = this.store.catalogue();
    const listed = new Set(ready.map((c) => c.slug));
    const modelled = Object.values(this.store.details())
      .filter((d) => d.model_url && !listed.has(d.slug))
      .sort((a, b) => a.name.localeCompare(b.name));
    return [...ready, ...modelled];
  });

  protected readonly paletteItems = computed(() => {
    // Every word must appear, in any order, and Rev3 means the same as R3.
    const normal = (text: string) => text.toLowerCase().replace(/\brev(?:ision)?\.?\s*(\d+)/g, 'r$1');
    const words = normal(this.query()).split(/\s+/).filter(Boolean);
    const categories = FILTERS.find((f) => f.id === this.filter())?.categories ?? [];
    return this.paletteSource()
      .filter((c) => {
        const text = normal(`${c.name} ${c.model ?? ''} ${c.category}`);
        return words.every((word) => text.includes(word));
      })
      .filter((c) => !categories.length || categories.includes(c.category));
  });

  private endLabel(end: { instance_id: string; unit?: number; pin: string }): string {
    return `${this.partName(end.instance_id, end.unit ?? 0)} ${end.pin}`;
  }

  private partName(instanceId: string, unit: number): string {
    const board = this.store.projectBoards().find((b) => b.id === instanceId);
    if (board) return board.isMain ? this.boardName() : board.title;
    const component = this.store.parts().find((p) => p.instance_id === instanceId);
    if (!component) return instanceId;
    const detail = this.store.details()[component.slug];
    const base = component.label || (detail ? shortTitle(detail) : component.slug);
    return (component.quantity ?? 1) > 1 ? `${base} #${unit + 1}` : base;
  }

  protected readonly rows = computed(() => {
    const report = this.report();
    const boards = new Set(this.store.projectBoards().map((b) => b.id));
    return this.store.connections().map((c, index) => {
      const ends = [c.source, c.target];
      // The board end: the main board's when the wire reaches it, else another board's.
      const anyBoardEnd = ends.find((e) => e.instance_id === BOARD_ID) ?? ends.find((e) => boards.has(e.instance_id)) ?? null;
      const boardEnd = anyBoardEnd?.instance_id === BOARD_ID ? anyBoardEnd : null;
      const partEnd = ends.find((e) => e !== anyBoardEnd) ?? c.source;
      const checks = report?.checks.filter((check) => check.connection === index) ?? [];
      const worst = checks.reduce<Severity>((w, check) => (RANK[check.severity] > RANK[w] ? check.severity : w), 'ok');
      return {
        index,
        boardEnd,
        part: this.partName(partEnd.instance_id, partEnd.unit ?? 0),
        pin: partEnd.pin,
        // Only the main board's pin can be changed in the list; another board's is named.
        boardPin: boardEnd ? boardEnd.pin : anyBoardEnd ? `${this.partName(anyBoardEnd.instance_id, 0)} ${anyBoardEnd.pin}` : '',
        voltage: c.voltage != null ? `${c.voltage} V` : boardEnd ? this.voltageOf(boardEnd.pin) : '',
        signal: c.signal ?? 'hand-wired',
        color: this.wires()[index]?.color ?? '#f77f00',
        severity: worst,
      };
    });
  });

  /** A part picked in the library, shown until a part on the canvas is selected. */
  private readonly inspected = signal<string | null>(null);

  protected showProperties(slug: string): void {
    this.selection.set(null);
    this.inspected.set(slug);
  }

  protected closeProperties(): void {
    this.inspected.set(null);
    if (this.selection()?.kind === 'unit') this.selection.set(null);
  }

  private readonly clearInspected = effect(() => {
    if (this.selection()) untracked(() => this.inspected.set(null));
  });

  /** The selected part's catalogue record, in a few lines. Values come only from that record. */
  protected readonly properties = computed(() => {
    const selection = this.selection();
    const unit = selection?.kind === 'unit' ? this.units().find((u) => u.key === selection.key) : undefined;
    const slug = unit ? unit.slug : this.inspected();
    // A part or another board placed in this project can be named; the main board and library
    // previews can't.
    const instance = !unit
      ? undefined
      : unit.isBoard
        ? this.store.extraBoards().find((b) => b.instance_id === unit.instanceId)
        : this.store.parts().find((c) => c.instance_id === unit.instanceId);
    const d = slug ? this.store.details()[slug] : undefined;
    if (!d) return null;
    const dims = [d.length_mm, d.width_mm, d.height_mm].filter((v) => v != null).map(Number);
    const used = this.usage(d);
    // A board of this project, selected on the canvas or opened from the library.
    const boardId = unit?.isBoard ? unit.instanceId : this.store.projectBoards().find((b) => b.slug === d.slug)?.id;
    const inUse = !boardId ? '' : boardId !== BOARD_ID ? 'Another board, with its own code' : this.store.multiBoard() ? 'Main board' : 'Board';
    return {
      slug: d.slug,
      name: d.name,
      isBoard: !!unit?.isBoard,
      instanceId: instance?.instance_id ?? null,
      label: instance?.label ?? '',
      maker: d.manufacturer ?? 'Generic part',
      model: d.model,
      type: SINGULAR[d.category] ?? d.category,
      size: dims.length ? `${dims.join(' × ')} mm` : 'Not recorded',
      status: RECORD_STATUS[d.verification_status] ?? d.verification_status,
      wiring: d.engineering_ready ? (d.buildable ? 'Can be wired' : 'Bare chip, not wired directly') : 'Not yet: no verified pinout',
      model3d: d.model_url ? 'Detailed model' : 'Simplified shape',
      inProject: inUse || (used ? `×${used}` : ''),
      specs: d.specifications.slice(0, 10).map((s) => ({ key: s.key, label: s.label, value: s.unit && !s.value.includes(s.unit) ? `${s.value} ${s.unit}` : s.value })),
      pins: [...new Set(d.pins.map((p) => p.name))],
    };
  });

  protected readonly selectedWire = computed(() => {
    const selection = this.selection();
    if (selection?.kind !== 'wire') return null;
    const c = this.store.connections()[selection.index];
    const row = this.rows()[selection.index];
    if (!c || !row) return null;
    const checks = this.report()?.checks.filter((check) => check.connection === selection.index) ?? [];
    return {
      index: selection.index,
      signal: row.signal,
      source: this.endLabel(c.source),
      target: this.endLabel(c.target),
      type: c.signal_type ?? 'not specified',
      voltage: row.voltage || 'not recorded',
      color: row.color,
      constraints: c.constraints ?? [],
      message: checks.find((check) => check.severity !== 'ok')?.message ?? null,
    };
  });

  protected readonly partPinOptions = computed(() =>
    this.units()
      .filter((u) => !u.isBoard)
      .flatMap((u) =>
        u.pins.filter((p) => p.primary).map((pin) => ({ value: `${u.key}|${pin.name}`, label: `${u.title}: ${pin.name}` })),
      ),
  );

  private readonly allChecks = computed(() => [
    ...(this.report()?.checks ?? []).map((c) => ({
      group: c.group as string,
      severity: c.severity,
      message: c.message,
      confirmKey: c.needs_confirmation ? c.key : null,
    })),
    ...(this.store.validation()?.firmware.checks ?? []).map((c) => ({
      group: 'firmware',
      severity: c.severity,
      message: c.message,
      confirmKey: null,
    })),
  ]);

  protected readonly groupStates = computed(() => {
    const checks = this.allChecks();
    return GROUPS.map((g) => ({
      ...g,
      severity:
        checks
          .filter((c) => c.group === g.key)
          .reduce<Severity | null>((w, c) => (w === null || RANK[c.severity] > RANK[w] ? c.severity : w), null) ?? ('unknown' as Severity),
    }));
  });
  protected readonly openChecks = computed(() => {
    const group = this.openGroup();
    return group ? this.allChecks().filter((c) => c.group === group) : [];
  });

  protected readonly boardName = computed(() => {
    const board = this.store.boardDetail();
    return board ? shortTitle(board) : 'None';
  });
  /**
   * A voltmeter on every simulated pin: the level in volts, or the average over the last
   * 100 ms when it switches fast (PWM). Blank when the board's logic voltage isn't recorded.
   */
  protected readonly pinReadings = computed(() => {
    const now = this.sim.simSeconds();
    const volts = logicVoltage(this.store.boardDetail()?.specifications);
    const out: Record<string, { volts: string; avg: boolean } | null> = {};
    for (const row of this.sim.rows()) {
      const m = this.sim.traces.measure(row.pin, Math.max(0, now - 0.1), now);
      if (m.duty === null || volts === null) out[row.pin] = null;
      else if (isPwm(m)) out[row.pin] = { volts: formatVolts(m.duty * volts), avg: true };
      else out[row.pin] = { volts: formatVolts(m.level === 'high' ? volts : 0), avg: false };
    }
    return out;
  });
  /** Every board, for the summary: "UNO + Remote". */
  protected readonly boardsText = computed(() => {
    const boards = this.store.projectBoards();
    return boards.length > 1 ? boards.map((b) => b.title).join(' + ') : this.boardName();
  });
  protected readonly powerText = computed(() => {
    const power = this.report()?.power;
    if (!power) return 'Not known yet';
    const rails = power.rails.length ? power.rails.join(', ').replaceAll('VCC_', '').replace('3V3', '3.3 V').replace('5V', '5 V') : 'No supply wired';
    const known = power.known_current_ma ? ` · ${power.known_current_ma} mA known` : '';
    const unknown = power.unknown_parts.length ? ` · ${power.unknown_parts.length} unknown` : '';
    return `${rails}${known}${unknown}`;
  });
  protected readonly aiReady = computed(() => this.assistant.status()?.available === true);
  protected readonly hasCode = computed(() => (this.store.spec()?.firmware?.files?.length ?? 0) > 0);
  protected readonly canCompile = computed(
    () => this.store.capabilities()?.compile.available === true && this.hasCode() && !this.store.compiling() && this.store.isOwner(),
  );
  protected readonly compileTitle = computed(() => this.store.capabilities()?.compile.reason ?? '');
  protected readonly statusText = computed(() => {
    const status = this.store.validation()?.status;
    return status ? STATUS_TEXT[status] : 'Checking…';
  });
  protected readonly statusBadge = computed(() => {
    const status = this.store.validation()?.status;
    if (status === 'valid') return 'badge badge-ok';
    if (status === 'error') return 'badge badge-error';
    return status ? 'badge badge-warn' : 'badge';
  });

  private readonly tours = inject(TourService);

  constructor() {
    this.tours.register(CIRCUIT_TOUR);
    // On a narrow screen the library covers the simulation: it makes way when the simulation opens.
    effect(() => {
      if (this.sim.panelOpen() && typeof matchMedia !== 'undefined' && matchMedia('(max-width: 1180px)').matches) {
        untracked(() => this.sideOpen.set(false));
      }
    });
    // Search the rest of the catalogue as the library's search and category change.
    let searchTimer: ReturnType<typeof setTimeout> | undefined;
    effect((onCleanup) => {
      this.query();
      this.filter();
      untracked(() => {
        this.otherPage = 1;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => void this.searchOthers(false), 300);
      });
      onCleanup(() => clearTimeout(searchTimer));
    });
    effect(() => {
      const spec = this.store.spec();
      if (!spec) return;
      // A change from outside this editor (an applied proposal) invalidates local undo.
      if (this.ownSpec && spec !== this.ownSpec) {
        this.past.set([]);
        this.future.set([]);
      }
      this.ownSpec = spec;
    });
    // Entering running mode leaves nothing half-done in the editor.
    effect(() => {
      if (!this.locked()) return;
      untracked(() => {
        this.canvas()?.cancelWire();
        this.selection.set(null);
        this.tool.set('select');
        this.view.set('breadboard');
        this.notice.set(null);
      });
    });
    effect(() => {
      const hz = this.playingHz();
      if (hz && this.soundOn()) this.tone.play(hz);
      else this.tone.stop();
    });
    // Keep the newest log line in view.
    effect(() => {
      this.sim.log();
      const box = this.logBox()?.nativeElement;
      if (box) box.scrollTop = box.scrollHeight;
    });
  }

  ngOnDestroy(): void {
    this.tours.unregister(CIRCUIT_TOUR.id);
    this.layout.focus.set(false);
    this.tone.dispose();
  }

  @HostListener('window:keydown', ['$event'])
  protected keydown(event: KeyboardEvent): void {
    if (typingIn(event) || this.keys.recording()) return;
    if (this.locked()) {
      if (event.key === 'Escape') this.layout.focus.set(false);
      return;
    }
    if (event.key === 'Escape') {
      // Escape backs out one level: first a wire or selection, then the maximized view.
      if (this.layout.focus() && !this.selection() && this.tool() !== 'wire') {
        this.layout.focus.set(false);
        return;
      }
      this.canvas()?.cancelWire();
      this.selection.set(null);
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && this.selection()) {
      this.removeSelection(this.selection());
      return;
    }
    const k = this.keys;
    const owner = this.store.isOwner();
    const action: (() => void) | undefined =
      owner && k.matches(event, 'circuit.select') ? () => this.setTool('select')
      : owner && k.matches(event, 'circuit.move') ? () => this.setTool('move')
      : owner && k.matches(event, 'circuit.wire') ? () => this.setTool('wire')
      : owner && k.matches(event, 'circuit.delete-tool') ? () => this.setTool('delete')
      : owner && k.matches(event, 'circuit.component') ? () => this.focusSearch(this.searchBox()!.nativeElement)
      : owner && k.matches(event, 'circuit.rotate') && this.canRotate() ? () => this.rotateSelected()
      : owner && (k.matches(event, 'circuit.undo')) ? () => this.undo()
      : owner && (k.matches(event, 'circuit.redo') || comboOf(event) === 'Mod+Y') ? () => this.redo()
      : k.matches(event, 'circuit.zoom-in') && !this.show3d() ? () => this.canvas()?.zoom(0.8)
      : k.matches(event, 'circuit.zoom-out') && !this.show3d() ? () => this.canvas()?.zoom(1.25)
      : k.matches(event, 'circuit.fit') && !this.show3d() ? () => this.canvas()?.fit()
      : k.matches(event, 'circuit.library') ? () => this.sideOpen.set(!this.sideOpen())
      : k.matches(event, 'circuit.maximize') ? () => this.layout.focus.set(!this.layout.focus())
      : undefined;
    if (action) {
      event.preventDefault();
      action();
    }
  }

  protected detailOf(slug: string): ComponentDetail | undefined {
    return this.store.details()[slug];
  }

  protected thumbBox(slug: string): string {
    const footprint = this.detailOf(slug)?.footprint;
    return footprint ? `-8 -8 ${footprint.width + 16} ${footprint.height + 16}` : '0 0 60 46';
  }

  protected isConfirmed(key: string): boolean {
    return (this.store.spec()?.confirmed_checks ?? []).includes(key);
  }

  protected validateNow(): void {
    this.store.revalidate();
    this.openGroup.set(this.groupStates().find((g) => g.severity === 'error' || g.severity === 'warning')?.key ?? 'pins');
  }

  protected runSimulation(): void {
    void this.sim.run();
  }

  protected toggleRun(): void {
    if (this.sim.running()) this.sim.stop();
    else void this.sim.run();
  }

  protected pressPart(event: { key: string; down: boolean }): void {
    const link = this.simLinks().find((l) => l.key === event.key);
    if (link) this.sim.press(link, event.down);
  }

  protected badge(severity: Severity): string {
    return SEVERITY_BADGE[severity];
  }

  protected text(severity: Severity): string {
    return SEVERITY_TEXT[severity];
  }

  protected categoryOf(item: ComponentSummary): string {
    return SINGULAR[item.category] ?? item.category;
  }

  protected usage(item: ComponentSummary): number {
    const boards = this.store.projectBoards().filter((b) => b.slug === item.slug).length;
    return boards + this.store.parts().filter((p) => p.slug === item.slug).reduce((n, p) => n + (p.quantity ?? 1), 0);
  }

  /** A board that can't be added: the project already has as many boards as it can take. */
  protected boardFull(item: ComponentSummary): boolean {
    return item.category === 'board' && !!this.store.boardSlug() && this.store.extraBoards().length >= MAX_EXTRA_BOARDS;
  }

  protected addLabel(item: ComponentSummary): string {
    if (item.category !== 'board') return 'Add ';
    if (!this.store.boardSlug()) return 'Use ';
    return this.boardFull(item) ? 'In use: ' : 'Add another board: ';
  }

  protected isSelected(index: number): boolean {
    const s = this.selection();
    return s?.kind === 'wire' && s.index === index;
  }

  protected setTool(tool: CircuitTool): void {
    this.canvas()?.cancelWire();
    this.notice.set(null);
    this.tool.set(tool);
  }

  protected focusSearch(element: HTMLInputElement): void {
    this.sideOpen.set(true);
    this.sideTab.set('library');
    // The panel may only just be opening, and a hidden input can't take focus.
    setTimeout(() => element.focus());
  }

  private voltageOf(pin: string | undefined): string {
    const kind = this.boardPins().find((p) => p.name === pin)?.kind;
    if (kind === 'power_5v') return '5 V';
    if (kind === 'power_3v3') return '3.3 V';
    if (kind === 'ground') return '0 V';
    return this.store.boardDetail()?.specifications.find((s) => s.key === 'logic_voltage')?.value ?? '';
  }

  private snapshot(): Snapshot {
    const { board, components, connections, circuit_layout } = this.store.spec()!;
    return { board, components, connections, circuit_layout };
  }

  /** Runs one edit with undo history. */
  private record(edit: () => void): void {
    const before = this.snapshot();
    this.ownSpec = null;
    edit();
    this.ownSpec = this.store.spec();
    this.past.update((items) => [...items.slice(-99), before]);
    this.future.set([]);
    this.notice.set(null);
  }

  private restore(snapshot: Snapshot): void {
    this.selection.set(null);
    this.ownSpec = null;
    this.store.patchSpec((spec) => ({ ...spec, ...snapshot }));
    this.ownSpec = this.store.spec();
  }

  protected undo(): void {
    const previous = this.past().at(-1);
    if (!previous) return;
    this.future.update((items) => [...items, this.snapshot()]);
    this.past.update((items) => items.slice(0, -1));
    this.restore(previous);
  }

  protected redo(): void {
    const next = this.future().at(-1);
    if (!next) return;
    this.past.update((items) => [...items, this.snapshot()]);
    this.future.update((items) => items.slice(0, -1));
    this.restore(next);
  }

  protected addFromPalette(item: ComponentSummary): void {
    const anotherBoard = item.category === 'board' && !!this.store.boardSlug();
    this.record(() => this.addItem(item));
    // Another board goes below the main one, often out of view: show the whole circuit.
    if (anotherBoard) setTimeout(() => this.canvas()?.fit());
  }

  /** Adds the item and returns the key of the unit it created. */
  private addItem(item: ComponentSummary): string {
    if (item.category === 'board') {
      // The first board is the main one; later ones are more boards, each with its own code.
      if (!this.store.boardSlug()) {
        this.store.setBoard(item.slug);
        return unitKey(BOARD_ID, 0);
      }
      const added = this.store.addBoard(item.slug);
      return unitKey(added ?? BOARD_ID, 0);
    }
    const existing = this.store.parts().find((p) => p.slug === item.slug);
    if (!existing) return unitKey(this.store.addPart(item.slug), 0);
    const quantity = existing.quantity ?? 1;
    this.store.setQuantity(existing.instance_id, quantity + 1);
    return unitKey(existing.instance_id, quantity);
  }

  protected canDrag(item: ComponentSummary): boolean {
    return this.store.isOwner() && item.engineering_ready && item.buildable && !this.boardFull(item);
  }

  protected dragStart(event: DragEvent, item: ComponentSummary): void {
    if (!this.canDrag(item) || !event.dataTransfer) return;
    this.dragged = item;
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setData('text/plain', item.name);
  }

  protected dragEnd(): void {
    this.dragged = null;
    this.dropping.set(false);
  }

  protected dragOver(event: DragEvent): void {
    if (!this.dragged) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    this.dropping.set(true);
  }

  protected dragLeave(event: DragEvent): void {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) this.dropping.set(false);
  }

  protected drop(event: DragEvent): void {
    const item = this.dragged;
    if (!item) return;
    event.preventDefault();
    this.dragEnd();
    // The schematic arranges itself, so a drop only places a part on the physical view.
    const surface = this.show3d() ? this.view3d : this.canvas();
    const point = this.view() === 'breadboard' ? surface?.pointAt(event.clientX, event.clientY) : undefined;
    let key = '';
    this.record(() => {
      key = this.addItem(item);
      const unit = this.units().find((u) => u.key === key);
      if (point && unit) this.writePlacement(key, { ...this.positions()[key], x: Math.round(point.x - unit.width / 2), y: Math.round(point.y - unit.height / 2) });
    });
    this.selection.set({ kind: 'unit', key });
  }

  private setPlacement(key: string, place: Placement): void {
    this.record(() => this.writePlacement(key, place));
  }

  private writePlacement(key: string, place: Placement): void {
    this.store.patchSpec((spec) => ({
      ...spec,
      circuit_layout: {
        show_breadboard: false,
        ...spec.circuit_layout,
        positions: { ...this.positions(), [key]: place } as never,
      },
    }));
  }

  protected moveUnit(event: { key: string; pos: Placement }): void {
    this.setPlacement(event.key, event.pos);
  }

  protected rotateSelected(): void {
    const selection = this.selection();
    if (selection?.kind !== 'unit') return;
    const place = this.positions()[selection.key];
    this.setPlacement(selection.key, { ...place, rotation: ((place.rotation ?? 0) + 90) % 360 });
  }

  protected setBreadboard(show: boolean): void {
    if (show === this.showBreadboard()) return;
    this.record(() =>
      this.store.patchSpec((spec) => ({ ...spec, circuit_layout: { ...spec.circuit_layout, show_breadboard: show } })),
    );
  }

  /** Adds the wire; false, with the reason shown, when it can't be. */
  protected connect(a: PinEnd, b: PinEnd): boolean {
    const color = this.wireColor();
    if (!color) {
      this.notice.set('Choose a wire colour first.');
      return false;
    }
    const built = makeConnection(a, b);
    if (typeof built === 'string') {
      this.notice.set(built);
      return false;
    }
    const made = { ...built, wire_color: color };
    if (hasConnection(this.store.connections(), made)) {
      this.notice.set('Those two pins are already wired together.');
      return false;
    }
    this.record(() => this.store.patchSpec((spec) => ({ ...spec, connections: [...(spec.connections ?? []), made] })));
    return true;
  }

  protected addRow(event: Event, partValue: string, boardPin: string): boolean {
    event.preventDefault();
    if (!partValue || !boardPin) return false;
    const [key, pin] = partValue.split('|');
    return this.connect({ key, pin }, { key: unitKey(BOARD_ID, 0), pin: boardPin });
  }

  protected recolour(index: number, color: string): void {
    this.record(() =>
      this.store.patchSpec((spec) => ({
        ...spec,
        connections: (spec.connections ?? []).map((c, i) => (i === index ? { ...c, wire_color: color } : c)),
      })),
    );
  }

  protected deleteWire(index: number): void {
    this.selection.set(null);
    this.record(() =>
      this.store.patchSpec((spec) => ({
        ...spec,
        connections: (spec.connections ?? []).filter((_, i) => i !== index),
      })),
    );
  }

  protected repin(index: number, pin: string): void {
    this.record(() =>
      this.store.patchSpec((spec) => ({
        ...spec,
        connections: (spec.connections ?? []).map((c, i) => (i === index ? this.withBoardPin(c, pin) : c)),
      })),
    );
  }

  private withBoardPin(c: Connection, pin: string): Connection {
    const update = (end: Connection['source']) => (end.instance_id === BOARD_ID ? { ...end, pin } : end);
    return { ...c, source: update(c.source), target: update(c.target) };
  }

  protected rename(p: { instanceId: string | null; isBoard: boolean }, value: string): void {
    if (!p.instanceId) return;
    if (p.isBoard) this.store.setBoardLabel(p.instanceId, value);
    else this.store.setLabel(p.instanceId, value);
  }

  protected removeSelection(selection: Selection): void {
    if (!selection || !this.store.isOwner()) return;
    if (selection.kind === 'wire') {
      this.deleteWire(selection.index);
      return;
    }
    const [instanceId, unit] = selection.key.split(':');
    if (instanceId === BOARD_ID) {
      // Wires to the board go with it; Undo brings both back.
      this.selection.set(null);
      this.record(() => this.store.setBoard(''));
      return;
    }
    if (this.store.extraBoards().some((b) => b.instance_id === instanceId)) {
      // Another board goes with its wires and its code; Undo brings them back.
      this.selection.set(null);
      this.record(() => this.store.removeBoard(instanceId));
      return;
    }
    this.selection.set(null);
    this.record(() => this.store.patchSpec((spec) => removeUnit(spec, instanceId, Number(unit))));
  }
}
