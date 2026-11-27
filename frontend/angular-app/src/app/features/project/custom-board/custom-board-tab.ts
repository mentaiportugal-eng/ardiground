import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, firstValueFrom, of, Subject, switchMap } from 'rxjs';
import { apiErrorMessage, BlockDef, BoardCheck, BoardFinding, BoardStress, BoardView, CustomBoard, CustomBoardApi, ParameterDef, RoutedView, SchematicView } from '../../../core/api';
import { saveBlob } from '../../../core/files';
import { TranslatePipe } from '../../../core/i18n';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { Icon } from '../../../shared/icon';
import { Spinner } from '../../../shared/loading';
import { ProjectStore } from '../project-store';
import { SafetyVerdict } from '../../../shared/safety-verdict';
import { Board3DView } from './board-3d';
import { BoardCanvas, CopperLayers, Moved, Reshaped } from './board-canvas';
import { PartPicker, PickedPart } from './part-picker';
import { SchematicCanvas, SchematicMoved } from './schematic-canvas';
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
  withMonitoringCode,
} from './custom-board-model';

const SEVERITY_ORDER: Record<string, number> = { error: 0, warning: 1, unknown: 2, pass: 3 };
const SEVERITY_BADGE: Record<string, string> = {
  error: 'badge badge-error', warning: 'badge badge-accent', unknown: 'badge badge-warn', pass: 'badge badge-ok',
};
const SEVERITY_LABEL: Record<string, string> = { error: 'Error', warning: 'Wears out', unknown: 'To confirm', pass: 'OK' };
/** Stresses shown before "Show all". */
const RISKS_SHOWN = 6;
const HOLES = [null, 2.2, 2.7, 3.2, 4.3];
// The server's defaults (BoardOutline in project_spec.py), for fields a stored board leaves out.
const OUTLINE: CustomBoard['outline'] = { shape: 'rectangle', width_mm: 100, height_mm: 80, corner_radius_mm: 1, points: [], mounting_hole_mm: 3.2, copper_layers: 2 };
type Outline = NonNullable<CustomBoard['outline']>;
type ShapeKind = 'rectangle' | 'circle' | 'l-shape' | 'cut-corner' | 'custom';
/** Common board sizes, width x height in mm. */
const SIZES = [
  { label: 'Half Eurocard, 100 × 80', w: 100, h: 80 },
  { label: 'Eurocard, 160 × 100', w: 160, h: 100 },
  { label: '100 × 100', w: 100, h: 100 },
  { label: 'Credit card, 85.6 × 54', w: 85.6, h: 54 },
  { label: 'Arduino UNO size, 68.6 × 53.3', w: 68.6, h: 53.3 },
  { label: 'Raspberry Pi HAT, 65 × 56.5', w: 65, h: 56.5 },
  { label: '50 × 50', w: 50, h: 50 },
];
const half = (v: number) => Math.round(v * 2) / 2;

