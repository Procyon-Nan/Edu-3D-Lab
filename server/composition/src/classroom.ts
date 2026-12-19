import { createProjects, teachingProjects } from '@edu/server-projects'
import { createTeaching } from '@edu/server-teaching'
import { schoolResources } from './catalog'
import type { ApiHandlers, RequestContext } from './http'
import type { Requests, SchoolScope } from './requests'
import type { Runtime } from './server'

export function classroom(scope: SchoolScope, runtime: Runtime, ctx?: RequestContext) {
  const { db, actor, identity } = scope
  const resources = schoolResources(scope, runtime, ctx)
  const ports = {
    ...resources,
    identity: {
      listManagedClassIds: () => identity.listManagedClassIds(actor),
      requireClassManagement: (classId: string) => identity.requireClassManagement(actor, classId)
    }
  }
  const projects = createProjects(db, actor, { ...ports, storage: runtime.storage })
  const queries = teachingProjects(db, actor.tenantId)
  const teaching = createTeaching(db, actor, { ...ports, projects: queries })
  return { ...scope, projects, teaching, queries, ...resources }
}

export function classroomHandlers({ school }: Requests, runtime: Runtime) {
  function handle<T>(ctx: RequestContext, work: (scope: ReturnType<typeof classroom>) => Promise<T>) {
    return school(ctx, scope => work(classroom(scope, runtime, ctx)))
  }

  return {
    'GET /templates': (ctx, query) => handle(ctx, ({ teaching }) => teaching.listTemplates(query)),
    'GET /templates/:id': ctx => handle(ctx, ({ teaching }) => teaching.getTemplate(ctx.params.id)),
    'POST /templates': (ctx, body) => handle(ctx, ({ teaching }) => teaching.createTemplate(body)),
    'PUT /templates/:id': (ctx, body) => handle(ctx, ({ teaching }) => teaching.updateTemplate(ctx.params.id, body)),
    'POST /templates/:id/publish': (ctx, body) => handle(ctx, async ({ teaching, projects, actor, identity }) => {
      const { release, created } = await teaching.publishAssignment(ctx.params.id, body)
      if (created) {
        const students = await identity.listStudents(actor, release.classId)
        await projects.createAssignmentProjects(release, students)
      }
      return { assignmentId: release.assignmentId, publishedAt: release.publishedAt }
    }),
    'GET /assignments': (ctx, query) => handle(ctx, ({ teaching }) => teaching.listAssignments(query)),
    'GET /assignments/:id/projects': (ctx, query) => handle(ctx, async ({ teaching, identity, actor }) => {
      const page = await teaching.listAssignmentProjects(ctx.params.id, query)
      const logins = await identity.memberLogins(actor, page.items.map(item => item.memberId))
      return { ...page, items: page.items.map(item => ({ ...item, loginId: logins.get(item.memberId)! })) }
    }),
    'POST /courses/:id/chapters/:chapterId/open': (ctx, { version }) => handle(ctx, ({ projects }) =>
      projects.openChapter(ctx.params.id, version, ctx.params.chapterId)
    ),
    'GET /projects': (ctx, query) => handle(ctx, ({ projects }) => projects.listProjects(query)),
    'POST /projects': (ctx, body) => handle(ctx, ({ projects }) => projects.createProject(body)),
    'GET /projects/:id': ctx => handle(ctx, async ({ projects, teaching, actor, identity }) => {
      const view = await projects.openProject(ctx.params.id)
      if (view.project.status === 'submitted' && (actor.roles.includes('school-admin') || actor.roles.includes('teacher'))) {
        const release = await teaching.loadAssignmentRelease(view.project.assignmentId)
        const managed = (await identity.listManagedClassIds(actor)).includes(release.classId)
        if (managed) view.grading = await teaching.readGrading(ctx.params.id)
      }
      return view
    }),
    'PUT /projects/:id': (ctx, body) => handle(ctx, ({ projects }) => projects.saveProject(ctx.params.id, body)),
    'POST /projects/:id/submit': (ctx, body) => handle(ctx, ({ projects }) => projects.submitProject(ctx.params.id, body)),
    'POST /projects/:id/copy': (ctx, body) => handle(ctx, ({ projects }) => projects.copyAsPersonal(ctx.params.id, body)),
    'POST /projects/:id/report': (ctx, { file }) => handle(ctx, ({ projects }) => projects.uploadReport(ctx.params.id, file)),
    'GET /projects/:id/report': (ctx, query) => handle(ctx, ({ projects }) => projects.readReport(ctx.params.id, query)),
    'GET /projects/:id/grade': ctx => handle(ctx, ({ teaching }) => teaching.readGrade(ctx.params.id)),
    'PUT /projects/:id/grade': (ctx, body) => handle(ctx, ({ teaching }) => teaching.recordGrade(ctx.params.id, body))
  } satisfies Partial<ApiHandlers>
}
