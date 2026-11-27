import { HttpClient, HttpErrorResponse, HttpParams, HttpResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import type { components } from './schema';

type Schemas = components['schemas'];
export type AuthStatus = Schemas['AuthStatus'];
export type User = Schemas['UserOut'];
export type ProjectSummary = Schemas['ProjectSummary'];
export type ProjectDetail = Schemas['ProjectDetail'];
export type ProjectPage = Schemas['ProjectPage'];
export type ProjectStats = Schemas['ProjectStats'];
export type ProjectCreate = Schemas['ProjectCreate'];
export type ProjectUpdate = Schemas['ProjectUpdate'];
export type ProjectSpec = Schemas['ProjectSpec'];
export type ExtraBoard = Schemas['ExtraBoard'];
export type CustomBoard = Schemas['CustomBoard'];
export type BoardNet = Schemas['BoardNet'];
export type BlockInstance = Schemas['BlockInstance'];
export type BoardPart = Schemas['BoardPart'];
export type BlockDef = Schemas['BlockDef'];
export type PortDef = Schemas['PortDef'];
export type ParameterDef = Schemas['ParameterDef'];
export type PartDef = Schemas['PartDef'];
export type BoardCheck = Schemas['BoardCheck'];
export type BoardFinding = Schemas['Finding'];
export type BoardStress = Schemas['Stress'];
export type MonitoringCode = Schemas['MonitoringCode'];
export type StarterKind = 'industrial' | 'monitoring' | 'maxbox';
export type BoardDesign = Schemas['BoardDesignOut'];
export type BoardOrder = Schemas['BoardOrder'];
export type FilledOrder = Schemas['FilledOrder'];
export type ModuleOut = Schemas['ModuleOut'];
export type SafetyReport = Schemas['SafetyReport'];
export type OrgEvent = Schemas['EventOut'];
export type OrgSecurity = Schemas['SecurityUpdate'];
export type BoardRail = Schemas['Rail'];
export type BoardView = Schemas['BoardView'];
export type PartView = Schemas['PartView'];
export type PadView = Schemas['PadView'];
export type SilkView = Schemas['SilkView'];
export type LibrarySymbol = Schemas['LibrarySymbol'];
export type LibraryFootprint = Schemas['LibraryFootprint'];
export type LibraryPin = Schemas['LibraryPin'];
export type RoutedView = Schemas['RoutedView'];
export type BoardOutline = Schemas['BoardOutline'];
export type SchematicView = Schemas['SchematicView'];
export type SchSymbol = Schemas['SchSymbol'];
export type SchGraphic = Schemas['SchGraphic'];
export type Firmware = Schemas['Firmware'];
export type BoardValidation = Schemas['BoardValidation'];

/** The main board's instance id. Other boards have their own (ProjectSpec.boards). */
export const MAIN_BOARD = 'board';

/** No parameter for the main board, so its requests stay exactly as before. */
function boardParams(board: string): Record<string, string> {
  return board === MAIN_BOARD ? {} : { board };
}
export type ComponentInstance = Schemas['ComponentInstance'];
export type ComponentSummary = Schemas['ComponentSummary'];
export type ComponentDetail = Schemas['ComponentDetail'];
export type ComponentPage = Schemas['ComponentPage'];
export type CategoryCount = Schemas['CategoryCount'];
export type CategoryNode = Schemas['CategoryNode'];
export type ProjectExample = Schemas['ExampleOut'];
export type HardwareFacets = Schemas['HardwareFacets'];
export type Suggestion = Schemas['Suggestion'];
export type CompatibleItem = Schemas['CompatibleItem'];
export type SubmissionIn = Schemas['SubmissionIn'];
export type SubmissionOut = Schemas['SubmissionOut'];
export type SubmissionList = Schemas['SubmissionList'];
export type AIStatus = Schemas['AIStatus'];
export type Draft = Schemas['DraftOut'];
export type DraftCreate = Schemas['DraftCreate'];
export type DraftConfirm = Schemas['DraftConfirm'];
export type SelectionUpdate = Schemas['SelectionUpdate'];
export type Severity = Schemas['SelectedBoardOut']['status'];
export type Connection = Schemas['Connection'];
export type EnclosureConfig = Schemas['EnclosureConfig'];
export type CircuitReport = Schemas['CircuitReport'];
export type Capabilities = Schemas['Capabilities'];
export type Proposal = Schemas['AssistantProposalOut'];
export type ChangeSummary = Schemas['ChangeSummary'];
export type WorkspaceTab = Schemas['AssistantRequest']['tab'] & string;
export type ProjectVersion = Schemas['ProjectVersionOut'];
export type ProjectValidation = Schemas['ProjectValidation'];
export type ModelResolution = Schemas['ModelResolution'];
export type ModelRevision = Schemas['ModelRevision'];
export type ModelComparison = Schemas['ModelComparison'];
export type Build = Schemas['BuildOut'];
export type CompileJob = Schemas['CompileJob'];
export type SimulatorBuild = Schemas['SimulatorBuild'];
export type CompileJobOut = Schemas['CompileJobOut'];
export type DesktopBuild = Schemas['DesktopBuild'];
export type GenerateKind = 'circuit' | 'code' | 'sync';
export type AdminOverview = Schemas['AdminOverview'];
export type AdminUser = Schemas['AdminUser'];
export type AdminUserPage = Schemas['AdminUserPage'];
export type AdminUserUpdate = Schemas['AdminUserUpdate'];
export type AdminProjectPage = Schemas['AdminProjectPage'];
export type AdminUsage = Schemas['AdminUsage'];
export type AdminAction = Schemas['AdminActionOut'];
export type AdminActionPage = Schemas['AdminActionPage'];
export type AdminUserFilter = 'all' | 'admins' | 'disabled';
export type Plan = Schemas['PlanOut'];
export type AIUsage = Schemas['AIUsageOut'];
export type Account = Schemas['AccountOut'];
export type Organization = Schemas['OrganizationOut'];
export type OrganizationCreate = Schemas['OrganizationCreate'];
export type OrganizationUpdate = Schemas['OrganizationUpdate'];
export type OrgMember = Schemas['MemberOut'];
export type OrgInvite = Schemas['InviteOut'];
export type OrgInviteCreated = Schemas['InviteCreated'];
export type InvitePreview = Schemas['InvitePreview'];
export type OrgRole = OrgMember['role'];
export type AdminPlan = Schemas['AdminPlan'];
export type AdminPlanCreate = Schemas['AdminPlanCreate'];
export type AdminPlanUpdate = Schemas['AdminPlanUpdate'];
export type AdminOrganization = Schemas['AdminOrganization'];
export type AdminOrganizationDetail = Schemas['AdminOrganizationDetail'];
export type AdminOrganizationPage = Schemas['AdminOrganizationPage'];
export type AdminOrganizationUpdate = Schemas['AdminOrganizationUpdate'];
export type AccountTrial = Schemas['AccountTrial'];
export type TrialSettings = Schemas['TrialSettings'];
export type AdminEvaluationCreate = Schemas['AdminEvaluationCreate'];
export type AdminEvaluationCreated = Schemas['AdminEvaluationCreated'];
export type AdminInviteCreated = Schemas['AdminInviteCreated'];
export type AdminOrganizationEventPage = Schemas['AdminOrganizationEventPage'];

export const API = '/api/v1';

export function apiErrorCode(error: unknown): string | null {
  return error instanceof HttpErrorResponse ? (error.error?.error?.code ?? null) : null;
}

export function apiErrorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    // The desktop app answering for the server while offline: its message says what needs internet.
    if (error.error?.error?.code === 'offline') return error.error.error.message;
    if (error.status === 0 || error.status >= 502) return 'The Ardiground API is not reachable.';
    return error.error?.error?.message ?? 'The request failed.';
  }
  return 'Something went wrong.';
}

