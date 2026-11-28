import { ChangeDetectionStrategy, Component, computed, effect, HostListener, inject, OnInit, signal, viewChild } from '@angular/core';
import { Quaternion, Vector3 } from 'three';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, ModelComparison, ModelRevision, WorkspaceApi } from '../../../core/api';
import { saveBlob } from '../../../core/files';
import { Icon, IconName } from '../../../shared/icon';
import { AssistantStore } from '../assistant-store';
import { ProjectStore } from '../project-store';
import { buildEnclosure, BuiltEnclosure, Enclosure, Feature, fullConfig } from './enclosure-geometry';
import { exportBodies, ExportCheck, runExportChecks, to3mf, toStl } from './export-service';
import { V3 } from './geometry-analysis';
import { CameraView, ModelSelection, ModelTool, ModelViewport } from './model-viewport';
import { LocalDatePipe, TranslatePipe } from '../../../core/i18n';

type Mode = 'beginner' | 'advanced' | 'ai';
type Config = Required<Enclosure>;
type FaceSelection = Extract<ModelSelection, { type: 'face' }>;

const STYLES = ['minimal', 'rounded', 'compact', 'industrial', 'custom', 'vehicle'] as const;
const COLOURS = [
  { key: 'case', label: 'Case' },
  { key: 'button', label: 'Buttons' },
  { key: 'display_frame', label: 'Display frame' },
  { key: 'accent', label: 'Accents' },
] as const;
const SIZES = [
  { key: 'width_mm', label: 'Width', axis: 'width' },
  { key: 'depth_mm', label: 'Depth', axis: 'depth' },
  { key: 'height_mm', label: 'Height', axis: 'height' },
] as const;
const PARAMETERS = [
  { key: 'wall_mm', label: 'Wall', min: 0.8, max: 10, step: 0.2 },
  { key: 'base_mm', label: 'Base', min: 0.8, max: 20, step: 0.2 },
  { key: 'lid_mm', label: 'Lid', min: 0.8, max: 20, step: 0.2 },
  { key: 'clearance_mm', label: 'Internal clearance', min: 0, max: 30, step: 0.5 },
  { key: 'mount_hole_mm', label: 'Mounting hole', min: 1, max: 10, step: 0.5 },
  { key: 'screw_length_mm', label: 'Screw length', min: 1, max: 60, step: 1 },
  { key: 'front_slope_deg', label: 'Front slope (°)', min: 0, max: 45, step: 1 },
] as const;
const TOOLS: { id: ModelTool; icon: IconName; label: string; tip: string }[] = [
  { id: 'object', icon: 'cursor', label: 'Select object', tip: 'Click the case, the lid or a part you added' },
  { id: 'face', icon: 'face', label: 'Select face', tip: 'Click a flat face to see and change it' },
  { id: 'edge', icon: 'edge', label: 'Select edge', tip: 'Click near an edge to bevel or round it' },
  { id: 'vertex', icon: 'vertex', label: 'Select vertex', tip: 'Click near a corner to read its position' },
  { id: 'move', icon: 'move', label: 'Move', tip: 'Drag the arrows on a selected object' },
  { id: 'rotate', icon: 'restart', label: 'Rotate', tip: 'Drag the rings on a selected object' },
  { id: 'scale', icon: 'scale', label: 'Scale', tip: 'Drag the handles on a selected object' },
  { id: 'extrude', icon: 'extrude', label: 'Extrude', tip: 'Drag a face outward to add material' },
  { id: 'inset', icon: 'inset', label: 'Inset', tip: 'Click a face to add a recessed panel' },
  { id: 'pushpull', icon: 'expand', label: 'Push / Pull', tip: 'Drag a face out to add or in to remove' },
  { id: 'cut', icon: 'cut', label: 'Cut', tip: 'Click a face to cut an opening there' },
  { id: 'measure', icon: 'ruler', label: 'Measure', tip: 'Click two points to measure between them' },
];
const PRIMITIVES = [
  { shape: 'box', label: 'Cube', size: [12, 12, 12] },
  { shape: 'cylinder', label: 'Cylinder', size: [12, 12, 12] },
  { shape: 'rounded_box', label: 'Rounded box', size: [14, 10, 14] },
  { shape: 'prism', label: 'Hexagonal prism', size: [12, 10, 12] },
  { shape: 'standoff', label: 'Support standoff', size: [7, 8, 7] },
  { shape: 'bracket', label: 'Mounting bracket', size: [16, 16, 10] },
] as const;
const OPENINGS = [
  { kind: 'connector', label: 'Connector', size: [12, 8, 8], shape: 'box' },
  { kind: 'display', label: 'Display', size: [30, 20, 8], shape: 'box' },
  { kind: 'button', label: 'Button', size: [7, 7, 8], shape: 'cylinder' },
  { kind: 'vent', label: 'Vent slot', size: [20, 3, 8], shape: 'box' },
] as const;
const AI_EXAMPLES = [
  'Make the enclosure 20% smaller',
  'Give it rounded corners',
  'Make the front face slope backwards',
  'Add ventilation openings on both sides',
  'Move the USB opening to the back',
  'Make the case suitable for 3D printing',
];

const FEATURE_DEFAULTS: Partial<Feature> = {
  body: 'case',
  operation: 'add',
  shape: 'box',
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  size: [10, 10, 10],
  sides: 6,
  color: null,
  material: 'PLA',
  group: null,
  suppressed: false,
  opening_kind: null,
  component: null,
  face: null,
  edge: null,
  distance: 0,
  inset: 0,
};

const round2 = (v: number) => Math.round(v * 100) / 100;

