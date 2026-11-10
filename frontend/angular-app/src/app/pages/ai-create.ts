import { Location } from '@angular/common';
import { Component, computed, inject, input, OnDestroy, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Observable, Subject, Subscription, switchMap } from 'rxjs';
import {
  AiApi,
  AIStatus,
  apiErrorCode,
  apiErrorMessage,
  ComponentDetail,
  ComponentSummary,
  Draft,
  HardwareApi,
  Severity,
} from '../core/api';
import { TEMPLATES } from '../core/templates';
import { HardwareImage } from '../shared/hardware-image';
import { Icon } from '../shared/icon';
import { I18n, TranslatePipe } from '../core/i18n';

const EXAMPLES = TEMPLATES.slice(0, 3);
const STAGES = [
  'Understanding your idea',
  'Extracting requirements',
  'Selecting the development board',
  'Finding compatible components',
  'Checking electrical compatibility',
  'Assigning pins and wiring the circuit',
  'Writing and checking the firmware',
  'Preparing your project',
];
/** Which stages each real server call covers. Nothing here advances on a timer. */
const STAGE_GROUPS: Record<'analyzing' | 'recommending' | 'saving', { done: number; active: number }> = {
  analyzing: { done: 0, active: 2 },
  recommending: { done: 2, active: 5 },
  saving: { done: 5, active: 8 },
};

const STATUS_LABEL: Record<Severity, string> = {
  ok: 'compatible',
  unknown: 'unverified',
  warning: 'check notes',
  error: 'incompatible',
};
const HIDDEN_SPECS = new Set(['rail_5v', 'rail_3v3', 'i2c', 'spi', 'adc', 'pwm_available']);

type Busy = 'analyzing' | 'recommending' | 'saving' | null;