function toParams(values: Record<string, string | number | null | undefined>): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined && value !== '') params = params.set(key, value);
  }
  return params;
}

export interface ProjectQuery {
  q?: string;
  status?: 'active' | 'archived' | '';
  sort?: 'updated_at' | 'created_at' | 'name';
  order?: 'asc' | 'desc';
  page?: number;
  page_size?: number;
}

@Injectable({ providedIn: 'root' })
export class ProjectsApi {
  private readonly http = inject(HttpClient);

  list(query: ProjectQuery = {}): Observable<ProjectPage> {
    return this.http.get<ProjectPage>(`${API}/projects`, { params: toParams({ ...query }) });
  }

  stats(): Observable<ProjectStats> {
    return this.http.get<ProjectStats>(`${API}/projects/stats`);
  }

  get(id: string): Observable<ProjectDetail> {
    return this.http.get<ProjectDetail>(`${API}/projects/${id}`);
  }

  examples(uses?: string): Observable<ProjectExample[]> {
    return this.http.get<ProjectExample[]>(`${API}/projects/examples`, { params: toParams({ uses }) });
  }

  openExample(id: string): Observable<ProjectDetail> {
    return this.http.post<ProjectDetail>(`${API}/projects/from-example/${encodeURIComponent(id)}`, {});
  }

