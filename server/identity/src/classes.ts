import type { ApiRoutes, Id, TeachingClass } from '@edu/contracts';
import { loadActiveSchoolActor, requireSchoolAdmin } from './accounts';
import type { IdentitySqlClient } from './db';
import { forbidden, notFound, validationError } from './errors';
import type { IdentityFieldError } from './errors';
import { buildPage, readPageWindow } from './pagination';
import type { ActorContext } from './types';
import { readOptionalString, requireNonEmptyString } from './validation';

type ClassRow = {
  class_id: string;
  name: string;
  grade_level: string | null;
  department: string | null;
  major: string | null;
};

type ParsedMembership = {
  index: number;
  classId: string;
  loginId: string;
  relation: 'teacher' | 'student';
};

type UniqueMembership = {
  classId: string;
  memberId: string;
  relation: 'teacher' | 'student';
};

function toTeachingClass(row: ClassRow): TeachingClass {
  const value: TeachingClass = {
    classId: row.class_id,
    name: row.name,
  };
  if (row.grade_level !== null) value.gradeLevel = row.grade_level;
  if (row.department !== null) value.department = row.department;
  if (row.major !== null) value.major = row.major;
  return value;
}

function normalizeClassInput(item: TeachingClass, prefix: string, errors: IdentityFieldError[]): TeachingClass | null {
  const classId = requireNonEmptyString(item.classId, `${prefix}.classId`, errors);
  const name = requireNonEmptyString(item.name, `${prefix}.name`, errors);
  const gradeLevel = readOptionalString(item.gradeLevel, `${prefix}.gradeLevel`, errors);
  const department = readOptionalString(item.department, `${prefix}.department`, errors);
  const major = readOptionalString(item.major, `${prefix}.major`, errors);
  if (classId === null || name === null) return null;
  const normalized: TeachingClass = { classId, name };
  if (gradeLevel !== undefined) normalized.gradeLevel = gradeLevel;
  if (department !== undefined) normalized.department = department;
  if (major !== undefined) normalized.major = major;
  return normalized;
}

function sameClass(a: TeachingClass, b: TeachingClass): boolean {
  return (
    a.classId === b.classId &&
    a.name === b.name &&
    a.gradeLevel === b.gradeLevel &&
    a.department === b.department &&
    a.major === b.major
  );
}

async function listClasses(
  db: IdentitySqlClient,
  actor: ActorContext,
  query: ApiRoutes['GET /classes']['input'],
): Promise<ApiRoutes['GET /classes']['output']> {
  const state = await loadActiveSchoolActor(db, actor);
  const { cursor, limit } = readPageWindow(query);
  const result = await db.query<ClassRow>(
    `SELECT c.class_id, c.name, c.grade_level, c.department, c.major
     FROM lab_class c
     WHERE c.tenant_id = $1
       AND ($2::text IS NULL OR c.class_id > $2)
       AND ($3::boolean OR EXISTS (
         SELECT 1 FROM lab_class_member cm
         WHERE cm.tenant_id = c.tenant_id
           AND cm.class_id = c.class_id
           AND cm.member_id = $5
           AND cm.relation = ANY($4::text[])
       ))
     ORDER BY c.class_id ASC
     LIMIT $6`,
    [actor.tenantId, cursor, state.isSchoolAdmin, state.roles, actor.memberId, limit + 1],
  );
  const rows = result.rows.slice(0, limit);
  const items = rows.map(toTeachingClass);
  const last = rows[rows.length - 1];
  const nextKey = result.rows.length > limit && last !== undefined ? last.class_id : null;
  return buildPage(items, nextKey);
}

