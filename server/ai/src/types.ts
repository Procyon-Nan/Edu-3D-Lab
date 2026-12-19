import type {
  AgentEvent,
  ApiRoutes,
  AssetRef,
  AssistantTarget,
  AssignmentPolicy,
  ConversationView,
  EntitlementSet,
  ExperimentTemplate,
  GradingItem,
  HistoryTurn,
  Id,
  ModelAssignments,
  ModelAssignmentsView,
  ModelProviderView,
  ModelPurpose,
  Page,
  PageQuery,
  PlatformSessionView,
  ProductId,
  ProjectRecord,
  ProjectView,
  ReportRef,
  ReviewDraft,
  ReviewJob,
  ReviewStatus,
  ToolResult,
  TurnRequest,
} from '@edu/contracts'
import type { OpenAICompatibleProvider } from '@ai-sdk/openai-compatible'

export interface ActorContext {
  tenantId: Id
  accountId: Id
  memberId: Id
  roles: readonly string[]
  requestId: Id
}

export interface PlatformActorContext extends PlatformSessionView {
  requestId: Id
}

export interface AiDb {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: Row[]; rowCount: number | null }>
}

export interface AiModuleTransactions {
  withTenantContext<T>(tenantId: Id, work: (db: AiDb) => Promise<T>): Promise<T>
  withPlatformContext<T>(work: (db: AiDb) => Promise<T>): Promise<T>
}

export interface AccessCheck {
  allowed: boolean
  accessUntil: string | null
  missingProducts: ProductId[]
  missingCourses: Id[]
  missingServices: string[]
}

export interface KnowledgePassage {
  title: string
  text: string
  source:
    | { kind: 'asset'; ref: AssetRef; portId?: Id }
    | { kind: 'course'; courseId: Id; version: string; chapterId: Id; stepId?: Id }
}

export interface KnowledgeSearchHit extends KnowledgePassage {
  location: { headingPath: string[]; passageId: Id }
}

export interface AiIdentityPort {
  requireClassManagement(actor: ActorContext, classId: Id): Promise<void>
}

export interface AiEntitlementsPort {
  checkAccess(actor: ActorContext, required: EntitlementSet): Promise<AccessCheck>
}

export interface AiCatalogPort {
  lookupDevice(actor: ActorContext, ref: AssetRef, portId?: Id): Promise<KnowledgePassage[]>
  readCourse(
    actor: ActorContext,
    courseId: Id,
    version: string,
    chapterId: Id,
    stepId?: Id,
  ): Promise<KnowledgePassage[]>
  searchKnowledge(
    actor: ActorContext,
    query: string,
    refs: AssetRef[],
  ): Promise<KnowledgeSearchHit[]>
}

export type SubmittedProjectRecord = Extract<ProjectRecord, { status: 'submitted' }>

export interface AiProjectsPort {
  openProject(actor: ActorContext, projectId: Id): Promise<ProjectView>
  readProjectOwner(actor: ActorContext, projectId: Id): Promise<Id | null>
  readSubmitted(actor: ActorContext, projectId: Id): Promise<SubmittedProjectRecord>
  readReportText(actor: ActorContext, projectId: Id, ref: ReportRef): Promise<string>
}

export interface AiTemplateRecord {
  templateId: Id
  ownerId: Id
  revision: number
  content: ExperimentTemplate
}

export interface AiAssignmentRecord {
  assignmentId: Id
  classId: Id
  teacherId: Id
  content: ExperimentTemplate
}

export interface AiTeachingPort {
  loadPolicy(actor: ActorContext, assignmentId: Id): Promise<AssignmentPolicy>
  readGrading(actor: ActorContext, projectId: Id): Promise<GradingItem[]>
  readTemplate(actor: ActorContext, templateId: Id): Promise<AiTemplateRecord>
  readAssignment(actor: ActorContext, assignmentId: Id): Promise<AiAssignmentRecord>
}

export interface AiPorts {
  identity: AiIdentityPort
  entitlements: AiEntitlementsPort
  catalog: AiCatalogPort
  projects: AiProjectsPort
  teaching: AiTeachingPort
}

export interface AiAgentLimits {
  maxSteps: number
  maxToolCalls: number
}

export const DEFAULT_AGENT_LIMITS: AiAgentLimits = {
  maxSteps: 12,
  maxToolCalls: 32,
}

export interface AiModuleDependencies {
  withTenantContext: AiModuleTransactions['withTenantContext']
  withPlatformContext: AiModuleTransactions['withPlatformContext']
  encryptionKey: string
  ports: AiPorts
  now?: () => Date
  fetch?: typeof fetch
  limits?: Partial<AiAgentLimits>
  reviewLeaseMs?: number
}

export interface AiScopeTx extends AiDb {
  readonly tenantId: Id
  readonly actor: ActorContext
}

export interface AiScope {
  enqueueReview(projectId: Id, requestId: Id): Promise<ReviewJob>
  saveDraft(job: ReviewJob, draft: ReviewDraft, executionId: Id): Promise<void>
}

export interface AiModule {
  createScope(tx: AiScopeTx): AiScope
  listConversations(
    actor: ActorContext,
    query: PageQuery & AssistantTarget,
  ): Promise<Page<ConversationView>>
  createConversation(
    actor: ActorContext,
    input: ApiRoutes['POST /agent/conversations']['input'],
  ): Promise<ConversationView>
  listTurns(actor: ActorContext, conversationId: Id, query: PageQuery): Promise<Page<HistoryTurn>>
  deleteConversation(actor: ActorContext, conversationId: Id): Promise<void>
  startTurn(actor: ActorContext, request: TurnRequest): Promise<AsyncIterable<AgentEvent>>
  acceptToolResult(actor: ActorContext, turnId: Id, result: ToolResult): Promise<void>
  cancelTurn(
    actor: ActorContext,
    turnId: Id,
  ): Promise<ApiRoutes['POST /agent/turns/:id/cancel']['output']>
  enqueueReview(actor: ActorContext, projectId: Id, requestId: Id): Promise<ReviewJob>
  getReviewStatus(actor: ActorContext, jobId: Id): Promise<ReviewStatus>
  reviewSubmission(job: ReviewJob): Promise<void>
  saveDraft(job: ReviewJob, draft: ReviewDraft, executionId: Id): Promise<void>
  listProviders(actor: PlatformActorContext): Promise<ModelProviderView[]>
  createProvider(
    actor: PlatformActorContext,
    input: ApiRoutes['POST /platform/ai/providers']['input'],
  ): Promise<ModelProviderView>
  updateProvider(
    actor: PlatformActorContext,
    providerId: Id,
    input: ApiRoutes['PUT /platform/ai/providers/:id']['input'],
  ): Promise<ModelProviderView>
  getModelAssignments(actor: PlatformActorContext): Promise<ModelAssignmentsView>
  updateModelAssignments(
    actor: PlatformActorContext,
    input: ApiRoutes['PUT /platform/ai/models']['input'],
  ): Promise<ModelAssignmentsView>
  resolveModel(purpose: ModelPurpose): Promise<ResolvedModel>
}

export type ResolvedModel = ReturnType<OpenAICompatibleProvider['languageModel']>

export type { AssistantTarget, ModelAssignments }
