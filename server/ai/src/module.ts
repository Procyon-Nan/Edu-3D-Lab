import { forbiddenError, validationError } from './errors'
import type {
  AiModule,
  AiModuleDependencies,
  AiScope,
  AiScopeTx,
} from './types'
import { DEFAULT_AGENT_LIMITS } from './types'
import { createModelProviderService } from './models/provider'
import { createAgentLoop } from './agent/loop'
import { createConversationService } from './agent/conversations'
import { ActiveTurnRegistry } from './agent/state'
import { createReviewService } from './reviews/review'

const DEFAULT_REVIEW_LEASE_MS = 5 * 60 * 1000

export function createAiModule(deps: AiModuleDependencies): AiModule {
  const now = deps.now ?? (() => new Date())
  const limits = {
    maxSteps: deps.limits?.maxSteps ?? DEFAULT_AGENT_LIMITS.maxSteps,
    maxToolCalls: deps.limits?.maxToolCalls ?? DEFAULT_AGENT_LIMITS.maxToolCalls,
  }
  if (
    !Number.isInteger(limits.maxSteps) ||
    limits.maxSteps <= 0 ||
    !Number.isInteger(limits.maxToolCalls) ||
    limits.maxToolCalls <= 0
  ) {
    throw validationError('执行预算必须为正整数', 'limits')
  }
  const reviewLeaseMs = deps.reviewLeaseMs ?? DEFAULT_REVIEW_LEASE_MS
  if (!Number.isInteger(reviewLeaseMs) || reviewLeaseMs <= 0) {
    throw validationError('reviewLeaseMs 必须为正整数', 'reviewLeaseMs')
  }
  const transactions = {
    withTenantContext: deps.withTenantContext,
    withPlatformContext: deps.withPlatformContext,
  }
  const provider = createModelProviderService({
    transactions,
    encryptionKey: deps.encryptionKey,
    ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}),
  })
  const registry = new ActiveTurnRegistry()
  const conversations = createConversationService({
    transactions,
    ports: deps.ports,
    now,
    registry,
  })
  const agent = createAgentLoop({
    transactions,
    ports: deps.ports,
    registry,
    now,
    limits,
    resolveModel: provider.resolveModel,
  })
  const reviews = createReviewService({
    transactions,
    ports: deps.ports,
    now,
    leaseMs: reviewLeaseMs,
    resolveModel: provider.resolveModel,
  })

  function createScope(tx: AiScopeTx): AiScope {
    if (tx.tenantId !== tx.actor.tenantId) {
      throw forbiddenError('事务租户与操作者租户不一致')
    }
    return {
      enqueueReview: (projectId, requestId) =>
        reviews.enqueueReviewInTx(tx, tx.actor, projectId, requestId),
      saveDraft: async (job, draft, executionId) => {
        if (job.tenantId !== tx.tenantId) {
          throw forbiddenError('批阅任务不属于当前院校')
        }
        await reviews.saveDraftInTx(tx, job, draft, executionId)
      },
    }
  }

  return {
    createScope,
    listConversations: conversations.listConversations,
    createConversation: conversations.createConversation,
    listTurns: conversations.listTurns,
    deleteConversation: conversations.deleteConversation,
    startTurn: agent.startTurn,
    acceptToolResult: agent.acceptToolResult,
    cancelTurn: agent.cancelTurn,
    enqueueReview: reviews.enqueueReview,
    getReviewStatus: reviews.getReviewStatus,
    reviewSubmission: reviews.reviewSubmission,
    saveDraft: reviews.saveDraft,
    listProviders: provider.listProviders,
    createProvider: provider.createProvider,
    updateProvider: provider.updateProvider,
    getModelAssignments: provider.getModelAssignments,
    updateModelAssignments: provider.updateModelAssignments,
    resolveModel: provider.resolveModel,
  }
}
