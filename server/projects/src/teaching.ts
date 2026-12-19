import type { ApiRoutes, Id, Page, PageQuery } from '@edu/contracts'
import { queryRows, toIso } from './db'
import { loadProjectRow } from './store'
import type { ProjectsDb } from './types'

type AssignmentProject = Omit<ApiRoutes['GET /assignments/:id/projects']['output']['items'][number], 'loginId'>
type ProjectPage = Page<AssignmentProject>

/** 只供已核对班级权限或本人身份的教学用例在同一事务读取。 */
export function teachingProjects(db: ProjectsDb, tenantId: Id) {
  async function listAssignmentProjects(assignmentId: Id, { cursor, limit = 50 }: PageQuery): Promise<ProjectPage> {
    const rows = await queryRows<Omit<AssignmentProject, 'submittedAt'> & { submittedAt: string | null }>(db,
      `SELECT project_id AS "projectId", owner_id AS "memberId", status, submitted_at AS "submittedAt"
         FROM lab_project WHERE tenant_id = $1 AND assignment_id = $2
         AND ($3::text IS NULL OR owner_id > $3)
        ORDER BY owner_id LIMIT $4`,
      [tenantId, assignmentId, cursor, limit + 1],
    )
    const items = rows.slice(0, limit).map(({ submittedAt, ...row }) =>
      submittedAt ? { ...row, submittedAt: toIso(submittedAt) } : row
    )
    const page: ProjectPage = { items }
    if (rows.length > limit) page.nextCursor = items[items.length - 1].memberId
    return page
  }

  async function readProject(projectId: Id) {
    const row = await loadProjectRow(db, tenantId, projectId, false)
    if (!row) return null
    return {
      projectId, ownerId: row.owner_id, revision: row.revision, status: row.status,
      design: row.design,
      ...(row.assignment_id && { assignmentId: row.assignment_id }),
      ...(row.submitted_at && { submittedAt: toIso(row.submitted_at) }),
      ...(row.assessment && { assessment: row.assessment })
    }
  }

  async function listOwnerAssignmentProjects(ownerId: Id) {
    return queryRows<{ assignmentId: Id; projectId: Id }>(db,
      `SELECT assignment_id AS "assignmentId", project_id AS "projectId" FROM lab_project
        WHERE tenant_id = $1 AND owner_id = $2 AND assignment_id IS NOT NULL`,
      [tenantId, ownerId],
    )
  }

  async function findAssignmentProject(assignmentId: Id, ownerId: Id) {
    const rows = await queryRows<Pick<AssignmentProject, 'projectId' | 'status'>>(db,
      `SELECT project_id AS "projectId", status FROM lab_project
        WHERE tenant_id = $1 AND assignment_id = $2 AND owner_id = $3`,
      [tenantId, assignmentId, ownerId],
    )
    return rows[0] ?? null
  }

  return { listAssignmentProjects, readProject, listOwnerAssignmentProjects, findAssignmentProject }
}
