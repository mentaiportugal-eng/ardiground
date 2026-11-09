import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { apiErrorMessage, HardwareApi, SubmissionIn, SubmissionOut } from '../core/api';
import { LocalDatePipe, TranslatePipe } from '../core/i18n';

const KINDS: { value: SubmissionIn['kind']; label: string }[] = [
  { value: 'new_product', label: 'New product' },
  { value: 'missing_spec', label: 'Missing specification' },
  { value: 'pinout_correction', label: 'Pinout correction' },
  { value: 'cad_model', label: 'CAD model' },
  { value: 'circuit_symbol', label: 'Circuit symbol' },
  { value: 'simulation_model', label: 'Simulation model' },
];

@Component({
  selector: 'app-hardware-contribute',
  imports: [RouterLink, TranslatePipe, LocalDatePipe],
  template: `
    <div class="page narrow">
      <p class="crumb"><a routerLink="/hardware">{{ 'Hardware Library' | t }}</a></p>
      <header class="page-head">
        <div>
          <h1>{{ 'Contribute hardware data' | t }}</h1>
          <p>{{ 'A reviewer checks every submission against its source. Until then, nothing changes in the library.' | t }}</p>
        </div>
      </header>
      @if (error(); as message) {
        <p class="banner banner-error" role="alert">{{ message | t }}</p>
      }
      @if (sent()) {
        <p class="banner banner-info" role="status">{{ 'Thanks. Your submission is waiting for review.' | t }}</p>
      }

      <form class="panel panel-body form" (submit)="submit($event)">
        <label class="field"><span>{{ 'What are you adding?' | t }}</span>
          <select name="kind" [value]="kind()" (change)="kind.set($any($event.target).value)">
            @for (k of kinds; track k.value) { <option [value]="k.value" [selected]="k.value === kind()">{{ k.label | t }}</option> }
          </select>
        </label>
        @if (kind() === 'new_product') {
          <div class="row">
            <label class="field"><span>{{ 'Manufacturer' | t }}</span><input name="manufacturer" required maxlength="120" #maker /></label>
            <label class="field"><span>{{ 'Model' | t }}</span><input name="model" required maxlength="120" #model /></label>
          </div>
          <label class="field"><span>{{ 'Category' | t }}</span>
            <select name="category">
              @for (c of categories; track c) { <option [value]="c">{{ c | t }}</option> }
            </select>
          </label>
        } @else {
          <label class="field"><span>{{ 'Product (its ID in the page address)' | t }}</span>
            <input name="component_slug" required maxlength="80" [value]="product()" />
          </label>
        }
        <label class="field"><span>{{ 'Title' | t }}</span><input name="title" required minlength="3" maxlength="160" /></label>
        <label class="field"><span>{{ 'Details' | t }}</span><textarea name="details" required minlength="3" maxlength="4000" rows="4"></textarea></label>
        <label class="field"><span>{{ 'Source (https link to a datasheet or manufacturer page)' | t }}</span>
          <input name="source_url" type="url" required pattern="https://.*" /></label>
        <div><button class="btn btn-primary" type="submit" [disabled]="busy()">{{ 'Submit for review' | t }}</button></div>
      </form>

      <h2 class="section-title">{{ isReviewer() ? ('Waiting for review' | t) : ('Your submissions' | t) }}</h2>
      @for (s of list(); track s.id) {
        <article class="panel panel-body item">
          <div class="top">
            <strong>{{ s.title | t }}</strong>
            <span class="badge" [class.badge-ok]="s.status === 'approved'" [class.badge-error]="s.status === 'rejected'">{{ s.status | t }}</span>
          </div>
          <p class="muted small">{{ kindLabel(s.kind) | t }}@if (s.component_slug) { · <span class="mono">{{ s.component_slug | t }}</span> } · {{ s.created_at | localDate: 'MMM d, y' }}</p>
          <p>{{ s.details | t }}</p>
          <p class="small"><a [href]="s.source_url" target="_blank" rel="noopener noreferrer">{{ 'Source' | t }}</a></p>
          @if (s.reviewer_note) { <p class="small muted">{{ 'Reviewer:' | t }} {{ s.reviewer_note | t }}</p> }
          @if (isReviewer() && s.status === 'pending') {
            <label class="field"><span>{{ 'Note to the contributor' | t }}</span><input #note maxlength="2000" /></label>
            <div class="row-buttons">
              <button type="button" class="btn btn-primary" (click)="decide(s, 'approved', note.value)">{{ 'Approve' | t }}</button>
              <button type="button" class="btn" (click)="decide(s, 'rejected', note.value)">{{ 'Reject' | t }}</button>
            </div>
          }
        </article>
      } @empty {
        <p class="muted">{{ 'Nothing here yet.' | t }}</p>
      }
    </div>
  `,
  styles: `
    .narrow { max-width: 720px; }
    .crumb { margin-bottom: 10px; font-size: 13px; }
    .banner { margin-bottom: 14px; }
    .form { display: flex; flex-direction: column; gap: 12px; }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    textarea { width: 100%; resize: vertical; }
    .section-title { margin: 26px 0 10px; font: 600 16px var(--sans); }
    .item { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; font-size: 13px; }
    .item p { margin: 0; overflow-wrap: anywhere; }
    .top { display: flex; justify-content: space-between; gap: 10px; }
    .row-buttons { display: flex; gap: 6px; }
    @media (max-width: 560px) { .row { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class HardwareContributePage implements OnInit {
  private readonly hardware = inject(HardwareApi);
  private readonly route = inject(ActivatedRoute);

  protected readonly kinds = KINDS;
  protected readonly categories = ['sensor', 'board', 'display', 'actuator', 'input', 'communication', 'component', 'power', 'motor_driver', 'prototyping', 'kit', 'robotics', 'sbc', 'microcontroller'];
  protected readonly kind = signal<SubmissionIn['kind']>('new_product');
  protected readonly product = signal('');
  protected readonly list = signal<SubmissionOut[]>([]);
  protected readonly isReviewer = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly sent = signal(false);
  protected readonly busy = signal(false);
  protected readonly labels = computed(() => new Map(KINDS.map((k) => [k.value as string, k.label])));

  ngOnInit(): void {
    const product = this.route.snapshot.queryParamMap.get('product');
    if (product) {
      this.product.set(product);
      this.kind.set('missing_spec');
    }
    this.refresh();
  }

  protected kindLabel(kind: string): string {
    return this.labels().get(kind) ?? kind;
  }

  protected submit(event: Event): void {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const text = (name: string): string | null => {
      const value = data.get(name);
      return typeof value === 'string' && value.trim() ? value.trim() : null;
    };
    this.busy.set(true);
    this.sent.set(false);
    this.error.set(null);
    this.hardware
      .submit({
        kind: this.kind(),
        title: text('title') ?? '',
        details: text('details') ?? '',
        source_url: text('source_url') ?? '',
        component_slug: text('component_slug'),
        manufacturer: text('manufacturer'),
        model: text('model'),
        category: text('category'),
      })
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.sent.set(true);
          form.reset();
          this.refresh();
        },
        error: (error: unknown) => {
          this.busy.set(false);
          this.error.set(apiErrorMessage(error));
        },
      });
  }

  protected decide(item: SubmissionOut, decision: 'approved' | 'rejected', note: string): void {
    this.error.set(null);
    this.hardware.review(item.id, decision, note).subscribe({
      next: () => this.refresh(),
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }

  private refresh(): void {
    this.hardware.submissions().subscribe({
      next: (result) => {
        this.list.set(result.items);
        this.isReviewer.set(result.is_reviewer);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }
}
