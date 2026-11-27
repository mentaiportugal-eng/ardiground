import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AiApi, AIStatus, apiErrorMessage, BoardDesign, BoardOrder, CustomBoardApi, FilledOrder } from '../core/api';
import { TranslatePipe } from '../core/i18n';
import { ProjectStarter } from '../core/project-starter';
import { Icon } from '../shared/icon';
import { Spinner } from '../shared/loading';
import { adviceFor, changedFields, CONTROLLERS, CountRow, DEFAULT_ORDER, INPUTS, likelyController, OUTPUTS, pinsNeeded, SwitchField } from './board-order';

const EXAMPLES = [
  'A 24 V controller with an ATmega328P, four relay outputs and two contact inputs.',
  'An ESP32 monitoring box with temperature and humidity, a door contact, a gas sensor, an alarm siren relay and GSM SMS alarms.',
  'An ESP32 water-tank controller with two ultrasonic level sensors, a pump relay and a battery backup.',
];

const SIZES = [
  { label: '100 × 80', w: 100, h: 80 },
  { label: '160 × 100', w: 160, h: 100 },
  { label: '100 × 100', w: 100, h: 100 },
  { label: '85.6 × 54', w: 85.6, h: 54 },
];
const HOLES: { value: number | null; label: string }[] = [
  { value: null, label: 'None' },
  { value: 2.7, label: 'M2.5' },
  { value: 3.2, label: 'M3' },
  { value: 4.3, label: 'M4' },
];
const PLACES: { value: 40 | 60 | 85; label: string; hint: string }[] = [
  { value: 40, label: 'Office or home', hint: 'up to 40 °C' },
  { value: 60, label: 'Electrical cabinet', hint: 'up to 60 °C' },
  { value: 85, label: 'Outdoors or near machines', hint: 'up to 85 °C' },
];
const LINKS: { field: SwitchField; label: string; hint: string }[] = [
  { field: 'wifi', label: 'Wi-Fi', hint: 'Built into the ESP32' },
  { field: 'ethernet', label: 'Ethernet', hint: 'ENC28J60 module' },
  { field: 'gsm', label: 'GSM / SMS alarms', hint: 'SIM800L module' },
  { field: 'i2c_header', label: 'I2C header', hint: 'A display or a module' },
];

const range = (max: number) => Array.from({ length: max + 1 }, (_, i) => i);

/**
 * The board order form: like a PCB order page, the person picks the supply, controller, inputs,
 * outputs, links and the board's size, and the AI designs the board from those choices out of
 * the reviewed block library. The AI can also fill the form in from a description. The board
 * it returns has been through the same checks as one drawn by hand.
 */