@Component({
  selector: 'app-ai-create',
  imports: [RouterLink, HardwareImage, Icon, TranslatePipe],
  template: `
    @if (busy()) {
      <div class="page stage enter">
        <h1>{{ 'Working on your project' | t }}</h1>
        <p class="note-quote">“{{ draft()?.prompt ?? prompt() | t }}”</p>
        <ol class="progress" aria-live="polite" data-testid="stages">
          @for (stage of stages(); track stage.label) {
            <li [class]="stage.state" [attr.aria-current]="stage.state === 'active' ? 'step' : null">
              <span class="dot">
                @if (stage.state === 'done') { <app-icon name="check" [size]="14" /> }
              </span>
              {{ stage.label | t }}
            </li>
          }
        </ol>
        <p class="faint small">{{ 'Each step is marked done only when the server has finished it. The last group runs together and can take a few minutes.' | t }}</p>
      </div>
    } @else if (loadError(); as message) {
      <div class="page stage">
        <p class="banner banner-error" role="alert">{{ message | t }}</p>
        <div class="row"><a class="btn" routerLink="/create" (click)="reset()">{{ 'Start over' | t }}</a></div>
      </div>
    } @else if (!draft()) {
      <div class="hero enter">
        <h1><span class="scribble">{{ 'What do you want to build?' | t }}</span></h1>
        <p class="lede">
          {{ 'Describe your electronics idea. Ardiground will help you choose the right hardware and turn your idea into a working project.' | t }}
        </p>

        @if (status(); as ai) {
          @if (!ai.available) {
            <p class="banner banner-warn" role="status" data-testid="ai-unavailable">
              {{ 'AI generation isn\\'t set up on this server yet.' | t }} {{ ai.reason | t }}
            </p>
          }
        }
        @if (actionError(); as message) {
          <p class="banner banner-error" role="alert">{{ message | t }}</p>
        }

        <form (submit)="generate($event)">
          <div class="note">
            <textarea data-testid="prompt" rows="6" maxlength="4000" autofocus
              [attr.aria-label]="'Describe your project' | t"
              [placeholder]="'I want to build…' | t"
              [value]="prompt()" (input)="prompt.set($any($event.target).value)"></textarea>
            <svg class="doodle" viewBox="0 0 170 86" fill="none" aria-hidden="true">
              <path d="M163 8c-34-3-79 4-111 40" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
              <path d="M49 34l2 15 15-3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span class="aside hand">{{ 'no electronics knowledge needed.' | t }}<br />{{ 'say it like you\\'d tell a friend' | t }}</span>
          </div>
          <div class="submit">
            <span class="faint small mono">{{ prompt().length | t }} / 4000</span>
            <button class="btn btn-primary go" type="submit" [disabled]="!canGenerate()">
              {{ 'Generate Project' | t }}
            </button>
          </div>
        </form>

        <div class="examples" [attr.aria-label]="'Example projects' | t">
          <span class="label">{{ 'Try an example' | t }}</span>
          <div class="chips">
            @for (example of examples; track example.title) {
              <button type="button" class="example" (click)="prompt.set(example.prompt)">
                {{ example.title | t }}
              </button>
            }
            <a class="example more" routerLink="/templates">{{ 'More templates →' | t }}</a>
          </div>
        </div>
      </div>
    } @else if (draft(); as d) {
      @if (d.status === 'needs_clarification' && d.analysis) {
        <div class="page stage">
          <h1>{{ 'A couple of quick questions' | t }}</h1>
          <p class="muted">{{ 'These change what gets built, so it\\'s better to ask than to guess.' | t }}</p>
          @if (d.error; as error) {
            <p class="banner banner-error" role="alert">{{ error.message | t }}</p>
          }
          <form class="questions" (submit)="submitAnswers($event, d)">
            @for (q of d.analysis.clarifying_questions; track q.id) {
              <fieldset>
                <legend>{{ q.question | t }}</legend>
                <p class="faint small">{{ q.why_it_matters | t }}</p>
                <div class="chips">
                  @for (option of q.suggested_answers; track option) {
                    <button type="button" class="example" [class.on]="answers()[q.id] === option"
                      (click)="setAnswer(q.id, option)">{{ option | t }}</button>
                  }
                </div>
                <input [attr.aria-label]="(q.question) | t" [placeholder]="'Or type your own answer' | t" maxlength="1000"
                  [value]="answers()[q.id] ?? ''" (input)="setAnswer(q.id, $any($event.target).value)" />
              </fieldset>
            }
            <div class="row end">
              <button class="btn btn-primary" type="submit" [disabled]="!allAnswered(d)">{{ 'Continue' | t }}</button>
            </div>
          </form>
        </div>
      } @else if (proposal(); as p) {
        <div class="page review">
          <header class="page-head">
            <div>
              <h1>{{ 'Review your project' | t }}</h1>
              <p>{{ 'Nothing is saved yet. Change anything you like.' | t }}</p>
            </div>
          </header>

          @if (actionError(); as message) {
            <p class="banner banner-error gap" role="alert">{{ message | t }}</p>
          }
          @if (d.error; as error) {
            <p class="banner banner-error gap" role="alert">
              {{ error.message | t }}
              @if (d.status === 'recommendation_failed') {
                {{ 'The hardware below did not pass, so adjust it or ask the AI to reconsider.' | t }}
              }
            </p>
          }

          <div class="cols">
            <div class="stack">
              <section class="panel">
                <div class="panel-title"><h2>{{ 'Project overview' | t }}</h2></div>
                <div class="panel-body stack tight">
                  <label class="field"><span>{{ 'Name' | t }}</span>
                    <input data-testid="review-name" maxlength="120" [value]="name()"
                      (input)="name.set($any($event.target).value)" />
                  </label>
                  <label class="field"><span>{{ 'Description' | t }}</span>
                    <textarea data-testid="review-description" rows="2" maxlength="4000" [value]="description()"
                      (input)="description.set($any($event.target).value)"></textarea>
                  </label>
                  @if (d.analysis?.functional_requirements?.length) {
                    <div>
                      <span class="label">{{ 'What it will do' | t }}</span>
                      <ul class="list">
                        @for (r of d.analysis?.functional_requirements; track r) { <li>{{ r | t }}</li> }
                      </ul>
                    </div>
                  }
                  @if (allAssumptions().length) {
                    <div>
                      <span class="label">{{ 'Assumptions we made' | t }}</span>
                      <ul class="list muted">
                        @for (a of allAssumptions(); track a) { <li>{{ a | t }}</li> }
                      </ul>
                    </div>
                  }
                </div>
              </section>

              <section class="panel" data-testid="board-card">
                <div class="panel-title">
                  <h2>{{ 'Recommended board' | t }}</h2>
                  <span [class]="badge(p.board.status)">{{ label(p.board.status) | t }}</span>
                </div>
                <div class="panel-body part">
                  <app-hardware-image [item]="p.board.detail" />
                  <div class="stack tight">
                    <h3>{{ p.board.detail.name | t }}</h3>
                    @if (p.board.reason) { <p class="muted">{{ p.board.reason | t }}</p> }
                    <dl class="specs">
                      @for (s of keySpecs(p.board.detail, 6); track s.key) {
                        <dt>{{ s.label | t }}</dt><dd class="mono">{{ s.value | t }}</dd>
                      }
                    </dl>
                    <div class="links small">
                      @for (source of p.board.detail.sources; track source.key) {
                        <a [href]="source.url" target="_blank" rel="noopener noreferrer">{{ source.title | t }}</a>
                      }
                    </div>
                    <label class="field"><span>{{ 'Replace board' | t }}</span>
                      <select data-testid="replace-board" [value]="p.board.detail.slug"
                        (change)="replaceBoard($any($event.target).value)">
                        @for (b of boards(); track b.slug) {
                          <option [value]="b.slug" [selected]="b.slug === p.board.detail.slug">{{ b.name | t }}</option>
                        }
                      </select>
                    </label>
                  </div>
                </div>
              </section>

              <section class="panel">
                <div class="panel-title">
                  <h2>{{ 'Recommended components' | t }}</h2>
                  <span class="mono faint small">{{ p.components.length | t }}</span>
                </div>
                <div class="panel-body stack">
                  @for (c of p.components; track c.detail.slug) {
                    <article class="part component" [attr.data-part]="c.detail.slug">
                      <app-hardware-image [item]="c.detail" [compact]="true" />
                      <div class="stack tight">
                        <div class="row between">
                          <h3>{{ c.detail.name | t }}</h3>
                          <span [class]="badge(c.status)">{{ label(c.status) | t }}</span>
                        </div>
                        @if (c.purpose) { <p class="purpose">{{ c.purpose | t }}</p> }
                        @if (c.reason) { <p class="muted small">{{ c.reason | t }}</p> }
                        <dl class="specs">
                          @for (s of keySpecs(c.detail, 3); track s.key) {
                            <dt>{{ s.label | t }}</dt><dd class="mono">{{ s.value | t }}</dd>
                          }
                        </dl>
                        <div class="row">
                          <label class="qty"><span class="small muted">{{ 'Quantity' | t }}</span>
                            <input type="number" min="1" max="100" [value]="c.quantity"
                              [attr.aria-label]="('Quantity of ' | t) + c.detail.name"
                              (change)="setQuantity(c.detail.slug, $any($event.target).valueAsNumber)" />
                          </label>
                          <button class="btn" type="button" (click)="remove(c.detail.slug)"
                            [attr.aria-label]="('Remove ' | t) + c.detail.name">{{ 'Remove' | t }}</button>
                          <a class="small" [routerLink]="['/hardware', c.detail.slug]" target="_blank">{{ 'Full specs' | t }}</a>
                        </div>
                      </div>
                    </article>
                  } @empty {
                    <p class="faint small">{{ 'No components selected.' | t }}</p>
                  }
                  <select [attr.aria-label]="'Add a component' | t" data-testid="review-add" [value]="''"
                    (change)="add($any($event.target))">
                    <option value="">{{ 'Add a component…' | t }}</option>
                    @for (item of addable(); track item.slug) {
                      <option [value]="item.slug">{{ item.name | t }}</option>
                    }
                  </select>
                  @if (p.catalogue_gaps.length) {
                    <div class="banner banner-warn">
                      <strong>{{ 'Not in the catalogue yet' | t }}</strong>
                      <ul class="list">@for (g of p.catalogue_gaps; track g) { <li>{{ g | t }}</li> }</ul>
                    </div>
                  }
                </div>
              </section>
            </div>

            <aside class="stack side">
              <section class="panel" data-testid="compatibility">
                <div class="panel-title">
                  <h2>{{ 'Compatibility' | t }}</h2>
                  <span [class]="overallBadge()">{{ overallLabel() | t }}</span>
                </div>
                <div class="panel-body">
                  @if (p.report.gpio_available != null) {
                    <p class="small muted">
                      {{ 'Signal pins:' | t }} <span class="mono">{{ p.report.gpio_used | t }} / {{ p.report.gpio_available | t }}</span>
                    </p>
                  }
                  <ul class="checks">
                    @for (check of notableChecks(); track $index) {
                      <li [class]="'check-' + check.severity">{{ check.message | t }}</li>
                    }
                  </ul>
                </div>
              </section>

              <section class="panel">
                <div class="panel-title"><h2>{{ 'Ask the AI to reconsider' | t }}</h2></div>
                <div class="panel-body stack tight">
                  <textarea data-testid="feedback" rows="3" maxlength="1000" [attr.aria-label]="'What should change?' | t"
                    [placeholder]="'For example: use a smaller board' | t"
                    [value]="feedback()" (input)="feedback.set($any($event.target).value)"></textarea>
                  <button class="btn" type="button" [disabled]="!feedback().trim()" (click)="reconsider()">{{ 'Reconsider' | t }}</button>
                </div>
              </section>

              <section class="panel confirm">
                <div class="panel-body stack tight">
                  @if (p.report.status === 'incompatible') {
                    <label class="ack">
                      <input type="checkbox" data-testid="acknowledge" [checked]="acknowledged()"
                        (change)="acknowledged.set($any($event.target).checked)" />
                      <span>{{ 'I understand this hardware has compatibility errors and want to keep it anyway.' | t }}</span>
                    </label>
                  }
                  <button class="btn btn-primary wide" type="button" [disabled]="!canConfirm()" (click)="confirm()">
                    {{ busy() === 'saving' ? ('Creating…' | t) : ('Create My Project' | t) }}
                  </button>
                  <button class="btn wide" type="button" (click)="reset()">{{ 'Start over' | t }}</button>
                </div>
              </section>
            </aside>
          </div>
        </div>
      } @else {
        <div class="page stage">
          <h1>{{ 'Something went wrong' | t }}</h1>
          <p class="banner banner-error" role="alert">{{ d.error?.message ?? ('This step did not finish.' | t) }}</p>
          <div class="row">
            @if (d.error?.retryable !== false) {
              <button class="btn btn-primary" type="button" (click)="retry(d)">{{ 'Try again' | t }}</button>
            }
            <button class="btn" type="button" (click)="reset()">{{ 'Start over' | t }}</button>
          </div>
        </div>
      }
    }
  `,
  styles: `
    .hero { max-width: 780px; margin: 0 auto; padding: 8vh 32px 56px; }
    .hero h1 { font-size: 46px; }
    .lede { margin: 12px 0 26px; color: var(--text-2); font-size: 16px; }
    .hero .banner { margin-bottom: 16px; }
    .note { position: relative; }
    .note textarea {
      display: block; padding: 7px 18px 28px; border: 2px solid var(--ink); border-radius: var(--radius-lg);
      background: repeating-linear-gradient(transparent 0 30px, rgb(0 48 73 / 16%) 30px 31px) local, var(--paper);
      box-shadow: 3px 4px 0 var(--ink); color: var(--ink); font: 19px/31px var(--hand); resize: vertical;
    }
    .note textarea::selection { background: var(--highlight-on-paper); color: var(--ink); }
    .note textarea { --scrollbar-thumb: rgb(0 38 59 / 28%); --scrollbar-thumb-hover: rgb(0 38 59 / 50%); color-scheme: light; }
    .note textarea::placeholder { color: rgb(0 48 73 / 60%); }
    .note textarea:focus { border-color: var(--tangerine); }
    .doodle { position: absolute; top: 26px; left: calc(100% + 6px); width: 110px; color: var(--sunflower); transform: scaleY(-1) rotate(6deg); }
    .aside { position: absolute; top: 88px; left: calc(100% + 12px); width: 170px; color: var(--sunflower); font-size: 16px; line-height: 1.2; }
    .submit { display: flex; align-items: center; justify-content: space-between; margin-top: 16px; }
    .go { min-height: 44px; padding: 0 24px; font-size: 15px; }
    .examples { margin-top: 30px; }
    .examples .label { display: block; margin-bottom: 8px; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .example {
      display: inline-flex; align-items: center; min-height: 32px; padding: 0 14px; border: 1.5px solid var(--border-strong);
      border-radius: var(--radius-pill); background: none; color: var(--text-2); font: 13px var(--sans); cursor: pointer;
      transition: border-color var(--fast) var(--ease), color var(--fast) var(--ease);
    }
    .example:hover { border-color: var(--sunflower); color: var(--text); text-decoration: none; }
    .example.on { border-color: var(--tangerine); background: var(--accent-dim); color: var(--text); }
    .more { border-style: dashed; }
    .stage { max-width: 620px; padding-top: 11vh; }
    .stage .banner { margin-top: 16px; }
    .note-quote { margin-top: 10px; color: var(--sunflower); font: 18px/1.35 var(--hand); }
    .progress { display: flex; flex-direction: column; gap: 13px; margin: 26px 0 20px; padding: 0; list-style: none; }
    .progress li { display: flex; align-items: center; gap: 11px; color: var(--text-3); transition: color var(--medium) var(--ease); }
    .dot {
      display: grid; flex: none; width: 22px; height: 22px; place-items: center; border: 1.5px solid var(--border-strong);
      border-radius: 50% 46% 52% 48%; transition: background-color var(--medium) var(--ease);
    }
    .progress .active { color: var(--text); font-weight: 600; }
    .progress .active .dot { border-color: var(--tangerine); animation: pulse 1.2s infinite; background: var(--tangerine); }
    .progress .done { color: var(--text-2); }
    .progress .done .dot { border-color: var(--success); background: var(--success); color: var(--ink); }
    @keyframes pulse { 50% { opacity: 0.4; } }
    .questions { display: flex; flex-direction: column; gap: 18px; margin-top: 20px; }
    fieldset { display: flex; flex-direction: column; gap: 9px; margin: 0; padding: 16px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }
    legend { padding: 0 6px; font-weight: 600; }
    .row { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
    .end { justify-content: flex-end; }
    .between { justify-content: space-between; }
    .gap { margin-bottom: 14px; }
    .cols { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 16px; align-items: start; }
    .stack { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
    .tight { gap: 10px; }
    .side { position: sticky; top: 16px; }
    .part { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 16px; }
    .component { grid-template-columns: 92px minmax(0, 1fr); padding-bottom: 16px; border-bottom: 1px solid var(--border); }
    .purpose { color: var(--sunflower); font: 16px/1.25 var(--hand); }
    .list { margin: 5px 0 0; padding-left: 18px; font-size: 13px; }
    .specs { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 14px; margin: 0; font-size: 12px; }
    .specs dt { color: var(--text-3); }
    .specs dd { margin: 0; text-align: right; }
    .links { display: flex; flex-wrap: wrap; gap: 4px 14px; }
    .qty { display: flex; align-items: center; gap: 7px; }
    .qty input { width: 70px; min-height: 32px; padding: 3px 7px; font: 12px var(--mono); }
    .checks { display: flex; flex-direction: column; gap: 8px; margin: 8px 0 0; padding: 0; list-style: none; font-size: 12px; }
    .checks li { padding-left: 11px; border-left: 3px solid var(--border-strong); color: var(--text-2); }
    .checks .check-error { border-color: var(--flag-red); color: var(--text); }
    .checks .check-warning { border-color: var(--gold); }
    .wide { width: 100%; }
    .ack { display: flex; gap: 8px; align-items: flex-start; font-size: 12px; color: var(--text-2); }
    .ack input { margin-top: 3px; }
    @media (max-width: 1320px) { .doodle, .aside { display: none; } }
    @media (max-width: 960px) {
      .cols { grid-template-columns: 1fr; }
      .side { position: static; }
    }
    @media (max-width: 640px) {
      .hero { padding: 32px 16px; }
      .hero h1 { font-size: 34px; }
      .part { grid-template-columns: 1fr; }
      .component { grid-template-columns: 1fr; }
    }
  `,
})
export class AiCreatePage implements OnInit, OnDestroy {
  private readonly ai = inject(AiApi);
  private readonly i18n = inject(I18n);
  private readonly hardware = inject(HardwareApi);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly selectionChanges = new Subject<{ board: string; items: SelectionItems }>();
  private readonly subscription: Subscription;
  /** The user's latest choices while a save is in flight, so quick edits build on each other. */
  private pendingSelection: { board: string; items: SelectionItems } | null = null;

