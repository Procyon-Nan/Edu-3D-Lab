import type { ApiRoutes, Id, SchoolAccount, SchoolRole } from '@edu/contracts';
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
  ActorContext,
  CreateSchoolAccountInput,
  SchoolSessionResult,
  SessionRef,
} from './types';
import { readSchoolRoles, requireBoolean, requireNonEmptyString } from './validation';

type SchoolAccountRow = {
  account_id: string;
  member_id: string;
  login_id: string;
  enabled: boolean;
  roles: string[];
};

type SchoolAccountCredentialRow = {
  account_id: string;
  member_id: string;
  enabled: boolean;
  roles: string[];
  password_hash: string;
  is_school_admin: boolean;
};

type ActiveActorRow = {
  enabled: boolean;
  is_school_admin: boolean;
  roles: string[];
};

type SchoolSessionRow = {
  tenant_id: string;
  account_id: string;
};

export interface InsertSchoolAccountInput {
  loginId: string;
  passwordHash: string;
  roles: SchoolRole[];
}

type ValidatedCreateAccount = {
  loginId: string;
  password: string;
  roles: SchoolRole[];
};

type ValidatedUpdateAccount = {
  loginId: string;
  enabled: boolean;
  roles: SchoolRole[];
  password: string | null;
};

type Validated<T> =
  | { ok: true; value: T }
  | { ok: false; errors: IdentityFieldError[] };

function resolveSchoolRoles(roles: string[], isSchoolAdmin: boolean): SchoolRole[] {
  const resolved = roles.filter((role): role is SchoolRole => role === 'student' || role === 'teacher');
  if (isSchoolAdmin) resolved.push('school-admin');
  return resolved;
}

function toSchoolAccount(row: SchoolAccountRow): SchoolAccount {
  return {
    accountId: row.account_id,
    memberId: row.member_id,
    loginId: row.login_id,
    enabled: row.enabled,
    roles: [...row.roles] as SchoolRole[],
  };
}

export async function insertSchoolAccount(
  db: IdentitySqlClient,
  tenantId: Id,
  input: InsertSchoolAccountInput,
): Promise<SchoolAccount> {
  const accountId = newId();
  const memberId = newId();
  const isSchoolAdmin = input.roles.includes('school-admin');
  await db.query(
    `INSERT INTO lab_account (tenant_id, account_id, login_id, enabled, password_hash, roles)
     VALUES ($1, $2, $3, true, $4, $5)`,
    [tenantId, accountId, input.loginId, input.passwordHash, input.roles],
  );
  await db.query(
    `INSERT INTO lab_member (tenant_id, member_id, account_id, is_school_admin)
     VALUES ($1, $2, $3, $4)`,
    [tenantId, memberId, accountId, isSchoolAdmin],
  );
  return {
    accountId,
    memberId,
    loginId: input.loginId,
    enabled: true,
    roles: [...input.roles],
  };
}

export async function loadActiveSchoolActor(
  db: IdentitySqlClient,
  actor: ActorContext,
): Promise<{ isSchoolAdmin: boolean; roles: SchoolRole[] }> {
  await setTenantContext(db, actor.tenantId);
  const result = await db.query<ActiveActorRow>(
    `SELECT a.enabled, a.roles, m.is_school_admin
     FROM lab_member m
     JOIN lab_account a ON a.tenant_id = m.tenant_id AND a.account_id = m.account_id
     WHERE m.tenant_id = $1 AND m.account_id = $2 AND m.member_id = $3`,
    [actor.tenantId, actor.accountId, actor.memberId],
  );
  const row = result.rows[0];
  if (row === undefined || !row.enabled) {
    throw unauthenticated('院校会话无效');
  }
  return {
    isSchoolAdmin: row.is_school_admin,
    roles: resolveSchoolRoles(row.roles, row.is_school_admin),
  };
}

export async function requireSchoolAdmin(db: IdentitySqlClient, actor: ActorContext): Promise<void> {
  const state = await loadActiveSchoolActor(db, actor);
  if (!state.isSchoolAdmin) {
    throw forbidden('需要院校管理员权限');
  }
}

function readCreateAccountInput(input: CreateSchoolAccountInput): Validated<ValidatedCreateAccount> {
  const errors: IdentityFieldError[] = [];
  const loginId = requireNonEmptyString(input.loginId, 'loginId', errors);
  const password = requireNonEmptyString(input.password, 'password', errors);
  const roles = readSchoolRoles(input.roles, 'roles', errors);
  if (errors.length > 0 || loginId === null || password === null || roles === null) {
    return { ok: false, errors };
  }
  return { ok: true, value: { loginId, password, roles } };
}

