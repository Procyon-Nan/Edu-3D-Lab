import type { ApiRoutes, Page, PageQuery, PlatformSessionView } from '@edu/contracts';
import { insertSchoolAccount } from './accounts';
import type { IdentitySqlClient } from './db';
import {
  conflict,
  forbidden,
  invalidCredentials,
  notFound,
  unauthenticated,
  validationError,
} from './errors';
import type { IdentityFieldError } from './errors';
import {
  createSessionToken,
  hashSessionToken,
  isUniqueViolationOn,
  newId,
  requireRow,
  setTenantContext,
} from './internal';
import { buildPage, readPageWindow } from './pagination';
import { hashPassword, verifyPassword } from './password';
import type {
  CreatePlatformAccountInput,
  PlatformAccountView,
  PlatformActorContext,
  PlatformRole,
  PlatformSessionResult,
  SessionRef,
  UpdatePlatformAccountInput,
} from './types';
import {
  readPlatformRoles,
  requireBoolean,
  requireNonEmptyString,
} from './validation';

type PlatformAccountListRow = {
  platform_account_id: string;
  login_id: string;
  enabled: boolean;
  roles: string[];
};

type PlatformCredentialRow = PlatformAccountListRow & {
  password_hash: string;
};

type PlatformSessionRow = {
  platform_account_id: string;
  enabled: boolean;
  roles: string[];
};

type TenantRow = {
  tenant_id: string;
  school_code: string;
  name: string;
};

type ValidatedPlatformAccountCreate = {
  loginId: string;
  password: string;
  roles: PlatformRole[];
  enabled: boolean;
};

type Validated<T> =
  | { ok: true; value: T }
  | { ok: false; errors: IdentityFieldError[] };

/** 持有共享锁直至发布事务完成，使撤权和发布有明确的先后顺序。 */
export async function canPublishDevice(db: IdentitySqlClient, accountId: string): Promise<boolean> {
  const result = await db.query(
    `SELECT platform_account_id FROM lab_platform_account
     WHERE platform_account_id = $1 AND enabled AND 'device-author' = ANY(roles)
     FOR SHARE`,
    [accountId],
  );
  return result.rows.length === 1;
}

function requirePlatformOperations(actor: PlatformActorContext): void {
  if (!actor.roles.includes('operations')) {
    throw forbidden('需要平台运营权限');
  }
}

function toPlatformRoles(roles: string[]): PlatformRole[] {
  return [...roles] as PlatformRole[];
}

function toPlatformAccountView(row: PlatformAccountListRow): PlatformAccountView {
  return {
    platformAccountId: row.platform_account_id,
    loginId: row.login_id,
    enabled: row.enabled,
    roles: toPlatformRoles(row.roles),
  };
}

function toPlatformSessionView(row: { platform_account_id: string; roles: string[] }): PlatformSessionView {
  return {
    platformAccountId: row.platform_account_id,
    roles: toPlatformRoles(row.roles),
  };
}

async function insertPlatformSession(db: IdentitySqlClient, platformAccountId: string): Promise<string> {
  const token = createSessionToken();
  await db.query(
    `INSERT INTO lab_platform_session (token_hash, platform_account_id)
     VALUES ($1, $2)`,
    [token.tokenHash, platformAccountId],
  );
  return token.token;
}

async function loadPlatformSessionView(db: IdentitySqlClient, token: string): Promise<PlatformSessionView> {
  const result = await db.query<PlatformSessionRow>(
    `SELECT a.platform_account_id, a.enabled, a.roles
     FROM lab_platform_session s
     JOIN lab_platform_account a ON a.platform_account_id = s.platform_account_id
     WHERE s.token_hash = $1`,
    [hashSessionToken(token)],
  );
  const row = result.rows[0];
  if (row === undefined || !row.enabled) {
    throw unauthenticated('平台会话无效');
  }
  return toPlatformSessionView(row);
}

function readCreatePlatformAccountInput(input: CreatePlatformAccountInput): Validated<ValidatedPlatformAccountCreate> {
  const errors: IdentityFieldError[] = [];
  const loginId = requireNonEmptyString(input.loginId, 'loginId', errors);
  const password = requireNonEmptyString(input.password, 'password', errors);
  const roles = readPlatformRoles(input.roles, 'roles', errors);
  const enabled = input.enabled === undefined ? true : requireBoolean(input.enabled, 'enabled', errors);
  if (errors.length > 0 || loginId === null || password === null || roles === null || enabled === null) {
    return { ok: false, errors };
  }
  return { ok: true, value: { loginId, password, roles, enabled } };
}