  /** Bound from the optional :draftId route parameter. */
  readonly draftId = input<string>();
  /** Bound from ?template=, set when arriving from the Templates page. */
  readonly template = input<string>();

  protected readonly examples = EXAMPLES;
  protected readonly status = signal<AIStatus | null>(null);
  protected readonly prompt = signal('');
  protected readonly draft = signal<Draft | null>(null);
  protected readonly busy = signal<Busy>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly catalogue = signal<ComponentSummary[]>([]);
  protected readonly answers = signal<Record<string, string>>({});
  protected readonly name = signal('');
  protected readonly description = signal('');
  protected readonly feedback = signal('');
  protected readonly acknowledged = signal(false);

  protected readonly proposal = computed(() => this.draft()?.proposal ?? null);
  protected readonly stages = computed(() => {
    const busy = this.busy();
    const group = busy ? STAGE_GROUPS[busy] : { done: 0, active: 0 };
    return STAGES.map((label, index) => ({
      label,
      state: index < group.done ? 'done' : index < group.active ? 'active' : 'waiting',
    }));
  });
  protected readonly canGenerate = computed(
    () => this.status()?.available === true && this.prompt().trim().length >= 10,
  );
  protected readonly boards = computed(() => this.catalogue().filter((c) => c.category === 'board'));
  protected readonly addable = computed(() => {
    const used = new Set(this.proposal()?.components.map((c) => c.detail.slug));
    return this.catalogue().filter((c) => c.category !== 'board' && c.buildable && !used.has(c.slug));
  });
  protected readonly allAssumptions = computed(() => [
    ...(this.draft()?.analysis?.assumptions ?? []),
    ...(this.proposal()?.assumptions ?? []),
  ]);
  protected readonly notableChecks = computed(() =>
    (this.proposal()?.report.checks ?? []).filter((c) => c.severity !== 'ok'),
  );
  protected readonly overallLabel = computed(() => {
    switch (this.proposal()?.report.status) {
      case 'compatible':
        return 'compatible';
      case 'incompatible':
        return 'incompatible';
      default:
        return 'compatible, with notes';
    }
  });
  protected readonly overallBadge = computed(() => {
    const status = this.proposal()?.report.status;
    if (status === 'incompatible') return 'badge badge-error';
    return status === 'compatible' ? 'badge badge-ok' : 'badge badge-warn';
  });
  protected readonly canConfirm = computed(() => {
    const proposal = this.proposal();
    if (!proposal || !this.name().trim() || this.busy()) return false;
    return proposal.report.status !== 'incompatible' || this.acknowledged();
  });

