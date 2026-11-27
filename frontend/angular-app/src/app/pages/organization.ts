import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, Organization, OrganizationCreate, OrganizationsApi, OrgEvent, OrgInvite, OrgMember, OrgSecurity, Plan } from '../core/api';
import { AuthService } from '../core/auth';
import { I18n, LocalDatePipe, TranslatePipe } from '../core/i18n';
import { SkeletonLines, Spinner } from '../shared/loading';
import { ORG_SIZES, OrganizationForm, PlanPicker, planFacts } from './organization-form';

/** What an event in the activity log says happened. */
const ACTIONS: Record<string, string> = {
  'project.created': 'created the project',
  'project.deleted': 'deleted the project',
  'project.visibility': 'changed who can see the project',
  'project.exported': 'exported the project',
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

@Component({
  selector: 'app-organization',
  imports: [TranslatePipe, LocalDatePipe, OrganizationForm, PlanPicker, Spinner, SkeletonLines],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1>{{ org()?.name ?? (loaded() ? ('Upgrade to Enterprise' | t) : ('Organization' | t)) }}</h1>
          @if (org(); as o) {
            <p>{{ o.plan.name | t }} · {{ roleLabel(o.your_role) | t }} · {{ (o.member_count === 1 ? '1 member' : '{count} members') | t: { count: o.member_count } }}</p>
          } @else if (loaded()) {
            <p>{{ 'You are on the Individual plan.' | t }}</p>
          }
        </div>
      </header>
      @if (error(); as message) { <p class="banner banner-error" role="alert">{{ message | t }}</p> }
      @if (notice(); as message) { <p class="banner banner-info" role="status">{{ message | t }}</p> }

      @if (!loaded()) {
        <div class="panel pad"><app-skeleton-lines [lines]="5" /></div>
      } @else if (!org()) {
        <section class="panel" data-testid="upgrade">
          <div class="panel-title"><h2>{{ 'Enterprise account' | t }}</h2></div>
          <div class="panel-body">
            <p class="muted">{{ 'Upgrading creates an organization for your company, school or team. You become its owner and can invite people. Your projects stay yours.' | t }}</p>
            <app-organization-form [plans]="plans()" [busy]="busy()" [error]="formError()" submitLabel="Upgrade to Enterprise" (created)="create($event)" />
          </div>
        </section>
      } @else {
        @let o = org()!;
        @if (o.custom_pending) {
          <p class="banner banner-warn" role="status">{{ 'You chose Enterprise Custom. The Ardiground team will set your limits; until then, the limits below apply.' | t }}</p>
        }
        <div class="cols">
          <section class="panel">
            <div class="panel-title"><h2>{{ 'Details' | t }}</h2></div>
            <form class="panel-body details" (submit)="$event.preventDefault(); save(name.value, website.value, size.value, country.value)">
              <label class="field"><span>{{ 'Organization name' | t }}</span>
                <input #name required minlength="2" maxlength="120" [value]="o.name" [readOnly]="!manager()" />
              </label>
              <label class="field"><span>{{ 'Website' | t }}</span>
                <input #website maxlength="300" [value]="o.website ?? ''" [readOnly]="!manager()" />
              </label>
              <div class="row">
                <label class="field"><span>{{ 'Team size' | t }}</span>
                  <select #size [disabled]="!manager()">
                    <option value="" [selected]="!o.size">{{ 'Not set' | t }}</option>
                    @for (s of sizes; track s) { <option [value]="s" [selected]="s === o.size">{{ s }} {{ 'people' | t }}</option> }
                  </select>
                </label>
                <label class="field"><span>{{ 'Country' | t }}</span>
                  <input #country maxlength="80" [value]="o.country ?? ''" [readOnly]="!manager()" />
                </label>
              </div>
              @if (manager()) {
                <div class="actions"><button type="submit" class="btn" [disabled]="busy()">{{ 'Save details' | t }}</button></div>
              }
            </form>
          </section>

          <section class="panel">
            <div class="panel-title"><h2>{{ 'Plan' | t }}</h2></div>
            <div class="panel-body">
              <ul class="limits">
                @for (fact of limitFacts(); track fact) { <li>{{ fact | t }}</li> }
              </ul>
              @if (o.your_role === 'owner') {
                <p class="small muted">{{ 'Change plan:' | t }}</p>
                <app-plan-picker [plans]="enterprisePlans()" [selected]="o.plan.code" [disabled]="busy()" (picked)="changePlan($event)" />
              } @else {
                <p class="small muted">{{ 'Only the owner can change the plan.' | t }}</p>
              }
            </div>
          </section>
        </div>

        <section class="panel" data-testid="org-security">
          <div class="panel-title"><h2>{{ 'Security' | t }}</h2></div>
          <div class="panel-body security">
            <label class="switch">
              <input type="checkbox" data-testid="allow-public" [checked]="o.allow_public_sharing" [disabled]="!manager() || busy()"
                (change)="setSecurity({ allow_public_sharing: $any($event.target).checked })" />
              <span><strong>{{ 'Members can make projects public' | t }}</strong>
                <small>{{ 'When this is off, every project stays private to its owner, and a public link can’t be made.' | t }}</small></span>
            </label>
            <label class="switch">
              <input type="checkbox" data-testid="allow-ai" [checked]="o.allow_ai" [disabled]="!manager() || busy()"
                (change)="setSecurity({ allow_ai: $any($event.target).checked })" />
              <span><strong>{{ 'Members can use AI assistance' | t }}</strong>
                <small>{{ 'When this is off, nothing a member writes or builds is sent to an AI model.' | t }}</small></span>
            </label>
            @if (!manager()) { <p class="small muted">{{ 'Only owners and admins can change these.' | t }}</p> }
          </div>
        </section>

        @if (manager()) {
          <section class="panel" data-testid="org-activity">
            <div class="panel-title"><h2>{{ 'Activity' | t }}</h2><span class="small faint">{{ 'Who did what, newest first. Project contents are never logged.' | t }}</span></div>
            <ul class="activity">
              @for (e of events(); track e.id) {
                <li>
                  <span class="mono small faint">{{ e.created_at | localDate: 'MMM d, HH:mm' }}</span>
                  <span class="who">{{ e.actor_username }}</span>
                  <span>{{ actionLabel(e.action) | t }}</span>
                  <span class="target">{{ e.target_label }}</span>
                </li>
              } @empty { <li class="small faint">{{ 'Nothing has happened yet.' | t }}</li> }
            </ul>
          </section>
        }

        <section class="panel">
          <div class="panel-title"><h2>{{ 'Members' | t }}</h2><span class="mono small faint">{{ o.member_count }}@if (o.limits.max_members) { / {{ o.limits.max_members }} }</span></div>
          <ul class="members">
            @for (m of members(); track m.id) {
              <li [attr.data-member]="m.username">
                @if (m.avatar_url) { <img [src]="m.avatar_url" alt="" width="30" height="30" /> } @else { <span class="initial" aria-hidden="true">{{ m.username[0].toUpperCase() }}</span> }
                <span class="who">
                  <span class="name">{{ m.display_name ?? m.username }} @if (m.is_you) { <span class="badge">{{ 'You' | t }}</span> }</span>
                  <span class="mono small faint">{{ m.username }} · {{ 'joined' | t }} {{ m.joined_at | localDate }}@if (m.ai_tokens_24h !== null && m.ai_tokens_24h !== undefined) { · {{ 'AI 24h:' | t }} {{ m.ai_tokens_24h.toLocaleString() }}@if (o.limits.ai_daily_tokens_per_member) { / {{ o.limits.ai_daily_tokens_per_member.toLocaleString() }} } }</span>
                </span>
                @if (o.your_role === 'owner' && m.role !== 'owner') {
                  <select [attr.aria-label]="('Role of ' | t) + m.username" [disabled]="busy()" (change)="setRole(m, $any($event.target).value)">
                    <option value="member" [selected]="m.role === 'member'">{{ 'Member' | t }}</option>
                    <option value="admin" [selected]="m.role === 'admin'">{{ 'Admin' | t }}</option>
                  </select>
                } @else {
                  <span class="badge" [class.badge-accent]="m.role === 'owner'">{{ roleLabel(m.role) | t }}</span>
                }
                <span class="member-actions">
                  @if (o.your_role === 'owner' && !m.is_you) {
                    <button type="button" class="btn small-btn" [disabled]="busy()" (click)="makeOwner(m)">{{ 'Make owner' | t }}</button>
                  }
                  @if (canRemove(m)) {
                    <button type="button" class="btn small-btn" [disabled]="busy()" (click)="remove(m)">{{ 'Remove' | t }}</button>
                  }
                </span>
              </li>
            }
          </ul>
        </section>

        @if (manager()) {
          <section class="panel">
            <div class="panel-title"><h2>{{ 'Invite links' | t }}</h2></div>
            <div class="panel-body invites">
              <p class="small muted">{{ 'Anyone with a link can join while it is open, for 7 days, as long as the plan has room. They sign in with GitHub first.' | t }}</p>
              <div class="new-invite">
                @if (o.your_role === 'owner') {
                  <select [attr.aria-label]="'Joins as' | t" (change)="inviteRole.set($any($event.target).value)">
                    <option value="member">{{ 'Joins as member' | t }}</option>
                    <option value="admin">{{ 'Joins as admin' | t }}</option>
                  </select>
                }
                <button type="button" class="btn btn-primary" data-testid="create-invite" [disabled]="busy()" (click)="createInvite(o.your_role === 'owner' ? inviteRole() : 'member')">
                  {{ 'Create invite link' | t }}
                </button>
              </div>
              @if (newLink(); as link) {
                <div class="link" data-testid="invite-link">
                  <input readonly [value]="link" [attr.aria-label]="'Invite link' | t" (focus)="$any($event.target).select()" />
                  <button type="button" class="btn" (click)="copy(link)">{{ copied() ? ('Copied' | t) : ('Copy' | t) }}</button>
                </div>
                <p class="small faint">{{ 'Copy it now: for safety, it is shown only once.' | t }}</p>
              }
              @if (invites().length) {
                <ul class="open-invites">
                  @for (i of invites(); track i.id) {
                    <li>
                      <span>{{ (i.role === 'admin' ? 'Admin link' : 'Member link') | t }}</span>
                      <span class="small faint">{{ 'expires' | t }} {{ i.expires_at | localDate }} · {{ '{count} joined' | t: { count: i.uses } }}</span>
                      <button type="button" class="btn small-btn" [disabled]="busy()" (click)="revoke(i)">{{ 'Turn off' | t }}</button>
                    </li>
                  }
                </ul>
              }
            </div>
          </section>
        }

        <section class="panel leave">
          <div class="panel-body">
            @if (confirmLeave()) {
              <p>{{ (o.your_role === 'owner' && o.member_count === 1 ? 'Leaving deletes the organization, because you are its only member. Your projects stay yours.' : 'Leave this organization? Your projects stay yours.') | t }}</p>
              <div class="actions">
                <button type="button" class="btn" (click)="confirmLeave.set(false)">{{ 'Cancel' | t }}</button>
                <button type="button" class="btn btn-danger" data-testid="confirm-leave" [disabled]="busy()" (click)="leave()">@if (busy()) { <app-spinner /> } {{ 'Leave' | t }}</button>
              </div>
            } @else {
              <button type="button" class="btn" data-testid="leave" (click)="confirmLeave.set(true)">{{ 'Leave organization' | t }}</button>
            }
          </div>
        </section>
      }
    </div>
  `,
  styles: `
    .banner { margin-bottom: 14px; }
    .pad { padding: 18px; }
    .muted { margin: 0 0 14px; }
    .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: start; margin-bottom: 16px; }
    .details { display: flex; flex-direction: column; gap: 12px; }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
    .limits { margin: 0 0 12px; padding-left: 18px; }
    section.panel { margin-bottom: 16px; }
    .security { display: flex; flex-direction: column; gap: 14px; }
    .switch { display: flex; align-items: flex-start; gap: 12px; cursor: pointer; }
    .switch input { flex: none; width: 18px; height: 18px; margin-top: 2px; accent-color: var(--accent, var(--tangerine)); }
    .switch span { display: flex; flex-direction: column; gap: 2px; }
    .switch small { color: var(--text-2); font-size: 12.5px; line-height: 1.4; }
    .activity { max-height: 340px; margin: 0; padding: 4px 0; overflow-y: auto; list-style: none; }
    .activity li { display: grid; grid-template-columns: 110px 100px minmax(0, 1fr) minmax(0, 1.2fr); align-items: baseline; gap: 10px; padding: 7px 16px; font-size: 13px; }
    .activity li + li { border-top: 1px dashed var(--border); }
    .activity .who { font-weight: 600; }
    .activity .target { overflow: hidden; color: var(--text-2); text-overflow: ellipsis; white-space: nowrap; }
    .members { margin: 0; padding: 4px 0; list-style: none; }
    .members li { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto auto; align-items: center; gap: 12px; padding: 10px 16px; }
    .members li + li { border-top: 1px dashed var(--border); }
    .members img, .initial { width: 30px; height: 30px; border-radius: 50%; }
    .initial { display: grid; place-items: center; background: var(--sunflower); color: var(--ink); font: 700 15px var(--hand); }
    .who { display: flex; flex-direction: column; min-width: 0; }
    .name { display: flex; align-items: center; gap: 6px; font-weight: 600; }
    .members select { width: auto; min-height: 30px; padding-block: 3px; font-size: 12.5px; }
    .member-actions { display: flex; gap: 6px; }
    .small-btn { min-height: 30px; padding: 0 10px; font-size: 12.5px; }
    .invites { display: flex; flex-direction: column; gap: 10px; }
    .invites p { margin: 0; }
    .new-invite { display: flex; flex-wrap: wrap; gap: 8px; }
    .new-invite select { width: auto; }
    .link { display: flex; gap: 8px; }
    .link input { font: 12.5px var(--mono); }
    .open-invites { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
    .open-invites li { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
    .open-invites li .btn { margin-left: auto; }
    @media (max-width: 860px) { .activity li { grid-template-columns: 1fr; gap: 2px; } .cols { grid-template-columns: 1fr; } .members li { grid-template-columns: 30px minmax(0, 1fr); } }
  `,
})
export class OrganizationPage implements OnInit {
  private readonly api = inject(OrganizationsApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  protected readonly sizes = ORG_SIZES;
  protected readonly org = signal<Organization | null>(null);
  protected readonly plans = signal<Plan[]>([]);
  protected readonly members = signal<OrgMember[]>([]);
  protected readonly invites = signal<OrgInvite[]>([]);
  protected readonly events = signal<OrgEvent[]>([]);
  protected readonly loaded = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly formError = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly newLink = signal<string | null>(null);
  protected readonly copied = signal(false);
  protected readonly confirmLeave = signal(false);
  protected readonly inviteRole = signal<'admin' | 'member'>('member');
  protected readonly manager = computed(() => ['owner', 'admin'].includes(this.org()?.your_role ?? ''));
  protected readonly enterprisePlans = computed(() => this.plans().filter((p) => p.kind === 'enterprise'));
  protected readonly limitFacts = computed(() => {
    const o = this.org();
    return o ? planFacts({ ...o.limits, kind: 'enterprise' }, this.i18n.locale()) : [];
  });

  ngOnInit(): void {
    this.api.plans().subscribe({ next: (plans) => this.plans.set(plans) });
    void this.refresh();
  }

  protected setSecurity(change: OrgSecurity): void {
    void this.act(firstValueFrom(this.api.updateSecurity(change)), 'Security settings saved.');
  }

  protected actionLabel(action: string): string {
    return ACTIONS[action] ?? action;
  }

  protected roleLabel(role: string): string {
    return role === 'owner' ? 'Owner' : role === 'admin' ? 'Admin' : 'Member';
  }

  protected canRemove(m: OrgMember): boolean {
    const mine = this.org()?.your_role;
    if (m.is_you || m.role === 'owner') return false;
    return mine === 'owner' || (mine === 'admin' && m.role === 'member');
  }

  private async refresh(): Promise<void> {
    try {
      const org = await firstValueFrom(this.api.mine());
      this.org.set(org);
      const [members, invites] = await Promise.all([
        firstValueFrom(this.api.members()),
        ['owner', 'admin'].includes(org.your_role) ? firstValueFrom(this.api.invites()) : Promise.resolve([]),
      ]);
      this.members.set(members);
      this.invites.set(invites);
      if (['owner', 'admin'].includes(org.your_role)) this.events.set(await firstValueFrom(this.api.audit(60)));
    } catch {
      this.org.set(null); // 404: Individual, nothing to show but the create form
    }
    this.loaded.set(true);
  }

  private async act(request: Promise<unknown>, done?: string): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      await request;
      await this.refresh();
      await firstValueFrom(this.auth.load());
      if (done) this.notice.set(done);
      return true;
    } catch (error: unknown) {
      this.error.set(apiErrorMessage(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected async create(body: OrganizationCreate): Promise<void> {
    this.formError.set(null);
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.create(body));
      await this.refresh();
      await firstValueFrom(this.auth.load());
      this.notice.set('Your account is now Enterprise.');
    } catch (error: unknown) {
      this.formError.set(apiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected save(name: string, website: string, size: string, country: string): void {
    void this.act(
      firstValueFrom(this.api.update({ name, website: website || null, size: (size || null) as Organization['size'], country: country || null })),
      'Details saved.',
    );
  }

  protected changePlan(code: string): void {
    if (code !== this.org()?.plan.code) void this.act(firstValueFrom(this.api.changePlan(code)), 'Plan changed.');
  }

  protected setRole(m: OrgMember, role: 'admin' | 'member'): void {
    void this.act(firstValueFrom(this.api.setRole(m.id, role)));
  }

  protected makeOwner(m: OrgMember): void {
    void this.act(firstValueFrom(this.api.makeOwner(m.id)), 'Ownership handed over. You are now an admin.');
  }

  protected remove(m: OrgMember): void {
    void this.act(firstValueFrom(this.api.removeMember(m.id)));
  }

  protected async createInvite(role: 'admin' | 'member'): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const invite = await firstValueFrom(this.api.createInvite(role));
      this.newLink.set(`${location.origin}/join/${invite.token}`);
      this.copied.set(false);
      this.invites.set(await firstValueFrom(this.api.invites()));
    } catch (error: unknown) {
      this.error.set(apiErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async copy(link: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(link);
      this.copied.set(true);
    } catch {
      this.copied.set(false);
    }
  }

  protected revoke(i: OrgInvite): void {
    void this.act(firstValueFrom(this.api.revokeInvite(i.id)));
  }

  protected async leave(): Promise<void> {
    if (await this.act(firstValueFrom(this.api.leave()))) await this.router.navigateByUrl('/dashboard');
  }
}