  create(body: ProjectCreate): Observable<ProjectDetail> {
    return this.http.post<ProjectDetail>(`${API}/projects`, body);
  }

  update(id: string, body: ProjectUpdate): Observable<ProjectDetail> {
    return this.http.patch<ProjectDetail>(`${API}/projects/${id}`, body);
  }

  /** The project as a `.ardg` file. */
  projectFile(id: string): Observable<HttpResponse<Blob>> {
    return this.http.get(`${API}/projects/${id}/file`, { observe: 'response', responseType: 'blob' });
  }

  /**
   * Opens a `.ardg` file as a new private project. When the person already has that exact
   * project, the server returns it instead of making a copy (`existing` is then true).
   */
  openFile(file: File): Observable<{ project: ProjectDetail; existing: boolean }> {
    const body = new FormData();
    body.append('file', file, file.name);
    return this.http
      .post<ProjectDetail>(`${API}/projects/open-file`, body, { observe: 'response' })
      .pipe(map((response) => ({ project: response.body!, existing: response.status === 200 })));
  }

  /** The project as the files of a Wokwi project (a zip), for boards Ardiground can't simulate. */
  wokwiFiles(id: string): Observable<HttpResponse<Blob>> {
    return this.http.get(`${API}/projects/${id}/wokwi`, { observe: 'response', responseType: 'blob' });
  }

  duplicate(id: string): Observable<ProjectDetail> {
    return this.http.post<ProjectDetail>(`${API}/projects/${id}/duplicate`, {});
  }

  delete(id: string): Observable<void> {
    return this.http.delete<void>(`${API}/projects/${id}`);
  }

  versions(id: string): Observable<ProjectVersion[]> {
    return this.http.get<ProjectVersion[]>(`${API}/projects/${id}/versions`);
  }

  restore(id: string, revision: number, expectedRevision: number): Observable<ProjectDetail> {
    return this.http.post<ProjectDetail>(`${API}/projects/${id}/versions/${revision}/restore`, {
      expected_revision: expectedRevision,
    });
  }
}

@Injectable({ providedIn: 'root' })
export class WorkspaceApi {
  private readonly http = inject(HttpClient);

  capabilities(): Observable<Capabilities> {
    return this.http.get<Capabilities>(`${API}/capabilities`);
  }

  validateCircuit(spec: ProjectSpec): Observable<CircuitReport> {
    return this.http.post<CircuitReport>(`${API}/circuit/validate`, spec);
  }

  validateProject(projectId: string, spec: ProjectSpec): Observable<ProjectValidation> {
    return this.http.post<ProjectValidation>(`${API}/projects/${projectId}/validate`, spec);
  }

  /** Each firmware call is for one board: the main one unless another board's id is given. */
  compile(projectId: string, board = MAIN_BOARD): Observable<Build> {
    return this.http.post<Build>(`${API}/projects/${projectId}/firmware/compile`, {}, { params: boardParams(board) });
  }

  /** For the desktop app: the checked code and board, to compile on the computer. */
  compileJob(projectId: string, board = MAIN_BOARD): Observable<CompileJobOut> {
    return this.http.post<CompileJobOut>(`${API}/projects/${projectId}/firmware/compile-job`, {}, { params: boardParams(board) });
  }

  /** Records a build the desktop app made, so build status and the Playground see it. */
  recordBuild(projectId: string, build: DesktopBuild, board = MAIN_BOARD): Observable<Build> {
    return this.http.post<Build>(`${API}/projects/${projectId}/firmware/builds`, build, { params: boardParams(board) });
  }

  /** The sketch built for the Playground's Arduino-API simulator (boards like the ESP32). */
  simulate(projectId: string, board = MAIN_BOARD): Observable<SimulatorBuild> {
    return this.http.post<SimulatorBuild>(`${API}/projects/${projectId}/firmware/simulate`, {}, { params: boardParams(board) });
  }

