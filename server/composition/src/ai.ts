import { AsyncLocalStorage } from 'node:async_hooks'
import type { PoolClient } from 'pg'
import { createAiModule, type ActorContext, type AiModule, type AiPorts } from '@edu/server-ai'
import { bindServices, type Requests } from './requests'
import { classroom } from './classroom'
import type { ApiHandlers, RequestContext } from './http'
import type { Runtime } from './server'
import { reportText } from './reports'

type Classroom = ReturnType<typeof classroom>

export function createAssistant(runtime: Runtime) {
  const { transactions } = runtime
  // 批阅任务、权益复核和待发记录必须使用同一个事务。模型推理和工具等待在事务外进行。
  const active = new AsyncLocalStorage<{ tenantId: string; db: PoolClient }>()
  function inSchool<T>(actor: ActorContext, work: (domains: Classroom) => Promise<T>) {
    const run = (db: PoolClient) => work(classroom({ ...bindServices(db), actor }, runtime))
    const current = active.getStore()
    if (!current) return transactions.withTenantContext(actor.tenantId, run)
    if (current.tenantId !== actor.tenantId) throw new Error('批阅任务的院校与当前事务不一致')
    return run(current.db)
  }
  const ports: AiPorts = {
    identity: {
      requireClassManagement: (actor, classId) =>
        inSchool(actor, ({ identity }) => identity.requireClassManagement(actor, classId))
    },
    entitlements: {
      checkAccess: (actor, required) => inSchool(actor, ({ grants }) => grants.checkAccess(actor, required))
    },
    catalog: {
      lookupDevice: (actor, ref, port) => inSchool(actor, ({ catalog }) => catalog.lookupDevice(ref, port)),
      readCourse: (actor, id, version, chapter, step) => inSchool(actor, ({ catalog }) =>
        catalog.readCourse(id, version, chapter, step)
      ),
      searchKnowledge: (actor, query, refs) => inSchool(actor, ({ catalog }) => catalog.searchKnowledge(query, refs))
    },
    teaching: {
      loadPolicy: (actor, id) => inSchool(actor, ({ teaching }) => teaching.loadPolicy(id)),
      readGrading: (actor, id) => inSchool(actor, ({ teaching }) => teaching.readGrading(id)),
      readTemplate: (actor, id) => inSchool(actor, async ({ teaching }) => {
        const { revision, content } = await teaching.getTemplate(id)
        return { templateId: id, ownerId: actor.memberId, revision, content }
      }),
      readAssignment: (actor, id) => inSchool(actor, ({ teaching }) => teaching.loadAssignmentRelease(id))
    },
    projects: {
      openProject: (actor, id) => inSchool(actor, ({ projects }) => projects.openProject(id)),
      readProjectOwner: (actor, id) => inSchool(actor, async ({ queries }) =>
        (await queries.readProject(id))?.ownerId ?? null
      ),
      readSubmitted: (actor, id) => inSchool(actor, ({ projects }) => projects.readSubmitted(id)),
      async readReportText(actor, id, ref) {
        const { url } = await inSchool(actor, ({ projects }) => projects.readReport(id, ref))
        const response = await fetch(url)
        if (!response.ok) throw new Error(`读取实验报告失败（HTTP ${response.status}）`)
        return reportText(await response.blob())
      }
    }
  }
  return createAiModule({
    ports,
    encryptionKey: runtime.aiEncryptionKey,
    withPlatformContext: transactions.withPlatformContext,
    withTenantContext: (tenantId, work) => transactions.withTenantContext(tenantId, db =>
      active.run({ tenantId, db }, () => work(db))
    )
  })
}

export function aiHandlers(requests: Requests, ai: AiModule) {
  const operator = (ctx: RequestContext) => requests.platform(ctx, async scope => scope.actor)
  const member = (ctx: RequestContext) => requests.school(ctx, async scope => scope.actor)
  return {
    'GET /platform/ai/providers': async ctx => ai.listProviders(await operator(ctx)),
    'POST /platform/ai/providers': async (ctx, body) => ai.createProvider(await operator(ctx), body),
    'PUT /platform/ai/providers/:id': async (ctx, body) => ai.updateProvider(await operator(ctx), ctx.params.id, body),
    'GET /platform/ai/models': async ctx => ai.getModelAssignments(await operator(ctx)),
    'PUT /platform/ai/models': async (ctx, body) => ai.updateModelAssignments(await operator(ctx), body),
    'POST /projects/:id/review': async (ctx, { requestId }) => {
      const { jobId } = await ai.enqueueReview(await member(ctx), ctx.params.id, requestId)
      return { jobId }
    },
    'GET /reviews/:id': async ctx => ai.getReviewStatus(await member(ctx), ctx.params.id),
    'GET /agent/conversations': async (ctx, query) => ai.listConversations(await member(ctx), query),
    'POST /agent/conversations': async (ctx, body) => ai.createConversation(await member(ctx), body),
    'GET /agent/conversations/:id/turns': async (ctx, query) => ai.listTurns(await member(ctx), ctx.params.id, query),
    'DELETE /agent/conversations/:id': async ctx => ai.deleteConversation(await member(ctx), ctx.params.id),
    'POST /agent/turns': async (ctx, body) => ai.startTurn(await member(ctx), body),
    'POST /agent/turns/:id/results': async (ctx, body) => ai.acceptToolResult(await member(ctx), ctx.params.id, body),
    'POST /agent/turns/:id/cancel': async ctx => ai.cancelTurn(await member(ctx), ctx.params.id)
  } satisfies Partial<ApiHandlers>
}
