import type { AssignmentRelease, ExperimentTemplate, Id } from '@edu/contracts'
import { parseJson, queryRows } from './db'
import type { AssignmentCursorKey, TemplateCursorKey } from './pagination'
import type { TeachingDb } from './types'

export interface TemplateRow {
  template_id: string
  owner_id: string
  revision: number
  content: unknown
  updated_at: Date | string
}

export interface TemplateSummaryRow {
  template_id: string
  revision: number
  title: string
  products: unknown
  course_id: string | null
  cursor_updated_at: string
}

export interface AssignmentRow {
  assignment_id: string
  class_id: string
  template_id: string
  teacher_id: string
  publish_request_id: string
  template_revision: number
  published_at: Date | string
  content: unknown
}

export interface AssignmentSummaryRow {
  assignment_id: string
  class_id: string
  teacher_id: string
  title: string
  products: unknown
  course_id: string | null
  cursor_published_at: string
}

export interface AssignmentSummaryFilter {
  unrestricted: boolean
  classIds: readonly Id[]
  assignmentIds: readonly Id[]
  classIdFilter: Id | undefined
}

export interface GradeRow {
  project_id: string
  revision: number
  score: number | string
  feedback: string
  published_at: Date | string | null
}

const TEMPLATE_COLUMNS = 'template_id, owner_id, revision, content, updated_at'
const ASSIGNMENT_COLUMNS =
  'assignment_id, class_id, template_id, teacher_id, publish_request_id, template_revision, published_at, content'

export async function getTemplateRow(
  db: TeachingDb,
  tenantId: Id,
  templateId: Id,
): Promise<TemplateRow | null> {
  const rows = await queryRows<TemplateRow>(
    db,
    `SELECT ${TEMPLATE_COLUMNS}
     FROM lab_template
     WHERE tenant_id = $1 AND template_id = $2`,
    [tenantId, templateId],
  )
  return rows[0] ?? null
}

export async function listOwnTemplateSummaries(
  db: TeachingDb,
  tenantId: Id,
  ownerId: Id,
  cursor: TemplateCursorKey | undefined,
  limit: number,
): Promise<TemplateSummaryRow[]> {
  return queryRows<TemplateSummaryRow>(
    db,
    `SELECT template_id, revision,
            to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_updated_at,
            content ->> 'title' AS title,
            content #> '{design,products}' AS products,
            content #>> '{courseSource,courseId}' AS course_id
     FROM lab_template
     WHERE tenant_id = $1 AND owner_id = $2
       AND ($3::timestamptz IS NULL OR (updated_at, template_id) < ($3::timestamptz, $4::text))
     ORDER BY updated_at DESC, template_id DESC
     LIMIT $5`,
    [
      tenantId,
      ownerId,
      cursor?.updatedAt ?? null,
      cursor?.templateId ?? null,
      limit,
    ],
  )
}

export async function insertTemplateRow(
  db: TeachingDb,
  tenantId: Id,
  templateId: Id,
  ownerId: Id,
  content: ExperimentTemplate,
): Promise<number> {
  const rows = await queryRows<{ revision: number }>(
    db,
    `INSERT INTO lab_template (tenant_id, template_id, owner_id, revision, content)
     VALUES ($1, $2, $3, 1, $4::jsonb)
     RETURNING revision`,
    [tenantId, templateId, ownerId, JSON.stringify(content)],
  )
  return rows[0].revision
}

export async function updateTemplateRow(
  db: TeachingDb,
  tenantId: Id,
  templateId: Id,
  ownerId: Id,
  expectedRevision: number,
  content: ExperimentTemplate,
): Promise<number | null> {
  const rows = await queryRows<{ revision: number }>(
    db,
    `UPDATE lab_template
     SET content = $5::jsonb,
         revision = revision + 1,
         updated_at = now()
     WHERE tenant_id = $1 AND template_id = $2 AND owner_id = $3 AND revision = $4
     RETURNING revision`,
    [tenantId, templateId, ownerId, expectedRevision, JSON.stringify(content)],
  )
  return rows[0]?.revision ?? null
}

export function templateContentOf(row: TemplateRow): ExperimentTemplate {
  return parseJson<ExperimentTemplate>(row.content)
}

export function assignmentReleaseOf(row: AssignmentRow): AssignmentRelease {
  return parseJson<AssignmentRelease>(row.content)
}

export async function getAssignmentById(
  db: TeachingDb,
  tenantId: Id,
  assignmentId: Id,
): Promise<AssignmentRow | null> {
  const rows = await queryRows<AssignmentRow>(
    db,
    `SELECT ${ASSIGNMENT_COLUMNS}
     FROM lab_assignment
     WHERE tenant_id = $1 AND assignment_id = $2`,
    [tenantId, assignmentId],
  )
  return rows[0] ?? null
}