  latestBuild(projectId: string, board = MAIN_BOARD): Observable<Build | null> {
    return this.http.get<Build | null>(`${API}/projects/${projectId}/firmware/build`, { params: boardParams(board) });
  }

  generate(projectId: string, kind: GenerateKind): Observable<Proposal> {
    return this.http.post<Proposal>(`${API}/projects/${projectId}/generate/${kind}`, {});
  }

  modelRevisions(projectId: string): Observable<ModelRevision[]> {
    return this.http.get<ModelRevision[]>(`${API}/projects/${projectId}/model/revisions`);
  }

  compareModel(projectId: string, first: number, second: number): Observable<ModelComparison> {
    return this.http.get<ModelComparison>(`${API}/projects/${projectId}/model/compare`, { params: { first, second } });
  }

  restoreModel(projectId: string, revision: number, expected: number): Observable<ProjectDetail> {
    return this.http.post<ProjectDetail>(`${API}/projects/${projectId}/model/revisions/${revision}/restore`, { expected_revision: expected });
  }

  saveModel(projectId: string, note: string): Observable<void> {
    return this.http.post<void>(`${API}/projects/${projectId}/model/save`, { note });
  }

  proposals(projectId: string): Observable<Proposal[]> {
    return this.http.get<Proposal[]>(`${API}/projects/${projectId}/assistant/proposals`);
  }

  propose(projectId: string, body: { message: string; tab: WorkspaceTab }): Observable<Proposal> {
    return this.http.post<Proposal>(`${API}/projects/${projectId}/assistant/proposals`, body);
  }

  apply(projectId: string, proposalId: string, body: { acknowledge_errors: boolean }): Observable<Proposal> {
    return this.http.post<Proposal>(`${API}/projects/${projectId}/assistant/proposals/${proposalId}/apply`, body);
  }

  reject(projectId: string, proposalId: string): Observable<Proposal> {
    return this.http.post<Proposal>(`${API}/projects/${projectId}/assistant/proposals/${proposalId}/reject`, {});
  }
}

@Injectable({ providedIn: 'root' })
export class AiApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/ai`;

  status(): Observable<AIStatus> {
    return this.http.get<AIStatus>(`${this.base}/status`);
  }

  create(body: DraftCreate): Observable<Draft> {
    return this.http.post<Draft>(`${this.base}/drafts`, body);
  }

  get(id: string): Observable<Draft> {
    return this.http.get<Draft>(`${this.base}/drafts/${id}`);
  }

  analyze(id: string, answers: { question: string; answer: string }[]): Observable<Draft> {
    return this.http.post<Draft>(`${this.base}/drafts/${id}/analyze`, { answers });
  }

  recommend(id: string, feedback?: string): Observable<Draft> {
    return this.http.post<Draft>(`${this.base}/drafts/${id}/recommend`, feedback ? { feedback } : {});
  }

  updateSelection(id: string, body: SelectionUpdate): Observable<Draft> {
    return this.http.put<Draft>(`${this.base}/drafts/${id}/selection`, body);
  }

  confirm(id: string, body: DraftConfirm): Observable<Draft> {
    return this.http.post<Draft>(`${this.base}/drafts/${id}/confirm`, body);
  }
}

export interface HardwareFilter {
  q?: string;
  category?: string;
  manufacturer?: string;
  family?: string;
  architecture?: string;
  interface?: string[];
  voltage?: number;
  min_gpio?: number;
  simulation?: boolean;
  has_cad?: boolean;
  has_docs?: boolean;
  ready?: boolean;
  page?: number;
  page_size?: number;
}

function filterParams(filter: HardwareFilter): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(filter)) {
    if (Array.isArray(value)) for (const entry of value) params = params.append(key, entry);
    // false means "don't filter", except for ready, where false asks for parts not ready to wire.
    else if (value !== undefined && value !== '' && (value !== false || key === 'ready')) params = params.set(key, value);
  }
  return params;
}

@Injectable({ providedIn: 'root' })
export class HardwareApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/hardware`;

  search(filter: HardwareFilter = {}): Observable<ComponentPage> {
    return this.http.get<ComponentPage>(this.base, { params: filterParams(filter) });
  }

  categories(): Observable<CategoryCount[]> {
    return this.http.get<CategoryCount[]>(`${this.base}/categories`);
  }

  categoryTree(): Observable<CategoryNode[]> {
    return this.http.get<CategoryNode[]>(`${this.base}/category-tree`);
  }

  facets(): Observable<HardwareFacets> {
    return this.http.get<HardwareFacets>(`${this.base}/facets`);
  }

  suggest(q: string): Observable<Suggestion[]> {
    return this.http.get<Suggestion[]>(`${this.base}/suggest`, { params: { q } });
  }

  details(): Observable<ComponentDetail[]> {
    return this.http.get<ComponentDetail[]>(`${this.base}/details`);
  }

  get(slug: string): Observable<ComponentDetail> {
    return this.http.get<ComponentDetail>(`${this.base}/${encodeURIComponent(slug)}`);
  }

  compatible(slug: string): Observable<CompatibleItem[]> {
    return this.http.get<CompatibleItem[]>(`${this.base}/${encodeURIComponent(slug)}/compatible`);
  }

  compare(slugs: string[]): Observable<ComponentDetail[]> {
    let params = new HttpParams();
    for (const slug of slugs) params = params.append('slugs', slug);
    return this.http.get<ComponentDetail[]>(`${this.base}/compare`, { params });
  }

  submissions(): Observable<SubmissionList> {
    return this.http.get<SubmissionList>(`${this.base}/submissions`);
  }

  submit(body: SubmissionIn): Observable<SubmissionOut> {
    return this.http.post<SubmissionOut>(`${this.base}/submissions`, body);
  }

  review(id: string, decision: 'approved' | 'rejected', note: string): Observable<SubmissionOut> {
    return this.http.post<SubmissionOut>(`${this.base}/submissions/${id}/review`, { decision, note });
  }
}