/** The Circuit tab of a project whose board is designed for it: blocks, connections, checks and the KiCad export. */
@Component({
  selector: 'app-custom-board-tab',
  imports: [Board3DView, BoardCanvas, ConfirmDialog, Icon, PartPicker, RouterLink, SafetyVerdict, SchematicCanvas, Spinner, TranslatePipe],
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
            <a class="btn" data-testid="test-board" [routerLink]="['/projects', store.project()?.id, 'playground']" [attr.title]="'Run the code in the simulator, with the library parts plugged in' | t">
              <app-icon name="play" [size]="15" /> {{ 'Test the board' | t }}</a>
            @if (owner() && isEsp32()) {
              <button class="btn" type="button" data-testid="make-code" [disabled]="coding()" (click)="askForCode()">
                @if (coding()) { <app-spinner [size]="14" /> } @else { <app-icon name="code" [size]="15" /> }
                {{ 'Make monitoring code' | t }}
              </button>
            }
            <button class="btn" type="button" data-testid="kicad-download" [disabled]="!check() || exporting()" (click)="download()"
              [attr.title]="check()?.ok ? null : ('The design has errors: the project downloads as a draft, with the errors listed.' | t)">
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
        @if (message(); as m) { <p class="banner" data-testid="cb-message" [class.banner-error]="m.error" [class.banner-info]="!m.error" role="status">{{ m.text | t: m.params }}</p> }

        <div class="modes" role="tablist" [attr.aria-label]="'Custom board view' | t">
          <button type="button" role="tab" data-testid="mode-board" [class.on]="mode() === 'board'" [attr.aria-selected]="mode() === 'board'" (click)="mode.set('board')">
            <app-icon name="chip" [size]="14" /> {{ 'Board' | t }}</button>
          <button type="button" role="tab" data-testid="mode-3d" [class.on]="mode() === '3d'" [attr.aria-selected]="mode() === '3d'" (click)="mode.set('3d')">
            <app-icon name="cube" [size]="14" /> {{ '3D' | t }}</button>
          <button type="button" role="tab" data-testid="mode-schematic" [class.on]="mode() === 'schematic'" [attr.aria-selected]="mode() === 'schematic'" (click)="mode.set('schematic')">
            <app-icon name="circuit" [size]="14" /> {{ 'Schematic' | t }}</button>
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
              @if (owner()) {
                <div class="shape-bar" data-testid="board-shape">
                  @let o = outlineOf(b);
                  <label class="field"><span>{{ 'Shape' | t }}</span>
                    <select data-testid="shape-kind" (change)="setShape($any($event.target).value)">
                      @for (k of shapeKinds; track k.id) { <option [value]="k.id" [selected]="shapeKind(o) === k.id">{{ k.label | t }}</option> }
                    </select></label>
                  <label class="field"><span>{{ 'Standard size' | t }}</span>
                    <select data-testid="size-preset" (change)="usePreset($any($event.target))">
                      <option value="">{{ 'Choose…' | t }}</option>
                      @for (z of sizes; track z.label) { <option [value]="$index">{{ z.label | t }}</option> }
                    </select></label>
                  <label class="field small-field"><span>{{ (o.shape === 'circle' ? 'Diameter (mm)' : 'Width (mm)') | t }}</span>
                    <input type="number" data-testid="board-width" min="10" max="1000" step="0.5" [value]="o.width_mm" (change)="resize($any($event.target).valueAsNumber, null)" /></label>
                  @if (o.shape !== 'circle') {
                    <label class="field small-field"><span>{{ 'Height (mm)' | t }}</span>
                      <input type="number" data-testid="board-height" min="10" max="1000" step="0.5" [value]="o.height_mm" (change)="resize(null, $any($event.target).valueAsNumber)" /></label>
                  }
                  @if (o.shape === 'rectangle') {
                    <label class="field small-field"><span>{{ 'Corner radius (mm)' | t }}</span>
                      <input type="number" min="0" max="50" step="0.5" [value]="o.corner_radius_mm" (change)="setOutline('corner_radius_mm', $any($event.target).valueAsNumber)" /></label>
                  }
                  <div class="tools shape-tools">
                    <button class="btn" type="button" data-testid="edit-outline" [class.on]="shaping()" (click)="shaping.set(!shaping())">
                      <app-icon name="vertex" [size]="14" /> {{ (shaping() ? 'Done' : 'Edit outline') | t }}</button>
                    <button class="btn" type="button" data-testid="draw-outline" (click)="drawOutline()">
                      <app-icon name="pencil" [size]="14" /> {{ 'Draw outline' | t }}</button>
                    <label class="btn" data-testid="import-dxf">
                      <input class="visually-hidden" type="file" accept=".dxf,application/dxf,image/vnd.dxf" (change)="importDxf($any($event.target))" />
                      <app-icon name="upload" [size]="14" /> {{ 'Import DXF' | t }}</label>
                  </div>
                </div>
                @if (canvas()?.drawing()) {
                  <p class="small banner banner-info">{{ 'Click to place each corner of the new outline. Double-click or press Enter to finish; Esc cancels.' | t }}</p>
                }
              }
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
                  <app-board-canvas [view]="v" [routed]="routedNow()" [layers]="copper()" [shaping]="shaping() && owner()"
                    (moved)="place($event)" (reshaped)="reshaped($event)" />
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
          } @else if (mode() === '3d') {
            <section class="panel" data-testid="cb-3d">
              <div class="panel-title">
                <h3>{{ '3D' | t }}</h3>
                @if (layout(); as v) { <span class="small faint mono">{{ v.width }} × {{ v.height }} mm · {{ '{n} parts' | t: { n: v.parts.length } }}</span> }
              </div>
              <div class="panel-body">
                @if (layout(); as v) {
                  <app-board-3d [view]="v" [routed]="routedNow()" />
                  <p class="small faint legend">{{ 'Drag to turn the board, scroll to zoom, point at a part to see what it is. Part bodies are drawn from their footprints, to show where things go and how tall they stand. They are not 3D models from the makers.' | t }}</p>
                  @if (!routedNow()) {
                    <p class="small faint">{{ 'The lines over the board are the connections still to route: yellow carry supply, blue are signals. Route the board to see real copper tracks.' | t }}</p>
                    <button class="btn btn-primary" type="button" data-testid="route-board-3d" [disabled]="!check()?.ok || routing() || !fabrication()?.available"
                      [attr.title]="fabrication()?.available ? null : (fabrication()?.reason ?? '' | t)" (click)="route()">
                      @if (routing()) { <app-spinner [size]="14" /> {{ 'Routing… about a minute' | t }} } @else { <app-icon name="wire" [size]="14" /> {{ 'Route' | t }} }
                    </button>
                  }
                } @else if (layoutError(); as e) {
                  <p class="small">{{ e | t }}</p>
                } @else {
                  <p class="small muted"><app-spinner [size]="14" /> {{ 'Drawing the board…' | t }}</p>
                }
              </div>
            </section>
          } @else if (mode() === 'schematic') {
            <section class="panel builder" data-testid="cb-schematic">
              <div class="panel-title">
                <h3>{{ 'Schematic' | t }}</h3>
                <div class="tools">
                  <button class="btn" type="button" data-testid="schematic-zoom-out" [attr.aria-label]="'Zoom out' | t" (click)="sheet()?.zoomBy(1 / 1.25)">
                    <app-icon name="minus" [size]="14" /></button>
                  <button class="btn" type="button" data-testid="schematic-fit" (click)="sheet()?.zoom.set(1)">
                    <app-icon name="fit" [size]="14" /> {{ 'Fit' | t }}</button>
                  <button class="btn" type="button" data-testid="schematic-zoom-in" [attr.aria-label]="'Zoom in' | t" (click)="sheet()?.zoomBy(1.25)">
                    <app-icon name="plus" [size]="14" /></button>
                  @if (owner()) {
                    <button class="btn" type="button" data-testid="unpin-symbol" [disabled]="!isSymbolMoved(sheet()?.selected())" (click)="unpinSymbol(sheet()?.selected())">
                      {{ 'Place automatically' | t }}</button>
                    <button class="btn" type="button" data-testid="reset-schematic" [disabled]="!movedSymbols()" (click)="resetSchematic()">
                      {{ 'Reset schematic' | t }}</button>
                  }
                </div>
              </div>
              <div class="panel-body">
                @if (schematic(); as v) {
                  @if (schematicError(); as e) { <p class="small banner banner-error" data-testid="schematic-error">{{ e | t }}</p> }
                  <app-schematic-canvas [view]="v" [movable]="owner()" (moved)="placeSymbol($event)" />
                  <p class="small faint legend">
                    {{ 'Drag symbols to arrange the drawing; arrow keys nudge the selected one. Dots mark where wires join. Connections between blocks are shown as labels with the net’s name: pins with the same label are connected. Change connections in Design.' | t }}
                  </p>
                  <p class="small muted">{{ 'The KiCad schematic in the export follows this arrangement.' | t }}</p>
                } @else if (schematicError(); as e) {
                  <p class="small" data-testid="schematic-error">{{ e | t }}</p>
                } @else {
                  <p class="small muted"><app-spinner [size]="14" /> {{ 'Drawing the schematic…' | t }}</p>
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

            <section class="panel" data-testid="cb-modules">
              <div class="panel-title">
                <h3>{{ 'Library parts' | t }}</h3>
                @if (owner()) {
                  <select class="add" data-testid="add-module" [attr.aria-label]="'Add a part from the library' | t" [disabled]="addingModule() || !hasStandIn()"
                    (change)="addModule($any($event.target))">
                    <option value="">{{ '+ Add from the components library…' | t }}</option>
                    @for (c of libraryParts(); track c.slug) { <option [value]="c.slug">{{ c.name }}</option> }
                  </select>
                }
              </div>
              <div class="panel-body">
                @if (!hasStandIn()) {
                  <p class="small muted">{{ 'Library parts can be plugged into boards with an ATmega328P or an ESP32-DevKitC controller.' | t }}</p>
                } @else {
                  <p class="small muted">{{ 'A part from the library plugs into a pin header on the board. Its supply goes to the 5 V or 3.3 V net, its ground to GND, and each signal to a free controller pin. Press Test the board to run the code with it.' | t }}</p>
                }
                @for (part of modules(); track part.instance_id) {
                  <article class="block" [attr.data-module]="part.instance_id">
                    <div class="block-head">
                      <strong class="name">{{ part.value }}</strong>
                      <span class="badge mono">{{ part.instance_id }}</span>
                      @if (owner()) {
                        <button class="icon-btn" type="button" [attr.aria-label]="'Remove {name}' | t: { name: part.value }" (click)="removeModule(part.instance_id)">
                          <app-icon name="trash" [size]="15" /></button>
                      }
                    </div>
                    <p class="small muted mono">{{ part.module_pins?.join(', ') }}</p>
                  </article>
                } @empty {
                  <p class="small faint">{{ 'No library parts on this board yet.' | t }}</p>
                }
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
            <app-safety-verdict class="safety-slot" [report]="check()?.safety" />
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
                            <td class="mono">{{ amps(r.demand_a) }} A{{ r.unquantified.length ? '+' : '' }}</td>
                            <td class="mono">{{ r.limit_a === null || r.limit_a === undefined ? '?' : r.limit_a + ' A' }}</td></tr>
                        }
                      </tbody>
                    </table>
                    <p class="small faint">{{ 'A + means part of the load isn’t given by the sources, so the rail can’t be confirmed.' | t }}</p>
                  }
                  <h4>{{ 'What fails first' | t }}</h4>
                  <label class="field ambient"><span>{{ 'Hottest air around the board (°C)' | t }}</span>
                    <input type="number" data-testid="ambient" min="-40" max="125" step="1" [value]="c.ambient_max_c" [readOnly]="!owner()"
                      (change)="setAmbient($any($event.target).valueAsNumber)" /></label>
                  <div class="risks" data-testid="cb-risks">
                    @for (s of shownRisks(); track $index) {
                      <div class="risk" [attr.data-status]="s.status" [attr.title]="s.rule + ' · ' + s.source">
                        <div class="risk-head">
                          <span [class]="stressBadge(s)">{{ stressLabel(s) | t }}</span>
                          <span class="risk-part">{{ s.part }}</span>
                          <span class="faint">{{ s.quantity | t }}</span>
                          <span class="mono risk-value">{{ stressValue(s) }}</span>
                        </div>
                        @if (s.load !== null && s.load !== undefined) {
                          <div class="bar" role="img" [attr.aria-label]="('{p} % of the derated limit' | t: { p: percent(s) })">
                            <span [class]="'fill ' + s.status" [style.width.%]="barWidth(s)"></span><i class="mark"></i>
                          </div>
                        }
                        @if (s.status !== 'pass') { <p class="small risk-note">{{ s.message | t }}</p> }
                      </div>
                    } @empty { <p class="small faint">{{ 'No rated parts on the board yet.' | t }}</p> }
                  </div>
                  @if (c.stresses.length > risksShown) {
                    <button class="btn link" type="button" data-testid="all-risks" (click)="allRisks.set(!allRisks())">
                      {{ allRisks() ? ('Show fewer' | t) : ('Show all {n}' | t: { n: c.stresses.length }) }}</button>
                  }
                  <p class="small faint">{{ 'Each part against its datasheet maximum and the derated limit of ECSS-Q-ST-30-11C, the European space derating standard. The line marks the derated limit; parts past it are the ones that wear out first. Hover a part for its sources.' | t }}</p>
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
    <app-confirm-dialog [open]="replacingCode()" title="Replace this project's code?"
      message="The monitoring code replaces the sketch in the Code tab. Undo it with the project's history."
      confirmLabel="Replace" (confirmed)="makeCode()" (cancelled)="replacingCode.set(false)" />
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
    .shape-bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; padding: 10px 16px 0; }
    .shape-bar .field { min-width: 150px; }
    .shape-bar .small-field { min-width: 0; width: 110px; }
    .shape-tools { align-items: flex-end; }
    .shape-tools .btn.on { border-color: var(--tangerine); color: var(--tangerine); }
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
    .ambient { width: 100%; margin-bottom: 8px; }
    .risks { display: flex; flex-direction: column; gap: 8px; }
    .risk { padding: 6px 0; border-bottom: 1px solid var(--border); }
    .risk-head { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; font-size: 13px; }
    .risk-part { font-weight: 600; }
    .risk-value { margin-left: auto; }
    .risk-note { margin: 4px 0 0; }
    .bar { position: relative; height: 6px; margin-top: 5px; border-radius: 3px; background: var(--surface-2, rgba(255, 255, 255, 0.08)); }
    .bar .fill { position: absolute; inset: 0 auto 0 0; border-radius: 3px; background: var(--success); }
    .bar .fill.warning { background: var(--tangerine); }
    .bar .fill.error { background: var(--error); }
    .bar .fill.unknown { background: var(--sunflower); }
    .bar .mark { position: absolute; top: -3px; bottom: -3px; left: 80%; width: 2px; background: var(--text-2); }
    .btn.link { border: 0; background: none; padding: 4px 0; color: var(--tangerine); cursor: pointer; }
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
  /** Parts from the components library plugged into the board. */
  protected readonly modules = computed(() => (this.board()?.parts ?? []).filter((p) => !!p.module));
  protected readonly libraryParts = computed(() =>
    this.store.catalogue().filter((c) => c.buildable && !['board', 'passive', 'power'].includes(c.category)),
  );
  /** Only a controller that stands in for a development board can be tested with library parts. */
  protected readonly hasStandIn = computed(() => this.store.testBoards().length > 0 && this.isStandIn());
  protected readonly addingModule = signal(false);
  protected readonly owner = this.store.isOwner;
  protected readonly check = signal<BoardCheck | null>(null);
  protected readonly checking = signal(false);
  protected readonly checkError = signal<string | null>(null);
  protected readonly exporting = signal(false);
  protected readonly fabricating = signal(false);
  protected readonly fabrication = computed(() => this.store.capabilities()?.fabrication ?? null);
  protected readonly message = signal<{ text: string; error: boolean; params?: Record<string, string> } | null>(null);
  protected readonly mode = signal<'board' | '3d' | 'schematic' | 'design'>('board');
  protected readonly picking = signal(false);
  /** Pins of the parts on the board, by symbol, loaded once each. */
  protected readonly pinMap = signal<PinMap>({});
  private readonly loadingPins = new Set<string>();
  protected readonly layout = signal<BoardView | null>(null);
  protected readonly layoutError = signal<string | null>(null);
  protected readonly canvas = viewChild(BoardCanvas);
  protected readonly schematic = signal<SchematicView | null>(null);
  protected readonly schematicError = signal<string | null>(null);
  protected readonly sheet = viewChild(SchematicCanvas);
  protected readonly movedSymbols = computed(() => Object.keys(this.board()?.schematic ?? {}).length);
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
  protected readonly shaping = signal(false);
  protected readonly sizes = SIZES;
  protected readonly shapeKinds: { id: ShapeKind; label: string }[] = [
    { id: 'rectangle', label: 'Rectangle' },
    { id: 'circle', label: 'Round' },
    { id: 'l-shape', label: 'L-shape' },
    { id: 'cut-corner', label: 'Cut corner' },
    { id: 'custom', label: 'Your own outline' },
  ];

  protected readonly free = computed<End[]>(() => {
    const board = this.board();
    return board ? freeEnds(board, this.defs(), this.pinMap()) : [];
  });
  protected readonly coding = signal(false);
  protected readonly replacingCode = signal(false);
  protected readonly isEsp32 = computed(() => {
    const board = this.board();
    return !!board?.mcu && board.blocks?.some((b) => b.instance_id === board.mcu && b.block === 'mcu-esp32-devkitc');
  });
  protected readonly allRisks = signal(false);
  protected readonly risksShown = RISKS_SHOWN;
  protected readonly shownRisks = computed(() => {
    const all = this.check()?.stresses ?? [];
    return this.allRisks() ? all : all.slice(0, RISKS_SHOWN);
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
  private readonly redrawSchematic$ = new Subject<CustomBoard>();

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
    this.redrawSchematic$
      .pipe(
        debounceTime(150),
        switchMap((board) => this.api.schematic(board).pipe(catchError((error) => of(apiErrorMessage(error))))),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((result) => {
        if (typeof result === 'string') {
          this.schematicError.set(result);
        } else {
          this.schematicError.set(null);
          this.schematic.set(result);
          this.sheet()?.settle();
        }
      });
    // The schematic is drawn only while it is shown, and again when the design changes.
    effect(() => {
      const board = this.board();
      if (board && this.mode() === 'schematic') this.redrawSchematic$.next(board);
    });
    effect(() => {
      const board = this.board();
      if (!board) return;
      this.changed$.next(board);
      this.redraw$.next(board);
      for (const part of board.parts ?? []) this.loadPins(part.symbol);
    });
  }

  private isStandIn(): boolean {
    const mcu = this.store.testBoards()[0]?.slug;
    return mcu === 'mcu-atmega328p' || mcu === 'mcu-esp32-devkitc';
  }

  protected async addModule(select: HTMLSelectElement): Promise<void> {
    const slug = select.value;
    select.value = '';
    const board = this.board();
    if (!slug || !board || this.addingModule()) return;
    this.addingModule.set(true);
    try {
      const made = await firstValueFrom(this.api.addModule(board, slug));
      this.edit(() => made.board);
      const name = this.store.nameOf(slug);
      this.message.set(
        made.notes.length
          ? { text: '{name} is plugged in as {id}, but: {notes}', error: true, params: { name, id: made.instance_id, notes: made.notes.join(' ') } }
          : { text: '{name} is plugged in as {id}. Its pins are in the nets below.', error: false, params: { name, id: made.instance_id } },
      );
    } catch (error) {
      this.message.set({ text: apiErrorMessage(error), error: true });
    } finally {
      this.addingModule.set(false);
    }
  }

  protected async removeModule(instanceId: string): Promise<void> {
    const board = this.board();
    if (!board) return;
    try {
      const without = await firstValueFrom(this.api.removeModule(board, instanceId));
      this.edit(() => without);
    } catch (error) {
      this.message.set({ text: apiErrorMessage(error), error: true });
    }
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

  // ---- Board shape

  protected outlineOf(board: CustomBoard): Outline {
    return { ...OUTLINE, ...board.outline } as Outline;
  }

  protected shapeKind(o: Outline): ShapeKind {
    return o.shape === 'polygon' ? 'custom' : o.shape;
  }

  private setOutlineTo(change: (o: Outline) => Outline): void {
    this.edit((b) => ({ ...b, outline: change(this.outlineOf(b)) }));
  }

  protected setShape(kind: ShapeKind): void {
    this.setOutlineTo((o) => {
      const w = o.width_mm;
      const h = o.shape === 'circle' ? o.width_mm : o.height_mm;
      const base = { ...o, points: [] as [number, number][] };
      if (kind === 'rectangle') return { ...base, shape: 'rectangle', height_mm: h, corner_radius_mm: Math.min(o.corner_radius_mm || 1, Math.min(w, h) / 2 - 0.5) };
      if (kind === 'circle') return { ...base, shape: 'circle', width_mm: Math.max(w, h), height_mm: Math.max(w, h) };
      if (kind === 'l-shape') {
        const points: [number, number][] = [[0, 0], [half(w * 0.6), 0], [half(w * 0.6), half(h * 0.4)], [w, half(h * 0.4)], [w, h], [0, h]];
        return { ...base, shape: 'polygon', width_mm: w, height_mm: h, points };
      }
      if (kind === 'cut-corner') {
        const c = half(Math.min(w, h) * 0.25);
        return { ...base, shape: 'polygon', width_mm: w, height_mm: h, points: [[0, 0], [w - c, 0], [w, c], [w, h], [0, h]] };
      }
      // Your own outline: start from the current shape's corners, ready to move.
      if (o.shape === 'polygon') return o;
      return { ...base, shape: 'polygon', width_mm: w, height_mm: h, points: [[0, 0], [w, 0], [w, h], [0, h]] };
    });
    if (kind === 'custom') this.shaping.set(true);
  }

  /** A new size; a shaped outline is stretched to fit, a round one keeps width = height. */
  protected resize(width: number | null, height: number | null): void {
    if ((width !== null && !(width >= 10)) || (height !== null && !(height >= 10))) return;
    this.setOutlineTo((o) => {
      const w = half(width ?? o.width_mm);
      const h = half(o.shape === 'circle' ? w : (height ?? o.height_mm));
      if (o.shape === 'polygon') {
        const sx = w / o.width_mm, sy = h / o.height_mm;
        const points = (o.points ?? []).map(([x, y]) => [Math.round(x * sx * 100) / 100, Math.round(y * sy * 100) / 100] as [number, number]);
        return { ...o, width_mm: w, height_mm: h, points };
      }
      const radius = o.shape === 'rectangle' ? Math.min(o.corner_radius_mm, Math.min(w, h) / 2 - 0.5) : o.corner_radius_mm;
      return { ...o, width_mm: w, height_mm: h, corner_radius_mm: Math.max(0, radius) };
    });
  }

  protected usePreset(select: HTMLSelectElement): void {
    const size = SIZES[Number(select.value)];
    select.value = '';
    if (size) this.resize(size.w, size.h);
  }

  protected reshaped(change: Reshaped): void {
    if (change.points) {
      const points = change.points;
      this.setOutlineTo((o) => ({ ...o, shape: 'polygon', width_mm: change.width, height_mm: change.height, points }));
    } else {
      this.resize(change.width, change.height);
    }
  }

  protected drawOutline(): void {
    this.shaping.set(true);
    this.canvas()?.startDrawing();
  }

  protected async importDxf(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.message.set(null);
    try {
      const outline = await firstValueFrom(this.api.outlineFromDxf(file));
      this.setOutlineTo((o) => ({ ...outline, copper_layers: o.copper_layers }));
      this.message.set({ text: 'Outline imported from {name}.', params: { name: file.name }, error: false });
    } catch (error) {
      this.message.set({ text: apiErrorMessage(error), error: true });
    }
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

  // ---- Schematic

  protected placeSymbol(moved: SchematicMoved): void {
    this.edit((b) => ({ ...b, schematic: { ...(b.schematic ?? {}), [moved.key]: { x_mm: moved.x, y_mm: moved.y } } }));
  }

  protected isSymbolMoved(key: string | null | undefined): boolean {
    return !!key && !!this.board()?.schematic?.[key];
  }

  protected unpinSymbol(key: string | null | undefined): void {
    if (!key) return;
    this.edit((b) => {
      const schematic = { ...(b.schematic ?? {}) };
      delete schematic[key];
      return { ...b, schematic };
    });
  }

  protected resetSchematic(): void {
    this.edit((b) => ({ ...b, schematic: {} }));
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

  // ---- What fails first

  protected setAmbient(value: number): void {
    if (!Number.isFinite(value)) return;
    this.edit((b) => ({ ...b, ambient_max_c: Math.min(125, Math.max(-40, value)) }));
  }

  protected stressBadge(s: BoardStress): string {
    return SEVERITY_BADGE[s.status];
  }

  protected stressLabel(s: BoardStress): string {
    return SEVERITY_LABEL[s.status];
  }

  /** A current as people write it: 0.674, not 0.6741300000000001. */
  protected amps(value: number): string {
    return `${+value.toPrecision(3)}`;
  }

  protected stressValue(s: BoardStress): string {
    if (s.value === null || s.value === undefined) return '?';
    const value = `${+s.value.toPrecision(3)} ${s.unit}`;
    return s.at_least ? `≥ ${value}` : value;
  }

  protected percent(s: BoardStress): number {
    return Math.round((s.load ?? 0) * 100);
  }

  /** The derated limit sits at 80 % of the bar, so room above it shows too. */
  protected barWidth(s: BoardStress): number {
    return Math.min(100, (s.load ?? 0) * 80);
  }

  protected badgeOf(f: BoardFinding): string {
    return SEVERITY_BADGE[f.severity];
  }

  protected labelOf(f: BoardFinding): string {
    return SEVERITY_LABEL[f.severity];
  }

  protected setOutline(field: 'width_mm' | 'height_mm' | 'copper_layers' | 'corner_radius_mm', value: number): void {
    if (!Number.isFinite(value) || value < 0) return;
    if (field === 'width_mm' || field === 'height_mm') {
      this.resize(field === 'width_mm' ? value : null, field === 'height_mm' ? value : null);
      return;
    }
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

  // ---- Monitoring code

  protected askForCode(): void {
    const files = this.store.spec()?.firmware?.files ?? [];
    if (files.some((f) => f.path !== 'ardiground_pins.h' && f.content.trim())) this.replacingCode.set(true);
    else void this.makeCode();
  }

  protected async makeCode(): Promise<void> {
    this.replacingCode.set(false);
    const board = this.board();
    if (!board) return;
    this.coding.set(true);
    this.message.set(null);
    try {
      const made = await firstValueFrom(this.api.monitoringCode(board));
      this.store.patchSpec((spec) => withMonitoringCode(spec, made));
      this.message.set({
        text: 'Monitoring code is in the Code tab. Fill in your network, MQTT broker and phone numbers in config.h, then build it. {notes}',
        error: false,
        params: { notes: made.notes.join(' ') },
      });
    } catch (error) {
      this.message.set({ text: apiErrorMessage(error), error: true });
    } finally {
      this.coding.set(false);
    }
  }

  protected async download(): Promise<void> {
    const board = this.board();
    if (!board) return;
    this.exporting.set(true);
    this.message.set(null);
    try {
      const draft = !this.check()?.ok;
      const blob = await firstValueFrom(this.api.kicad(board, draft));
      saveBlob(this.fileName(draft ? 'kicad-draft' : 'kicad'), blob);
      if (draft) this.message.set({ text: 'Downloaded as a draft: the checks still find errors, listed in DRAFT-ERRORS.txt. Fix them before you order or build the board.', error: true });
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
