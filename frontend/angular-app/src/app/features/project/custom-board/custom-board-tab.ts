import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, firstValueFrom, of, Subject, switchMap } from 'rxjs';
import { apiErrorMessage, BlockDef, BoardCheck, BoardFinding, BoardView, CustomBoard, CustomBoardApi, ParameterDef, RoutedView } from '../../../core/api';
import { saveBlob } from '../../../core/files';
import { TranslatePipe } from '../../../core/i18n';
import { Icon } from '../../../shared/icon';
import { Spinner } from '../../../shared/loading';
import { ProjectStore } from '../project-store';
import { BoardCanvas, CopperLayers, Moved } from './board-canvas';
import { PartPicker, PickedPart } from './part-picker';
import {
  addBlock,
  addConnector,
  addLibraryPart,
  addNet,
  connect,
  CONNECTORS,
  disconnect,
  End,
  freeEnds,
  newNetProblem,
  PinMap,
  partsFor,
  removeInstance,
  renameNet,
  setParameter,
  valuesOf,
} from './custom-board-model';

const SEVERITY_ORDER: Record<string, number> = { error: 0, unknown: 1, pass: 2 };
const SEVERITY_BADGE: Record<string, string> = { error: 'badge badge-error', unknown: 'badge badge-warn', pass: 'badge badge-ok' };
const SEVERITY_LABEL: Record<string, string> = { error: 'Error', unknown: 'To confirm', pass: 'OK' };
const HOLES = [null, 2.2, 2.7, 3.2, 4.3];
// The server's defaults (BoardOutline in project_spec.py), for fields a stored board leaves out.
const OUTLINE: CustomBoard['outline'] = { width_mm: 100, height_mm: 80, corner_radius_mm: 1, mounting_hole_mm: 3.2, copper_layers: 2 };

