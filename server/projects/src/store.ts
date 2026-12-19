import type { AssessmentSummary, AssetRef, ExperimentDesign, Id, ReportRef } from '@edu/contracts'
import { queryRows } from './db'
import type { ProjectsDb } from './types'

export interface ProjectRow {
  project_id: Id
  owner_id: Id
  title: string
  assignment_id: Id | null
  course_id: Id | null
  course_version: string | null
  chapter_id: Id | null
  saved_at: Date | string | null
  revision: number
  status: 'editable' | 'submitted'
  design: ExperimentDesign
  report_id: Id | null
  report_version: string | null
  submitted_at: Date | string | null
  submission_request_id: Id | null
  assessment: AssessmentSummary | null
}

export interface ProjectListRow {
  project_id: Id
  title: string
  status: 'editable' | 'submitted'
  revision: number
  saved_at: Date | string | null
  saved_at_cursor: string | null
  assignment_id: Id | null
  products: unknown
  assignment_products: unknown
  course_id: Id | null
  assignment_course_id: Id | null
}

export interface ProjectWriteUpdateRow {
  project_id: Id
  revision: number
  status: 'editable' | 'submitted'
  submitted_at: Date | string | null
  submission_request_id: Id | null
}

export interface AssignmentRow {
  class_id: Id
  content: unknown
}

export interface ProjectCopyRow {
  source_project_id: Id
  source_revision: number
  project_id: Id
  title: string
}

export interface ReportFileRow {
  object_key: string
  digest: string
}

const PROJECT_COLUMNS = `project_id, owner_id, title, assignment_id, course_id, course_version, chapter_id,
  saved_at, revision, status, design, report_id, report_version, submitted_at,
  submission_request_id, assessment`

export async function loadProjectRow(
  db: ProjectsDb,
  tenantId: Id,
  projectId: Id,
  lock: boolean,
): Promise<ProjectRow | null> {
  const suffix = lock ? ' FOR UPDATE' : ''
  const rows = await queryRows<ProjectRow>(
    db,
    `SELECT ${PROJECT_COLUMNS}
     FROM lab_project
     WHERE tenant_id = $1 AND project_id = $2${suffix}`,
    [tenantId, projectId],
  )
  return rows[0] ?? null
}

export async function loadProjectListBatch(
  db: ProjectsDb,
  tenantId: Id,
  ownerId: Id,
  status: 'editable' | 'submitted' | null,
  cursor: { savedAt: string | null; projectId: Id } | undefined,
  limit: number,
): Promise<ProjectListRow[]> {
  const params: unknown[] = [tenantId, ownerId, status]
  let cursorClause = ''
  if (cursor !== undefined) {
    if (cursor.savedAt === null) {
      params.push(cursor.projectId)
      cursorClause = `AND p.saved_at IS NULL AND p.project_id < $${params.length}::text`
    } else {
      params.push(cursor.savedAt)
      const savedAtParam = params.length
      params.push(cursor.projectId)
      const projectParam = params.length
      cursorClause = `AND (
        p.saved_at IS NULL
        OR p.saved_at < $${savedAtParam}::timestamptz
        OR (p.saved_at = $${savedAtParam}::timestamptz AND p.project_id < $${projectParam}::text)
      )`
    }
  }
  params.push(limit)
  const limitParam = params.length
  return queryRows<ProjectListRow>(
    db,
    `SELECT p.project_id, p.title, p.status, p.revision, p.saved_at,
            to_char(
              p.saved_at AT TIME ZONE 'UTC',
              'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
            ) AS saved_at_cursor,
            p.assignment_id,
            p.design->'products' AS products,
            p.course_id,
            a.content #> '{content,design,products}' AS assignment_products,
            a.content #>> '{content,courseSource,courseId}' AS assignment_course_id
     FROM lab_project p
     LEFT JOIN lab_assignment a
       ON a.tenant_id = p.tenant_id AND a.assignment_id = p.assignment_id
     WHERE p.tenant_id = $1
       AND p.owner_id = $2
       AND ($3::text IS NULL OR p.status = $3)
       ${cursorClause}
     ORDER BY p.saved_at DESC NULLS LAST, p.project_id DESC
     LIMIT $${limitParam}`,
    params,
  )
}