  constructor() {
    // Rapid edits cancel earlier requests, so the last selection always wins.
    this.subscription = this.selectionChanges
      .pipe(
        switchMap(({ board, items }) =>
          this.ai.updateSelection(this.draft()!.id, { board_slug: board, components: items }),
        ),
      )
      .subscribe({
        next: (draft) => {
          this.pendingSelection = null;
          this.actionError.set(null);
          this.draft.set(draft);
        },
        error: (error: unknown) => {
          this.pendingSelection = null;
          this.actionError.set(apiErrorMessage(error));
        },
      });
  }

  ngOnInit(): void {
    const starter = TEMPLATES.find((t) => t.id === this.template());
    if (starter) this.prompt.set(this.i18n.t(starter.prompt));
    this.ai.status().subscribe({
      next: (status) => this.status.set(status),
      error: (error: unknown) => this.actionError.set(apiErrorMessage(error)),
    });
    this.hardware.search({ ready: true, page_size: 100 }).subscribe({
      next: (page) => this.catalogue.set(page.items),
    });
    const id = this.draftId();
    if (id) {
      this.ai.get(id).subscribe({
        next: (draft) => this.adopt(draft, true),
        error: (error: unknown) => this.loadError.set(apiErrorMessage(error)),
      });
    }
  }