function readUpdateAccountInput(input: ApiRoutes['PUT /accounts/:id']['input']): Validated<ValidatedUpdateAccount> {
  const errors: IdentityFieldError[] = [];
  const loginId = requireNonEmptyString(input.loginId, 'loginId', errors);
  const enabled = requireBoolean(input.enabled, 'enabled', errors);
  const roles = readSchoolRoles(input.roles, 'roles', errors);
  let password: string | null = null;
  if (input.password !== undefined) {
    password = requireNonEmptyString(input.password, 'password', errors);
  }
  if (
    errors.length > 0 ||
    loginId === null ||
    enabled === null ||
    roles === null ||
    (input.password !== undefined && password === null)
  ) {
    return { ok: false, errors };
  }
  return { ok: true, value: { loginId, enabled, roles, password } };
}

async function login(
  db: IdentitySqlClient,
  schoolCode: string,
  loginId: string,
  password: string,
): Promise<SchoolSessionResult> {
  const tenantResult = await db.query<{ tenant_id: string }>(
    `SELECT tenant_id FROM lab_tenant WHERE school_code = $1`,
    [schoolCode],
  );
  const tenant = tenantResult.rows[0];
  if (tenant === undefined) throw invalidCredentials();
  await setTenantContext(db, tenant.tenant_id);
  const accountResult = await db.query<SchoolAccountCredentialRow>(
    `SELECT a.account_id, a.enabled, a.roles, a.password_hash, m.member_id, m.is_school_admin
     FROM lab_account a
     JOIN lab_member m ON m.tenant_id = a.tenant_id AND m.account_id = a.account_id
     WHERE a.tenant_id = $1 AND a.login_id = $2`,
    [tenant.tenant_id, loginId],
  );
  const account = accountResult.rows[0];
  if (account === undefined) throw invalidCredentials();
  const passwordValid = await verifyPassword(password, account.password_hash);
  if (!passwordValid || !account.enabled) throw invalidCredentials();
  const token = createSessionToken();
  await db.query(
    `INSERT INTO lab_account_session (token_hash, tenant_id, account_id)
     VALUES ($1, $2, $3)`,
    [token.tokenHash, tenant.tenant_id, account.account_id],
  );
  return {
    sessionToken: token.token,
    session: {
      accountId: account.account_id,
      tenantId: tenant.tenant_id,
      memberId: account.member_id,
      roles: resolveSchoolRoles(account.roles, account.is_school_admin),
    },
  };
}

async function resolveActor(db: IdentitySqlClient, session: SessionRef): Promise<ActorContext> {
  const sessionResult = await db.query<SchoolSessionRow>(
    `SELECT tenant_id, account_id FROM lab_account_session WHERE token_hash = $1`,
    [hashSessionToken(session.token)],
  );
  const sessionRow = sessionResult.rows[0];
  if (sessionRow === undefined) throw unauthenticated('院校会话无效');
  await setTenantContext(db, sessionRow.tenant_id);
  const accountResult = await db.query<{
    account_id: string;
    member_id: string;
    enabled: boolean;
    roles: string[];
    is_school_admin: boolean;
  }>(
    `SELECT a.account_id, a.enabled, a.roles, m.member_id, m.is_school_admin
     FROM lab_account a
     JOIN lab_member m ON m.tenant_id = a.tenant_id AND m.account_id = a.account_id
     WHERE a.tenant_id = $1 AND a.account_id = $2`,
    [sessionRow.tenant_id, sessionRow.account_id],
  );
  const account = accountResult.rows[0];
  if (account === undefined || !account.enabled) {
    throw unauthenticated('账号已停用或会话无效');
  }
  return {
    tenantId: sessionRow.tenant_id,
    accountId: account.account_id,
    memberId: account.member_id,
    roles: resolveSchoolRoles(account.roles, account.is_school_admin),
    requestId: session.requestId,
  };
}

async function logoutSchool(db: IdentitySqlClient, sessionToken: string): Promise<void> {
  await db.query(`DELETE FROM lab_account_session WHERE token_hash = $1`, [hashSessionToken(sessionToken)]);
}