async function importClasses(
  db: IdentitySqlClient,
  actor: ActorContext,
  input: ApiRoutes['POST /classes/import']['input'],
): Promise<ApiRoutes['POST /classes/import']['output']> {
  await requireSchoolAdmin(db, actor);
  const errors: IdentityFieldError[] = [];
  const classesById = new Map<string, TeachingClass>();
  const uniqueClasses: TeachingClass[] = [];
  if (!Array.isArray(input.classes)) {
    errors.push({ field: 'classes', message: '班级列表格式无效' });
  } else {
    input.classes.forEach((item, index) => {
      const prefix = `classes[${index}]`;
      const normalized = normalizeClassInput(item, prefix, errors);
      if (normalized === null) return;
      const previous = classesById.get(normalized.classId);
      if (previous !== undefined) {
        if (!sameClass(previous, normalized)) {
          errors.push({ field: `${prefix}.classId`, message: '同一班级在导入内容中存在不一致的信息' });
        }
        return;
      }
      classesById.set(normalized.classId, normalized);
      uniqueClasses.push(normalized);
    });
  }

  const parsedMemberships: ParsedMembership[] = [];
  if (!Array.isArray(input.memberships)) {
    errors.push({ field: 'memberships', message: '成员关系列表格式无效' });
  } else {
    input.memberships.forEach((item, index) => {
      const prefix = `memberships[${index}]`;
      const classId = requireNonEmptyString(item.classId, `${prefix}.classId`, errors);
      const loginId = requireNonEmptyString(item.loginId, `${prefix}.loginId`, errors);
      let relation: 'teacher' | 'student' | null = null;
      if (item.relation === 'teacher' || item.relation === 'student') {
        relation = item.relation;
      } else {
        errors.push({ field: `${prefix}.relation`, message: '关系类型必须为 teacher 或 student' });
      }
      if (classId !== null && loginId !== null && relation !== null) {
        parsedMemberships.push({ index, classId, loginId, relation });
      }
    });
  }

  const inputClassIds = new Set(classesById.keys());
  const referencedClassIds = [...new Set(parsedMemberships.map((item) => item.classId))];
  const existingClassIds = new Set<string>();
  if (referencedClassIds.length > 0) {
    const result = await db.query<{ class_id: string }>(
      `SELECT class_id FROM lab_class WHERE tenant_id = $1 AND class_id = ANY($2::text[])`,
      [actor.tenantId, referencedClassIds],
    );
    for (const row of result.rows) existingClassIds.add(row.class_id);
  }
  for (const membership of parsedMemberships) {
    if (!inputClassIds.has(membership.classId) && !existingClassIds.has(membership.classId)) {
      errors.push({ field: `memberships[${membership.index}].classId`, message: '教学班不存在' });
    }
  }

  const referencedLoginIds = [...new Set(parsedMemberships.map((item) => item.loginId))];
  const membersByLogin = new Map<string, { memberId: string; canTeach: boolean }>();
  if (referencedLoginIds.length > 0) {
    const result = await db.query<{
      login_id: string;
      member_id: string;
      roles: string[];
      is_school_admin: boolean;
    }>(
      `SELECT a.login_id, a.roles, m.member_id, m.is_school_admin
       FROM lab_account a
       JOIN lab_member m ON m.tenant_id = a.tenant_id AND m.account_id = a.account_id
       WHERE a.tenant_id = $1 AND a.login_id = ANY($2::text[])`,
      [actor.tenantId, referencedLoginIds],
    );
    for (const row of result.rows) {
      const canTeach = row.is_school_admin || row.roles.includes('teacher') || row.roles.includes('school-admin');
      membersByLogin.set(row.login_id, { memberId: row.member_id, canTeach });
    }
  }
  for (const membership of parsedMemberships) {
    const resolved = membersByLogin.get(membership.loginId);
    if (resolved === undefined) {
      errors.push({ field: `memberships[${membership.index}].loginId`, message: '本校登录编号不存在' });
    } else if (membership.relation === 'teacher' && !resolved.canTeach) {
      errors.push({ field: `memberships[${membership.index}].loginId`, message: '该账号不具备教师或管理员角色' });
    }
  }

  if (errors.length > 0) throw validationError(errors);

  for (const item of uniqueClasses) {
    await db.query(
      `INSERT INTO lab_class (tenant_id, class_id, name, grade_level, department, major)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (tenant_id, class_id) DO UPDATE SET
         name = EXCLUDED.name,
         grade_level = EXCLUDED.grade_level,
         department = EXCLUDED.department,
         major = EXCLUDED.major`,
      [
        actor.tenantId,
        item.classId,
        item.name,
        item.gradeLevel ?? null,
        item.department ?? null,
        item.major ?? null,
      ],
    );
  }

  const uniqueMemberships = new Map<string, UniqueMembership>();
  for (const membership of parsedMemberships) {
    const resolved = membersByLogin.get(membership.loginId);
    if (resolved === undefined) {
      throw new Error('Resolved membership member is missing');
    }
    const key = `${membership.classId}\u0000${resolved.memberId}\u0000${membership.relation}`;
    if (!uniqueMemberships.has(key)) {
      uniqueMemberships.set(key, {
        classId: membership.classId,
        memberId: resolved.memberId,
        relation: membership.relation,
      });
    }
  }
  if (uniqueMemberships.size > 0) {
    const values = [...uniqueMemberships.values()];
    await db.query(
      `INSERT INTO lab_class_member (tenant_id, class_id, member_id, relation)
       SELECT $1, v.class_id, v.member_id, v.relation
       FROM unnest($2::text[], $3::text[], $4::text[]) AS v(class_id, member_id, relation)
       ON CONFLICT (tenant_id, class_id, member_id, relation) DO NOTHING`,
      [
        actor.tenantId,
        values.map((value) => value.classId),
        values.map((value) => value.memberId),
        values.map((value) => value.relation),
      ],
    );
  }
  return {
    classCount: uniqueClasses.length,
    membershipCount: uniqueMemberships.size,
  };
}

async function revokeTeaching(
  db: IdentitySqlClient,
  actor: ActorContext,
  classId: Id,
  memberId: Id,
): Promise<void> {
  await requireSchoolAdmin(db, actor);
  const result = await db.query(
    `DELETE FROM lab_class_member
     WHERE tenant_id = $1 AND class_id = $2 AND member_id = $3 AND relation = 'teacher'`,
    [actor.tenantId, classId, memberId],
  );
  if (result.rowCount === 0) throw notFound('该教师在本班没有任教关系');
}

