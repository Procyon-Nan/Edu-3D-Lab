export { AiError, conflictError, forbiddenError, idempotencyConflictError, missingEntitlementError, notFoundError, revisionConflictError, unauthenticatedError, validationError } from './errors'
export type { AiErrorIssue } from './errors'
export { createAiModule } from './module'
export { createModelProviderService } from './models/provider'
export type { ModelProviderService, ModelProviderServiceOptions } from './models/provider'
export {
  decryptApiKey,
  encryptApiKey,
  parseEncryptionKey,
} from './models/crypto'
export type { EncryptedApiKey } from './models/crypto'
export { createConversationService } from './agent/conversations'
export type { ConversationServiceOptions } from './agent/conversations'
export { createAgentLoop } from './agent/loop'
export type { AgentLoopOptions } from './agent/loop'
export { createReviewService, validateReviewDraftForAssignment } from './reviews/review'
export type { ReviewServiceOptions } from './reviews/review'
export {
  AUTO_COMPACTION_INPUT_TOKENS,
  LARGE_TOOL_RESULT_THRESHOLD,
  RETAINED_RECENT_TURNS,
  loadHistoryForModel,
} from './context/compaction'
export { buildToolRegistry, toModelToolName } from './tools/registry'
export { DEFAULT_AGENT_LIMITS } from './types'
export type {
  AccessCheck,
  ActorContext,
  AiAgentLimits,
  AiAssignmentRecord,
  AiCatalogPort,
  AiDb,
  AiEntitlementsPort,
  AiIdentityPort,
  AiModule,
  AiModuleDependencies,
  AiModuleTransactions,
  AiPorts,
  AiProjectsPort,
  AiScope,
  AiScopeTx,
  AiTeachingPort,
  AiTemplateRecord,
  KnowledgePassage,
  KnowledgeSearchHit,
  PlatformActorContext,
  ResolvedModel,
  SubmittedProjectRecord,
} from './types'