async function listAccounts(
  db: IdentitySqlClient,
  actor: ActorContext,
  query: ApiRoutes['GET /accounts']['input'],
): Promise<ApiRoutes['GET /accounts']['output']> {
  await requireSchoolAdmin(db, actor);
  const { cursor, limit } = readPageWindow(query);
  const result = await db.query<SchoolAccountRow>(
    `SELECT a.account_id, m.member_id, a.login_id, a.enabled, a.roles
     FROM lab_account a
     JOIN lab_member m ON m.tenant_id = a.tenant_id AND m.account_id = a.account_id
     WHERE a.tenant_id = $1 AND ($2::text IS NULL OR a.account_id > $2)
     ORDER BY a.account_id ASC
     LIMIT $3`,
    [actor.tenantId, cursor, limit + 1],
  );
  const rows = result.rows.slice(0, limit);
  const items = rows.map(toSchoolAccount);
  const last = rows[rows.length - 1];
  const nextKey = result.rows.length > limit && last !== undefined ? last.account_id : null;
  return buildPage(items, nextKey);
}

async function createAccount(
  db: IdentitySqlClient,
  actor: ActorContext,
  input: CreateSchoolAccountInput,
): Promise<SchoolAccount> {
  await requireSchoolAdmin(db, actor);
  const validation = readCreateAccountInput(input);
  if (!validation.ok) throw validationError(validation.errors);
  const passwordHash = await hashPassword(validation.value.password);
  try {
    return await insertSchoolAccount(db, actor.tenantId, {
      loginId: validation.value.loginId,
      passwordHash,
      roles: validation.value.roles,
    });
  } catch (error) {
    if (isUniqueViolationOn(error, 'lab_account_login_key')) {
      throw conflict('LOGIN_ID_CONFLICT', '登录编号已存在');
    }
    throw error;
  }
}

async function importAccounts(
  db: IdentitySqlClient,
  actor: ActorContext,
  input: ApiRoutes['POST /accounts/import']['input'],
): Promise<ApiRoutes['POST /accounts/import']['output']> {
  await requireSchoolAdmin(db, actor);
  if (!Array.isArray(input.accounts)) {
    throw validationError([{ field: 'accounts', message: '账号列表格式无效' }]);
  }
  const entries = input.accounts;
  const errors: IdentityFieldError[] = [];
  const parsed: Array<{ index: number; loginId: string; password: string; roles: SchoolRole[] }> = [];
  const seen = new Map<string, number>();
  const uniqueLoginIds: string[] = [];
  entries.forEach((entry, index) => {
    const prefix = `accounts[${index}]`;
    const loginId = requireNonEmptyString(entry.loginId, `${prefix}.loginId`, errors);
    const password = requireNonEmptyString(entry.password, `${prefix}.password`, errors);
    const roles = readSchoolRoles(entry.roles, `${prefix}.roles`, errors);
    if (loginId !== null) {
      const previous = seen.get(loginId);
      if (previous !== undefined) {
        errors.push({ field: `${prefix}.loginId`, message: `登录编号与 accounts[${previous}] 重复` });
      } else {
        seen.set(loginId, index);
        uniqueLoginIds.push(loginId);
      }
    }
    if (loginId !== null && password !== null && roles !== null) {
      parsed.push({ index, loginId, password, roles });
    }
  });
  if (uniqueLoginIds.length > 0) {
    const existing = await db.query<{ login_id: string }>(
      `SELECT login_id FROM lab_account WHERE tenant_id = $1 AND login_id = ANY($2::text[])`,
      [actor.tenantId, uniqueLoginIds],
    );
    const existingLogins = new Set(existing.rows.map((row) => row.login_id));
    if (existingLogins.size > 0) {
      entries.forEach((entry, index) => {
        if (typeof entry.loginId === 'string' && existingLogins.has(entry.loginId)) {
          errors.push({ field: `accounts[${index}].loginId`, message: '登录编号已存在' });
        }
      });
    }
  }
  if (errors.length > 0) throw validationError(errors);
  const passwordHashes = await Promise.all(parsed.map((item) => hashPassword(item.password)));
  for (let index = 0; index < parsed.length; index += 1) {
    const item = parsed[index];
    const passwordHash = passwordHashes[index];
    if (item === undefined || passwordHash === undefined) {
      throw new Error('Expected validated account to produce password hash');
    }
    try {
      await insertSchoolAccount(db, actor.tenantId, {
        loginId: item.loginId,
        passwordHash,
        roles: item.roles,
      });
    } catch (error) {
      if (isUniqueViolationOn(error, 'lab_account_login_key')) {
        throw conflict('LOGIN_ID_CONFLICT', '登录编号已存在');
      }
      throw error;
    }
  }
  return { accountCount: entries.length };
}