@Component({
  selector: 'app-ai-board',
  imports: [NgTemplateOutlet, RouterLink, Icon, Spinner, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page enter">
      <header class="head">
        <a class="back small" routerLink="/projects">{{ 'Back to My Projects' | t }}</a>
        <h1>{{ 'Order an industrial board, designed by AI' | t }}</h1>
        <p class="muted">{{ 'Pick what the board needs, or describe it and let the AI fill in the form. The AI composes the board from reviewed circuit blocks, and the same checks as a hand-drawn board run before you see it.' | t }}</p>
      </header>

      @if (status(); as s) {
        @if (!s.available) {
          <p class="banner banner-warn" role="status" data-testid="ai-unavailable">{{ "Ask Ardiground isn't available:" | t }} {{ s.reason | t }}</p>
        }
      }

      <div class="layout">
        <div class="main">
          @if (design(); as d) {
            <section class="panel result" data-testid="board-design">
              <div class="panel-title">
                <h2>{{ d.name }}</h2>
                <span class="badge" [class.badge-ok]="!d.errors.length" [class.badge-error]="d.errors.length">
                  {{ (d.errors.length ? 'Needs fixes' : 'No errors') | t }}
                </span>
              </div>
              <div class="panel-body stack">
                <p>{{ d.description }}</p>
                <ul class="facts small">
                  <li>{{ '{n} blocks' | t: { n: d.board.blocks?.length ?? 0 } }}</li>
                  <li>{{ '{n} nets' | t: { n: d.board.nets?.length ?? 0 } }}</li>
                  <li>{{ '{n} things to confirm' | t: { n: confirm() } }}</li>
                  <li>{{ 'Designed in {n} tries' | t: { n: d.attempts } }}</li>
                </ul>
                @if (d.errors.length) {
                  <div data-testid="board-errors">
                    <span class="label">{{ 'The checks still find errors' | t }}</span>
                    <ul class="notes">@for (e of d.errors; track $index) { <li>{{ e | t }}</li> }</ul>
                    <p class="small faint">{{ 'You can still create the project and fix these in the board builder, or ask the AI to reconsider.' | t }}</p>
                  </div>
                }
                @if (d.catalogue_gaps.length) {
                  <div>
                    <span class="label">{{ 'Needs the library has no block for' | t }}</span>
                    <ul class="notes">@for (g of d.catalogue_gaps; track $index) { <li>{{ g | t }}</li> }</ul>
                  </div>
                }
                @if (d.assumptions.length) {
                  <div>
                    <span class="label">{{ 'Assumptions' | t }}</span>
                    <ul class="notes">@for (a of d.assumptions; track $index) { <li>{{ a | t }}</li> }</ul>
                  </div>
                }
                <label class="field">
                  <span>{{ 'Change something' | t }}</span>
                  <textarea data-testid="board-feedback" rows="2" maxlength="1000" [value]="feedback()" [disabled]="busy()"
                    [placeholder]="'For example: put the relays along one edge, near the terminals.' | t"
                    (input)="feedback.set($any($event.target).value)"></textarea>
                </label>
                <div class="row">
                  <button type="button" class="btn btn-primary" data-testid="create-board-project" [disabled]="busy()" (click)="create()">
                    @if (creating()) { <app-spinner /> } {{ 'Create project' | t }}
                  </button>
                  <button type="button" class="btn" data-testid="reconsider-board" [disabled]="busy() || !feedback().trim() || !canAsk()" (click)="run()">{{ 'Reconsider' | t }}</button>
                  <button type="button" class="btn" [disabled]="busy()" (click)="design.set(null)">{{ 'Edit the order' | t }}</button>
                </div>
                <p class="small faint">{{ 'Changed the form? Design the board again from the summary.' | t }}</p>
              </div>
            </section>
          }

          <section class="panel describe" data-testid="describe">
            <div class="drop">
              <label class="field">
                <span><app-icon name="bulb" [size]="15" /> {{ 'Describe the board (optional)' | t }}</span>
                <textarea data-testid="board-prompt" rows="3" maxlength="2000" [value]="prompt()" [disabled]="busy()"
                  [placeholder]="'Supply, controller, sensors and outputs: for example, a 24 V ESP32 board with a door contact and a siren relay.' | t"
                  (input)="prompt.set($any($event.target).value)"></textarea>
              </label>
              <div class="row">
                <button type="button" class="btn btn-primary" data-testid="fill-order" [disabled]="busy() || prompt().trim().length < 10 || !canAsk()" (click)="fill()">
                  @if (filling()) { <app-spinner /> } @else { <app-icon name="bulb" [size]="15" /> }
                  {{ (filling() ? 'Reading your description…' : 'Fill in the form with AI') | t }}
                </button>
                <span class="small faint">{{ 'The description also goes to the designer with the form.' | t }}</span>
              </div>
              <div class="examples">
                @for (example of examples; track example) {
                  <button type="button" class="link small" [disabled]="busy()" (click)="prompt.set(example)">{{ example | t }}</button>
                }
              </div>
              @if (filled(); as f) {
                <div class="filled" data-testid="fill-result" role="status">
                  <p class="small"><span class="ai-tag">AI</span> {{ 'The AI filled in {n} fields, marked AI below. Check them before you design.' | t: { n: aiFields().size } }}</p>
                  @if (f.reasons?.length) { <ul class="notes">@for (r of f.reasons; track $index) { <li>{{ r | t }}</li> }</ul> }
                  @if (f.unsupported?.length) {
                    <span class="label">{{ 'Not on the form' | t }}</span>
                    <ul class="notes">@for (u of f.unsupported; track $index) { <li>{{ u | t }}</li> }</ul>
                  }
                </div>
              }
            </div>
          </section>

          <section class="panel spec" data-testid="board-order">
            <details open>
              <summary>{{ 'Power' | t }}</summary>
              <div class="opt">
                <span class="name">{{ 'Supply' | t }}</span>
                <div class="chips">
                  @for (v of [12, 24]; track v) {
                    <button type="button" class="chip" [class.on]="order().supply_v === v" [attr.aria-pressed]="order().supply_v === v" [attr.data-testid]="'supply-' + v" (click)="set('supply_v', $any(v))">{{ v }} V DC</button>
                  }
                  @if (ai('supply_v')) { <span class="ai-tag">AI</span> }
                </div>
              </div>
              <div class="opt">
                <span class="name">{{ 'Battery backup' | t }}<small>{{ '12 V lead-acid, keeps it running in a power cut' | t }}</small></span>
                <div class="chips">
                  <button type="button" class="chip" [class.on]="!order().battery_backup" (click)="set('battery_backup', false)">{{ 'No' | t }}</button>
                  <button type="button" class="chip" data-testid="battery-yes" [class.on]="order().battery_backup" (click)="set('battery_backup', true)">{{ 'Yes' | t }}</button>
                  @if (ai('battery_backup')) { <span class="ai-tag">AI</span> }
                </div>
              </div>
            </details>

            <details open>
              <summary>{{ 'Controller' | t }}</summary>
              <div class="opt">
                <span class="name">{{ 'Microcontroller' | t }}</span>
                <div class="chips">
                  <button type="button" class="chip" data-testid="controller-auto" [class.on]="order().controller === 'auto'" (click)="set('controller', 'auto')">{{ 'Let the AI choose' | t }}</button>
                  <button type="button" class="chip" data-testid="controller-esp32" [class.on]="order().controller === 'esp32'" (click)="set('controller', 'esp32')">ESP32</button>
                  <button type="button" class="chip" data-testid="controller-atmega328p" [class.on]="order().controller === 'atmega328p'" (click)="set('controller', 'atmega328p')">ATmega328P</button>
                  @if (ai('controller')) { <span class="ai-tag">AI</span> }
                </div>
              </div>
            </details>

            <details open>
              <summary>{{ 'Inputs' | t }}</summary>
              @for (row of inputs; track row.field) {
                <ng-container *ngTemplateOutlet="counts; context: { $implicit: row }" />
              }
            </details>

            <details open>
              <summary>{{ 'Outputs' | t }}</summary>
              @for (row of outputs; track row.field) {
                <ng-container *ngTemplateOutlet="counts; context: { $implicit: row }" />
              }
            </details>

            <details open>
              <summary>{{ 'Links and expansion' | t }}</summary>
              @for (link of links; track link.field) {
                <div class="opt">
                  <span class="name">{{ link.label | t }}<small>{{ link.hint | t }}</small></span>
                  <div class="chips">
                    <button type="button" class="chip" [class.on]="!order()[link.field]" (click)="set(link.field, false)">{{ 'No' | t }}</button>
                    <button type="button" class="chip" [attr.data-testid]="link.field + '-yes'" [class.on]="order()[link.field]" (click)="set(link.field, true)">{{ 'Yes' | t }}</button>
                    @if (ai(link.field)) { <span class="ai-tag">AI</span> }
                  </div>
                </div>
              }
            </details>

            <details open>
              <summary>{{ 'Board' | t }}</summary>
              <div class="opt">
                <span class="name">{{ 'Size (mm)' | t }}</span>
                <div class="chips">
                  <button type="button" class="chip" data-testid="size-auto" [class.on]="sizeMode() === 'auto'" (click)="setSize(null, null)">{{ 'Let the AI size it' | t }}</button>
                  @for (z of sizes; track z.label) {
                    <button type="button" class="chip" [class.on]="order().width_mm === z.w && order().height_mm === z.h" (click)="setSize(z.w, z.h)">{{ z.label }}</button>
                  }
                  <button type="button" class="chip" data-testid="size-custom" [class.on]="sizeMode() === 'custom'" (click)="customSize()">{{ 'Custom' | t }}</button>
                  @if (ai('width_mm')) { <span class="ai-tag">AI</span> }
                </div>
              </div>
              @if (sizeMode() === 'custom') {
                <div class="opt">
                  <span class="name"></span>
                  <div class="chips">
                    <input class="num" type="number" data-testid="order-width" min="20" max="500" step="0.5" [value]="order().width_mm" [attr.aria-label]="'Width (mm)' | t"
                      (change)="setSize($any($event.target).valueAsNumber, order().height_mm ?? null)" />
                    <span>×</span>
                    <input class="num" type="number" data-testid="order-height" min="20" max="500" step="0.5" [value]="order().height_mm" [attr.aria-label]="'Height (mm)' | t"
                      (change)="setSize(order().width_mm ?? null, $any($event.target).valueAsNumber)" />
                    <span class="small faint">mm</span>
                  </div>
                </div>
              }
              <div class="opt">
                <span class="name">{{ 'Copper layers' | t }}</span>
                <div class="chips">
                  @for (n of [2, 4]; track n) {
                    <button type="button" class="chip" [class.on]="order().copper_layers === n" [attr.data-testid]="'layers-' + n" (click)="set('copper_layers', $any(n))">{{ n }}</button>
                  }
                  @if (ai('copper_layers')) { <span class="ai-tag">AI</span> }
                </div>
              </div>
              <div class="opt">
                <span class="name">{{ 'Mounting holes' | t }}<small>{{ 'One in each corner' | t }}</small></span>
                <div class="chips">
                  @for (h of holes; track h.label) {
                    <button type="button" class="chip" [class.on]="order().mounting_hole_mm === h.value" (click)="set('mounting_hole_mm', h.value)">{{ h.label | t }}</button>
                  }
                </div>
              </div>
              <div class="opt">
                <span class="name">{{ 'Where it works' | t }}<small>{{ 'Sets the temperature the failure checks use' | t }}</small></span>
                <div class="chips">
                  @for (p of places; track p.value) {
                    <button type="button" class="chip" [class.on]="order().ambient_max_c === p.value" [attr.data-testid]="'ambient-' + p.value" (click)="set('ambient_max_c', p.value)">
                      {{ p.label | t }} <small>{{ p.hint | t }}</small></button>
                  }
                  @if (ai('ambient_max_c')) { <span class="ai-tag">AI</span> }
                </div>
              </div>
            </details>

            <details>
              <summary>{{ 'Notes for the designer' | t }}</summary>
              <div class="opt notes-opt">
                <textarea data-testid="order-notes" rows="3" maxlength="1000" [value]="order().notes" [disabled]="busy()"
                  [placeholder]="'Anything else: terminals along one edge, a second siren, the enclosure it goes in…' | t"
                  (input)="set('notes', $any($event.target).value)"></textarea>
              </div>
            </details>
          </section>
        </div>

        <aside class="panel summary" data-testid="order-summary">
          <div class="panel-title"><h3>{{ 'Order summary' | t }}</h3></div>
          <div class="panel-body">
            <dl>
              <dt>{{ 'Supply' | t }}</dt><dd>{{ order().supply_v }} V DC{{ order().battery_backup ? ' + ' + ('battery' | t) : '' }}</dd>
              <dt>{{ 'Controller' | t }}</dt>
              <dd>{{ order().controller === 'auto' ? ('{name}, likely' | t: { name: controllerName() }) : controllerName() }}</dd>
              @for (line of lines(); track line.label) {
                <dt>{{ line.label | t }}</dt><dd>× {{ line.count }}</dd>
              }
              @for (link of links; track link.field) {
                @if (order()[link.field]) { <dt>{{ link.label | t }}</dt><dd>{{ 'Yes' | t }}</dd> }
              }
              <dt>{{ 'Board' | t }}</dt>
              <dd>
                {{ order().width_mm && order().height_mm ? order().width_mm + ' × ' + order().height_mm + ' mm' : ('AI sizes it' | t) }},
                {{ '{n} layers' | t: { n: order().copper_layers } }}
              </dd>
              <dt>{{ 'Up to' | t }}</dt><dd>{{ order().ambient_max_c }} °C</dd>
            </dl>

            <div class="pins" data-testid="pin-use">
              <div class="small"><span>{{ 'Controller pins' | t }}</span><span>{{ pins().digital }} / {{ pinLimit().digital }}</span></div>
              <div class="bar"><i [style.width.%]="pinShare(pins().digital, pinLimit().digital)" [class.over]="pins().digital > pinLimit().digital"></i></div>
              <div class="small"><span>{{ 'Analogue inputs' | t }}</span><span>{{ pins().analog }} / {{ pinLimit().analog }}</span></div>
              <div class="bar"><i [style.width.%]="pinShare(pins().analog, pinLimit().analog)" [class.over]="pins().analog > pinLimit().analog"></i></div>
            </div>

            @if (advice().length) {
              <ul class="advice" data-testid="order-advice">
                @for (a of advice(); track a.text) {
                  <li [class]="a.level"><app-icon [name]="a.level === 'info' ? 'bulb' : 'warn'" [size]="13" /> <span>{{ a.text | t: a.params }}</span></li>
                }
              </ul>
            }

            @if (error(); as message) { <p class="banner banner-error small" role="alert" data-testid="board-error">{{ message | t }}</p> }

            <button type="button" class="btn btn-primary go" data-testid="design-board" [disabled]="busy() || !canAsk() || blocked()" (click)="run(true)">
              @if (designing()) { <app-spinner /> } @else { <app-icon name="chip" [size]="16" /> }
              {{ (designing() ? 'Designing and checking…' : design() ? 'Design again' : 'Design my board') | t }}
            </button>
            <p class="small faint center">{{ (designing() ? 'This can take a minute.' : 'You can add and change parts afterwards in the board builder.') | t }}</p>
            <button type="button" class="link small center" [disabled]="busy()" (click)="reset()">{{ 'Clear the form' | t }}</button>
          </div>
        </aside>
      </div>
    </div>

    <ng-template #counts let-row>
      <div class="opt">
        <span class="name">{{ row.label | t }}<small>{{ row.hint | t }}</small></span>
        <div class="chips">
          @for (n of countsFor(row); track n) {
            <button type="button" class="chip num-chip" [class.on]="countOf(row) === n" [attr.aria-pressed]="countOf(row) === n"
              [attr.data-testid]="row.field + '-' + n" (click)="set(row.field, n)">{{ n }}</button>
          }
          @if (ai(row.field)) { <span class="ai-tag">AI</span> }
        </div>
      </div>
    </ng-template>
  `,
  styles: `
    .page { display: flex; flex-direction: column; gap: 14px; max-width: 1180px; margin: 0 auto; padding: 20px 18px 40px; }
    .head h1 { margin: 4px 0 6px; }
    .head p { margin: 0; max-width: 760px; }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 16px; align-items: start; }
    .main { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
    .stack { display: flex; flex-direction: column; gap: 12px; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    p { margin: 0; }

    .describe .drop { margin: 14px; padding: 14px; display: flex; flex-direction: column; gap: 10px;
      border: 1.5px dashed var(--border-strong); border-radius: var(--radius); background: var(--accent-dim); }
    .examples { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; }
    .link { background: none; border: 0; padding: 2px 0; color: var(--text-2); text-align: left; cursor: pointer; text-decoration: underline dotted; }
    .link:hover:not(:disabled) { color: var(--accent); }
    .filled { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; border-top: 1px solid var(--border); }

    .spec details { border-top: 1px solid var(--border); }
    .spec details:first-child { border-top: 0; }
    .spec summary { cursor: pointer; padding: 9px 14px; font-weight: 600; font-size: 14px; background: var(--surface-2); list-style: none; display: flex; justify-content: space-between; }
    .spec summary::after { content: '▾'; color: var(--text-3); transition: transform var(--fast) var(--ease); }
    .spec details:not([open]) summary::after { transform: rotate(-90deg); }
    .opt { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 12px; align-items: center; padding: 8px 14px; }
    .name { font-size: 13px; color: var(--text-2); display: flex; flex-direction: column; }
    .name small { color: var(--text-3); font-size: 11px; }
    .chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .chip { position: relative; min-width: 38px; padding: 5px 12px; font: inherit; font-size: 13px; color: var(--text);
      background: var(--surface); border: 1.5px solid var(--border); border-radius: 4px; cursor: pointer; overflow: hidden;
      transition: border-color var(--fast) var(--ease), background var(--fast) var(--ease); }
    .chip small { color: var(--text-3); font-size: 11px; }
    .chip:hover { border-color: var(--border-strong); }
    .chip.on { border-color: var(--accent); background: var(--accent-dim); color: var(--text); }
    .chip.on::after { content: ''; position: absolute; right: 0; bottom: 0; border: 6px solid transparent; border-right-color: var(--accent); border-bottom-color: var(--accent); }
    .chip:focus-visible { outline: 2px solid var(--gold); outline-offset: 1px; }
    .num-chip { min-width: 34px; padding-inline: 8px; }
    .num { width: 90px; }
    .notes-opt { grid-template-columns: 1fr; }
    .notes-opt textarea { width: 100%; }
    .ai-tag { display: inline-block; padding: 0 5px; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; border-radius: 3px;
      color: var(--ink); background: var(--gold); vertical-align: middle; }

    .summary { position: sticky; top: 16px; }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 10px; margin: 0 0 12px; font-size: 13px; }
    dt { color: var(--text-3); }
    dd { margin: 0; text-align: right; }
    .pins { display: flex; flex-direction: column; gap: 4px; padding: 10px 0; border-top: 1px solid var(--border); }
    .pins > div.small { display: flex; justify-content: space-between; color: var(--text-2); }
    .bar { height: 6px; border-radius: 3px; background: var(--surface-2); overflow: hidden; margin-bottom: 4px; }
    .bar i { display: block; height: 100%; background: var(--ok); transition: width var(--medium) var(--ease); }
    .bar i.over { background: var(--danger); }
    .advice { list-style: none; margin: 0 0 10px; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
    .advice li { display: flex; gap: 6px; align-items: flex-start; color: var(--text-2); }
    .advice li.error { color: var(--danger-ink); }
    .advice li.warn { color: var(--gold); }
    .go { width: 100%; justify-content: center; height: 42px; font-size: 15px; margin-top: 4px; }
    .center { display: block; text-align: center; margin: 8px auto 0; }
    .facts { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 0; padding: 0; list-style: none; color: var(--text-2); }
    .notes { margin: 4px 0 0; padding-left: 18px; font-size: 13px; color: var(--text-2); }

    @media (max-width: 900px) {
      .layout { grid-template-columns: 1fr; }
      .summary { position: static; }
    }
    @media (max-width: 560px) {
      .opt { grid-template-columns: 1fr; gap: 6px; }
    }
  `,
})
export class AiBoardPage implements OnInit {
  private readonly api = inject(CustomBoardApi);
  private readonly aiApi = inject(AiApi);
  private readonly starter = inject(ProjectStarter);

  protected readonly examples = EXAMPLES;
  protected readonly inputs = INPUTS;
  protected readonly outputs = OUTPUTS;
  protected readonly links = LINKS;
  protected readonly sizes = SIZES;
  protected readonly holes = HOLES;
  protected readonly places = PLACES;

  protected readonly status = signal<AIStatus | null>(null);
  protected readonly prompt = signal('');
  protected readonly feedback = signal('');
  protected readonly order = signal<BoardOrder>({ ...DEFAULT_ORDER });
  protected readonly filled = signal<FilledOrder | null>(null);
  /** Fields the AI set when it filled in the form, until the person changes them. */
  protected readonly aiFields = signal<Set<keyof BoardOrder>>(new Set());
  protected readonly design = signal<BoardDesign | null>(null);
  protected readonly working = signal<'fill' | 'design' | 'create' | null>(null);
  protected readonly error = signal<string | null>(null);
  private readonly customSizing = signal(false);

  protected readonly busy = computed(() => this.working() !== null);
  protected readonly filling = computed(() => this.working() === 'fill');
  protected readonly designing = computed(() => this.working() === 'design');
  protected readonly creating = computed(() => this.working() === 'create');
  protected readonly canAsk = computed(() => this.status()?.available === true);
  protected readonly confirm = computed(() => this.design()?.check.findings.filter((f) => f.severity === 'unknown').length ?? 0);
  protected readonly pins = computed(() => pinsNeeded(this.order()));
  protected readonly pinLimit = computed(() => CONTROLLERS[likelyController(this.order())]);
  protected readonly controllerName = computed(() => CONTROLLERS[likelyController(this.order())].label);
  protected readonly advice = computed(() => adviceFor(this.order()));
  protected readonly blocked = computed(() => this.advice().some((a) => a.level === 'error'));
  protected readonly lines = computed(() =>
    [...INPUTS, ...OUTPUTS].filter((row) => this.order()[row.field] > 0).map((row) => ({ label: row.label, count: this.order()[row.field] })),
  );
  protected readonly sizeMode = computed(() => {
    const o = this.order();
    if (this.customSizing()) return 'custom';
    if (!o.width_mm || !o.height_mm) return 'auto';
    return SIZES.some((z) => z.w === o.width_mm && z.h === o.height_mm) ? 'preset' : 'custom';
  });

  ngOnInit(): void {
    this.aiApi.status().subscribe({ next: (status) => this.status.set(status) });
  }

  protected countsFor(row: CountRow): number[] {
    return range(row.max);
  }

  protected countOf(row: CountRow): number {
    return this.order()[row.field];
  }

  protected ai(field: keyof BoardOrder): boolean {
    return this.aiFields().has(field);
  }

  protected set<K extends keyof BoardOrder>(field: K, value: BoardOrder[K]): void {
    this.order.update((o) => ({ ...o, [field]: value }));
    if (this.aiFields().has(field)) this.aiFields.update((s) => new Set([...s].filter((f) => f !== field)));
  }

  protected setSize(width: number | null, height: number | null): void {
    const ok = (v: number | null) => (v !== null && Number.isFinite(v) && v >= 20 && v <= 500 ? v : null);
    if (width === null && height === null) this.customSizing.set(false);
    else if (SIZES.some((z) => z.w === width && z.h === height)) this.customSizing.set(false);
    this.set('width_mm', ok(width));
    this.set('height_mm', ok(height));
  }

  protected customSize(): void {
    this.customSizing.set(true);
    const o = this.order();
    if (!o.width_mm || !o.height_mm) this.setSize(100, 80);
  }

  protected pinShare(used: number, limit: number): number {
    return Math.min(100, limit ? (used / limit) * 100 : 0);
  }

  protected reset(): void {
    this.order.set({ ...DEFAULT_ORDER });
    this.aiFields.set(new Set());
    this.filled.set(null);
    this.customSizing.set(false);
    this.error.set(null);
  }

  protected async fill(): Promise<void> {
    if (this.busy()) return;
    this.working.set('fill');
    this.error.set(null);
    try {
      const made = await firstValueFrom(this.api.fillOrder(this.prompt().trim()));
      const order = { ...DEFAULT_ORDER, ...made.order, notes: made.order.notes || this.order().notes };
      const changed = changedFields(DEFAULT_ORDER, order);
      if (changed.has('height_mm')) changed.add('width_mm');
      changed.delete('notes');
      this.order.set(order);
      this.customSizing.set(this.sizeMode() === 'custom');
      this.aiFields.set(changed);
      this.filled.set(made);
    } catch (error) {
      this.error.set(apiErrorMessage(error));
    } finally {
      this.working.set(null);
    }
  }

  /** Designs the board from the form (and the description, if any). With a design shown and
   * `fresh` false, the feedback asks the AI to reconsider it. */
  protected async run(fresh = false): Promise<void> {
    if (this.busy()) return;
    this.working.set('design');
    this.error.set(null);
    try {
      const prompt = this.prompt().trim();
      const feedback = !fresh && this.design() ? this.feedback().trim() : '';
      this.design.set(
        await firstValueFrom(
          this.api.design({ order: this.order(), ...(prompt ? { prompt } : {}), ...(feedback ? { feedback } : {}) }),
        ),
      );
      this.feedback.set('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      this.error.set(apiErrorMessage(error));
    } finally {
      this.working.set(null);
    }
  }

  protected async create(): Promise<void> {
    const design = this.design();
    if (!design || this.busy()) return;
    this.working.set('create');
    this.error.set(null);
    try {
      await this.starter.fromDesign(design);
    } catch (error) {
      this.error.set(apiErrorMessage(error));
    } finally {
      this.working.set(null);
    }
  }
}