async function requireClassManagement(
  db: IdentitySqlClient,
  actor: ActorContext,
  classId: Id,
): Promise<void> {
  const state = await loadActiveSchoolActor(db, actor);
  const classResult = await db.query<{ class_id: string }>(
    `SELECT class_id FROM lab_class WHERE tenant_id = $1 AND class_id = $2`,
    [actor.tenantId, classId],
  );
  if (classResult.rows.length === 0) {
    throw notFound('教学班不存在');
  }
  if (state.isSchoolAdmin) return;
  if (!state.roles.includes('teacher')) {
    throw forbidden('无权管理该教学班');
  }
  const relationResult = await db.query<{ present: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM lab_class_member
       WHERE tenant_id = $1 AND class_id = $2 AND member_id = $3 AND relation = 'teacher'
     ) AS present`,
    [actor.tenantId, classId, actor.memberId],
  );
  if (!relationResult.rows[0]!.present) {
    throw forbidden('无权管理该教学班');
  }
}

async function listManagedClassIds(db: IdentitySqlClient, actor: ActorContext): Promise<Id[]> {
  const state = await loadActiveSchoolActor(db, actor);
  if (!state.isSchoolAdmin && !state.roles.includes('teacher')) return [];
  const { rows } = await db.query<{ class_id: Id }>(
    `SELECT c.class_id FROM lab_class c
     WHERE c.tenant_id = $1 AND ($2 OR EXISTS (
       SELECT 1 FROM lab_class_member cm
       WHERE cm.tenant_id = c.tenant_id AND cm.class_id = c.class_id
         AND cm.member_id = $3 AND cm.relation = 'teacher'
     ))
     ORDER BY c.class_id ASC`,
    [actor.tenantId, state.isSchoolAdmin, actor.memberId],
  );
  return rows.map(row => row.class_id);
}

async function listStudents(db: IdentitySqlClient, actor: ActorContext, classId: Id): Promise<Id[]> {
  await requireClassManagement(db, actor, classId);
  const result = await db.query<{ member_id: string }>(
    `SELECT cm.member_id
     FROM lab_class_member cm
     JOIN lab_member m ON m.tenant_id = cm.tenant_id AND m.member_id = cm.member_id
     JOIN lab_account a ON a.tenant_id = m.tenant_id AND a.account_id = m.account_id
     WHERE cm.tenant_id = $1
       AND cm.class_id = $2
       AND cm.relation = 'student'
       AND a.enabled = true
     ORDER BY cm.member_id ASC`,
    [actor.tenantId, classId],
  );
  return result.rows.map((row) => row.member_id);
}

async function listClassMembers(
  db: IdentitySqlClient,
  actor: ActorContext,
  classId: Id,
  query: ApiRoutes['GET /classes/:id/members']['input'],
): Promise<ApiRoutes['GET /classes/:id/members']['output']> {
  await requireClassManagement(db, actor, classId);
  const { cursor, limit } = readPageWindow(query);
  const { rows } = await db.query<ApiRoutes['GET /classes/:id/members']['output']['items'][number]>(
    `SELECT cm.member_id AS "memberId", a.login_id AS "loginId", a.enabled,
            array_agg(cm.relation ORDER BY cm.relation) AS relations
       FROM lab_class_member cm
       JOIN lab_member m USING (tenant_id, member_id)
       JOIN lab_account a ON a.tenant_id = m.tenant_id AND a.account_id = m.account_id
      WHERE cm.tenant_id = $1 AND cm.class_id = $2
        AND ($3::text IS NULL OR a.login_id > $3)
      GROUP BY cm.member_id, a.login_id, a.enabled
      ORDER BY a.login_id
      LIMIT $4`,
    [actor.tenantId, classId, cursor, limit + 1],
  );
  return buildPage(rows.slice(0, limit), rows.length > limit ? rows[limit - 1].loginId : null);
}

export function createClassOperations(db: IdentitySqlClient) {
  return {
    revokeTeaching: (actor: ActorContext, classId: Id, memberId: Id) => revokeTeaching(db, actor, classId, memberId),
    listClassMembers: (actor: ActorContext, id: Id, query: ApiRoutes['GET /classes/:id/members']['input']) =>
      listClassMembers(db, actor, id, query),
    listClasses: (actor: ActorContext, query: ApiRoutes['GET /classes']['input']) => listClasses(db, actor, query),
    importClasses: (actor: ActorContext, input: ApiRoutes['POST /classes/import']['input']) => importClasses(db, actor, input),
    requireClassManagement: (actor: ActorContext, classId: Id) => requireClassManagement(db, actor, classId),
    listManagedClassIds: (actor: ActorContext) => listManagedClassIds(db, actor),
    listStudents: (actor: ActorContext, classId: Id) => listStudents(db, actor, classId),
  };
}