/** The backoffice. The server answers 403 unless the signed-in person is an admin. */
@Injectable({ providedIn: 'root' })
export class AdminApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/admin`;

  overview(): Observable<AdminOverview> {
    return this.http.get<AdminOverview>(`${this.base}/overview`);
  }

  users(q: string, which: AdminUserFilter, page: number): Observable<AdminUserPage> {
    return this.http.get<AdminUserPage>(`${this.base}/users`, { params: toParams({ q, which, page }) });
  }

  updateUser(id: string, change: AdminUserUpdate): Observable<AdminUser> {
    return this.http.patch<AdminUser>(`${this.base}/users/${id}`, change);
  }

  signOutUser(id: string): Observable<{ sessions_ended: number }> {
    return this.http.post<{ sessions_ended: number }>(`${this.base}/users/${id}/sign-out`, {});
  }

  projects(q: string, page: number): Observable<AdminProjectPage> {
    return this.http.get<AdminProjectPage>(`${this.base}/projects`, { params: toParams({ q, page }) });
  }

  usage(days: number): Observable<AdminUsage> {
    return this.http.get<AdminUsage>(`${this.base}/usage`, { params: toParams({ days }) });
  }

  activity(page: number): Observable<AdminActionPage> {
    return this.http.get<AdminActionPage>(`${this.base}/activity`, { params: toParams({ page }) });
  }

  plans(): Observable<AdminPlan[]> {
    return this.http.get<AdminPlan[]>(`${this.base}/plans`);
  }

  createPlan(plan: AdminPlanCreate): Observable<AdminPlan> {
    return this.http.post<AdminPlan>(`${this.base}/plans`, plan);
  }

  updatePlan(id: string, change: AdminPlanUpdate): Observable<AdminPlan> {
    return this.http.patch<AdminPlan>(`${this.base}/plans/${id}`, change);
  }

  organizations(q: string, which: 'all' | 'custom_pending', page: number): Observable<AdminOrganizationPage> {
    return this.http.get<AdminOrganizationPage>(`${this.base}/organizations`, { params: toParams({ q, which, page }) });
  }

  organization(id: string): Observable<AdminOrganizationDetail> {
    return this.http.get<AdminOrganizationDetail>(`${this.base}/organizations/${id}`);
  }

  updateOrganization(id: string, change: AdminOrganizationUpdate): Observable<AdminOrganizationDetail> {
    return this.http.patch<AdminOrganizationDetail>(`${this.base}/organizations/${id}`, change);
  }

  /** A company's evaluation: an organization on trial, and the join link to send its first person. */
  createEvaluation(body: AdminEvaluationCreate): Observable<AdminEvaluationCreated> {
    return this.http.post<AdminEvaluationCreated>(`${this.base}/evaluations`, body);
  }

  createInvite(id: string, role: 'admin' | 'member'): Observable<AdminInviteCreated> {
    return this.http.post<AdminInviteCreated>(`${this.base}/organizations/${id}/invites`, { role });
  }

  organizationEvents(id: string, page: number): Observable<AdminOrganizationEventPage> {
    return this.http.get<AdminOrganizationEventPage>(`${this.base}/organizations/${id}/events`, { params: toParams({ page }) });
  }
}

/** Individual and enterprise accounts: plans, the person's organization, members and join links. */
@Injectable({ providedIn: 'root' })
export class OrganizationsApi {
  private readonly http = inject(HttpClient);

  plans(): Observable<Plan[]> {
    return this.http.get<Plan[]>(`${API}/plans`);
  }

  chooseIndividual(): Observable<void> {
    return this.http.post<void>(`${API}/account/individual`, {});
  }

  create(body: OrganizationCreate): Observable<Organization> {
    return this.http.post<Organization>(`${API}/organizations`, body);
  }

  mine(): Observable<Organization> {
    return this.http.get<Organization>(`${API}/organization`);
  }

  update(change: OrganizationUpdate): Observable<Organization> {
    return this.http.patch<Organization>(`${API}/organization`, change);
  }

  /** Owners and admins switch public sharing and AI help on or off for every member. */
  updateSecurity(change: OrgSecurity): Observable<Organization> {
    return this.http.patch<Organization>(`${API}/organization/security`, change);
  }

  /** What members did, newest first. Owners and admins only. */
  audit(limit = 100): Observable<OrgEvent[]> {
    return this.http.get<OrgEvent[]>(`${API}/organization/audit`, { params: { limit } });
  }

  changePlan(planCode: string): Observable<Organization> {
    return this.http.post<Organization>(`${API}/organization/plan`, { plan_code: planCode });
  }

  members(): Observable<OrgMember[]> {
    return this.http.get<OrgMember[]>(`${API}/organization/members`);
  }

  setRole(memberId: string, role: 'admin' | 'member'): Observable<void> {
    return this.http.patch<void>(`${API}/organization/members/${memberId}`, { role });
  }

  makeOwner(memberId: string): Observable<void> {
    return this.http.post<void>(`${API}/organization/members/${memberId}/owner`, {});
  }

  removeMember(memberId: string): Observable<void> {
    return this.http.delete<void>(`${API}/organization/members/${memberId}`);
  }

  leave(): Observable<void> {
    return this.http.post<void>(`${API}/organization/leave`, {});
  }

  invites(): Observable<OrgInvite[]> {
    return this.http.get<OrgInvite[]>(`${API}/organization/invites`);
  }

  createInvite(role: 'admin' | 'member'): Observable<OrgInviteCreated> {
    return this.http.post<OrgInviteCreated>(`${API}/organization/invites`, { role });
  }

  revokeInvite(id: string): Observable<void> {
    return this.http.delete<void>(`${API}/organization/invites/${id}`);
  }

  previewInvite(token: string): Observable<InvitePreview> {
    return this.http.get<InvitePreview>(`${API}/invites/${encodeURIComponent(token)}`);
  }

  acceptInvite(token: string): Observable<Organization> {
    return this.http.post<Organization>(`${API}/invites/${encodeURIComponent(token)}/accept`, {});
  }
}

export type LibraryInfo = Schemas['LibraryInfo'];
export type LibrarySearch = Schemas['LibrarySearch'];
export type ResolvedLibrary = Schemas['ResolvedLibrary'];
export type LibraryResolution = Schemas['LibraryResolution'];
export type LibraryDependency = Schemas['LibraryDependency'];

/** Arduino libraries people can add to a project, from the Arduino Library Manager. */
@Injectable({ providedIn: 'root' })
export class LibrariesApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/libraries`;

  search(query: string): Observable<LibrarySearch> {
    return this.http.get<LibrarySearch>(`${this.base}/search`, { params: { q: query } });
  }

  /** The library at that version and everything it needs, each at an exact version. */
  resolve(name: string, version: string): Observable<LibraryResolution> {
    return this.http.get<LibraryResolution>(`${this.base}/resolve`, { params: { name, version } });
  }
}