export async function loadAssignmentRow(
  db: ProjectsDb,
  tenantId: Id,
  assignmentId: Id,
): Promise<AssignmentRow | null> {
  const rows = await queryRows<AssignmentRow>(
    db,
    `SELECT class_id, content
     FROM lab_assignment
     WHERE tenant_id = $1 AND assignment_id = $2`,
    [tenantId, assignmentId],
  )
  return rows[0] ?? null
}

export async function lockMemberRow(
  db: ProjectsDb,
  tenantId: Id,
  memberId: Id,
): Promise<void> {
  await db.query(
    `SELECT member_id
     FROM lab_member
     WHERE tenant_id = $1 AND member_id = $2
     FOR UPDATE`,
    [tenantId, memberId],
  )
}

export async function findChapterProject(
  db: ProjectsDb,
  tenantId: Id,
  memberId: Id,
  courseId: Id,
  version: string,
  chapterId: Id,
): Promise<Id | undefined> {
  const rows = await queryRows<{ project_id: Id }>(
    db,
    `SELECT project_id
     FROM lab_project
     WHERE tenant_id = $1
       AND owner_id = $2
       AND course_id = $3
       AND course_version = $4
       AND chapter_id = $5`,
    [tenantId, memberId, courseId, version, chapterId],
  )
  return rows[0]?.project_id
}

export async function insertAssignmentProjects(
  db: ProjectsDb,
  tenantId: Id,
  assignmentId: Id,
  title: string,
  students: Id[],
  design: ExperimentDesign,
): Promise<void> {
  await db.query(
    `WITH created AS (
       INSERT INTO lab_project (
         tenant_id, project_id, owner_id, assignment_id, title, design
       )
       SELECT $1, gen_random_uuid()::text, owner_id, $2, $5, $3::jsonb
       FROM unnest($4::text[]) AS owner_id
       ON CONFLICT (tenant_id, assignment_id, owner_id) DO NOTHING
       RETURNING tenant_id, project_id
     )
     INSERT INTO lab_project_asset (tenant_id, project_id, asset_id, version)
     SELECT p.tenant_id, p.project_id, ref."assetId", ref.version
       FROM created p
       CROSS JOIN jsonb_to_recordset($3::jsonb->'assets') AS ref("assetId" text, version text)`,
    [tenantId, assignmentId, JSON.stringify(design), students, title],
  )
}

export async function insertEditableProject(
  db: ProjectsDb,
  input: {
    tenantId: Id
    projectId: Id
    ownerId: Id
    title: string
    assignmentId: Id | null
    courseSource?: { courseId: Id; version: string; chapterId: Id }
    savedAtNow: boolean
    design: ExperimentDesign
  },
): Promise<ProjectRow> {
  const savedAt = input.savedAtNow ? 'now()' : 'NULL'
  const rows = await queryRows<ProjectRow>(
    db,
    `INSERT INTO lab_project (
       tenant_id, project_id, owner_id, title, assignment_id, saved_at,
       revision, status, design, course_id, course_version, chapter_id
     ) VALUES ($1, $2, $3, $4, $5, ${savedAt}, 1, 'editable', $6::jsonb, $7, $8, $9)
     RETURNING ${PROJECT_COLUMNS}`,
    [
      input.tenantId,
      input.projectId,
      input.ownerId,
      input.title,
      input.assignmentId,
      JSON.stringify(input.design),
      input.courseSource?.courseId ?? null,
      input.courseSource?.version ?? null,
      input.courseSource?.chapterId ?? null,
    ],
  )
  const row = rows[0]
  if (row === undefined) {
    throw new Error('创建项目后未返回项目记录')
  }
  return row
}