/** The Circuit tab of a project whose board is designed for it: blocks, connections, checks and the KiCad export. */
@Component({
  selector: 'app-custom-board-tab',
  imports: [BoardCanvas, Icon, PartPicker, Spinner, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (board(); as b) {
      <div class="cb enter" data-testid="custom-board">
        <header class="top">
          <div>
            <h2>{{ 'Custom board' | t }}</h2>
            <p class="small muted">{{ 'Each block reproduces a circuit from its datasheet. Ardiground checks the design, then exports it as a KiCad project for you to route.' | t }}</p>
          </div>
          <div class="actions">
            @if (checking()) {
              <span class="small muted"><app-spinner [size]="14" /> {{ 'Checking…' | t }}</span>
            } @else if (check(); as c) {
              <span [class]="c.ok ? 'badge badge-ok' : 'badge badge-error'" data-testid="cb-status">
                {{ (c.ok ? 'No errors' : '{count} errors') | t: { count: errorCount() } }}
              </span>
            }
            <button class="btn" type="button" data-testid="kicad-download" [disabled]="!check()?.ok || exporting()" (click)="download()">
              @if (exporting()) { <app-spinner [size]="14" /> } @else { <app-icon name="download" [size]="15" /> }
              {{ 'Download KiCad project' | t }}
            </button>
            <button class="btn btn-primary" type="button" data-testid="fabricate" [disabled]="!check()?.ok || fabricating() || !fabrication()?.available"
              [attr.title]="fabrication()?.available ? null : (fabrication()?.reason ?? '' | t)" (click)="makeFactoryFiles()">
              @if (fabricating()) { <app-spinner [size]="14" /> {{ 'Routing… about a minute' | t }} } @else { <app-icon name="building" [size]="15" /> {{ 'Make factory files' | t }} }
            </button>
          </div>
        </header>
        @if (fabrication(); as f) {
          @if (!f.available) { <p class="small faint">{{ 'Factory files aren’t available on this server: ' | t }}{{ f.reason ?? '' | t }}</p> }
        }
        @if (message(); as m) { <p class="banner" data-testid="cb-message" [class.banner-error]="m.error" [class.banner-info]="!m.error" role="status">{{ m.text | t }}</p> }

        <div class="modes" role="tablist" [attr.aria-label]="'Custom board view' | t">
          <button type="button" role="tab" data-testid="mode-board" [class.on]="mode() === 'board'" [attr.aria-selected]="mode() === 'board'" (click)="mode.set('board')">
            <app-icon name="chip" [size]="14" /> {{ 'Board' | t }}</button>
          <button type="button" role="tab" data-testid="mode-design" [class.on]="mode() === 'design'" [attr.aria-selected]="mode() === 'design'" (click)="mode.set('design')">
            <app-icon name="doc" [size]="14" /> {{ 'Design' | t }}</button>
        </div>

        <div class="grid">
          <div class="main">
          @if (mode() === 'board') {
            <section class="panel builder" data-testid="cb-builder">
              <div class="panel-title">
                <h3>{{ 'Layout' | t }}</h3>
                @if (owner()) {
                  <div class="tools">
                    <button class="btn" type="button" data-testid="rotate-part" [disabled]="!canvas()?.selected()" (click)="canvas()?.rotateSelected()">
                      <app-icon name="restart" [size]="14" /> {{ 'Turn' | t }}</button>
                    <button class="btn" type="button" data-testid="unpin-part" [disabled]="!canvas()?.selected() || !isPinned(canvas()?.selected())" (click)="unpin(canvas()?.selected())">
                      {{ 'Place automatically' | t }}</button>
                    <button class="btn" type="button" data-testid="reset-layout" [disabled]="!pinnedCount()" (click)="resetLayout()">
                      {{ 'Reset layout' | t }}</button>
                    <button class="btn btn-primary" type="button" data-testid="route-board" [disabled]="!check()?.ok || routing() || !fabrication()?.available"
                      [attr.title]="fabrication()?.available ? null : (fabrication()?.reason ?? '' | t)" (click)="route()">
                      @if (routing()) { <app-spinner [size]="14" /> {{ 'Routing… about a minute' | t }} } @else { <app-icon name="wire" [size]="14" /> {{ 'Route' | t }} }
                    </button>
                  </div>
                }
              </div>
              <div class="panel-body">
                @if (layout(); as v) {
                  @if (routedNow(); as r) {
                    <div class="routed" data-testid="route-summary">
                      <span [class]="r.ok ? 'badge badge-ok' : 'badge badge-error'">{{ (r.ok ? 'Routed' : 'Not ready') | t }}</span>
                      <span class="small">
                        @if (r.unrouted) { {{ '{count} connections couldn’t be routed.' | t: { count: r.unrouted } }} }
                        @else if (r.errors.length) { {{ 'KiCad finds problems: ' | t }}{{ r.errors.slice(0, 3).join('; ') }} }
                        @else { {{ 'Every connection routed; KiCad finds no errors and the board matches the schematic. Make factory files uses this routing.' | t }} }
                      </span>
                      <span class="layers" role="group" [attr.aria-label]="'Copper to show' | t">
                        <label><input type="checkbox" data-testid="show-top" [checked]="copper().top" (change)="toggle('top')" /> {{ 'Top' | t }}</label>
                        <label><input type="checkbox" data-testid="show-bottom" [checked]="copper().bottom" (change)="toggle('bottom')" /> {{ 'Bottom' | t }}</label>
                        <label><input type="checkbox" data-testid="show-plane" [checked]="copper().plane" (change)="toggle('plane')" /> {{ 'Ground plane' | t }}</label>
                      </span>
                    </div>
                  } @else if (routed()) {
                    <p class="small banner banner-info" data-testid="route-outdated">{{ 'The design changed since it was routed. Route again to see the tracks.' | t }}</p>
                  }
                  <app-board-canvas [view]="v" [routed]="routedNow()" [layers]="copper()" (moved)="place($event)" />
                  <p class="small faint legend">
                    {{ 'Drag parts to place them. Select one, then R turns it and the arrow keys nudge it (Shift for bigger steps). Dashed lines are connections still to route; yellow ones carry supply current. Red marks parts that overlap or leave the board.' | t }}
                  </p>
                  <p class="small muted">{{ '{placed} of {total} parts placed by you; the rest are placed automatically around them.' | t: { placed: pinnedCount(), total: v.parts.length } }}</p>
                } @else if (layoutError(); as e) {
                  <p class="small">{{ e | t }}</p>
                } @else {
                  <p class="small muted"><app-spinner [size]="14" /> {{ 'Drawing the board…' | t }}</p>
                }
              </div>
            </section>
          } @else {
            <section class="panel" data-testid="cb-outline">
              <div class="panel-title"><h3>{{ 'Board' | t }}</h3></div>
              <div class="panel-body row">
                <label class="field"><span>{{ 'Width (mm)' | t }}</span>
                  <input type="number" min="10" max="1000" step="1" [value]="b.outline?.width_mm ?? 100" [readOnly]="!owner()" (change)="setOutline('width_mm', $any($event.target).valueAsNumber)" /></label>
                <label class="field"><span>{{ 'Height (mm)' | t }}</span>
                  <input type="number" min="10" max="1000" step="1" [value]="b.outline?.height_mm ?? 80" [readOnly]="!owner()" (change)="setOutline('height_mm', $any($event.target).valueAsNumber)" /></label>
                <label class="field"><span>{{ 'Copper layers' | t }}</span>
                  <select [disabled]="!owner()" (change)="setOutline('copper_layers', +$any($event.target).value)">
                    @for (n of [2, 4]; track n) { <option [value]="n" [selected]="(b.outline?.copper_layers ?? 2) === n">{{ n }}</option> }
                  </select></label>
                <label class="field"><span>{{ 'Mounting holes' | t }}</span>
                  <select [disabled]="!owner()" (change)="setHoles($any($event.target).value)">
                    @for (d of holes; track $index) {
                      <option [value]="d ?? ''" [selected]="(b.outline?.mounting_hole_mm ?? null) === d">{{ d === null ? ('None' | t) : d + ' mm' }}</option>
                    }
                  </select></label>
              </div>
            </section>

            <section class="panel" data-testid="cb-blocks">
              <div class="panel-title">
                <h3>{{ 'Blocks' | t }}</h3>
                @if (owner()) {
                  <select class="add" data-testid="add-block" [attr.aria-label]="'Add a block' | t" (change)="add($any($event.target))">
                    <option value="">{{ '+ Add a block…' | t }}</option>
                    @for (d of library(); track d.slug) { <option [value]="d.slug">{{ d.name }}</option> }
                  </select>
                }
              </div>
              <div class="panel-body blocks">
                @for (blk of b.blocks ?? []; track blk.instance_id) {
                  @let def = defs()[blk.block];
                  <article class="block" [attr.data-block]="blk.instance_id">
                    <div class="block-head">
                      <input class="name" [value]="blk.label ?? ''" [placeholder]="def?.name ?? blk.block" maxlength="60" [readOnly]="!owner()"
                        [attr.aria-label]="'Name of {name}' | t: { name: blk.instance_id }" (change)="setLabel(blk.instance_id, $any($event.target).value)" />
                      @if (b.mcu === blk.instance_id) { <span class="badge badge-accent">{{ 'Runs the code' | t }}</span> }
                      @if (owner()) {
                        <button class="icon-btn" type="button" [attr.aria-label]="'Remove {name}' | t: { name: blk.label || blk.instance_id }" (click)="remove(blk.instance_id)">
                          <app-icon name="trash" [size]="15" /></button>
                      }
                    </div>
                    @if (def) {
                      <p class="small muted">{{ def.name }}. {{ def.summary }}</p>
                      @let values = valuesFor(blk.instance_id);
                      @for (p of def.parameters ?? []; track p.name) {
                        <label class="field param"><span>{{ p.label }}@if (p.unit) { ({{ p.unit }}) }</span>
                          @if (p.options?.length) {
                            <select [disabled]="!owner()" (change)="setOption(blk.instance_id, p, +$any($event.target).value)">
                              @for (o of p.options; track $index) { <option [value]="$index" [selected]="o.value === values[p.name]">{{ o.label }}</option> }
                            </select>
                          } @else {
                            <input type="number" step="0.1" [min]="p.minimum ?? null" [max]="p.maximum ?? null" [value]="values[p.name]" [readOnly]="!owner()"
                              (change)="setNumber(blk.instance_id, p, $any($event.target).valueAsNumber)" />
                          }
                          @if (p.note) { <small class="faint">{{ p.note }}</small> }
                        </label>
                      }
                      <p class="small faint sources">{{ 'Sources:' | t }}
                        @for (s of def.sources; track s.key) { <a [href]="s.url" target="_blank" rel="noopener">{{ s.publisher }} {{ s.document }}</a>@if (!$last) {, } }
                      </p>
                    } @else {
                      <p class="small">{{ 'This block isn’t in the library.' | t }}</p>
                    }
                  </article>
                } @empty { <p class="small faint">{{ 'No blocks yet.' | t }}</p> }
              </div>
            </section>

            <section class="panel" data-testid="cb-connectors">
              <div class="panel-title">
                <h3>{{ 'Parts and connectors' | t }}</h3>
                @if (owner()) {
                  <div class="tools">
                  <button class="btn" type="button" data-testid="add-library-part" (click)="picking.set(!picking())">
                    <app-icon name="search" [size]="14" /> {{ 'Add a part from KiCad’s library' | t }}</button>
                  <select class="add" data-testid="add-connector" [attr.aria-label]="'Add a connector' | t" (change)="addConnector($any($event.target))">
                    <option value="">{{ '+ Add a connector…' | t }}</option>
                    @for (c of connectors; track c.id) { <option [value]="c.id">{{ c.label | t: { count: c.count } }}</option> }
                  </select>
                  </div>
                }
              </div>
              <div class="panel-body">
                @if (picking()) { <app-part-picker (picked)="addPart($event)" (cancel)="picking.set(false)" /> }
                @for (part of b.parts ?? []; track part.instance_id) {
                  <div class="connector">
                    <span class="mono ref">{{ part.instance_id }}</span>
                    <input [value]="part.value" maxlength="500" [readOnly]="!owner()" [attr.aria-label]="'Label of {name}' | t: { name: part.instance_id }"
                      (change)="setPartValue(part.instance_id, $any($event.target).value)" />
                    <span class="small faint">{{ part.footprint.split(':')[1] }}</span>
                    @if (owner()) {
                      <button class="icon-btn" type="button" [attr.aria-label]="'Remove {name}' | t: { name: part.instance_id }" (click)="remove(part.instance_id)">
                        <app-icon name="trash" [size]="15" /></button>
                    }
                  </div>
                } @empty { <p class="small faint">{{ 'No connectors yet.' | t }}</p> }
              </div>
            </section>

            <section class="panel" data-testid="cb-nets">
              <div class="panel-title"><h3>{{ 'Connections' | t }}</h3></div>
              <div class="panel-body">
                @for (net of b.nets ?? []; track net.name) {
                  <div class="net" [attr.data-net]="net.name">
                    <input class="mono net-name" [value]="net.name" maxlength="40" [readOnly]="!owner()" [attr.aria-label]="'Name of net {name}' | t: { name: net.name }"
                      (change)="rename(net.name, $any($event.target))" />
                    <div class="chips">
                      @for (m of net.members; track key(m)) {
                        <span class="chip">{{ endLabel(m) }}
                          @if (owner()) { <button type="button" [attr.aria-label]="'Disconnect {name}' | t: { name: endLabel(m) }" (click)="unplug(m)"><app-icon name="x" [size]="12" /></button> }
                        </span>
                      }
                      @if (owner() && free().length) {
                        <select class="plug" [attr.aria-label]="'Connect to {name}' | t: { name: net.name }" (change)="plug(net.name, $any($event.target))">
                          <option value="">{{ '+ Connect…' | t }}</option>
                          @for (e of free(); track key(e)) { <option [value]="key(e)">{{ endLabel(e) }}</option> }
                        </select>
                      }
                    </div>
                  </div>
                } @empty { <p class="small faint">{{ 'No connections yet.' | t }}</p> }
                @if (owner()) {
                  <form class="new-net" data-testid="new-net" (submit)="$event.preventDefault(); createNet(netName.value, endA.value, endB.value, netName)">
                    <input #netName class="mono" maxlength="40" [placeholder]="'Net name, e.g. RELAY1' | t" [attr.aria-label]="'New net name' | t" />
                    <select #endA [attr.aria-label]="'First end' | t"><option value="">{{ 'From…' | t }}</option>
                      @for (e of free(); track key(e)) { <option [value]="key(e)">{{ endLabel(e) }}</option> }</select>
                    <select #endB [attr.aria-label]="'Second end' | t"><option value="">{{ 'To…' | t }}</option>
                      @for (e of free(); track key(e)) { <option [value]="key(e)">{{ endLabel(e) }}</option> }</select>
                    <button class="btn" type="submit"><app-icon name="plus" [size]="14" /> {{ 'Add net' | t }}</button>
                  </form>
                }
              </div>
            </section>

            <section class="panel" data-testid="cb-bom">
              <details>
                <summary class="panel-title"><h3>{{ 'Parts list ({count})' | t: { count: bom().length } }}</h3></summary>
                <div class="panel-body scroll">
                  <table>
                    <thead><tr><th>{{ 'Block' | t }}</th><th>{{ 'Part' | t }}</th><th>{{ 'Value' | t }}</th><th>MPN</th><th>{{ 'Source' | t }}</th></tr></thead>
                    <tbody>
                      @for (row of bom(); track $index) {
                        <tr><td>{{ row.block }}</td><td class="mono">{{ row.ref }}</td><td>{{ row.value }}</td><td class="mono">{{ row.mpn }}</td>
                          <td class="small muted">{{ row.source }}@if (row.choose) { <span class="badge badge-warn">{{ 'Choose a product' | t }}</span> }</td></tr>
                      }
                    </tbody>
                  </table>
                </div>
              </details>
            </section>
          }
          </div>

          <aside class="side">
            <section class="panel" data-testid="cb-checks">
              <div class="panel-title"><h3>{{ 'Checks' | t }}</h3></div>
              <div class="panel-body">
                @if (check(); as c) {
                  @for (f of findings(); track $index) {
                    <p class="finding"><span [class]="badgeOf(f)">{{ labelOf(f) | t }}</span> {{ f.message | t }}</p>
                  } @empty { <p class="small faint">{{ 'Nothing to report.' | t }}</p> }
                  @if (c.rails.length) {
                    <h4>{{ 'Supplies' | t }}</h4>
                    <table class="rails">
                      <thead><tr><th>{{ 'Net' | t }}</th><th>{{ 'Voltage' | t }}</th><th>{{ 'Load' | t }}</th><th>{{ 'Rating' | t }}</th></tr></thead>
                      <tbody>
                        @for (r of c.rails; track r.net) {
                          <tr><td class="mono">{{ r.net }}</td>
                            <td class="mono">{{ r.voltage_min === r.voltage_max ? r.voltage_min + ' V' : r.voltage_min.toFixed(2) + '–' + r.voltage_max + ' V' }}</td>
                            <td class="mono">{{ r.demand_a }} A{{ r.unquantified.length ? '+' : '' }}</td>
                            <td class="mono">{{ r.limit_a === null || r.limit_a === undefined ? '?' : r.limit_a + ' A' }}</td></tr>
                        }
                      </tbody>
                    </table>
                    <p class="small faint">{{ 'A + means part of the load isn’t given by the sources, so the rail can’t be confirmed.' | t }}</p>
                  }
                } @else if (checkError(); as e) {
                  <p class="small">{{ e | t }}</p>
                } @else {
                  <p class="small muted"><app-spinner [size]="14" /> {{ 'Checking…' | t }}</p>
                }
                <p class="small faint">{{ 'A generated board is a design to review, not a manufacturing-ready product: thermal, EMC and safety aren’t checked.' | t }}</p>
              </div>
            </section>
          </aside>
        </div>
      </div>
    }
  `,
  styles: `
    :host { display: block; height: 100%; overflow: auto; }
    .cb { padding: 18px 22px 40px; }
    .top { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-start; justify-content: space-between; margin-bottom: 12px; }
    .top h2 { margin: 0 0 4px; }
    .modes { display: inline-flex; gap: 4px; padding: 3px; margin-bottom: 12px; border: 1.5px solid var(--border); border-radius: var(--radius-pill); }
    .modes button { display: inline-flex; gap: 6px; align-items: center; padding: 5px 14px; border: 0; border-radius: var(--radius-pill); background: none; color: var(--text-2); cursor: pointer; font: inherit; }
    .modes button.on { background: var(--tangerine); color: var(--deep-space); font-weight: 600; }
    .tools { display: flex; flex-wrap: wrap; gap: 6px; }
    .tools .btn { min-height: 30px; padding: 4px 10px; }
    .legend { margin: 10px 0 4px; }
    .routed { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; margin-bottom: 10px; }
    .layers { display: inline-flex; gap: 12px; margin-left: auto; }
    .layers label { display: inline-flex; gap: 4px; align-items: center; font-size: 13px; }
    .top p { margin: 0; max-width: 60ch; }
    .actions { display: flex; gap: 10px; align-items: center; }
    .grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 380px); gap: 16px; align-items: start; }
    .main, .side { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
    .side { position: sticky; top: 0; }
    h3 { margin: 0; font-size: 15px; }
    h4 { margin: 14px 0 6px; font-size: 13px; }
    .row { display: flex; flex-wrap: wrap; gap: 12px; }
    .row .field { width: 130px; }
    .add, .plug { max-width: 240px; }
    .blocks { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
    .block { padding: 12px; border: 1.5px solid var(--border); border-radius: var(--radius); background: var(--bg-2); }
    .block-head { display: flex; gap: 8px; align-items: center; }
    .block-head .name { flex: 1; min-width: 0; font-weight: 600; }
    .block p { margin: 6px 0; }
    .param { margin-top: 8px; }
    .sources a { color: inherit; }
    .connector { display: flex; gap: 10px; align-items: center; margin-bottom: 8px; }
    .connector input { flex: 1; min-width: 0; }
    .ref { width: 3em; }
    .net { display: flex; gap: 10px; align-items: flex-start; padding: 8px 0; border-bottom: 1px dashed var(--border); }
    .net-name { width: 9em; flex: none; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .chip { display: inline-flex; gap: 4px; align-items: center; padding: 2px 8px; border: 1.5px solid var(--border); border-radius: var(--radius-pill); font-size: 12px; background: var(--surface-2); }
    .chip button { display: inline-flex; padding: 0; border: 0; background: none; color: var(--text-2); cursor: pointer; }
    .new-net { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 12px; }
    .new-net input { flex: 0 0 13em; width: 13em; }
    .new-net select { flex: 1 1 180px; width: auto; min-width: 0; }
    .plug { width: auto; }
    details > summary { cursor: pointer; list-style: none; }
    .scroll { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { padding: 4px 6px; text-align: left; vertical-align: top; border-bottom: 1px solid var(--border); }
    .finding { margin: 0 0 8px; font-size: 13px; }
    .finding .badge { margin-right: 4px; }
    @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } .side { position: static; } }
  `,
})
export class CustomBoardTab {
  protected readonly store = inject(ProjectStore);
  private readonly api = inject(CustomBoardApi);
  protected readonly connectors = CONNECTORS;
  protected readonly holes = HOLES;

  protected readonly library = signal<BlockDef[]>([]);
  protected readonly defs = computed<Record<string, BlockDef>>(() => Object.fromEntries(this.library().map((d) => [d.slug, d])));
  protected readonly board = computed(() => this.store.spec()?.custom_board ?? null);
  protected readonly owner = this.store.isOwner;
  protected readonly check = signal<BoardCheck | null>(null);
  protected readonly checking = signal(false);
  protected readonly checkError = signal<string | null>(null);
  protected readonly exporting = signal(false);
  protected readonly fabricating = signal(false);
  protected readonly fabrication = computed(() => this.store.capabilities()?.fabrication ?? null);
  protected readonly message = signal<{ text: string; error: boolean } | null>(null);
  protected readonly mode = signal<'board' | 'design'>('board');
  protected readonly picking = signal(false);
  /** Pins of the parts on the board, by symbol, loaded once each. */
  protected readonly pinMap = signal<PinMap>({});
  private readonly loadingPins = new Set<string>();
  protected readonly layout = signal<BoardView | null>(null);
  protected readonly layoutError = signal<string | null>(null);
  protected readonly canvas = viewChild(BoardCanvas);
  protected readonly pinnedCount = computed(() => Object.keys(this.board()?.placement ?? {}).length);
  protected readonly routing = signal(false);
  /** The last routing, and the design it was made from. */
  protected readonly routed = signal<{ design: string; view: RoutedView } | null>(null);
  /** The routing, only while it is of the design shown. */
  protected readonly routedNow = computed(() => {
    const r = this.routed();
    const board = this.board();
    return r && board && r.design === JSON.stringify(board) ? r.view : null;
  });
  protected readonly copper = signal<CopperLayers>({ top: true, bottom: true, plane: true });

  protected readonly free = computed<End[]>(() => {
    const board = this.board();
    return board ? freeEnds(board, this.defs(), this.pinMap()) : [];
  });
  protected readonly errorCount = computed(() => this.check()?.findings.filter((f) => f.severity === 'error').length ?? 0);
  protected readonly findings = computed(() =>
    [...(this.check()?.findings ?? [])].filter((f) => f.code !== 'rail_current' || f.severity !== 'pass')
      .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]),
  );
  protected readonly bom = computed(() => {
    const board = this.board();
    if (!board) return [];
    const rows: { block: string; ref: string; value: string; mpn: string; source: string; choose: boolean }[] = [];
    for (const blk of board.blocks ?? []) {
      const def = this.defs()[blk.block];
      if (!def) continue;
      const sources = Object.fromEntries(def.sources.map((s) => [s.key, s]));
      for (const part of partsFor(def, valuesOf(def, blk.parameters))) {
        const source = sources[part.cite.source];
        rows.push({
          block: blk.label || blk.instance_id,
          ref: part.ref,
          value: part.value,
          mpn: part.mpn ?? '',
          source: source ? `${source.publisher} ${source.document}, ${part.cite.where}` : '',
          choose: !!part.to_choose,
        });
      }
    }
    for (const part of board.parts ?? []) {
      rows.push({ block: 'Connectors', ref: part.instance_id, value: part.value, mpn: part.mpn ?? '', source: '', choose: false });
    }
    return rows;
  });

  private readonly changed$ = new Subject<CustomBoard>();
  private readonly redraw$ = new Subject<CustomBoard>();

  constructor() {
    firstValueFrom(this.api.blocks()).then(
      (blocks) => this.library.set(blocks),
      (error) => this.message.set({ text: apiErrorMessage(error), error: true }),
    );
    this.changed$
      .pipe(
        debounceTime(350),
        switchMap((board) => {
          this.checking.set(true);
          return this.api.check(board).pipe(catchError((error) => of(apiErrorMessage(error))));
        }),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((result) => {
        this.checking.set(false);
        if (typeof result === 'string') {
          this.checkError.set(result);
          this.check.set(null);
        } else {
          this.checkError.set(null);
          this.check.set(result);
        }
      });
    this.redraw$
      .pipe(
        debounceTime(150),
        switchMap((board) => this.api.layout(board).pipe(catchError((error) => of(apiErrorMessage(error))))),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((result) => {
        if (typeof result === 'string') {
          this.layoutError.set(result);
        } else {
          this.layoutError.set(null);
          this.layout.set(result);
          this.canvas()?.settle();
        }
      });
    effect(() => {
      const board = this.board();
      if (!board) return;
      this.changed$.next(board);
      this.redraw$.next(board);
      for (const part of board.parts ?? []) this.loadPins(part.symbol);
    });
  }

  private edit(change: (board: CustomBoard) => CustomBoard): void {
    this.message.set(null);
    this.store.patchSpec((spec) => (spec.custom_board ? { ...spec, custom_board: change(spec.custom_board) } : spec));
  }

  private loadPins(symbol: string): void {
    if (this.loadingPins.has(symbol)) return;
    this.loadingPins.add(symbol);
    firstValueFrom(this.api.pins(symbol)).then(
      (pins) => this.pinMap.update((m) => ({ ...m, [symbol]: pins })),
      () => this.loadingPins.delete(symbol),
    );
  }

  // ---- Routing

  protected async route(): Promise<void> {
    const board = this.board();
    if (!board) return;
    const design = JSON.stringify(board);
    this.routing.set(true);
    this.message.set(null);
    try {
      const view = await firstValueFrom(this.api.route(board));
      this.routed.set({ design, view });
    } catch (error) {
      this.message.set({ text: apiErrorMessage(error), error: true });
    } finally {
      this.routing.set(false);
    }
  }

  protected toggle(layer: keyof CopperLayers): void {
    this.copper.update((c) => ({ ...c, [layer]: !c[layer] }));
  }

  // ---- Layout

  protected place(moved: Moved): void {
    const { key, x, y, rotation } = moved;
    this.edit((b) => ({ ...b, placement: { ...(b.placement ?? {}), [key]: { x_mm: x, y_mm: y, rotation: rotation as 0 | 90 | 180 | 270 } } }));
  }

  protected isPinned(key: string | null | undefined): boolean {
    return !!key && !!this.board()?.placement?.[key];
  }

  protected unpin(key: string | null | undefined): void {
    if (!key) return;
    this.edit((b) => {
      const placement = { ...(b.placement ?? {}) };
      delete placement[key];
      return { ...b, placement };
    });
  }

  protected resetLayout(): void {
    this.edit((b) => ({ ...b, placement: {} }));
  }

  protected valuesFor(id: string): Record<string, number | boolean | string> {
    const blk = this.board()?.blocks?.find((b) => b.instance_id === id);
    const def = blk && this.defs()[blk.block];
    return def ? valuesOf(def, blk.parameters) : {};
  }

  protected key(end: End): string {
    return `${end.instance_id}\u0000${end.port}`;
  }

  private endFrom(key: string): End | null {
    const [instance_id, port] = key.split('\u0000');
    return instance_id && port ? { instance_id, port } : null;
  }

  protected endLabel(end: End): string {
    const blk = this.board()?.blocks?.find((b) => b.instance_id === end.instance_id);
    if (blk) return `${blk.label || blk.instance_id} · ${end.port}`;
    const part = this.board()?.parts?.find((p) => p.instance_id === end.instance_id);
    const pin = part ? this.pinMap()[part.symbol]?.find((p) => p.number === end.port) : undefined;
    // Generic names ("Pin_1") and none ("~") add nothing to the number.
    const named = pin && pin.name && pin.name !== '~' && pin.name !== pin.number && !/^pin_?\d+$/i.test(pin.name) ? ` ${pin.name}` : '';
    return `${end.instance_id} · pin ${end.port}${named}`;
  }

  protected addPart(part: PickedPart): void {
    this.picking.set(false);
    this.edit((b) => addLibraryPart(b, part));
  }

  protected badgeOf(f: BoardFinding): string {
    return SEVERITY_BADGE[f.severity];
  }

  protected labelOf(f: BoardFinding): string {
    return SEVERITY_LABEL[f.severity];
  }

  protected setOutline(field: 'width_mm' | 'height_mm' | 'copper_layers', value: number): void {
    if (!Number.isFinite(value) || value <= 0) return;
    this.edit((b) => ({ ...b, outline: { ...OUTLINE, ...b.outline, [field]: value } as CustomBoard['outline'] }));
  }

  protected setHoles(value: string): void {
    this.edit((b) => ({ ...b, outline: { ...OUTLINE, ...b.outline, mounting_hole_mm: value === '' ? null : Number(value) } as CustomBoard['outline'] }));
  }

  protected add(select: HTMLSelectElement): void {
    const def = this.defs()[select.value];
    select.value = '';
    if (def) this.edit((b) => addBlock(b, def));
  }

  protected addConnector(select: HTMLSelectElement): void {
    const kind = CONNECTORS.find((c) => c.id === select.value);
    select.value = '';
    if (kind) this.edit((b) => addConnector(b, kind));
  }

  protected remove(id: string): void {
    this.edit((b) => removeInstance(b, id));
  }

  protected setLabel(id: string, value: string): void {
    const label = value.trim().slice(0, 60) || null;
    this.edit((b) => ({ ...b, blocks: (b.blocks ?? []).map((x) => (x.instance_id === id ? { ...x, label } : x)) }));
  }

  protected setPartValue(id: string, value: string): void {
    const text = value.trim();
    if (!text) return;
    this.edit((b) => ({ ...b, parts: (b.parts ?? []).map((p) => (p.instance_id === id ? { ...p, value: text } : p)) }));
  }

  protected setOption(id: string, p: ParameterDef, index: number): void {
    const option = p.options?.[index];
    if (option) this.edit((b) => setParameter(b, id, p.name, option.value));
  }

  protected setNumber(id: string, p: ParameterDef, value: number): void {
    if (!Number.isFinite(value)) return;
    if ((p.minimum != null && value < p.minimum) || (p.maximum != null && value > p.maximum)) {
      this.message.set({ text: `${p.label} must be between ${p.minimum} and ${p.maximum}.`, error: true });
      return;
    }
    this.edit((b) => setParameter(b, id, p.name, value));
  }

  protected plug(net: string, select: HTMLSelectElement): void {
    const end = this.endFrom(select.value);
    select.value = '';
    if (end) this.edit((b) => connect(b, net, end));
  }

  protected unplug(end: End): void {
    this.edit((b) => disconnect(b, end));
  }

  protected rename(from: string, input: HTMLInputElement): void {
    const to = input.value.trim();
    const board = this.board();
    if (!board || to === from) return;
    const renamed = renameNet(board, from, to);
    if (renamed === board) {
      input.value = from;
      this.message.set({ text: 'Use up to 40 letters, digits and + - _ . / ~ for the net name, different from the others.', error: true });
      return;
    }
    this.edit(() => renamed);
  }

  protected createNet(name: string, a: string, b: string, input: HTMLInputElement): void {
    const board = this.board();
    if (!board) return;
    const first = this.endFrom(a);
    const second = this.endFrom(b);
    const problem = newNetProblem(board, name.trim(), first, second);
    if (problem || !first || !second) {
      this.message.set({ text: problem ?? 'Choose two different ends to connect.', error: true });
      return;
    }
    this.edit((current) => addNet(current, name.trim(), first, second));
    input.value = '';
  }

  private fileName(suffix: string): string {
    const name = (this.store.name() || 'board').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'board';
    return `${name}-${suffix}.zip`;
  }

  protected async makeFactoryFiles(): Promise<void> {
    const board = this.board();
    if (!board) return;
    this.fabricating.set(true);
    this.message.set(null);
    try {
      const blob = await firstValueFrom(this.api.fabricate(board));
      saveBlob(this.fileName('fabrication'), blob);
      this.message.set({
        text: 'Routed and checked. The zip has the Gerbers, drill and pick-and-place files for your PCB maker, and the routed KiCad project. Review the placement before ordering.',
        error: false,
      });
    } catch (error) {
      this.message.set({ text: await blobErrorMessage(error), error: true });
    } finally {
      this.fabricating.set(false);
    }
  }

  protected async download(): Promise<void> {
    const board = this.board();
    if (!board) return;
    this.exporting.set(true);
    this.message.set(null);
    try {
      const blob = await firstValueFrom(this.api.kicad(board));
      saveBlob(this.fileName('kicad'), blob);
    } catch (error) {
      this.message.set({ text: await blobErrorMessage(error), error: true });
    } finally {
      this.exporting.set(false);
    }
  }
}

/** A refused download's message: the error body arrives as a Blob. */
async function blobErrorMessage(error: unknown): Promise<string> {
  if (error instanceof HttpErrorResponse && error.error instanceof Blob) {
    try {
      const body = JSON.parse(await error.error.text());
      return body?.error?.message ?? apiErrorMessage(error);
    } catch {
      return apiErrorMessage(error);
    }
  }
  return apiErrorMessage(error);
}