/** Custom boards: the block library, the design checks and the KiCad export. */
@Injectable({ providedIn: 'root' })
export class CustomBoardApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/custom-board`;

  blocks(): Observable<BlockDef[]> {
    return this.http.get<BlockDef[]>(`${this.base}/blocks`);
  }

  /** Parts in KiCad's library, best matches first. */
  searchSymbols(q: string): Observable<LibrarySymbol[]> {
    return this.http.get<LibrarySymbol[]>(`${this.base}/library/symbols`, { params: { q } });
  }

  /** Footprints, narrowed by a symbol's footprint filters and pin count. */
  searchFootprints(q: string, filters: string, pads: number | null): Observable<LibraryFootprint[]> {
    const params: Record<string, string> = { q, filters };
    if (pads) params['pads'] = String(pads);
    return this.http.get<LibraryFootprint[]>(`${this.base}/library/footprints`, { params });
  }

  /** A part's pins, to connect them. */
  pins(symbol: string): Observable<LibraryPin[]> {
    return this.http.get<LibraryPin[]>(`${this.base}/library/pins`, { params: { symbol } });
  }

  /** A working board to start from: an industrial controller, or a monitoring one. */
  starter(kind: StarterKind = 'industrial'): Observable<CustomBoard> {
    return this.http.get<CustomBoard>(`${this.base}/starter`, { params: { kind } });
  }

  /** A board the model composes from the block library, checked by the same rules as one drawn by hand. */
  design(request: { prompt?: string; order?: BoardOrder; feedback?: string }): Observable<BoardDesign> {
    return this.http.post<BoardDesign>(`${this.base}/design`, request);
  }

  /** The board order form, filled in by the AI from a description, for the person to check. */
  fillOrder(description: string): Observable<FilledOrder> {
    return this.http.post<FilledOrder>(`${this.base}/design/fill`, { description });
  }

  /** Plugs a part from the components library into the board: a header, rails and free controller pins. */
  addModule(board: CustomBoard, slug: string): Observable<ModuleOut> {
    return this.http.post<ModuleOut>(`${this.base}/modules`, { board, slug });
  }

  /** The board without one module: its header and its pins in every net. */
  removeModule(board: CustomBoard, instanceId: string): Observable<CustomBoard> {
    return this.http.post<CustomBoard>(`${this.base}/modules/remove`, { board, instance_id: instanceId });
  }

  /** The board as the builder draws it: every part's place, pads and silkscreen. */
  layout(board: CustomBoard): Observable<BoardView> {
    return this.http.post<BoardView>(`${this.base}/layout`, board);
  }

  check(board: CustomBoard): Observable<BoardCheck> {
    return this.http.post<BoardCheck>(`${this.base}/check`, board);
  }

  /** The board as a KiCad project (a zip). Refused while the checks report errors. */
  kicad(board: CustomBoard, draft = false): Observable<Blob> {
    return this.http.post(`${this.base}/kicad`, board, { responseType: 'blob', params: draft ? { draft: true } : {} });
  }

  /** Routes the board (about a minute; a design already routed comes back at once) and returns
   * its tracks, vias and ground plane, with KiCad's check of the result. */
  route(board: CustomBoard): Observable<RoutedView> {
    return this.http.post<RoutedView>(`${this.base}/route`, board);
  }

  /** ESP32 code made from the board: sensors, alarms, relays, MQTT, SMS and USB readings. */
  monitoringCode(board: CustomBoard): Observable<MonitoringCode> {
    return this.http.post<MonitoringCode>(`${this.base}/monitoring-code`, board);
  }

  /** The circuit as a schematic: every symbol's drawing and pins, laid out as in KiCad. */
  schematic(board: CustomBoard): Observable<SchematicView> {
    return this.http.post<SchematicView>(`${this.base}/schematic`, board);
  }

  /** A board outline read from a DXF drawing: its largest closed shape. */
  outlineFromDxf(file: File): Observable<BoardOutline> {
    const body = new FormData();
    body.append('file', file, file.name);
    return this.http.post<BoardOutline>(`${this.base}/outline/dxf`, body);
  }

  /** Routes the board and returns the factory files (a zip). Takes about a minute. */
  fabricate(board: CustomBoard): Observable<Blob> {
    return this.http.post(`${this.base}/fabricate`, board, { responseType: 'blob' });
  }
}
