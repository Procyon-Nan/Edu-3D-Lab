import type {
  ApiRoutes,
  Id,
  Page,
  PageQuery,
  PlatformSessionView,
  SchoolAccount,
  SchoolRole,
  SessionView,
} from '@edu/contracts';

export interface ActorContext {
  tenantId: Id;
  accountId: Id;
  memberId: Id;
  roles: readonly string[];
  requestId: Id;
}

export interface PlatformActorContext extends PlatformSessionView {
  requestId: Id;
}

export type PlatformRole = PlatformSessionView['roles'][number];

export interface SessionRef {
  token: string;
  requestId: Id;
}

export interface PlatformSessionResult {
  sessionToken: string;
  session: PlatformSessionView;
}

export type SchoolSessionView = Pick<SessionView, 'accountId' | 'tenantId' | 'memberId' | 'roles'>;

export interface SchoolSessionResult {
  sessionToken: string;
  session: SchoolSessionView;
}

export interface PlatformAccountView {
  platformAccountId: Id;
  loginId: string;
  enabled: boolean;
  roles: PlatformRole[];
}

export interface CreatePlatformAccountInput {
  loginId: string;
  password: string;
  roles: PlatformRole[];
  enabled?: boolean;
}

export type UpdatePlatformAccountInput = ApiRoutes['PUT /platform/accounts/:id/roles']['input'];

export interface CreateSchoolAccountInput {
  loginId: string;
  password: string;
  roles: SchoolRole[];
}

export interface IdentityService {
  getPlatformSetup(): Promise<ApiRoutes['GET /platform/setup']['output']>;
  setupPlatformAccount(input: ApiRoutes['POST /platform/setup']['input']): Promise<PlatformSessionResult>;
  loginPlatform(loginId: string, password: string): Promise<PlatformSessionResult>;
  getPlatformSession(sessionToken: string): Promise<PlatformSessionView>;
  resolvePlatformActor(session: SessionRef): Promise<PlatformActorContext>;
  logoutPlatform(sessionToken: string): Promise<void>;

  listPlatformAccounts(actor: PlatformActorContext, query?: PageQuery): Promise<Page<PlatformAccountView>>;
  createPlatformAccount(actor: PlatformActorContext, input: CreatePlatformAccountInput): Promise<PlatformAccountView>;
  updatePlatformAccount(actor: PlatformActorContext, platformAccountId: Id, input: UpdatePlatformAccountInput): Promise<PlatformAccountView>;

  listTenants(actor: PlatformActorContext, query: ApiRoutes['GET /platform/tenants']['input']): Promise<ApiRoutes['GET /platform/tenants']['output']>;
  createTenant(actor: PlatformActorContext, input: ApiRoutes['POST /platform/tenants']['input']): Promise<ApiRoutes['POST /platform/tenants']['output']>;

  login(schoolCode: string, loginId: string, password: string): Promise<SchoolSessionResult>;
  resolveActor(session: SessionRef): Promise<ActorContext>;
  logoutSchool(sessionToken: string): Promise<void>;

  listAccounts(actor: ActorContext, query: ApiRoutes['GET /accounts']['input']): Promise<ApiRoutes['GET /accounts']['output']>;
  createAccount(actor: ActorContext, input: CreateSchoolAccountInput): Promise<SchoolAccount>;
  importAccounts(actor: ActorContext, input: ApiRoutes['POST /accounts/import']['input']): Promise<ApiRoutes['POST /accounts/import']['output']>;
  updateAccount(actor: ActorContext, accountId: Id, input: ApiRoutes['PUT /accounts/:id']['input']): Promise<ApiRoutes['PUT /accounts/:id']['output']>;

  sessionProfile(actor: ActorContext): Promise<Pick<SessionView, 'loginId' | 'schoolName'>>;
  memberLogins(actor: ActorContext, ids: Id[]): Promise<Map<Id, string>>;
  revokeTeaching(actor: ActorContext, classId: Id, memberId: Id): Promise<void>;
  listClassMembers(actor: ActorContext, classId: Id, query: PageQuery): Promise<ApiRoutes['GET /classes/:id/members']['output']>;
  listClasses(actor: ActorContext, query: ApiRoutes['GET /classes']['input']): Promise<ApiRoutes['GET /classes']['output']>;
  importClasses(actor: ActorContext, input: ApiRoutes['POST /classes/import']['input']): Promise<ApiRoutes['POST /classes/import']['output']>;
  requireClassManagement(actor: ActorContext, classId: Id): Promise<void>;
  listManagedClassIds(actor: ActorContext): Promise<Id[]>;
  listStudents(actor: ActorContext, classId: Id): Promise<Id[]>;
}
