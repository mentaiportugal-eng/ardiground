import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { apiErrorMessage, ProjectsApi } from '../../core/api';
import { AuthService } from '../../core/auth';
import { Icon, IconName } from '../../shared/icon';
import { SafetyVerdict } from '../../shared/safety-verdict';
import { CircuitPreview } from './circuit/circuit-preview';
import { EnclosurePreview } from './model/enclosure-preview';
import { referenceDesignators } from './project-checks';
import { PartValue } from './part-value';
import { PART_LABEL_MAX, ProjectStore } from './project-store';
import { I18n, TranslatePipe } from '../../core/i18n';

const KEYWORDS = /\b(void|int|long|float|double|bool|char|const|unsigned|return|if|else|for|while|include|define|static|uint8_t|uint16_t|uint32_t)\b/g;

type Tone = 'ok' | 'warn' | 'bad' | 'idle';

interface Stage {
  testid: string;
  path: string;
  label: string;
  icon: IconName;
  status: string;
  tone: Tone;
}

@Component({
  selector: 'app-overview-tab',
  imports: [RouterLink, Icon, CircuitPreview, EnclosurePreview, TranslatePipe, PartValue, SafetyVerdict],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.spec(); as spec) {
      <div class="studio enter" data-testid="build-path">
        <!-- Left: the stages of the project and the parts it is built from. -->
        <aside class="side left">
          <section class="card workflow" aria-labelledby="workflow-title">
            <div class="card-head">
              <h2 id="workflow-title">{{ 'Stages' | t }}</h2>
              <span class="faint mono">{{ stages().length }}</span>
            </div>
            <nav class="steps" [attr.aria-label]="'Project stages' | t">
              @for (stage of stages(); track stage.testid) {
                <a class="step" [routerLink]="stage.path" [class.on]="stage.path === '.'" [attr.data-testid]="stage.testid">
                  <span class="number"><app-icon [name]="stage.icon" [size]="15" /></span>
                  <span class="step-copy">
                    <strong>{{ stage.label | t }}</strong>
                    <small><i class="dot" [attr.data-tone]="stage.tone"></i>{{ stage.status | t }}</small>
                  </span>
                </a>
              }
            </nav>
          </section>

          <section class="card hardware" id="hardware">
            <div class="card-head">
              <h2>{{ 'On the breadboard' | t }}</h2>
              <span class="faint mono">{{ store.partCount() | t }}</span>
              <a class="small" href="#hardware" data-testid="workflow-parts">{{ 'Parts list' | t }}</a>
              <a routerLink="/hardware" class="small">{{ 'Library' | t }}</a>
            </div>
            <div class="parts-scroll">
              @if (rows().length) {
                <ul class="parts">
                  @for (row of rows(); track row.part.instance_id) {
                    <li [class.picked]="picked() === row.part.instance_id">
                      <button type="button" class="part" [attr.aria-pressed]="picked() === row.part.instance_id"
                        (click)="pick(row.part.instance_id)">
                        <span class="ref mono">{{ row.ref }}</span>
                        <span class="part-name">{{ store.partTitle(row.part) | t }}</span>
                        @if (row.part.quantity > 1) { <span class="qty mono faint">×{{ row.part.quantity }}</span> }
                      </button>
                    </li>
                  }
                </ul>
              } @else {
                <p class="small faint pad">{{ 'No components added.' | t }}</p>
              }
              @if (store.multiBoard()) {
                <div class="pad"><span class="label">{{ 'More boards' | t }}</span></div>
                <ul class="parts" data-testid="extra-boards">
                  @for (b of store.projectBoards().slice(1); track b.id) {
                    <li><a class="part" [routerLink]="['/hardware', b.slug]"><span class="ref mono">U</span><span class="part-name">{{ b.title }}</span></a></li>
                  }
                </ul>
              }
            </div>
            <div class="pad adders">
              <select [attr.aria-label]="'Development board' | t" data-testid="board-select" [value]="store.boardSlug()" [disabled]="!owner()"
                (change)="store.setBoard($any($event.target).value)">
                <option value="">{{ 'No board selected' | t }}</option>
                @for (board of store.boards(); track board.slug) {
                  <option [value]="board.slug" [selected]="board.slug === store.boardSlug()">{{ board.name | t }}</option>
                }
              </select>
              @if (owner()) {
                <select [attr.aria-label]="'Add a component' | t" data-testid="add-component" [value]="''" (change)="add($any($event.target))">
                  <option value="">{{ 'Add a component…' | t }}</option>
                  @for (item of addable(); track item.slug) { <option [value]="item.slug">{{ item.name | t }}</option> }
                </select>
              }
            </div>
            <div class="foot mono">
              <span>{{ '{n} parts' | t: { n: store.partCount() } }}</span>
              <span>{{ '{n} nets' | t: { n: netCount() } }}</span>
              <span [class.warn]="toCheck() > 0">{{ '{n} to check' | t: { n: toCheck() } }}</span>
            </div>
          </section>
        </aside>

        <!-- Centre: the finished device, which comes apart. -->
        <main class="stage">
          <header class="intro">
            <span class="eyebrow">{{ 'The finished device' | t }}</span>
            <h2 class="goal">{{ goal() }}</h2>
            <div class="chips">
              @if (dimensions(); as size) { <span class="chip mono"><app-icon name="ruler" [size]="12" /> {{ size }}</span> }
              <span class="chip mono"><app-icon name="chip" [size]="12" /> {{ '{n} parts' | t: { n: store.partCount() } }}</span>
              <span class="chip mono"><app-icon name="wire" [size]="12" /> {{ store.connections().length }} {{ 'wires' | t }}</span>
              @if (store.validation()) {
                <span class="chip" [class.chip-ok]="toCheck() === 0" [class.chip-warn]="toCheck() > 0">
                  <app-icon [name]="toCheck() ? 'warn' : 'check'" [size]="12" />
                  {{ (toCheck() ? 'Needs a look' : 'Rules pass') | t }}
                </span>
              }
            </div>
          </header>

          <section class="viewer" data-testid="model-preview">
            <div class="viewer-canvas">
              @defer (on viewport) {
                <app-enclosure-preview [apart]="apart()" />
              } @placeholder {
                <div class="wait"></div>
              }
            </div>
            <label class="apart">
              <span class="small faint">{{ 'closed' | t }}</span>
              <input type="range" min="0" max="1" step="0.01" data-testid="prototype-exploded" [attr.aria-label]="'Lift the lid' | t"
                [value]="apart()" (input)="apart.set($any($event.target).valueAsNumber)" />
              <span class="small faint">{{ 'apart' | t }}</span>
            </label>
            <nav class="dock" [attr.aria-label]="'Open a view' | t">
              <a routerLink="circuit" [title]="'Breadboard' | t" [attr.aria-label]="'Breadboard' | t"><app-icon name="circuit" [size]="17" /></a>
              <a routerLink="code" [title]="'Firmware' | t" [attr.aria-label]="'Firmware' | t"><app-icon name="code" [size]="17" /></a>
              <a routerLink="model" data-testid="workflow-enclosure" [title]="'Design enclosure' | t" [attr.aria-label]="'Design enclosure' | t"><app-icon name="cube" [size]="17" /></a>
              <a routerLink="playground" [title]="'Simulator' | t" [attr.aria-label]="'Simulator' | t"><app-icon name="terminal" [size]="17" /></a>
              <a routerLink="documentation" [title]="'Documentation' | t" [attr.aria-label]="'Documentation' | t"><app-icon name="doc" [size]="17" /></a>
            </nav>
          </section>

          <div class="previews">
            <a class="card preview" routerLink="circuit" data-testid="circuit-preview">
              <div class="card-head"><h2>{{ 'Circuit' | t }}</h2><span class="small faint mono">{{ store.connections().length }} {{ 'wires' | t }}</span></div>
              <app-circuit-preview />
            </a>
            <a class="card preview" routerLink="code" data-testid="code-preview">
              <div class="card-head"><h2>{{ 'Arduino code' | t }}</h2><span class="small faint mono">{{ firstFile()?.path ?? ('none yet' | t) }}</span></div>
              @if (firstFile()) {
                <pre class="code"><code [innerHTML]="highlighted()"></code></pre>
              } @else {
                <p class="none small muted">{{ 'No code yet. Open the Code tab to generate it.' | t }}</p>
              }
            </a>
          </div>
        </main>

        <!-- Right: the part picked, the case and every check. -->
        <aside class="side right">
          <section class="card">
            <div class="card-head"><h2><app-icon name="overview" [size]="14" /> {{ 'Project' | t }}</h2></div>
            <div class="body">
              @if (pickedPart(); as part) {
                <div class="picked-part" data-testid="picked-part">
                  <div class="picked-head">
                    <span class="ref mono">{{ refs().get(part.instance_id) }}</span>
                    <a [routerLink]="['/hardware', part.slug]">{{ store.nameOf(part.slug) | t }}</a>
                    <button type="button" class="icon-btn" [attr.aria-label]="'Clear the picked part' | t" (click)="picked.set(null)"><app-icon name="x" [size]="13" /></button>
                  </div>
                  @if (part.purpose) { <p class="small muted">{{ part.purpose | t }}</p> }
                  @if (owner()) {
                    <div class="picked-edit">
                      <label class="field"><span>{{ 'Quantity' | t }}</span>
                        <input type="number" min="1" max="1000" [attr.aria-label]="('Quantity of ' | t) + store.nameOf(part.slug)"
                          [value]="part.quantity" (change)="store.setQuantity(part.instance_id, $any($event.target).valueAsNumber)" /></label>
                      <app-part-value [instanceId]="part.instance_id" />
                      <label class="field"><span>{{ 'Name' | t }}</span>
                        <input [attr.data-testid]="'part-name-' + part.instance_id" [maxLength]="labelMax"
                          [placeholder]="'Name it (optional)' | t" [attr.aria-label]="('Your name for ' | t) + store.nameOf(part.slug)"
                          [value]="part.label ?? ''" (change)="store.setLabel(part.instance_id, $any($event.target).value)"
                          (keydown.enter)="$any($event.target).blur()" /></label>
                      <button type="button" class="btn btn-danger" [attr.aria-label]="('Remove ' | t) + store.partTitle(part)"
                        (click)="remove1(part.instance_id)"><app-icon name="trash" [size]="14" /> {{ 'Remove' | t }}</button>
                    </div>
                  }
                </div>
              } @else {
                <p class="none-picked small faint">{{ 'No part picked' | t }}</p>
              }
            </div>
          </section>

          <section class="card">
            <div class="card-head"><h2>{{ 'The case' | t }}</h2><a class="small" routerLink="model">{{ 'Design enclosure' | t }}</a></div>
            <dl class="facts">
              <div><dt>{{ 'Size' | t }}</dt><dd class="mono">{{ dimensions() ?? ('not sized yet' | t) }}</dd></div>
              <div><dt>{{ 'Pieces' | t }}</dt><dd>{{ 'tray, lid' | t }}</dd></div>
            </dl>
          </section>

          <section class="card checks" data-testid="project-checks">
            <div class="card-head">
              <h2>{{ 'Checks' | t }}</h2>
              @if (store.validation(); as validation) {
                <span class="badge" [class.badge-ok]="validation.ready">{{ (validation.ready ? 'Ready to build' : 'Not ready yet') | t }}</span>
              }
            </div>
            <div class="pad"><app-safety-verdict [report]="store.validation()?.safety" /></div>
            <div class="verdict" [attr.data-tone]="summaryTone()">
              <span class="ring"><app-icon [name]="toCheck() || !store.validation() ? 'warn' : 'check'" [size]="20" /></span>
              <div>
                <strong>{{ summaryTitle() | t }}</strong>
                <small class="faint mono">{{ '{n} of {total} checks pass' | t: { n: store.checks().passed, total: store.checks().total } }}</small>
              </div>
            </div>
            @for (group of store.checks().groups; track group.title) {
              <div class="group">
                <div class="group-head"><span class="label">{{ group.title | t }}</span><span class="mono faint small">{{ group.items.length }}</span></div>
                <ul class="items">
                  @for (item of group.items; track $index) {
                    <li [attr.data-state]="item.state">
                      <span class="mark" aria-hidden="true">
                        @switch (item.state) {
                          @case ('pass') { <app-icon name="check" [size]="12" /> }
                          @case ('fail') { <app-icon name="x" [size]="12" /> }
                          @case ('warn') { <app-icon name="warn" [size]="12" /> }
                          @default { ? }
                        }
                      </span>
                      <span>{{ item.text | t }}</span>
                    </li>
                  }
                </ul>
              </div>
            }
            @if (spec.documentation?.warnings?.length || spec.documentation?.assumptions?.length) {
              <div class="group" data-testid="project-notes">
                @if (spec.documentation?.warnings?.length) {
                  <span class="label">{{ 'Check before building' | t }}</span>
                  <ul class="notes">@for (warning of spec.documentation?.warnings; track warning) { <li>{{ warning | t }}</li> }</ul>
                }
                @if (spec.documentation?.assumptions?.length) {
                  <span class="label">{{ 'Assumptions' | t }}</span>
                  <ul class="notes">@for (assumption of spec.documentation?.assumptions; track assumption) { <li>{{ assumption | t }}</li> }</ul>
                }
              </div>
            }
            <div class="group other">
              <div class="group-head"><span class="label">{{ 'Simulation' | t }}</span></div>
              <p class="small muted">{{ simulationSummary() | t }}</p>
            </div>
          </section>

          <section class="card">
            <div class="card-head"><h2>{{ 'Details' | t }}</h2></div>
            <div class="body stack">
              <label class="field">
                <span>{{ 'Name' | t }}</span>
                <input data-testid="project-name" maxlength="120" [value]="store.name()" [readOnly]="!owner()"
                  (input)="store.name.set($any($event.target).value); store.touch()" />
                @if (!store.name().trim()) { <small class="invalid">{{ 'A project needs a name before it can be saved.' | t }}</small> }
              </label>
              <label class="field">
                <span>{{ 'Description' | t }}</span>
                <textarea data-testid="project-description" rows="2" maxlength="4000" [value]="store.description()"
                  [readOnly]="!owner()" (input)="store.description.set($any($event.target).value); store.touch()"></textarea>
              </label>
              <label class="field">
                <span>{{ 'Requirements' | t }}</span>
                <textarea data-testid="project-requirements" rows="4" maxlength="4000" [value]="spec.requirements?.summary ?? ''"
                  [readOnly]="!owner()" [placeholder]="'What should this build do? Inputs, outputs, power source, environment…' | t"
                  (input)="store.setSummary($any($event.target).value)"></textarea>
              </label>
              @if (spec.requirements?.functional?.length) {
                <div data-testid="functional">
                  <span class="label">{{ 'What it will do' | t }}</span>
                  <ul class="notes">@for (r of spec.requirements?.functional; track r) { <li>{{ r | t }}</li> }</ul>
                </div>
              }
              <div class="meta">
                <label class="field short">
                  <span>{{ 'Visibility' | t }}</span>
                  <select [value]="store.visibility()" [disabled]="!owner()"
                    (change)="store.visibility.set($any($event.target).value); store.touch()">
                    <option value="private" [selected]="store.visibility() === 'private'">{{ 'Private' | t }}</option>
                    <option value="public" [selected]="store.visibility() === 'public'" [disabled]="!publicAllowed()">{{ (publicAllowed() ? 'Public' : 'Public (turned off by your organization)') | t }}</option>
                  </select>
                </label>
                <div class="field">
                  <span>{{ 'Status' | t }}</span>
                  <span class="badge">{{ store.status() | t }}</span>
                </div>
              </div>
              <div class="actions">
                <button class="btn" type="button" (click)="duplicate()">{{ 'Duplicate' | t }}</button>
                @if (owner()) {
                  <button class="btn" type="button" (click)="store.toggleArchive()">
                    {{ store.status() === 'archived' ? ('Restore' | t) : ('Archive' | t) }}
                  </button>
                  <button class="btn btn-danger" type="button" (click)="remove()">{{ 'Delete' | t }}</button>
                }
              </div>
            </div>
          </section>

          <section class="card">
            <div class="card-head"><h2>{{ 'Files' | t }}</h2></div>
            <ul class="files">
              <li><a routerLink="code"><span>{{ 'the device' | t }}</span><span class="mono faint">{{ firstFile()?.path ?? ('none yet' | t) }}</span></a></li>
              <li><a routerLink="model"><span>{{ 'the case' | t }}</span><span class="mono faint">3D</span></a></li>
              <li><a routerLink="documentation"><span>{{ 'Parts list and build notes' | t }}</span><span class="mono faint">doc</span></a></li>
            </ul>
          </section>
        </aside>
      </div>
    }
  `,
  styles: `
    :host { display: block; height: 100%; }
    .studio {
      display: grid; grid-template-columns: minmax(230px, 270px) minmax(0, 1fr) minmax(280px, 330px);
      gap: 10px; height: 100%; padding: 10px; min-height: 0;
    }
    .side, .stage { display: flex; flex-direction: column; gap: 10px; min-width: 0; min-height: 0; }
    .side { overflow-y: auto; }
    .card {
      display: flex; flex-direction: column; flex: none; min-width: 0; border: 1px solid var(--border); border-radius: 12px;
      background: var(--surface); color: var(--text);
    }
    .card-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px 6px; }
    .card-head h2 { display: flex; flex: 1; align-items: center; gap: 6px; min-width: 0; font: 600 12px/1.2 var(--sans); letter-spacing: 0.02em; color: var(--text-2); }
    .body { padding: 4px 12px 12px; }
    .pad { padding: 6px 12px; }
    .stack { display: flex; flex-direction: column; gap: 12px; }

    /* Stages */
    .steps { display: flex; flex-direction: column; margin: 0; padding: 2px 6px 8px; }
    .step { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 7px 8px; border-radius: 9px; color: var(--text-2); }
    .step:hover, .step.on { background: var(--surface-2); color: var(--text); text-decoration: none; }
    .number { display: grid; flex: none; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--surface-2); color: var(--text-2); }
    .step.on .number { background: var(--accent); color: var(--ink); }
    .step-copy { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .step-copy strong { font-size: 13px; line-height: 1.3; }
    .step-copy small { display: flex; align-items: center; gap: 6px; overflow: hidden; color: var(--text-3); font-size: 11px; line-height: 1.25; text-overflow: ellipsis; white-space: nowrap; }
    .dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--text-3); }
    .dot[data-tone='ok'] { background: var(--success); }
    .dot[data-tone='warn'] { background: var(--sunflower); }
    .dot[data-tone='bad'] { background: var(--danger-ink); }

    /* Parts */
    .hardware { flex: 1; min-height: 240px; }
    .parts-scroll { flex: 1; min-height: 80px; overflow-y: auto; padding: 0 6px; }
    .parts { display: flex; flex-direction: column; gap: 1px; margin: 0; padding: 0; list-style: none; }
    .part {
      display: flex; align-items: center; gap: 10px; width: 100%; min-height: 30px; padding: 4px 8px; border: 0; border-radius: 8px;
      background: transparent; color: var(--text); font: inherit; font-size: 12.5px; text-align: left; cursor: pointer;
    }
    .part:hover, .picked .part { background: var(--surface-2); text-decoration: none; }
    .picked .part { box-shadow: inset 0 0 0 1px var(--accent); }
    .ref { flex: none; min-width: 30px; color: var(--text-3); font-size: 11.5px; }
    .part-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .qty { flex: none; font-size: 11px; }
    .adders { display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--border); }
    .foot { display: flex; justify-content: space-between; gap: 8px; padding: 9px 12px; border-top: 1px solid var(--border); color: var(--text-3); font-size: 11px; }
    .foot .warn { color: var(--sunflower); }

    /* Centre */
    .stage { overflow-y: auto; }
    .intro { display: flex; flex-direction: column; gap: 6px; padding: 4px 6px 0; }
    .eyebrow { color: var(--text-3); font-size: 11px; letter-spacing: 0.04em; text-transform: uppercase; }
    .goal { font: 600 19px/1.3 var(--sans); }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border: 1px solid var(--border); border-radius: 999px;
      background: var(--surface); color: var(--text-2); font-size: 11.5px;
    }
    .chip-ok { border-color: rgb(116 211 148 / 40%); color: var(--success); }
    .chip-warn { border-color: rgb(201 239 154 / 40%); color: var(--sunflower); }
    .viewer {
      position: relative; flex: 1 0 380px; min-height: 380px; overflow: hidden; border: 1px solid var(--border); border-radius: 12px;
      background: radial-gradient(ellipse at 50% 35%, #161b18, var(--bg-2) 70%);
    }
    .viewer-canvas { position: absolute; inset: 0; }
    .viewer-canvas app-enclosure-preview { height: 100%; }
    .wait { height: 100%; min-height: 360px; }
    .apart {
      position: absolute; left: 50%; bottom: 66px; display: flex; align-items: center; gap: 10px; width: min(300px, 70%);
      padding: 6px 14px; transform: translateX(-50%); border: 1px solid var(--border); border-radius: 999px; background: rgb(11 13 12 / 72%);
      backdrop-filter: blur(6px);
    }
    .apart input { flex: 1; min-width: 0; accent-color: var(--accent); }
    .dock {
      position: absolute; left: 50%; bottom: 12px; display: flex; gap: 2px; padding: 4px; transform: translateX(-50%);
      border: 1px solid var(--border-strong); border-radius: 14px; background: rgb(21 25 23 / 88%); backdrop-filter: blur(6px);
    }
    .dock a { display: grid; place-items: center; width: 38px; height: 34px; border-radius: 10px; color: var(--text-2); }
    .dock a:hover { background: var(--surface-2); color: var(--accent); text-decoration: none; }
    .previews { display: grid; flex: none; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .preview { height: 190px; overflow: hidden; color: inherit; transition: border-color var(--fast) var(--ease); }
    .preview:hover { border-color: var(--accent); text-decoration: none; }
    .code { margin: 0; padding: 2px 12px 10px; overflow: hidden; font: 11px/1.5 var(--mono); }
    .code :is(b) { color: var(--accent); font-weight: 500; }
    .code :is(i) { color: var(--text-3); font-style: normal; }
    .none { padding: 10px 12px 14px; }

    /* Right */
    .picked-part { display: flex; flex-direction: column; gap: 8px; }
    .picked-head { display: flex; align-items: center; gap: 8px; }
    .picked-head a { flex: 1; min-width: 0; overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
    .picked-edit { display: flex; flex-direction: column; gap: 8px; }
    .none-picked { padding: 8px 10px; border: 1px dashed var(--border-strong); border-radius: 9px; }
    .facts { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 2px 12px 12px; font-size: 12px; }
    .facts div { display: flex; justify-content: space-between; gap: 10px; }
    .facts dt { color: var(--text-3); }
    .facts dd { margin: 0; text-align: right; }
    .verdict {
      display: flex; align-items: center; gap: 12px; margin: 2px 12px 8px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px;
      background: var(--bg-2);
    }
    .verdict strong { display: block; font-size: 14px; }
    .ring { display: grid; flex: none; place-items: center; width: 36px; height: 36px; border: 2px solid var(--text-3); border-radius: 50%; color: var(--text-3); }
    .verdict[data-tone='ok'] .ring { border-color: var(--success); color: var(--success); }
    .verdict[data-tone='warn'] .ring { border-color: var(--sunflower); color: var(--sunflower); }
    .group { margin: 0 12px 10px; padding: 8px 10px 4px; border: 1px solid var(--border); border-radius: 10px; }
    .group-head { display: flex; justify-content: space-between; margin-bottom: 4px; }
    .items { display: flex; flex-direction: column; gap: 5px; margin: 0 0 6px; padding: 0; list-style: none; font-size: 11.5px; }
    .items li { display: flex; align-items: flex-start; gap: 8px; line-height: 1.4; }
    .mark { display: grid; flex: none; place-items: center; width: 16px; height: 16px; margin-top: 1px; border-radius: 50%; background: var(--surface-2); color: var(--text-3); font-size: 10px; }
    [data-state='pass'] .mark { background: rgb(116 211 148 / 16%); color: var(--success); }
    [data-state='warn'] .mark { background: rgb(201 239 154 / 16%); color: var(--sunflower); }
    [data-state='fail'] .mark { background: rgb(247 127 0 / 18%); color: var(--danger-ink); }
    .notes { margin: 4px 0 8px; padding-left: 18px; color: var(--text-2); font-size: 11.5px; }
    .other p { margin: 0 0 8px; }
    .meta { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 14px; }
    .short { width: 140px; }
    .actions { display: flex; flex-wrap: wrap; gap: 7px; }
    .invalid { color: var(--danger-ink); font-size: 12px; }
    .files { display: flex; flex-direction: column; margin: 0; padding: 0 6px 8px; list-style: none; }
    .files a { display: flex; justify-content: space-between; gap: 10px; padding: 7px 8px; border-radius: 8px; color: var(--text); font-size: 12.5px; }
    .files a:hover { background: var(--surface-2); text-decoration: none; }

    @media (max-width: 1180px) {
      :host { height: auto; }
      .studio { display: flex; flex-direction: column; height: auto; }
      .stage { order: 1; overflow: visible; }
      .side { overflow: visible; }
      .left { order: 2; }
      .right { order: 3; }
      .hardware { flex: none; }
      .parts-scroll { max-height: 320px; }
      .viewer { flex: none; height: 440px; }
    }
    @media (max-width: 720px) {
      .studio { padding: 8px; }
      .previews { grid-template-columns: minmax(0, 1fr); }
      .viewer { height: 360px; min-height: 360px; }
      .apart { bottom: 62px; }
    }
  `,
})
export class OverviewTab {
  protected readonly labelMax = PART_LABEL_MAX;
  protected readonly store = inject(ProjectStore);
  private readonly i18n = inject(I18n);
  private readonly projects = inject(ProjectsApi);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);

  protected readonly owner = this.store.isOwner;
  /** An organization can forbid public projects for its members. */
  protected readonly publicAllowed = computed(() => this.auth.account()?.organization?.allow_public_sharing !== false);
  /** How far the lid is lifted: 0 closed, 1 fully apart. */
  protected readonly apart = signal(1);
  protected readonly picked = signal<string | null>(null);

  protected readonly rows = computed(() => {
    const catalogue = this.store.catalogue();
    const parts = this.store.parts();
    const refs = referenceDesignators(
      parts.map((part) => {
        const item = catalogue.find((c) => c.slug === part.slug);
        return { instance_id: part.instance_id, name: item?.name ?? part.slug, category: item?.category };
      }),
    );
    return parts.map((part) => ({ part, ref: refs.get(part.instance_id) ?? 'P' }));
  });
  protected readonly refs = computed(() => new Map(this.rows().map((r) => [r.part.instance_id, r.ref])));
  protected readonly pickedPart = computed(() => this.store.parts().find((p) => p.instance_id === this.picked()) ?? null);

  protected readonly dimensions = computed(() => {
    const model = this.store.validation()?.model;
    return model ? `${Math.round(model.width)} × ${Math.round(model.depth)} × ${Math.round(model.height)} mm` : null;
  });
  protected readonly netCount = computed(() => this.store.validation()?.circuit.nets.length ?? 0);
  protected readonly toCheck = computed(() => this.store.checks().attention);
  protected readonly summaryTone = computed<Tone>(() => {
    if (!this.store.validation()) return 'idle';
    return this.toCheck() ? 'warn' : 'ok';
  });
  protected readonly summaryTitle = computed(() => {
    if (!this.store.validation()) return 'Checking…';
    return this.toCheck() ? 'Some checks need a look' : 'Every check passes';
  });
  /** What the device is for: the person's description, else the requirements, else its name. */
  protected readonly goal = computed(
    () => this.store.description().trim() || this.store.spec()?.requirements?.summary?.trim() || this.store.name(),
  );

  protected readonly circuitSummary = computed(() => {
    const status = this.store.validation()?.circuit.status;
    if (status === 'ok') return 'Wiring checks passed';
    if (status === 'notes') return 'Review circuit notes';
    if (status === 'errors') return 'Fix circuit errors';
    if (status === 'no_board') return 'Choose a board first';
    return 'Checking circuit…';
  });
  protected readonly simulationSummary = computed(() => {
    const capability = this.store.capabilities()?.simulation;
    if (!capability) return 'Checking simulator support…';
    if (!capability.available) return capability.reason || 'The simulator is unavailable.';
    const board = this.store.boardSlug();
    if (!board) return 'Choose a board to check simulator support.';
    if (![...capability.boards, ...(capability.api_boards ?? [])].includes(board)) {
      return 'This board is not supported by the simulator.';
    }
    return 'Compile the current code first: the simulator runs the compiled firmware.';
  });
  protected readonly stages = computed<Stage[]>(() => {
    const validation = this.store.validation();
    const custom = !!this.store.spec()?.custom_board;
    const model = validation?.model.status;
    const circuit = validation?.circuit.status;
    const build = validation?.build.state;
    const capability = this.store.capabilities()?.simulation;
    const board = this.store.boardSlug();
    const simulable = !!capability?.available && !!board && [...capability.boards, ...(capability.api_boards ?? [])].includes(board);
    return [
      {
        testid: 'workflow-prototype',
        path: '.',
        label: 'Prototype',
        icon: 'overview',
        status: model === 'compatible' ? 'ready' : model === 'issues' ? 'the case has problems' : model === 'unconfirmed' ? 'fit not confirmed' : 'Checking…',
        tone: model === 'compatible' ? 'ok' : model === 'issues' ? 'bad' : 'idle',
      },
      {
        testid: 'workflow-circuit',
        path: 'circuit',
        label: custom ? 'PCB' : 'Breadboard',
        icon: 'circuit',
        status: custom ? 'a board of its own' : this.circuitSummary(),
        tone: custom || circuit === 'ok' ? 'ok' : circuit === 'errors' ? 'bad' : circuit === 'notes' ? 'warn' : 'idle',
      },
      {
        testid: 'workflow-code',
        path: 'code',
        label: 'Firmware',
        icon: 'code',
        status: build === 'passed' ? 'compiled' : build === 'failed' ? 'the build failed' : this.firstFile() ? 'build it when you want it' : 'not written yet',
        tone: build === 'passed' ? 'ok' : build === 'failed' ? 'bad' : 'idle',
      },
      {
        testid: 'workflow-test',
        path: 'playground',
        label: 'Simulator',
        icon: 'terminal',
        status: simulable ? 'opens after a compile' : capability ? 'not for this board yet' : 'Checking…',
        tone: simulable ? 'ok' : 'idle',
      },
    ];
  });

  protected readonly addable = computed(() => {
    const used = new Set(this.store.parts().map((p) => p.slug));
    return this.store.catalogue().filter((c) => c.category !== 'board' && c.buildable && !used.has(c.slug));
  });
  protected readonly firstFile = computed(() => this.store.spec()?.firmware?.files?.[0] ?? null);
  protected readonly highlighted = computed(() => {
    const text = (this.firstFile()?.content ?? '').split('\n').slice(0, 12).join('\n');
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(KEYWORDS, '<b>$1</b>')
      .replace(/(\/\/.*)/g, '<i>$1</i>');
  });

  protected pick(instanceId: string): void {
    this.picked.set(this.picked() === instanceId ? null : instanceId);
  }

  protected remove1(instanceId: string): void {
    this.picked.set(null);
    this.store.removePart(instanceId);
  }

  protected add(select: HTMLSelectElement): void {
    const slug = select.value;
    select.value = '';
    if (slug) this.store.addPart(slug);
  }

  protected duplicate(): void {
    const id = this.store.project()!.id;
    this.projects.duplicate(id).subscribe({
      next: (copy) => void this.router.navigate(['/projects', copy.id]),
      error: (error: unknown) => this.store.loadError.set(apiErrorMessage(error)),
    });
  }

  protected remove(): void {
    if (!confirm(this.i18n.t('Delete "{name}"? This cannot be undone.', { name: this.store.name() }))) return;
    this.store.saver.reset();
    this.projects.delete(this.store.project()!.id).subscribe({
      next: () => void this.router.navigate(['/projects']),
      error: (error: unknown) => this.store.loadError.set(apiErrorMessage(error)),
    });
  }
}