  ngOnDestroy(): void {
    this.subscription.unsubscribe();
  }

  protected badge(severity: Severity): string {
    const css: Record<Severity, string> = {
      ok: 'badge badge-ok',
      warning: 'badge badge-warn',
      unknown: 'badge',
      error: 'badge badge-error',
    };
    return css[severity];
  }

  protected label(severity: Severity): string {
    return STATUS_LABEL[severity];
  }

  protected keySpecs(detail: ComponentDetail, count: number) {
    return detail.specifications.filter((s) => !HIDDEN_SPECS.has(s.key)).slice(0, count);
  }

  protected generate(event: Event): void {
    event.preventDefault();
    if (!this.canGenerate()) return;
    this.actionError.set(null);
    this.run('analyzing', this.ai.create({ prompt: this.prompt().trim() }), (draft) => {
      this.location.replaceState(`/create/${draft.id}`);
      this.adopt(draft, true);
    });
  }

  protected setAnswer(id: string, value: string): void {
    this.answers.update((answers) => ({ ...answers, [id]: value }));
  }

  protected allAnswered(draft: Draft): boolean {
    return (draft.analysis?.clarifying_questions ?? []).every((q) => this.answers()[q.id]?.trim());
  }

  protected submitAnswers(event: Event, draft: Draft): void {
    event.preventDefault();
    if (!this.allAnswered(draft)) return;
    const answers = (draft.analysis?.clarifying_questions ?? []).map((q) => ({
      question: q.question,
      answer: this.answers()[q.id].trim(),
    }));
    this.answers.set({});
    this.run('analyzing', this.ai.analyze(draft.id, answers), (next) => this.adopt(next, true));
  }