@Component({
  selector: 'app-model-tab',
  imports: [ModelViewport, Icon, TranslatePipe, LocalDatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="layout enter" [class.with-tools]="mode() === 'advanced'">
      @if (mode() === 'advanced') {
        <nav class="tools" role="toolbar" [attr.aria-label]="'Modelling tools' | t" aria-orientation="vertical">
          @for (t of tools; track t.id) {
            <button type="button" class="tool" [class.on]="tool() === t.id" [attr.aria-pressed]="tool() === t.id" [attr.aria-label]="(t.label) | t" [title]="(t.label + ': ' + t.tip) | t" [attr.data-tool]="t.id" (click)="setTool(t.id)"><app-icon [name]="t.icon" [size]="19" /></button>
          }
          <span class="rule"></span>
          <button type="button" class="tool" [attr.aria-label]="'Boolean union' | t" [title]="'Boolean union: join the selected object into the case' | t" data-testid="bool-union" [disabled]="!selectedFeature()" (click)="setBoolean('add')"><app-icon name="union" [size]="19" /></button>
          <button type="button" class="tool" [attr.aria-label]="'Boolean subtraction' | t" [title]="'Boolean subtraction: cut the selected object out of the case' | t" data-testid="bool-subtract" [disabled]="!selectedFeature()" (click)="setBoolean('subtract')"><app-icon name="subtract" [size]="19" /></button>
          <span class="rule"></span>
          <button type="button" class="tool" [attr.aria-label]="'Undo' | t" [title]="'Undo' | t" data-testid="model-undo" [disabled]="!past().length" (click)="undo()"><app-icon name="undo" [size]="19" /></button>
          <button type="button" class="tool" [attr.aria-label]="'Redo' | t" [title]="'Redo' | t" data-testid="model-redo" [disabled]="!future().length" (click)="redo()"><app-icon name="redo" [size]="19" /></button>
        </nav>
      }

      <section class="viewer" #stage>
        <div class="bar">
          <div class="modes" role="radiogroup" [attr.aria-label]="'Editing mode' | t">
            @for (m of modes; track m.id) {
              <button type="button" role="radio" [class.on]="mode() === m.id" [attr.aria-checked]="mode() === m.id" [attr.data-mode-button]="m.id" (click)="mode.set(m.id)">{{ m.label | t }}</button>
            }
          </div>
          @for (v of views; track v.id) {
            <button type="button" class="btn slim" [attr.data-view]="v.id" (click)="viewport()?.setView(v.id)">{{ v.label | t }}</button>
          }
          <label class="check small"><input type="checkbox" data-testid="ortho" [checked]="orthographic()" (change)="orthographic.set($any($event.target).checked)" /> {{ 'Orthographic' | t }}</label>
          <label class="check small"><input type="checkbox" data-testid="exploded" [checked]="exploded()" (change)="exploded.set($any($event.target).checked)" /> {{ 'Lift lid' | t }}</label>
          <label class="check small"><input type="checkbox" data-testid="show-parts" [checked]="showParts()" (change)="showParts.set($any($event.target).checked)" /> {{ 'Parts' | t }}</label>
          <span class="grow"></span>
          <button type="button" class="icon-btn" [attr.aria-label]="'Reset camera' | t" [title]="'Reset camera' | t" data-testid="reset-camera" (click)="viewport()?.setView('iso')"><app-icon name="restart" /></button>
          <button type="button" class="icon-btn" [attr.aria-label]="'Fullscreen' | t" [title]="'Fullscreen' | t" (click)="fullscreen(stage)"><app-icon name="expand" /></button>
        </div>
        @if (previewing()) { <p class="preview banner banner-info small" data-testid="model-preview-banner">{{ 'Previewing the proposed change. Nothing is saved until you apply it.' | t }}</p> }
        <div class="canvas">
          @if (built(); as model) {
            <app-model-viewport [model]="model" [caseColor]="active().colors.case ?? '#eae2b7'" [exploded]="exploded()" [tool]="mode() === 'advanced' ? tool() : 'object'" [selection]="selection()"
              [showHardware]="showParts()" [hardware]="resolved()?.placements ?? []" [orthographic]="orthographic()" [measurePoints]="measure()"
              (picked)="pick($event.selection, $event.additive)" (faceDragged)="extrudeFace($event.face, $event.distance)" (faceClicked)="faceTool($event)" (transformed)="applyTransform($event)" (measured)="addMeasure($event)" />
          } @else {
            <p class="waiting small faint">{{ 'Working out the enclosure…' | t }}</p>
          }
        </div>
        <p class="stats mono small">
          <span data-testid="enclosure-size">{{ sizeText() | t }}</span>
          <span data-testid="mesh-stats">{{ stats() | t }}</span>
        </p>
      </section>

      <aside class="side">
        @switch (mode()) {
          @case ('beginner') {
            <section>
              <h2>{{ 'Size' | t }} <small class="faint">{{ 'mm' | t }}</small></h2>
              <div class="grid">
                @for (s of sizes; track s.key) {
                  <label class="field"><span>{{ s.label | t }}</span>
                    <input type="number" min="10" max="1000" step="1" [attr.data-size]="s.key" [disabled]="!owner()" [placeholder]="((built()?.size?.[s.axis] ?? 0).toFixed(1) + ' (auto)') | t" [value]="config()[s.key] ?? ''" (change)="setSize(s.key, $any($event.target).value)" />
                  </label>
                }
                <label class="field"><span>{{ 'Corner radius' | t }}</span>
                  <input type="number" min="0.05" max="100" step="0.5" data-size="corner_radius_mm" [disabled]="!owner()" [placeholder]="((resolved()?.corner_radius ?? 0) + ' (style)') | t" [value]="config().corner_radius_mm ?? ''" (change)="setCorner($any($event.target).value)" />
                </label>
              </div>
              <label class="check small top"><input type="checkbox" data-testid="ventilation" [disabled]="!owner()" [checked]="config().ventilation" (change)="patch({ ventilation: $any($event.target).checked })" /> {{ 'Side ventilation slots' | t }}</label>
            </section>
            <hr class="squiggle" />
            <section>
              <h2>{{ 'Colours' | t }}</h2>
              <div class="grid">
                @for (c of colours; track c.key) {
                  <label class="field"><span>{{ c.label | t }}</span><input type="color" [attr.data-colour]="c.key" [disabled]="!owner()" [value]="config().colors[c.key]" (input)="setColour(c.key, $any($event.target).value)" /></label>
                }
              </div>
            </section>
            <hr class="squiggle" />
            <section>
              <h2>{{ 'Part openings' | t }}</h2>
              <ul class="plain small" data-testid="part-openings">
                @for (p of openingParts(); track p.key) {
                  <li><label class="check"><input type="checkbox" [attr.data-opening]="p.key" [disabled]="!owner()" [checked]="p.opening" (change)="setOpening(p.key, $any($event.target).checked)" /> {{ p.name | t }}</label></li>
                } @empty { <li class="faint">{{ 'No parts need an opening.' | t }}</li> }
              </ul>
              <div class="chips top">
                @for (o of openings; track o.kind) {
                  <button type="button" class="chip" [attr.data-add-opening]="o.kind" [disabled]="!owner()" (click)="addOpening(o)">+ {{ o.label | t }}</button>
                }
              </div>
            </section>
            <hr class="squiggle" />
            <section>
              <h2>{{ 'Style' | t }}</h2>
              <div class="chips" role="radiogroup" [attr.aria-label]="'Enclosure style' | t">
                @for (s of styles; track s) {
                  <button type="button" role="radio" class="chip cap" [class.on]="config().style === s" [attr.aria-checked]="config().style === s" [disabled]="!owner()" (click)="patch({ style: s })">{{ s | t }}</button>
                }
              </div>
              @if (config().style === 'vehicle') {
                <h2 class="sub">{{ 'Wheels' | t }}</h2>
                <div class="chips" role="radiogroup" [attr.aria-label]="'Wheels' | t" data-testid="vehicle-wheels">
                  @for (w of [3, 4]; track w) {
                    <button type="button" role="radio" class="chip" [class.on]="(config().wheels ?? 4) === w" [attr.aria-checked]="(config().wheels ?? 4) === w" [disabled]="!owner()" (click)="patch({ wheels: w })">
                      {{ (w === 3 ? '3 (two driven, one caster)' : '4 (four-wheel drive)') | t }}
                    </button>
                  }
                </div>
              }
            </section>
          }
          @case ('advanced') {
            <section data-testid="properties">
              <h2>{{ 'Properties' | t }}</h2>
              @if (selectedFeature(); as f) {
                <label class="field"><span>{{ 'Name' | t }}</span><input data-testid="feature-name" maxlength="120" [value]="f.name" (change)="updateFeature(f.id, { name: $any($event.target).value })" /></label>
                @if (f.kind === 'primitive' || f.kind === 'opening') {
                  <span class="label top">{{ 'Position X / Y / Z' | t }}</span>
                  <div class="row3">@for (i of [0,1,2]; track i) { <input type="number" step="0.5" [attr.data-pos]="i" [attr.aria-label]="('Position ' | t) + ('XYZ' | t)[i]" [value]="f.position?.[i] ?? 0" (change)="setVector(f, 'position', i, $any($event.target).valueAsNumber)" /> }</div>
                  <span class="label">{{ 'Rotation X / Y / Z' | t }}</span>
                  <div class="row3">@for (i of [0,1,2]; track i) { <input type="number" step="5" [attr.aria-label]="('Rotation ' | t) + ('XYZ' | t)[i]" [value]="f.rotation?.[i] ?? 0" (change)="setVector(f, 'rotation', i, $any($event.target).valueAsNumber)" /> }</div>
                  <span class="label">{{ 'Width / Height / Depth' | t }}</span>
                  <div class="row3">@for (i of [0,1,2]; track i) { <input type="number" min="0.1" step="0.5" [attr.data-feature-size]="i" [attr.aria-label]="('Size ' | t) + i" [value]="f.size?.[i] ?? 10" (change)="setVector(f, 'size', i, $any($event.target).valueAsNumber)" /> }</div>
                  <div class="grid top">
                    <label class="field"><span>{{ 'Material' | t }}</span><input maxlength="40" [value]="f.material ?? 'PLA'" (change)="updateFeature(f.id, { material: $any($event.target).value })" /></label>
                    <label class="field"><span>{{ 'Colour' | t }}</span><input type="color" [value]="f.color ?? '#fcbf49'" (input)="updateFeature(f.id, { color: $any($event.target).value })" /></label>
                  </div>
                  @if (f.kind === 'primitive') {
                    <label class="field top"><span>{{ 'Joins' | t }}</span>
                      <select data-testid="feature-body" [value]="f.body ?? 'case'" (change)="updateFeature(f.id, { body: $any($event.target).value })">
                        <option value="case" [selected]="f.body === 'case'">{{ 'Case' | t }}</option><option value="lid" [selected]="f.body === 'lid'">{{ 'Lid' | t }}</option><option value="free" [selected]="f.body === 'free'">{{ 'Separate object' | t }}</option>
                      </select>
                    </label>
                  }
                  @if (f.kind === 'opening') {
                    <label class="field top"><span>{{ 'Opening for' | t }}</span>
                      <select data-testid="opening-kind" [value]="f.opening_kind ?? 'generic'" (change)="updateFeature(f.id, { opening_kind: $any($event.target).value })">
                        @for (k of openingKinds; track k) { <option [value]="k" [selected]="(f.opening_kind ?? 'generic') === k">{{ k | t }}</option> }
                      </select>
                    </label>
                  }
                  <div class="row top">
                    <button type="button" class="btn slim" data-testid="duplicate-feature" (click)="duplicate(f)">{{ 'Duplicate' | t }}</button>
                    <button type="button" class="btn slim" (click)="align(f, 0)">{{ 'Centre X' | t }}</button>
                    <button type="button" class="btn slim" (click)="align(f, 2)">{{ 'Centre Z' | t }}</button>
                  </div>
                } @else {
                  <p class="small muted">{{ f.kind | t }} {{ 'step' | t }}{{ f.distance ? ' · ' + f.distance + ' mm' : '' | t }}</p>
                  <label class="field"><span>{{ 'Distance' | t }}</span><input type="number" step="0.5" [value]="f.distance ?? 0" (change)="updateFeature(f.id, { distance: $any($event.target).valueAsNumber })" /></label>
                }
                <button type="button" class="btn slim danger top" data-testid="delete-feature" (click)="removeFeature(f.id)">{{ 'Remove' | t }}</button>
              } @else if (faceSelection(); as face) {
                <dl data-testid="face-properties"><dt>{{ 'Area' | t }}</dt><dd class="mono">{{ face.area.toFixed(1) | t }} {{ 'mm²' | t }}</dd><dt>{{ 'Size' | t }}</dt><dd class="mono">{{ spanText(face.span) | t }}</dd><dt>{{ 'On' | t }}</dt><dd>{{ face.body | t }}</dd></dl>
                <label class="field top"><span>{{ 'Extrusion distance (negative cuts in)' | t }}</span><input type="number" step="0.5" data-testid="extrude-distance" [value]="faceDistance()" (input)="faceDistance.set($any($event.target).valueAsNumber)" /></label>
                <div class="row top"><button type="button" class="btn slim" data-testid="apply-extrude" (click)="extrudeFace(face, faceDistance())">{{ 'Apply' | t }}</button></div>
              } @else if (edgeSelection(); as edge) {
                <dl data-testid="edge-properties"><dt>{{ 'Length' | t }}</dt><dd class="mono">{{ edge.length.toFixed(2) | t }} {{ 'mm' | t }}</dd></dl>
                <label class="field top"><span>{{ 'Size' | t }}</span><input type="number" min="0.2" step="0.5" data-testid="edge-size" [value]="edgeSize()" (input)="edgeSize.set($any($event.target).valueAsNumber)" /></label>
                <div class="row top">
                  <button type="button" class="btn slim" data-testid="apply-bevel" (click)="applyEdge('chamfer')">{{ 'Bevel' | t }}</button>
                  <button type="button" class="btn slim" data-testid="apply-round" (click)="applyEdge('fillet')">{{ 'Round' | t }}</button>
                </div>
              } @else if (vertexPoint(); as point) {
                <dl data-testid="vertex-properties"><dt>{{ 'Position' | t }}</dt><dd class="mono">{{ point[0].toFixed(2) | t }}, {{ point[1].toFixed(2) | t }}, {{ point[2].toFixed(2) | t }}</dd></dl>
                <p class="small faint">{{ 'Corners follow the faces around them. Change a face or an edge to move this one.' | t }}</p>
              } @else if (measureText(); as text) {
                <p class="mono" data-testid="measure-result">{{ text | t }}</p>
              } @else {
                <p class="small faint">{{ 'Pick a tool on the left, then click the model.' | t }}</p>
              }
            </section>
            <hr class="squiggle" />
            <section>
              <h2>{{ 'Add' | t }}</h2>
              <div class="chips">
                @for (p of primitives; track p.shape) {
                  <button type="button" class="chip" [attr.data-add]="p.shape" [disabled]="!owner()" (click)="addPrimitive(p)">{{ p.label | t }}</button>
                }
              </div>
            </section>
            <hr class="squiggle" />
            <section>
              <h2>{{ 'Parameters' | t }}</h2>
              <div class="grid">
                @for (s of sizes; track s.key) {
                  <label class="field"><span>{{ s.label | t }}</span><input type="number" min="10" max="1000" step="1" [attr.data-size]="s.key" [disabled]="!owner()" [placeholder]="((built()?.size?.[s.axis] ?? 0).toFixed(1)) | t" [value]="config()[s.key] ?? ''" (change)="setSize(s.key, $any($event.target).value)" /></label>
                }
                <label class="field"><span>{{ 'Corner radius' | t }}</span><input type="number" min="0.05" step="0.5" data-size="corner_radius_mm" [disabled]="!owner()" [placeholder]="('' + (resolved()?.corner_radius ?? 0)) | t" [value]="config().corner_radius_mm ?? ''" (change)="setCorner($any($event.target).value)" /></label>
                @for (p of parameters; track p.key) {
                  <label class="field"><span>{{ p.label | t }}</span><input type="number" [min]="p.min" [max]="p.max" [step]="p.step" [attr.data-size]="p.key" [disabled]="!owner()" [value]="config()[p.key]" (change)="setNumber(p.key, $any($event.target).valueAsNumber, p.min, p.max)" /></label>
                }
              </div>
              <label class="check small top"><input type="checkbox" [disabled]="!owner()" [checked]="config().mount_holes" (change)="patch({ mount_holes: $any($event.target).checked })" /> {{ 'Corner mounting holes' | t }}</label>
            </section>
            <hr class="squiggle" />
            <section>
              <h2>{{ 'Design steps' | t }} <small class="faint">{{ features().length | t }}</small></h2>
              <ul class="plain small" data-testid="feature-list">
                @for (f of features(); track f.id) {
                  <li [class.sel]="isSelected(f.id)" [attr.data-feature]="f.id">
                    <button type="button" class="linkish" (click)="pick({ type: 'feature', id: f.id }, $any($event).shiftKey)">{{ f.name | t }}</button>
                    <label class="mini" [title]="'Turn this step off' | t"><input type="checkbox" [attr.aria-label]="('Use ' | t) + f.name" [checked]="!f.suppressed" (change)="updateFeature(f.id, { suppressed: !$any($event.target).checked })" /></label>
                  </li>
                } @empty { <li class="faint">{{ 'None yet. Everything here stays editable.' | t }}</li> }
              </ul>
              @if (multi().length > 1) { <button type="button" class="btn slim top" data-testid="group" (click)="groupSelected()">{{ 'Group' | t }} {{ multi().length | t }}</button> }
              @if (selectedFeature()?.group) { <button type="button" class="btn slim top" data-testid="ungroup" (click)="ungroup()">{{ 'Ungroup' | t }}</button> }
            </section>
          }
          @case ('ai') {
            <section>
              <h2>{{ 'Describe a change' | t }}</h2>
              <textarea rows="4" data-testid="model-request" maxlength="2000" [attr.aria-label]="'Describe the enclosure change' | t" [placeholder]="'Make the front face slope backwards…' | t" [value]="request()" (input)="request.set($any($event.target).value)"></textarea>
              <div class="chips top">
                @for (e of aiExamples; track e) { <button type="button" class="chip" (click)="request.set(e)">{{ e | t }}</button> }
              </div>
              <button type="button" class="btn btn-primary top" data-testid="generate-model" [disabled]="!assistant.canAsk() || request().trim().length < 2" (click)="generate()">{{ 'Generate 3D Model' | t }}</button>
              @if (!assistant.status()?.available) { <p class="small faint top">{{ 'Needs a configured AI key. Beginner and Advanced modes work without it.' | t }}</p> }
              @if (assistant.busy()) { <p class="hand think">{{ 'working on it…' | t }}</p> }
              @if (assistant.error(); as e) { <p class="banner banner-error small top" role="alert">{{ e | t }}</p> }
            </section>
            @if (pending(); as p) {
              <hr class="squiggle" />
              <section data-testid="model-proposal">
                <h2>{{ 'Proposed change' | t }}</h2>
                <p class="small">{{ p.reply | t }}</p>
                <ul class="plain small top">@for (line of p.changes.model; track line) { <li>{{ line | t }}</li> }</ul>
                <div class="row top">
                  <button type="button" class="btn btn-primary slim" data-testid="apply-proposal" [disabled]="assistant.busy()" (click)="assistant.apply(p, true)">{{ 'Accept' | t }}</button>
                  <button type="button" class="btn slim" data-testid="reject-proposal" [disabled]="assistant.busy()" (click)="assistant.reject(p)">{{ 'Reject' | t }}</button>
                </div>
              </section>
            }
          }
        }
        <hr class="squiggle" />
        <section data-testid="enclosure-checks">
          <h2>{{ 'Hardware fit' | t }} <span [class]="statusBadge()" data-testid="model-status">{{ statusText() | t }}</span></h2>
          <ul class="checks small" data-testid="enclosure-warnings" tabindex="0">
            <li class="sev-unknown">{{ 'A starting point, generated in your browser. It isn\\'t checked for printing until you export.' | t }}</li>
            @for (c of checks(); track $index) { <li [class]="'sev-' + c.severity">{{ c.message | t }}</li> }
            @for (f of built()?.failed ?? []; track f.id) { <li class="sev-error">{{ f.reason | t }}</li> }
          </ul>
        </section>
        <hr class="squiggle" />
        <section>
          <h2>{{ 'History' | t }}</h2>
          <div class="row">
            <button type="button" class="btn slim" data-testid="save-model" [disabled]="!owner()" (click)="saveModel()">{{ 'Save model' | t }}</button>
            <button type="button" class="btn slim" (click)="loadRevisions()">{{ 'Refresh' | t }}</button>
          </div>
          <ul class="plain small top" data-testid="model-revisions">
            @for (r of revisions(); track r.revision) {
              <li [attr.data-revision]="r.revision">
                <span><span class="mono">{{ r.revision | t }}</span> · {{ r.note ?? ('Edited' | t) }} <span class="faint">{{ r.created_at | localDate: 'MMM d, HH:mm' }}</span></span>
                <span class="links">
                  <button type="button" class="linkish" [attr.data-compare]="r.revision" (click)="compare(r.revision)">{{ 'Compare' | t }}</button>
                  @if (owner()) { <button type="button" class="linkish" [attr.data-restore]="r.revision" (click)="restore(r.revision)">{{ 'Restore' | t }}</button> }
                </span>
              </li>
            }
          </ul>
          @if (comparison(); as c) {
            <div class="banner banner-info small top" data-testid="model-comparison">
              <strong>{{ 'Revision' | t }} {{ c.from_revision | t }} {{ '→ current' | t }}</strong>
              <ul class="plain">@for (line of c.changes; track line) { <li>{{ line | t }}</li> } @empty { <li>{{ 'No model differences.' | t }}</li> }</ul>
            </div>
          }
          @if (historyError(); as e) { <p class="banner banner-error small top" role="alert">{{ e | t }}</p> }
        </section>
      </aside>

      <footer class="files">
        <h2>{{ 'Export' | t }}</h2>
        <button type="button" class="btn slim" data-testid="download-case" [disabled]="!built()" (click)="exportFile('case')"><app-icon name="download" [size]="14" /> {{ 'Case STL' | t }}</button>
        <button type="button" class="btn slim" data-testid="download-lid" [disabled]="!built()" (click)="exportFile('lid')"><app-icon name="download" [size]="14" /> {{ 'Lid STL' | t }}</button>
        <button type="button" class="btn slim" data-testid="download-3mf" [disabled]="!built()" (click)="exportFile('3mf')"><app-icon name="download" [size]="14" /> {{ 'All parts 3MF' | t }}</button>
        <span class="small faint">{{ store.capabilities()?.enclosure_cad?.reason | t }}</span>
        @if (exportReport(); as report) {
          <ul class="checks small report" data-testid="export-report" tabindex="0">
            @for (c of report; track $index) { <li [class]="'sev-' + (c.level === 'ok' ? 'ok' : c.level)">{{ c.message | t }}</li> }
          </ul>
          @if (blocked()) { <button type="button" class="btn slim danger" data-testid="export-anyway" (click)="exportAnyway()">{{ 'Export anyway' | t }}</button> }
        }
      </footer>
    </div>
  `,
  styles: `
    :host { display: block; height: 100%; }
    .layout { display: grid; grid-template: minmax(0, 1fr) auto / minmax(0, 1fr) 320px; height: 100%; min-height: 560px; }
    .layout.with-tools { grid-template-columns: 48px minmax(0, 1fr) 320px; }
    .tools { grid-row: 1 / 3; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 6px 4px; overflow-y: auto; background: var(--bg-2); border-right: 1.5px solid var(--border); }
    .tool { display: grid; flex: none; width: 36px; height: 34px; place-items: center; border: 1.5px solid transparent; border-radius: var(--radius); background: none; color: var(--text-2); cursor: pointer; transition: background-color var(--fast) var(--ease); }
    .tool:hover:not(:disabled) { background: var(--surface); color: var(--text); }
    .tool.on { border-color: var(--tangerine); color: var(--tangerine); }
    .tool:disabled { cursor: not-allowed; opacity: 0.4; }
    .rule { flex: none; width: 24px; height: 1.5px; margin: 4px 0; background: var(--border); }
    .viewer { position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--bg); }
    .viewer:fullscreen { background: var(--bg); }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; padding: 6px 10px; }
    .modes { display: inline-flex; margin-right: 6px; overflow: hidden; border: 1.5px solid var(--border-strong); border-radius: var(--radius); }
    .modes button { padding: 4px 11px; border: 0; background: none; color: var(--text-2); font: 12.5px var(--sans); cursor: pointer; }
    .modes .on { background: var(--tangerine); color: var(--ink); font-weight: 650; }
    .slim { min-height: 27px; padding: 0 9px; font-size: 12px; }
    .danger:hover { border-color: var(--flag-red); }
    .grow { flex: 1; }
    .check { display: flex; align-items: center; gap: 5px; color: var(--text-2); }
    .canvas { flex: 1; min-height: 0; }
    .waiting { padding: 20px; }
    .preview { margin: 0 10px 6px; }
    .stats { position: absolute; left: 14px; bottom: 8px; display: flex; gap: 16px; color: var(--sunflower); pointer-events: none; }
    .side { display: flex; flex-direction: column; gap: 9px; min-height: 0; padding: 10px 13px; overflow-y: auto; background: var(--bg-2); border-left: 1.5px solid var(--border); }
    h2 { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px 9px; }
    .grid input, .row3 input { min-height: 30px; padding: 3px 7px; font: 12px var(--mono); }
    input[type=color] { height: 30px; }
    .row3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; margin-bottom: 5px; }
    .row { display: flex; flex-wrap: wrap; gap: 6px; }
    .top { margin-top: 8px; }
    .label { display: block; margin-bottom: 3px; }
    .chips { display: flex; flex-wrap: wrap; gap: 5px; }
    .chip { min-height: 26px; padding: 0 9px; border: 1.5px solid var(--border-strong); border-radius: var(--radius-pill); background: none; color: var(--text-2); font: 12px var(--sans); cursor: pointer; }
    .chip:hover:not(:disabled) { border-color: var(--sunflower); color: var(--text); }
    .chip.on { border-color: var(--ink); background: var(--tangerine); color: var(--ink); font-weight: 650; }
    .cap { text-transform: capitalize; }
    h2.sub { margin-top: 12px; }
    .plain { display: flex; flex-direction: column; gap: 3px; margin: 0; padding: 0; list-style: none; }
    .plain li { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .plain li.sel .linkish { color: var(--tangerine); }
    .linkish { border: 0; background: none; color: var(--gold); font: inherit; text-align: left; cursor: pointer; padding: 0; }
    .links { display: flex; flex: none; gap: 7px; }
    dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 12px; margin: 0; font-size: 12.5px; }
    dt { color: var(--text-3); }
    dd { margin: 0; }
    .think { color: var(--sunflower); font-size: 17px; margin-top: 6px; }
    .checks { display: flex; flex-direction: column; gap: 3px; max-height: 170px; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
    .checks li { padding-left: 8px; border-left: 3px solid var(--border-strong); color: var(--text-2); }
    .checks .sev-error { border-color: var(--flag-red); color: var(--text); }
    .checks .sev-warning { border-color: var(--sunflower); }
    .checks .sev-ok { border-color: var(--success); }
    .files { display: flex; grid-column: 1 / -1; flex-wrap: wrap; align-items: center; gap: 7px; padding: 6px 12px; background: var(--bg-2); border-top: 1.5px solid var(--border); }
    .layout.with-tools .files { grid-column: 2 / -1; }
    .files h2 { margin: 0; }
    .report { width: 100%; max-height: 92px; }
    @media (max-width: 1000px) {
      .layout, .layout.with-tools { grid-template: 60vh auto auto / 44px minmax(0, 1fr); height: auto; }
      .layout:not(.with-tools) { grid-template-columns: minmax(0, 1fr); }
      .side { grid-column: 1 / -1; border-left: 0; }
      .tools { grid-row: 1; }
      .files, .layout.with-tools .files { grid-column: 1 / -1; }
    }
  `,
})
export class ModelTab implements OnInit {
  protected readonly store = inject(ProjectStore);
  protected readonly assistant = inject(AssistantStore);
  private readonly api = inject(WorkspaceApi);
  protected readonly viewport = viewChild(ModelViewport);

  protected readonly tools = TOOLS;
  protected readonly styles = STYLES;
  protected readonly colours = COLOURS;
  protected readonly sizes = SIZES;
  protected readonly parameters = PARAMETERS;
  protected readonly primitives = PRIMITIVES;
  protected readonly openings = OPENINGS;
  protected readonly aiExamples = AI_EXAMPLES;
  protected readonly openingKinds = ['generic', 'connector', 'display', 'button', 'vent'];
  protected readonly modes: { id: Mode; label: string }[] = [
    { id: 'beginner', label: 'Beginner' },
    { id: 'advanced', label: 'Advanced' },
    { id: 'ai', label: 'AI' },
  ];
  protected readonly views: { id: CameraView; label: string }[] = [
    { id: 'iso', label: 'Isometric' },
    { id: 'top', label: 'Top' },
    { id: 'side', label: 'Side' },
    { id: 'front', label: 'Front' },
  ];

  protected readonly owner = this.store.isOwner;
  protected readonly mode = signal<Mode>('beginner');
  protected readonly tool = signal<ModelTool>('object');
  protected readonly selection = signal<ModelSelection>(null);
  protected readonly multi = signal<string[]>([]);
  protected readonly exploded = signal(false);
  protected readonly showParts = signal(false);
  protected readonly orthographic = signal(false);
  protected readonly request = signal('');
  protected readonly measure = signal<V3[]>([]);
  protected readonly faceDistance = signal(5);
  protected readonly edgeSize = signal(2);
  protected readonly past = signal<Enclosure[]>([]);
  protected readonly future = signal<Enclosure[]>([]);
  protected readonly revisions = signal<ModelRevision[]>([]);
  protected readonly comparison = signal<ModelComparison | null>(null);
  protected readonly historyError = signal<string | null>(null);
  protected readonly exportReport = signal<ExportCheck[] | null>(null);
  private pendingExport: 'case' | 'lid' | '3mf' | null = null;

  protected readonly config = computed(() => fullConfig(this.store.spec()?.enclosure));
  protected readonly pending = computed(() => {
    const proposal = this.assistant.pending();
    return proposal?.proposed_enclosure ? proposal : null;
  });
  protected readonly previewing = computed(() => this.mode() === 'ai' && !!this.pending());
  /** What the viewport shows: the saved design, or the proposal while it is being reviewed. */
  protected readonly active = computed<Config>(() => (this.previewing() ? fullConfig(this.pending()!.proposed_enclosure) : this.config()));
  protected readonly resolved = computed(() => (this.previewing() ? (this.pending()!.model_report ?? this.store.validation()?.model) : this.store.validation()?.model) ?? null);
  protected readonly built = computed<BuiltEnclosure | null>(() => {
    const model = this.resolved();
    return model ? buildEnclosure(this.active(), model) : null;
  });
  protected readonly features = computed<Feature[]>(() => this.config().features ?? []);
  protected readonly selectedFeature = computed(() => {
    const s = this.selection();
    return s?.type === 'feature' ? (this.features().find((f) => f.id === s.id) ?? null) : null;
  });
  protected readonly faceSelection = computed(() => {
    const s = this.selection();
    return s?.type === 'face' ? s : null;
  });
  protected readonly edgeSelection = computed(() => {
    const s = this.selection();
    return s?.type === 'edge' ? s.edge : null;
  });
  protected readonly vertexPoint = computed(() => {
    const s = this.selection();
    return s?.type === 'vertex' ? s.point : null;
  });
  protected readonly measureText = computed(() => {
    const points = this.measure();
    if (points.length !== 2) return points.length ? 'Click a second point.' : null;
    const [a, b] = points;
    return `${Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]).toFixed(2)} mm`;
  });
  protected readonly sizeText = computed(() => {
    const s = this.built()?.size;
    return s ? `${s.width.toFixed(1)} × ${s.depth.toFixed(1)} × ${s.height.toFixed(1)} mm` : '';
  });
  protected readonly stats = computed(() => {
    const m = this.built();
    if (!m) return '';
    const count = (g: BuiltEnclosure['tray']) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    return `case ${count(m.tray)} / lid ${count(m.lid)} triangles`;
  });
  protected readonly openingParts = computed(() =>
    (this.resolved()?.placements ?? []).filter((p) => p.mount === 'lid' || (p.connectors?.length ?? 0) > 0),
  );
  protected readonly checks = computed(() => (this.resolved()?.checks ?? []).filter((c) => c.severity !== 'ok'));
  protected readonly statusText = computed(() => {
    const status = this.resolved()?.status;
    return status === 'compatible' ? 'All checks passed' : status === 'issues' ? 'Problems found' : status === 'unconfirmed' ? 'Not confirmed' : 'Checking…';
  });
  protected readonly statusBadge = computed(() => {
    const status = this.resolved()?.status;
    return status === 'compatible' ? 'badge badge-ok' : status === 'issues' ? 'badge badge-error' : 'badge badge-warn';
  });
  protected readonly blocked = computed(() => !!this.pendingExport && (this.exportReport() ?? []).some((c) => c.level === 'error'));

  private ownConfig: Enclosure | null | undefined = undefined;

  constructor() {
    effect(() => {
      const saved = this.store.spec()?.enclosure;
      // A change from outside this tab (an applied proposal, a restore) invalidates local undo.
      if (this.ownConfig !== undefined && saved !== this.ownConfig) {
        this.past.set([]);
        this.future.set([]);
      }
      this.ownConfig = saved;
    });
  }

  ngOnInit(): void {
    this.loadRevisions();
  }

  @HostListener('window:keydown', ['$event'])
  protected keydown(event: KeyboardEvent): void {
    if ((event.target as HTMLElement).matches?.('input, textarea, select')) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) this.redo();
      else this.undo();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      this.redo();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && this.selectedFeature()) {
      this.removeFeature(this.selectedFeature()!.id);
    }
  }

  private commit(next: Enclosure): void {
    this.past.update((items) => [...items.slice(-79), this.config()]);
    this.future.set([]);
    this.write(next);
  }

  private write(next: Enclosure): void {
    this.ownConfig = next;
    this.store.patchSpec((spec) => ({ ...spec, enclosure: next }));
  }

  protected undo(): void {
    const previous = this.past().at(-1);
    if (!previous) return;
    this.future.update((items) => [...items, this.config()]);
    this.past.update((items) => items.slice(0, -1));
    this.selection.set(null);
    this.write(previous);
  }

  protected redo(): void {
    const next = this.future().at(-1);
    if (!next) return;
    this.past.update((items) => [...items, this.config()]);
    this.future.update((items) => items.slice(0, -1));
    this.selection.set(null);
    this.write(next);
  }

  protected patch(change: Partial<Enclosure>): void {
    this.commit({ ...this.config(), ...change });
  }

  protected setTool(tool: ModelTool): void {
    this.tool.set(tool);
    if (tool !== 'measure') this.measure.set([]);
  }

  protected setColour(key: 'case' | 'button' | 'display_frame' | 'accent', value: string): void {
    this.patch({ colors: { ...this.config().colors, [key]: value } });
  }

  protected setSize(key: 'width_mm' | 'height_mm' | 'depth_mm', value: string): void {
    const number = Number(value);
    if (value === '') this.patch({ [key]: null });
    else if (number >= 10 && number <= 1000) this.patch({ [key]: number });
  }

  protected setCorner(value: string): void {
    const number = Number(value);
    if (value === '') this.patch({ corner_radius_mm: null });
    else if (number > 0 && number <= 100) this.patch({ corner_radius_mm: number });
  }

  protected setNumber(key: (typeof PARAMETERS)[number]['key'], value: number, min: number, max: number): void {
    if (Number.isFinite(value) && value >= min && value <= max) this.patch({ [key]: value });
  }

  protected setOpening(key: string, open: boolean): void {
    const overrides = this.config().overrides ?? [];
    const exists = overrides.some((o) => o.key === key);
    this.patch({
      overrides: exists ? overrides.map((o) => (o.key === key ? { ...o, opening: open } : o)) : [...overrides, { key, opening: open }],
    });
  }

  private nextId(prefix: string): string {
    const taken = new Set(this.features().map((f) => f.id));
    let n = 1;
    while (taken.has(`${prefix}${n}`)) n++;
    return `${prefix}${n}`;
  }

  private addFeature(draft: Partial<Feature> & Pick<Feature, 'id' | 'name' | 'kind'>, select = true): void {
    const feature = { ...FEATURE_DEFAULTS, ...draft } as Feature;
    this.patch({ features: [...this.features(), feature] });
    if (select) this.selection.set({ type: 'feature', id: feature.id });
  }

  protected updateFeature(id: string, change: Partial<Feature>): void {
    this.patch({ features: this.features().map((f) => (f.id === id ? { ...f, ...change } : f)) });
  }

  protected removeFeature(id: string): void {
    this.selection.set(null);
    this.multi.set([]);
    this.patch({ features: this.features().filter((f) => f.id !== id) });
  }

  protected setVector(f: Feature, key: 'position' | 'rotation' | 'size', index: number, value: number): void {
    if (!Number.isFinite(value) || (key === 'size' && value <= 0)) return;
    const fallback: V3 = key === 'size' ? [10, 10, 10] : [0, 0, 0];
    const vector = [...((f[key] as V3 | undefined) ?? fallback)] as V3;
    vector[index] = value;
    this.updateFeature(f.id, { [key]: vector });
  }

  protected addPrimitive(p: (typeof PRIMITIVES)[number]): void {
    const size = this.built()?.size;
    const y = (size?.height ?? 30) + p.size[1] / 2 + 6;
    this.addFeature({ id: this.nextId('part'), name: p.label, kind: 'primitive', body: 'free', operation: 'add', shape: p.shape, position: [0, y, 0], rotation: [0, 0, 0], size: [...p.size] as V3 });
    this.setToolForAdvanced();
  }

  private setToolForAdvanced(): void {
    if (this.mode() === 'advanced') this.tool.set('move');
  }

  protected addOpening(o: (typeof OPENINGS)[number]): void {
    const size = this.built()?.size;
    if (!size) return;
    const display = o.kind === 'display';
    const faceFront = !display && o.kind !== 'button';
    this.addFeature({
      id: this.nextId('open'),
      name: `${o.label} opening`,
      kind: 'opening',
      body: faceFront ? 'case' : 'lid',
      operation: 'subtract',
      shape: o.shape,
      opening_kind: o.kind,
      position: faceFront ? [0, size.height * 0.45, size.depth / 2] : [0, size.height - 1, 0],
      rotation: [faceFront && (o.shape as string) === 'cylinder' ? 90 : 0, 0, 0],
      size: faceFront ? [o.size[0], o.size[1], o.size[2]] : [o.size[0], 10, o.size[1]],
    });
  }

  protected duplicate(f: Feature): void {
    const [x, y, z] = (f.position ?? [0, 0, 0]) as V3;
    this.addFeature({ ...f, id: this.nextId('copy'), name: `${f.name} copy`, position: [x + (f.size?.[0] ?? 10) + 4, y, z] });
  }

  protected align(f: Feature, axis: number): void {
    this.setVector(f, 'position', axis, 0);
  }

  protected setBoolean(operation: 'add' | 'subtract'): void {
    const f = this.selectedFeature();
    if (!f) return;
    const size = this.built()?.size;
    const onLid = size && (f.position?.[1] ?? 0) >= size.height - this.config().lid_mm! - 0.5;
    this.updateFeature(f.id, { operation, body: f.body === 'free' ? (onLid ? 'lid' : 'case') : f.body, kind: f.kind });
  }

  protected isSelected(id: string): boolean {
    const s = this.selection();
    return (s?.type === 'feature' && s.id === id) || this.multi().includes(id);
  }

  protected pick(selection: ModelSelection, additive: boolean): void {
    this.selection.set(selection);
    if (selection?.type !== 'feature') {
      this.multi.set([]);
      return;
    }
    this.multi.update((items) => (additive ? [...new Set([...items, selection.id])] : [selection.id]));
  }

  protected groupSelected(): void {
    const group = this.nextId('group');
    const members = new Set(this.multi());
    this.patch({ features: this.features().map((f) => (members.has(f.id) ? { ...f, group } : f)) });
  }

  protected ungroup(): void {
    const group = this.selectedFeature()?.group;
    if (group) this.patch({ features: this.features().map((f) => (f.group === group ? { ...f, group: null } : f)) });
  }

  protected applyTransform(event: { id: string; position: V3; rotation: V3; scale: V3 }): void {
    const f = this.features().find((item) => item.id === event.id);
    if (!f) return;
    const before = (f.position ?? [0, 0, 0]) as V3;
    const delta: V3 = [event.position[0] - before[0], event.position[1] - before[1], event.position[2] - before[2]];
    const size = ((f.size ?? [10, 10, 10]) as V3).map((v, i) => round2(Math.max(0.1, v * event.scale[i]))) as V3;
    this.patch({
      features: this.features().map((item) => {
        if (item.id === f.id) return { ...item, position: event.position, rotation: event.rotation, size };
        if (f.group && item.group === f.group) {
          const p = (item.position ?? [0, 0, 0]) as V3;
          return { ...item, position: [p[0] + delta[0], p[1] + delta[1], p[2] + delta[2]] as V3 };
        }
        return item;
      }),
    });
  }

  protected extrudeFace(face: FaceSelection, distance: number): void {
    if (!Number.isFinite(distance) || distance === 0) return;
    this.addFeature(
      { id: this.nextId('extrude'), name: `${distance > 0 ? 'Extrude' : 'Push in'} ${Math.abs(distance)} mm`, kind: 'extrude', body: face.body, face: { point: face.point, normal: face.normal }, distance },
      false,
    );
    this.selection.set(null);
  }

  protected faceTool(face: FaceSelection): void {
    const tool = this.tool();
    if (tool === 'cut') this.cutAt(face);
    else if (tool === 'inset') {
      this.addFeature({ id: this.nextId('inset'), name: 'Inset panel', kind: 'inset', body: face.body, face: { point: face.point, normal: face.normal }, inset: 3, distance: -1 }, false);
    } else this.selection.set(face);
  }

  private cutAt(face: FaceSelection): void {
    const c = this.config();
    const through = Math.max(c.wall_mm!, c.base_mm!, c.lid_mm!) + 2;
    const n = new Vector3(...face.normal);
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), n);
    const e = this.eulerDegrees(q);
    const point = face.point;
    this.addFeature({
      id: this.nextId('cut'),
      name: 'Opening',
      kind: 'opening',
      body: face.body,
      operation: 'subtract',
      shape: 'box',
      opening_kind: 'generic',
      position: [round2(point[0] - n.x * (through / 2 - 1)), round2(point[1] - n.y * (through / 2 - 1)), round2(point[2] - n.z * (through / 2 - 1))],
      rotation: e,
      size: [10, 6, through],
    });
  }

  private eulerDegrees(q: Quaternion): V3 {
    const sinp = 2 * (q.w * q.y - q.z * q.x);
    const y = Math.abs(sinp) >= 1 ? (Math.sign(sinp) * Math.PI) / 2 : Math.asin(sinp);
    const m2 = 1 - 2 * (q.y * q.y + q.z * q.z);
    const x = Math.atan2(2 * (q.w * q.x - q.y * q.z), 1 - 2 * (q.x * q.x + q.y * q.y));
    const z = Math.atan2(2 * (q.w * q.z - q.x * q.y), m2);
    return [x, y, z].map((v) => Math.round((v * 180) / Math.PI)) as V3;
  }

  protected applyEdge(kind: 'chamfer' | 'fillet'): void {
    const s = this.selection();
    const size = this.edgeSize();
    if (s?.type !== 'edge' || !(size > 0)) return;
    this.addFeature({ id: this.nextId(kind), name: `${kind === 'chamfer' ? 'Bevel' : 'Round'} ${size} mm`, kind, body: s.body, edge: { a: s.edge.a, b: s.edge.b, n1: s.edge.n1, n2: s.edge.n2 }, distance: size }, false);
    this.selection.set(null);
  }

  protected addMeasure(point: V3): void {
    this.selection.set(null);
    this.measure.update((points) => (points.length >= 2 ? [point] : [...points, point]));
  }

  protected spanText(span: V3): string {
    return span.filter((v) => v > 0.01).map((v) => v.toFixed(1)).join(' × ') + ' mm';
  }

  protected generate(): void {
    void this.assistant.ask(this.request().trim(), 'model', false);
    this.request.set('');
  }

  protected fullscreen(element: HTMLElement): void {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void element.requestFullscreen();
  }

  protected exportFile(kind: 'case' | 'lid' | '3mf'): void {
    const model = this.built();
    if (!model) return;
    const report = runExportChecks(model);
    this.exportReport.set(report);
    if (report.some((c) => c.level === 'error')) {
      this.pendingExport = kind;
      return;
    }
    this.pendingExport = null;
    this.download(model, kind);
  }

  protected exportAnyway(): void {
    const model = this.built();
    if (model && this.pendingExport) this.download(model, this.pendingExport);
    this.pendingExport = null;
  }

  private download(model: BuiltEnclosure, kind: 'case' | 'lid' | '3mf'): void {
    const slug = this.store.name().trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'project';
    if (kind === '3mf') saveBlob(`${slug}.3mf`, to3mf(exportBodies(model)));
    else saveBlob(`${slug}-${kind}.stl`, toStl(kind === 'case' ? model.tray : model.lid));
  }

  protected loadRevisions(): void {
    const id = this.store.project()?.id;
    if (!id) return;
    this.api.modelRevisions(id).subscribe({
      next: (items) => this.revisions.set(items),
      error: (e: unknown) => this.historyError.set(apiErrorMessage(e)),
    });
  }

  protected async saveModel(): Promise<void> {
    const id = this.store.project()!.id;
    try {
      await this.store.settled();
      await firstValueFrom(this.api.saveModel(id, ''));
      this.loadRevisions();
    } catch (e) {
      this.historyError.set(apiErrorMessage(e));
    }
  }

  protected compare(revision: number): void {
    const project = this.store.project()!;
    this.api.compareModel(project.id, revision, project.revision).subscribe({
      next: (result) => this.comparison.set(result),
      error: (e: unknown) => this.historyError.set(apiErrorMessage(e)),
    });
  }

  protected async restore(revision: number): Promise<void> {
    try {
      await this.store.settled();
      const project = this.store.project()!;
      const restored = await firstValueFrom(this.api.restoreModel(project.id, revision, project.revision));
      this.store.adopt(restored);
      this.store.saver.reset();
      this.selection.set(null);
      this.loadRevisions();
    } catch (e) {
      this.historyError.set(apiErrorMessage(e));
    }
  }
}