async function updateAccount(
  db: IdentitySqlClient,
  actor: ActorContext,
  accountId: Id,
  input: ApiRoutes['PUT /accounts/:id']['input'],
): Promise<ApiRoutes['PUT /accounts/:id']['output']> {
  await requireSchoolAdmin(db, actor);
  const validation = readUpdateAccountInput(input);
  if (!validation.ok) throw validationError(validation.errors);
  const { loginId, enabled, roles, password } = validation.value;
  const passwordHash = password === null ? null : await hashPassword(password);
  try {
    const updated = await db.query<{
      account_id: string;
      login_id: string;
      enabled: boolean;
      roles: string[];
    }>(
      `UPDATE lab_account
       SET login_id = $3,
           enabled = $4,
           roles = $5,
           password_hash = COALESCE($6::text, password_hash),
           updated_at = now()
       WHERE tenant_id = $1 AND account_id = $2
       RETURNING account_id, login_id, enabled, roles`,
      [actor.tenantId, accountId, loginId, enabled, roles, passwordHash],
    );
    const updatedRow = updated.rows[0];
    if (updatedRow === undefined) throw notFound('账号不存在');
    await db.query(
      `UPDATE lab_member SET is_school_admin = $3 WHERE tenant_id = $1 AND account_id = $2`,
      [actor.tenantId, accountId, roles.includes('school-admin')],
    );
    if (!enabled) {
      await db.query(
        `DELETE FROM lab_account_session WHERE tenant_id = $1 AND account_id = $2`,
        [actor.tenantId, accountId],
      );
    }
    const selected = await db.query<SchoolAccountRow>(
      `SELECT a.account_id, m.member_id, a.login_id, a.enabled, a.roles
       FROM lab_account a
       JOIN lab_member m ON m.tenant_id = a.tenant_id AND m.account_id = a.account_id
       WHERE a.tenant_id = $1 AND a.account_id = $2`,
      [actor.tenantId, accountId],
    );
    return toSchoolAccount(requireRow(selected.rows, 'updated school account'));
  } catch (error) {
    if (isUniqueViolationOn(error, 'lab_account_login_key')) {
      throw conflict('LOGIN_ID_CONFLICT', '登录编号已存在');
    }
    throw error;
  }
}

export function createSchoolAccountOperations(db: IdentitySqlClient) {
  return {
    login: (schoolCode: string, loginId: string, password: string) => login(db, schoolCode, loginId, password),
    async sessionProfile(actor: ActorContext) {
      const { rows } = await db.query<{ loginId: string; schoolName: string }>(
        `SELECT a.login_id AS "loginId", t.name AS "schoolName"
         FROM lab_account a JOIN lab_tenant t USING (tenant_id)
         WHERE a.tenant_id = $1 AND a.account_id = $2`,
        [actor.tenantId, actor.accountId],
      );
      return rows[0];
    },
    async memberLogins(actor: ActorContext, ids: Id[]) {
      const { rows } = await db.query<{ member_id: string; login_id: string }>(
        `SELECT m.member_id, a.login_id FROM lab_member m
         JOIN lab_account a USING (tenant_id, account_id)
         WHERE m.tenant_id = $1 AND m.member_id = ANY($2::text[])`,
        [actor.tenantId, ids],
      );
      return new Map(rows.map(row => [row.member_id, row.login_id]));
    },
    resolveActor: (session: SessionRef) => resolveActor(db, session),
    logoutSchool: (sessionToken: string) => logoutSchool(db, sessionToken),
    listAccounts: (actor: ActorContext, query: ApiRoutes['GET /accounts']['input']) => listAccounts(db, actor, query),
    createAccount: (actor: ActorContext, input: CreateSchoolAccountInput) => createAccount(db, actor, input),
    importAccounts: (actor: ActorContext, input: ApiRoutes['POST /accounts/import']['input']) => importAccounts(db, actor, input),
    updateAccount: (actor: ActorContext, accountId: Id, input: ApiRoutes['PUT /accounts/:id']['input']) => updateAccount(db, actor, accountId, input),
  };
}