  protected retry(draft: Draft): void {
    if (draft.analysis && draft.status !== 'created') {
      this.recommend(draft.id);
    } else {
      this.run('analyzing', this.ai.analyze(draft.id, []), (next) => this.adopt(next, true));
    }
  }

  protected reconsider(): void {
    const draft = this.draft();
    if (draft) this.recommend(draft.id, this.feedback().trim());
  }

  protected replaceBoard(slug: string): void {
    this.applySelection(slug, this.currentItems());
  }

  protected setQuantity(slug: string, quantity: number): void {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) return;
    this.applySelection(
      this.currentBoard(),
      this.currentItems().map((item) => (item.slug === slug ? { ...item, quantity } : item)),
    );
  }

  protected remove(slug: string): void {
    this.applySelection(
      this.currentBoard(),
      this.currentItems().filter((item) => item.slug !== slug),
    );
  }

  protected add(select: HTMLSelectElement): void {
    const slug = select.value;
    select.value = '';
    if (!slug) return;
    this.applySelection(this.currentBoard(), [
      ...this.currentItems(),
      { slug, quantity: 1, purpose: null, reason: null },
    ]);
  }

  protected confirm(): void {
    const draft = this.draft();
    if (!draft || !this.canConfirm()) return;
    this.busy.set('saving');
    this.actionError.set(null);
    this.ai
      .confirm(draft.id, {
        name: this.name(),
        description: this.description(),
        acknowledge_errors: this.acknowledged(),
      })
      .subscribe({
        next: (saved) => void this.router.navigate(['/projects', saved.project_id]),
        error: (error: unknown) => {
          this.busy.set(null);
          this.actionError.set(apiErrorMessage(error));
        },
      });
  }

  protected reset(): void {
    this.location.replaceState('/create');
    this.draft.set(null);
    this.loadError.set(null);
    this.actionError.set(null);
    this.feedback.set('');
    this.acknowledged.set(false);
    this.name.set('');
    this.description.set('');
  }

  private currentBoard(): string {
    return this.pendingSelection?.board ?? this.proposal()!.board.detail.slug;
  }

  private currentItems(): SelectionItems {
    if (this.pendingSelection) return this.pendingSelection.items;
    return (this.proposal()?.components ?? []).map((c) => ({
      slug: c.detail.slug,
      quantity: c.quantity,
      purpose: c.purpose,
      reason: c.reason,
    }));
  }

  private applySelection(board: string, items: SelectionItems): void {
    this.pendingSelection = { board, items };
    this.selectionChanges.next({ board, items });
  }

  private recommend(id: string, feedback?: string): void {
    this.run('recommending', this.ai.recommend(id, feedback), (draft) => {
      this.feedback.set('');
      this.adopt(draft, false);
    });
  }

  /** Takes in server state, and moves on to the next model step when one is due. */
  private adopt(draft: Draft, continueFlow: boolean): void {
    if (draft.status === 'confirmed' && draft.project_id) {
      void this.router.navigate(['/projects', draft.project_id], { replaceUrl: true });
      return;
    }
    this.draft.set(draft);
    if (draft.analysis && !this.name()) {
      this.name.set(draft.analysis.project_name);
      this.description.set(draft.analysis.description);
    }
    if (continueFlow && draft.status === 'analyzed' && !draft.error && !draft.proposal) {
      this.recommend(draft.id);
    }
  }

  private run(stage: Busy, request: Observable<Draft>, next: (draft: Draft) => void): void {
    this.busy.set(stage);
    this.actionError.set(null);
    request.subscribe({
      next: (draft) => {
        this.busy.set(null);
        next(draft);
      },
      error: (error: unknown) => {
        this.busy.set(null);
        this.actionError.set(
          apiErrorCode(error) === 'ai_not_configured'
            ? 'AI generation is not set up on this server yet.'
            : apiErrorMessage(error),
        );
      },
    });
  }
}

type SelectionItems = { slug: string; quantity: number; purpose?: string | null; reason?: string | null }[];