export async function getAssignmentByRequest(
  db: TeachingDb,
  tenantId: Id,
  teacherId: Id,
  requestId: Id,
): Promise<AssignmentRow | null> {
  const rows = await queryRows<AssignmentRow>(
    db,
    `SELECT ${ASSIGNMENT_COLUMNS}
     FROM lab_assignment
     WHERE tenant_id = $1 AND teacher_id = $2 AND publish_request_id = $3`,
    [tenantId, teacherId, requestId],
  )
  return rows[0] ?? null
}

export async function listAssignmentSummaries(
  db: TeachingDb,
  tenantId: Id,
  filter: AssignmentSummaryFilter,
  cursor: AssignmentCursorKey | undefined,
  limit: number,
): Promise<AssignmentSummaryRow[]> {
  return queryRows<AssignmentSummaryRow>(
    db,
    `SELECT assignment_id, class_id, teacher_id,
            to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_published_at,
            content #>> '{content,title}' AS title,
            content #> '{content,design,products}' AS products,
            content #>> '{content,courseSource,courseId}' AS course_id
     FROM lab_assignment
     WHERE tenant_id = $1
       AND ($2::boolean OR class_id = ANY($3::text[]) OR assignment_id = ANY($4::text[]))
       AND ($5::text IS NULL OR class_id = $5)
       AND ($6::timestamptz IS NULL OR (published_at, assignment_id) < ($6::timestamptz, $7::text))
     ORDER BY published_at DESC, assignment_id DESC
     LIMIT $8`,
    [
      tenantId,
      filter.unrestricted,
      [...filter.classIds],
      [...filter.assignmentIds],
      filter.classIdFilter ?? null,
      cursor?.publishedAt ?? null,
      cursor?.assignmentId ?? null,
      limit,
    ],
  )
}

export async function insertAssignmentRow(
  db: TeachingDb,
  tenantId: Id,
  input: {
    assignmentId: Id
    classId: Id
    templateId: Id
    teacherId: Id
    publishRequestId: Id
    templateRevision: number
    publishedAt: string
    release: AssignmentRelease
  },
): Promise<boolean> {
  const rows = await queryRows<{ assignment_id: string }>(
    db,
    `INSERT INTO lab_assignment (
       tenant_id, assignment_id, class_id, template_id, teacher_id,
       publish_request_id, template_revision, published_at, content
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::jsonb)
     ON CONFLICT (tenant_id, teacher_id, publish_request_id) DO NOTHING
     RETURNING assignment_id`,
    [
      tenantId,
      input.assignmentId,
      input.classId,
      input.templateId,
      input.teacherId,
      input.publishRequestId,
      input.templateRevision,
      input.publishedAt,
      JSON.stringify(input.release),
    ],
  )
  return rows.length > 0
}

export async function getLatestGradeRow(
  db: TeachingDb,
  tenantId: Id,
  projectId: Id,
  publishedOnly: boolean,
): Promise<GradeRow | null> {
  const rows = await queryRows<GradeRow>(
    db,
    `SELECT project_id, revision, score, feedback, published_at
     FROM lab_grade
     WHERE tenant_id = $1 AND project_id = $2
       AND ($3::boolean = false OR published_at IS NOT NULL)
     ORDER BY revision DESC
     LIMIT 1`,
    [tenantId, projectId, publishedOnly],
  )
  return rows[0] ?? null
}

export async function getLatestGradeRevision(
  db: TeachingDb,
  tenantId: Id,
  projectId: Id,
): Promise<number> {
  const rows = await queryRows<{ revision: number }>(
    db,
    `SELECT COALESCE(max(revision), 0)::int AS revision
     FROM lab_grade
     WHERE tenant_id = $1 AND project_id = $2`,
    [tenantId, projectId],
  )
  return rows[0]?.revision ?? 0
}

export async function insertGradeRevision(
  db: TeachingDb,
  tenantId: Id,
  input: {
    projectId: Id
    reviewerId: Id
    revision: number
    expectedRevision: number
    score: number
    comment: string
    publish: boolean
  },
): Promise<boolean> {
  const rows = await queryRows<{ revision: number }>(
    db,
    `INSERT INTO lab_grade (
       tenant_id, project_id, reviewer_id, revision, score, feedback,
       recorded_at, published_at
     )
     SELECT $1, $2, $3, $4, $5::numeric, $6, now(),
            CASE WHEN $7::boolean THEN now() ELSE NULL END
     WHERE COALESCE(
       (SELECT max(revision) FROM lab_grade WHERE tenant_id = $1 AND project_id = $2),
       0
     ) = $8
     ON CONFLICT (tenant_id, project_id, revision) DO NOTHING
     RETURNING revision`,
    [
      tenantId,
      input.projectId,
      input.reviewerId,
      input.revision,
      input.score,
      input.comment,
      input.publish,
      input.expectedRevision,
    ],
  )
  return rows.length > 0
}