async function getPlatformSetup(db: IdentitySqlClient): Promise<ApiRoutes['GET /platform/setup']['output']> {
  const result = await db.query<{ present: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM lab_platform_account) AS present`,
  );
  return { required: !requireRow(result.rows, 'platform setup state').present };
}

async function setupPlatformAccount(
  db: IdentitySqlClient,
  input: ApiRoutes['POST /platform/setup']['input'],
): Promise<PlatformSessionResult> {
  const errors: IdentityFieldError[] = [];
  const loginId = requireNonEmptyString(input.loginId, 'loginId', errors);
  const password = requireNonEmptyString(input.password, 'password', errors);
  if (errors.length > 0 || loginId === null || password === null) {
    throw validationError(errors);
  }
  const passwordHash = await hashPassword(password);
  // 等待并发初始化事务结束，再判断是否已有平台账号。
  await db.query(`SELECT pg_advisory_xact_lock($1, $2)`, [19120001, 1]);
  const state = await db.query<{ present: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM lab_platform_account) AS present`,
  );
  if (requireRow(state.rows, 'platform setup state').present) {
    throw conflict('SETUP_ALREADY_COMPLETED', '平台已完成初始化');
  }
  const platformAccountId = newId();
  const roles: PlatformRole[] = ['operations', 'content-author', 'device-author'];
  await db.query(
    `INSERT INTO lab_platform_account (platform_account_id, login_id, password_hash, roles, enabled)
     VALUES ($1, $2, $3, $4, true)`,
    [platformAccountId, loginId, passwordHash, roles],
  );
  const sessionToken = await insertPlatformSession(db, platformAccountId);
  return {
    sessionToken,
    session: { platformAccountId, roles },
  };
}

async function loginPlatform(
  db: IdentitySqlClient,
  loginId: string,
  password: string,
): Promise<PlatformSessionResult> {
  const result = await db.query<PlatformCredentialRow>(
    `SELECT platform_account_id, login_id, enabled, roles, password_hash
     FROM lab_platform_account
     WHERE login_id = $1`,
    [loginId],
  );
  const row = result.rows[0];
  if (row === undefined) throw invalidCredentials();
  const passwordValid = await verifyPassword(password, row.password_hash);
  if (!passwordValid || !row.enabled) throw invalidCredentials();
  const sessionToken = await insertPlatformSession(db, row.platform_account_id);
  return {
    sessionToken,
    session: toPlatformSessionView(row),
  };
}

async function getPlatformSession(db: IdentitySqlClient, sessionToken: string): Promise<PlatformSessionView> {
  return loadPlatformSessionView(db, sessionToken);
}

async function resolvePlatformActor(db: IdentitySqlClient, session: SessionRef): Promise<PlatformActorContext> {
  const view = await loadPlatformSessionView(db, session.token);
  return { ...view, requestId: session.requestId };
}

async function logoutPlatform(db: IdentitySqlClient, sessionToken: string): Promise<void> {
  await db.query(`DELETE FROM lab_platform_session WHERE token_hash = $1`, [hashSessionToken(sessionToken)]);
}

async function listPlatformAccounts(
  db: IdentitySqlClient,
  actor: PlatformActorContext,
  query?: PageQuery,
): Promise<Page<PlatformAccountView>> {
  requirePlatformOperations(actor);
  const { cursor, limit } = readPageWindow(query);
  const result = await db.query<PlatformAccountListRow>(
    `SELECT platform_account_id, login_id, enabled, roles
     FROM lab_platform_account
     WHERE ($1::text IS NULL OR platform_account_id > $1)
     ORDER BY platform_account_id ASC
     LIMIT $2`,
    [cursor, limit + 1],
  );
  const rows = result.rows.slice(0, limit);
  const items = rows.map(toPlatformAccountView);
  const last = rows[rows.length - 1];
  const nextKey = result.rows.length > limit && last !== undefined ? last.platform_account_id : null;
  return buildPage(items, nextKey);
}

async function createPlatformAccount(
  db: IdentitySqlClient,
  actor: PlatformActorContext,
  input: CreatePlatformAccountInput,
): Promise<PlatformAccountView> {
  requirePlatformOperations(actor);
  const validation = readCreatePlatformAccountInput(input);
  if (!validation.ok) throw validationError(validation.errors);
  const { loginId, password, roles, enabled } = validation.value;
  const passwordHash = await hashPassword(password);
  const platformAccountId = newId();
  try {
    await db.query(
      `INSERT INTO lab_platform_account (platform_account_id, login_id, password_hash, roles, enabled)
       VALUES ($1, $2, $3, $4, $5)`,
      [platformAccountId, loginId, passwordHash, roles, enabled],
    );
  } catch (error) {
    if (isUniqueViolationOn(error, 'lab_platform_account_login_key')) {
      throw conflict('LOGIN_ID_CONFLICT', '平台登录编号已存在');
    }
    throw error;
  }
  return { platformAccountId, loginId, enabled, roles };
}

