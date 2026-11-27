import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal } from '@angular/core';
import {
  AdminApi,
  AdminInviteCreated,
  AdminOrganizationDetail,
  AdminOrganizationEventPage,
  AdminPlan,
  apiErrorMessage,
  TrialSettings,
} from '../../../../../src/app/core/api';
import { LocalDatePipe, TranslatePipe } from '../../../../../src/app/core/i18n';
import { Spinner } from '../../../../../src/app/shared/loading';
import { CountPipe } from '../shared';

/** The server's default when an evaluation sets no lookup limit (services/trials.py). */
export const DEFAULT_DAILY_LOOKUPS = 2000;

/** yyyy-mm-dd for a date input, in the reader's time zone. */
export function dateInput(value: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** The end of that day in the reader's time zone, as the server wants it. */
export function endOfDay(day: string): string {
  return new Date(`${day}T23:59:59`).toISOString();
}

export function inDays(days: number): string {
  return dateInput(new Date(Date.now() + days * 86_400_000));
}

function whole(value: string): number | null {
  const n = Number(value.replace(/[^\d]/g, ''));
  return value.trim() && Number.isFinite(n) ? n : null;
}

/** The form's fields as the server's trial settings. */
export function trialFrom(form: { ends: string; downloads: boolean; lookups: string; ai: string }): TrialSettings {
  return {
    ends_at: endOfDay(form.ends),
    downloads: form.downloads,
    daily_lookups: whole(form.lookups),
    ai_daily_tokens: whole(form.ai),
  };
}

/** What an event in an organization's log says, in English; the template translates it. */
const EVENTS: Record<string, string> = {
  'project.created': 'created the project',
  'project.deleted': 'deleted the project',
  'project.visibility': 'changed who can see the project',
  'project.exported': 'downloaded the project file of',
  'project.imported': 'opened a project file as',
  'ai.used': 'used AI assistance with',
  'security.changed': 'changed the security settings of',
  'member.joined': 'joined as',
  'member.left': 'left as',
  'member.removed': 'removed the member',
  'member.role': 'changed the role of',
  'member.owner': 'made owner',
  'invite.created': 'created an invite link for',
  download: 'downloaded',
  'trial.download_blocked': 'was refused a download of',
  'trial.lookup_limit': 'reached the daily lookup limit for the',
};

/** Events worth a second look on an evaluation. */
const WARNINGS = new Set(['trial.download_blocked', 'trial.lookup_limit']);

/** Shows a join link once, to copy and send. */
@Component({
  selector: 'bo-invite-link',
  imports: [TranslatePipe, LocalDatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="invite" data-testid="invite-link">
      <p class="small">{{ 'Send this link to the person at the company. It works until {date}, and it is shown only once.' | t: { date: (link().expires_at | localDate) } }}</p>
      <div class="copy">
        <input class="mono" readonly [value]="link().url" [attr.aria-label]="'Join link' | t" (focus)="$any($event.target).select()" />
        <button type="button" class="btn" (click)="copy()">{{ (copied() ? 'Copied' : 'Copy') | t }}</button>
      </div>
    </div>
  `,
  styles: `
    .invite { display: flex; flex-direction: column; gap: 6px; padding: 10px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface-2); }
    .invite p { margin: 0; }
    .copy { display: flex; gap: 6px; }
    .copy input { flex: 1; min-width: 0; font-size: 12px; }
  `,
})
export class InviteLink {
  readonly link = input.required<AdminInviteCreated>();
  protected readonly copied = signal(false);

  protected copy(): void {
    void navigator.clipboard?.writeText(this.link().url).then(() => this.copied.set(true));
  }
}

/** Sets up a company's evaluation: an organization on trial, and a join link for its first person. */
@Component({
  selector: 'bo-new-evaluation',
  imports: [TranslatePipe, Spinner, InviteLink, CountPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel new" data-testid="new-evaluation">
      <h2>{{ 'New company evaluation' | t }}</h2>
      @if (made(); as m) {
        <p>{{ '{name} is set up for an evaluation.' | t: { name: m.organization.name } }}</p>
        <bo-invite-link [link]="m.invite" />
        <div class="actions">
          <button type="button" class="btn btn-primary" (click)="done.emit(m.organization.id)">{{ 'Open it' | t }}</button>
        </div>
      } @else {
        <p class="small muted">{{ 'The company gets its own organization on trial. People join it with the link you send; nobody else can see its projects.' | t }}</p>
        <form (submit)="$event.preventDefault(); create()">
          <div class="grid">
            <label class="field"><span>{{ 'Company' | t }}</span><input data-testid="eval-name" required minlength="2" maxlength="120" [value]="name()" (input)="name.set($any($event.target).value)" /></label>
            <label class="field"><span>{{ 'Website' | t }}</span><input maxlength="300" [value]="website()" (input)="website.set($any($event.target).value)" /></label>
            <label class="field"><span>{{ 'Country' | t }}</span><input maxlength="80" [value]="country()" (input)="country.set($any($event.target).value)" /></label>
            <label class="field"><span>{{ 'Plan' | t }}</span>
              <select (change)="plan.set($any($event.target).value)">
                @for (p of plans(); track p.code) { <option [value]="p.code" [selected]="p.code === plan()">{{ p.name | t }}</option> }
              </select>
            </label>
            <label class="field"><span>{{ 'Ends on' | t }}</span><input type="date" data-testid="eval-ends" required [min]="today" [value]="ends()" (input)="ends.set($any($event.target).value)" /></label>
            <label class="field"><span>{{ 'First person joins as' | t }}</span>
              <select (change)="role.set($any($event.target).value)">
                <option value="admin" [selected]="role() === 'admin'">{{ 'Admin: can invite their colleagues' | t }}</option>
                <option value="member" [selected]="role() === 'member'">{{ 'Member' | t }}</option>
              </select>
            </label>
            <label class="field"><span>{{ 'Lookups a day, each' | t }}</span><input inputmode="numeric" [placeholder]="defaultLookups | count" [value]="lookups()" (input)="lookups.set($any($event.target).value)" /></label>
            <label class="field"><span>{{ 'AI tokens a day, each' | t }}</span><input inputmode="numeric" [placeholder]="'Plan limit' | t" [value]="ai()" (input)="ai.set($any($event.target).value)" /></label>
          </div>
          <label class="check"><input type="checkbox" [checked]="downloads()" (change)="downloads.set($any($event.target).checked)" /> {{ 'Allow downloads: factory files, KiCad projects and project files' | t }}</label>
          @if (error(); as message) { <p class="banner banner-error" role="alert">{{ message | t }}</p> }
          <div class="actions">
            <button type="button" class="btn" (click)="done.emit(null)">{{ 'Cancel' | t }}</button>
            <button type="submit" class="btn btn-primary" data-testid="eval-create" [disabled]="busy() || name().trim().length < 2 || !ends()">@if (busy()) { <app-spinner /> } {{ 'Create and make a join link' | t }}</button>
          </div>
        </form>
      }
    </section>
  `,
  styles: `
    .new { display: flex; flex-direction: column; gap: 12px; padding: 16px; margin-bottom: 16px; }
    .new h2 { font-size: 18px; }
    .new p { margin: 0; }
    form { display: flex; flex-direction: column; gap: 12px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; }
    .check { display: flex; align-items: center; gap: 8px; font-size: 13px; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
    @media (max-width: 640px) { .grid { grid-template-columns: 1fr; } }
  `,
})
export class NewEvaluation {
  private readonly admin = inject(AdminApi);
  readonly plans = input.required<AdminPlan[]>();
  /** The new organization's id once it's open, or null on cancel. */
  readonly done = output<string | null>();

  protected readonly today = dateInput(new Date());
  protected readonly defaultLookups = DEFAULT_DAILY_LOOKUPS;
  protected readonly name = signal('');
  protected readonly website = signal('');
  protected readonly country = signal('');
  protected readonly plan = signal('team');
  protected readonly ends = signal(inDays(30));
  protected readonly role = signal<'admin' | 'member'>('admin');
  protected readonly lookups = signal('');
  protected readonly ai = signal('');
  protected readonly downloads = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly made = signal<{ organization: AdminOrganizationDetail; invite: AdminInviteCreated } | null>(null);

  constructor() {
    effect(() => {
      const codes = this.plans().map((p) => p.code);
      if (codes.length && !codes.includes(this.plan())) this.plan.set(codes[0]);
    });
  }

  protected create(): void {
    this.busy.set(true);
    this.error.set(null);
    this.admin
      .createEvaluation({
        name: this.name().trim(),
        website: this.website().trim() || null,
        country: this.country().trim() || null,
        plan_code: this.plan(),
        invite_role: this.role(),
        trial: trialFrom({ ends: this.ends(), downloads: this.downloads(), lookups: this.lookups(), ai: this.ai() }),
      })
      .subscribe({
        next: (made) => {
          this.busy.set(false);
          this.made.set(made);
        },
        error: (error: unknown) => {
          this.busy.set(false);
          this.error.set(apiErrorMessage(error));
        },
      });
  }
}

/** An organization's evaluation: its end date and limits, join links, and its activity. */
@Component({
  selector: 'bo-trial',
  imports: [TranslatePipe, LocalDatePipe, Spinner, InviteLink, CountPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="trial" data-testid="trial">
      <h3>{{ 'Evaluation' | t }}</h3>
      @if (org().trial; as tr) {
        @if (tr.ended) {
          <p class="banner banner-warn">{{ 'Ended on {date}. Members can only sign in, see the organization and leave it.' | t: { date: (tr.ends_at | localDate) } }}</p>
        } @else {
          <p class="small">{{ 'Until {date}.' | t: { date: (tr.ends_at | localDate) } }} {{ (tr.downloads ? 'Downloads allowed.' : 'No downloads.') | t }}</p>
        }
      } @else if (!editing()) {
        <p class="small muted">{{ 'Not on an evaluation: no trial limits apply.' | t }}</p>
      }

      @if (editing()) {
        <form (submit)="$event.preventDefault(); save()">
          <label class="field"><span>{{ 'Ends on' | t }}</span><input type="date" data-testid="trial-ends" required [value]="ends()" (input)="ends.set($any($event.target).value)" /></label>
          <label class="field"><span>{{ 'Lookups a day, each' | t }}</span><input inputmode="numeric" [placeholder]="defaultLookups | count" [value]="lookups()" (input)="lookups.set($any($event.target).value)" /></label>
          <label class="field"><span>{{ 'AI tokens a day, each' | t }}</span><input inputmode="numeric" [placeholder]="'Plan limit' | t" [value]="ai()" (input)="ai.set($any($event.target).value)" /></label>
          <label class="check"><input type="checkbox" [checked]="downloads()" (change)="downloads.set($any($event.target).checked)" /> {{ 'Allow downloads' | t }}</label>
          <div class="actions">
            <button type="button" class="btn" (click)="editing.set(false)">{{ 'Cancel' | t }}</button>
            <button type="submit" class="btn btn-primary" data-testid="trial-save" [disabled]="busy() || !ends()">@if (busy()) { <app-spinner /> } {{ 'Save evaluation' | t }}</button>
          </div>
        </form>
      } @else {
        <div class="actions start">
          <button type="button" class="btn" data-testid="trial-edit" (click)="edit()">{{ (org().trial ? 'Change' : 'Put on evaluation') | t }}</button>
          @if (org().trial && !org().trial!.ended) { <button type="button" class="btn" [disabled]="busy()" (click)="endNow()">{{ 'End now' | t }}</button> }
          @if (org().trial) { <button type="button" class="btn" [disabled]="busy()" (click)="remove()">{{ 'Make it a normal organization' | t }}</button> }
        </div>
      }

      <h3>{{ 'Join links' | t }}</h3>
      <div class="actions start">
        <select #role [attr.aria-label]="'Role' | t">
          <option value="admin">{{ 'Admin' | t }}</option>
          <option value="member" selected>{{ 'Member' | t }}</option>
        </select>
        <button type="button" class="btn" data-testid="make-invite" [disabled]="busy()" (click)="invite($any(role.value))">{{ 'Make a join link' | t }}</button>
      </div>
      @if (link(); as l) { <bo-invite-link [link]="l" /> }

      <h3>{{ 'Activity' | t }}</h3>
      @if (events(); as page) {
        @if (page.items.length) {
          <ul class="events" data-testid="org-events">
            @for (e of page.items; track e.id) {
              <li [class.warn]="warning(e.action)">
                <span><strong>{{ e.actor_username }}</strong> {{ describe(e.action) | t }} {{ e.target_label }}@if (e.detail['file']) { <span class="faint"> ({{ e.detail['file'] }})</span> }</span>
                <span class="small faint">{{ e.created_at | localDate: 'MMM d, y HH:mm' }}</span>
              </li>
            }
          </ul>
          @if (page.items.length < page.total) { <button type="button" class="btn" (click)="more()">{{ 'Show more' | t }}</button> }
        } @else {
          <p class="small muted">{{ 'Nothing yet.' | t }}</p>
        }
      }
    </section>
  `,
  styles: `
    .trial { display: flex; flex-direction: column; gap: 10px; }
    .trial p { margin: 0; }
    h3 { margin: 6px 0 0; font-size: 14px; color: var(--text-2); }
    form { display: flex; flex-direction: column; gap: 10px; }
    .check { display: flex; align-items: center; gap: 8px; font-size: 13px; }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
    .actions.start { justify-content: flex-start; }
    .events { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; font-size: 13px; max-height: 320px; overflow: auto; }
    .events li { display: flex; flex-direction: column; gap: 2px; padding: 6px 8px; border-radius: var(--radius); }
    .events li.warn { background: color-mix(in srgb, var(--warn, #d08700) 14%, transparent); }
  `,
})
export class TrialSection {
  private readonly admin = inject(AdminApi);
  readonly org = input.required<AdminOrganizationDetail>();
  readonly changed = output<AdminOrganizationDetail>();
  readonly failed = output<string>();

  protected readonly defaultLookups = DEFAULT_DAILY_LOOKUPS;
  protected readonly editing = signal(false);
  protected readonly ends = signal('');
  protected readonly lookups = signal('');
  protected readonly ai = signal('');
  protected readonly downloads = signal(false);
  protected readonly busy = signal(false);
  protected readonly link = signal<AdminInviteCreated | null>(null);
  protected readonly events = signal<AdminOrganizationEventPage | null>(null);
  private page = 1;

  constructor() {
    effect(() => {
      const id = this.org().id;
      this.editing.set(false);
      this.link.set(null);
      this.page = 1;
      this.admin.organizationEvents(id, 1).subscribe({ next: (page) => this.events.set(page) });
    });
  }

  protected describe(action: string): string {
    return EVENTS[action] ?? 'did something with';
  }

  protected warning(action: string): boolean {
    return WARNINGS.has(action);
  }

  protected edit(): void {
    const tr = this.org().trial;
    this.ends.set(tr && !tr.ended ? dateInput(new Date(tr.ends_at)) : inDays(30));
    this.lookups.set(tr && tr.daily_lookups !== DEFAULT_DAILY_LOOKUPS ? String(tr.daily_lookups) : '');
    this.ai.set(tr?.ai_daily_tokens != null ? String(tr.ai_daily_tokens) : '');
    this.downloads.set(tr?.downloads ?? false);
    this.editing.set(true);
  }

  protected save(): void {
    this.patch(trialFrom({ ends: this.ends(), downloads: this.downloads(), lookups: this.lookups(), ai: this.ai() }));
  }

  protected endNow(): void {
    const tr = this.org().trial!;
    this.patch({ ends_at: new Date().toISOString(), downloads: tr.downloads, daily_lookups: tr.daily_lookups, ai_daily_tokens: tr.ai_daily_tokens });
  }

  protected remove(): void {
    this.patch(null);
  }

  protected invite(role: 'admin' | 'member'): void {
    this.busy.set(true);
    this.admin.createInvite(this.org().id, role).subscribe({
      next: (link) => {
        this.busy.set(false);
        this.link.set(link);
        this.reloadEvents();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.failed.emit(apiErrorMessage(error));
      },
    });
  }

  protected more(): void {
    this.page += 1;
    this.admin.organizationEvents(this.org().id, this.page).subscribe({
      next: (page) => this.events.update((current) => (current ? { ...page, items: [...current.items, ...page.items] } : page)),
    });
  }

  private reloadEvents(): void {
    this.page = 1;
    this.admin.organizationEvents(this.org().id, 1).subscribe({ next: (page) => this.events.set(page) });
  }

  private patch(trial: TrialSettings | null): void {
    this.busy.set(true);
    this.admin.updateOrganization(this.org().id, { trial }).subscribe({
      next: (detail) => {
        this.busy.set(false);
        this.editing.set(false);
        this.changed.emit(detail);
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.failed.emit(apiErrorMessage(error));
      },
    });
  }
}