export async function updateProjectWrite(
  db: ProjectsDb,
  input: {
    tenantId: Id
    projectId: Id
    ownerId: Id
    expectedRevision: number
    design: ExperimentDesign
    report: ReportRef | undefined
    submissionRequestId: Id | null
    assessment: unknown | null
  },
): Promise<ProjectWriteUpdateRow | null> {
  const rows = await queryRows<ProjectWriteUpdateRow>(
    db,
    `UPDATE lab_project
     SET design = $5::jsonb,
         saved_at = now(),
         report_id = $6,
         report_version = $7,
         revision = revision + 1,
         status = CASE WHEN $8::text IS NULL THEN 'editable' ELSE 'submitted' END,
         submitted_at = CASE WHEN $8::text IS NULL THEN NULL ELSE now() END,
         submission_request_id = $8,
         assessment = $9::jsonb
     WHERE tenant_id = $1 AND project_id = $2 AND owner_id = $3
       AND revision = $4 AND status = 'editable'
       AND ($8::text IS NULL OR assignment_id IS NOT NULL)
     RETURNING project_id, revision, status, submitted_at, submission_request_id`,
    [
      input.tenantId,
      input.projectId,
      input.ownerId,
      input.expectedRevision,
      JSON.stringify(input.design),
      input.report?.fileId ?? null,
      input.report?.version ?? null,
      input.submissionRequestId,
      input.assessment === null ? null : JSON.stringify(input.assessment),
    ],
  )
  return rows[0] ?? null
}

export async function replaceProjectAssets(
  db: ProjectsDb,
  tenantId: Id,
  projectId: Id,
  assets: readonly AssetRef[],
): Promise<void> {
  await db.query(
    `DELETE FROM lab_project_asset
     WHERE tenant_id = $1 AND project_id = $2`,
    [tenantId, projectId],
  )
  if (assets.length === 0) {
    return
  }
  await db.query(
    `INSERT INTO lab_project_asset (tenant_id, project_id, asset_id, version)
     SELECT $1::text, $2::text, item.asset_id, item.version
     FROM unnest($3::text[], $4::text[]) AS item(asset_id, version)`,
    [
      tenantId,
      projectId,
      assets.map((asset) => asset.assetId),
      assets.map((asset) => asset.version),
    ],
  )
}

export async function findReportFile(
  db: ProjectsDb,
  tenantId: Id,
  projectId: Id,
  fileId: Id,
  version: string,
): Promise<ReportFileRow | null> {
  const rows = await queryRows<ReportFileRow>(
    db,
    `SELECT object_key, digest
     FROM lab_report_file
     WHERE tenant_id = $1 AND project_id = $2
       AND file_id = $3 AND file_version = $4`,
    [tenantId, projectId, fileId, version],
  )
  return rows[0] ?? null
}

export async function insertReportFile(
  db: ProjectsDb,
  input: {
    tenantId: Id
    projectId: Id
    fileId: Id
    fileVersion: string
    objectKey: string
    digest: string
  },
): Promise<void> {
  await db.query(
    `INSERT INTO lab_report_file (
       tenant_id, project_id, file_id, file_version, object_key, digest
     ) VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      input.tenantId,
      input.projectId,
      input.fileId,
      input.fileVersion,
      input.objectKey,
      input.digest,
    ],
  )
}

export async function findProjectCopy(
  db: ProjectsDb,
  tenantId: Id,
  ownerId: Id,
  requestId: Id,
): Promise<ProjectCopyRow | null> {
  const rows = await queryRows<ProjectCopyRow>(
    db,
    `SELECT source_project_id, source_revision, project_id, title
     FROM lab_project_copy
     WHERE tenant_id = $1 AND owner_id = $2 AND request_id = $3`,
    [tenantId, ownerId, requestId],
  )
  return rows[0] ?? null
}

export async function insertProjectCopy(
  db: ProjectsDb,
  input: {
    tenantId: Id
    ownerId: Id
    requestId: Id
    sourceProjectId: Id
    sourceRevision: number
    projectId: Id
    title: string
  },
): Promise<void> {
  await db.query(
    `INSERT INTO lab_project_copy (
       tenant_id, owner_id, request_id,
       source_project_id, source_revision, project_id, title
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      input.tenantId,
      input.ownerId,
      input.requestId,
      input.sourceProjectId,
      input.sourceRevision,
      input.projectId,
      input.title,
    ],
  )
}