async function updatePlatformAccount(
  db: IdentitySqlClient,
  actor: PlatformActorContext,
  platformAccountId: string,
  input: UpdatePlatformAccountInput,
): Promise<PlatformAccountView> {
  requirePlatformOperations(actor);
  const errors: IdentityFieldError[] = [];
  const roles = readPlatformRoles(input.roles, 'roles', errors);
  if (!roles) throw validationError(errors);
  const result = await db.query<PlatformAccountListRow>(
    `UPDATE lab_platform_account
     SET roles = $2, updated_at = now()
     WHERE platform_account_id = $1
     RETURNING platform_account_id, login_id, enabled, roles`,
    [platformAccountId, roles],
  );
  if (!result.rows[0]) throw notFound('平台账号不存在');
  return toPlatformAccountView(result.rows[0]);
}

async function listTenants(
  db: IdentitySqlClient,
  actor: PlatformActorContext,
  query: ApiRoutes['GET /platform/tenants']['input'],
): Promise<ApiRoutes['GET /platform/tenants']['output']> {
  requirePlatformOperations(actor);
  const { cursor, limit } = readPageWindow(query);
  const result = await db.query<TenantRow>(
    `SELECT tenant_id, school_code, name
     FROM lab_tenant
     WHERE ($1::text IS NULL OR tenant_id > $1)
     ORDER BY tenant_id ASC
     LIMIT $2`,
    [cursor, limit + 1],
  );
  const rows = result.rows.slice(0, limit);
  const items = rows.map((row) => ({
    tenantId: row.tenant_id,
    schoolCode: row.school_code,
    name: row.name,
  }));
  const last = rows[rows.length - 1];
  const nextKey = result.rows.length > limit && last !== undefined ? last.tenant_id : null;
  return buildPage(items, nextKey);
}

async function createTenant(
  db: IdentitySqlClient,
  actor: PlatformActorContext,
  input: ApiRoutes['POST /platform/tenants']['input'],
): Promise<ApiRoutes['POST /platform/tenants']['output']> {
  requirePlatformOperations(actor);
  const errors: IdentityFieldError[] = [];
  const schoolCode = requireNonEmptyString(input.schoolCode, 'schoolCode', errors);
  const name = requireNonEmptyString(input.name, 'name', errors);
  const adminLoginId = requireNonEmptyString(input.admin.loginId, 'admin.loginId', errors);
  const adminPassword = requireNonEmptyString(input.admin.password, 'admin.password', errors);
  if (
    errors.length > 0 ||
    schoolCode === null ||
    name === null ||
    adminLoginId === null ||
    adminPassword === null
  ) {
    throw validationError(errors);
  }
  const passwordHash = await hashPassword(adminPassword);
  const tenantId = newId();
  try {
    await db.query(
      `INSERT INTO lab_tenant (tenant_id, school_code, name)
       VALUES ($1, $2, $3)`,
      [tenantId, schoolCode, name],
    );
  } catch (error) {
    if (isUniqueViolationOn(error, 'lab_tenant_school_code_key')) {
      throw conflict('SCHOOL_CODE_CONFLICT', '学校标识已存在');
    }
    throw error;
  }
  await setTenantContext(db, tenantId);
  await insertSchoolAccount(db, tenantId, {
    loginId: adminLoginId,
    passwordHash,
    roles: ['school-admin'],
  });
  return { tenantId };
}

export function createPlatformOperations(db: IdentitySqlClient) {
  return {
    getPlatformSetup: () => getPlatformSetup(db),
    setupPlatformAccount: (input: ApiRoutes['POST /platform/setup']['input']) => setupPlatformAccount(db, input),
    loginPlatform: (loginId: string, password: string) => loginPlatform(db, loginId, password),
    getPlatformSession: (sessionToken: string) => getPlatformSession(db, sessionToken),
    resolvePlatformActor: (session: SessionRef) => resolvePlatformActor(db, session),
    logoutPlatform: (sessionToken: string) => logoutPlatform(db, sessionToken),
    listPlatformAccounts: (actor: PlatformActorContext, query?: PageQuery) => listPlatformAccounts(db, actor, query),
    createPlatformAccount: (actor: PlatformActorContext, input: CreatePlatformAccountInput) => createPlatformAccount(db, actor, input),
    updatePlatformAccount: (actor: PlatformActorContext, platformAccountId: string, input: UpdatePlatformAccountInput) => updatePlatformAccount(db, actor, platformAccountId, input),
    listTenants: (actor: PlatformActorContext, query: ApiRoutes['GET /platform/tenants']['input']) => listTenants(db, actor, query),
    createTenant: (actor: PlatformActorContext, input: ApiRoutes['POST /platform/tenants']['input']) => createTenant(db, actor, input),
  };
}
