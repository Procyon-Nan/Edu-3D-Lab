import type { ApiFailure } from './errors'
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNonNegativeInteger,
  expectNumber,
  expectObject,
  expectString,
  expectStringArray,
  expectTimestamp,
  fail,
  hasOwn,
  indexPath,
  joinPath,
  rejectUnknownKeys,
  requireKeys,
} from './validation'
import {
  PRODUCT_IDS,
  parseAssetEntryAt,
  parseAssetRefAt,
  parseTeachingDesignAt,
  parseDeviceDefinitionBodyAt,
  type AssetEntry,
  type AssetKind,
  type AssetRef,
  type DeviceDefinition,
  type ExperimentDesign,
  type Id,
  type ProductId,
  type ProjectWrite,
  type ReportRef,
  type SubmitProject,
} from './project'
import {
  parseCourseStepAt,
  parseCriterionAt,
  parseMeasurementSpecAt,
  parseProjectRecordAt,
  type CourseEdition,
  type Criterion,
  type ExperimentTemplate,
  type MeasurementSpec,
  type ProjectRecord,
} from './teaching'
import {
  parseEffectivePolicyAt,
  type EffectivePolicy,
} from './commands'
import type {
  AgentEvent,
  AssistantTarget,
  ConversationView,
  HistoryTurn,
  ReviewStatus,
  ToolResult,
  TurnRequest,
} from './agent'

export type Route<Input, Output> = { input: Input; output: Output }

export type PlatformSessionView = {
  platformAccountId: Id
  roles: ('operations' | 'content-author' | 'device-author')[]
}

export type ModelPurpose = 'assistant' | 'compaction' | 'review'
export type ModelSelection = { providerId: Id; modelId: string }
export type ModelProviderConfig = { name: string; baseUrl: string; modelIds: string[] }
export type ModelProviderView = ModelProviderConfig & {
  providerId: Id
  revision: number
  keyConfigured: boolean
}
export type ModelAssignments = Record<ModelPurpose, ModelSelection>
export type ModelAssignmentsView = {
  revision: number
  assignments: ModelAssignments | null
}

export type SchoolRole = 'student' | 'teacher' | 'school-admin'
export type SchoolAccount = {
  accountId: Id
  memberId: Id
  loginId: string
  enabled: boolean
  roles: SchoolRole[]
}

export type SessionView = {
  accountId: Id
  tenantId: Id
  memberId: Id
  roles: string[]
  loginId: string
  schoolName: string
  products: ProductId[]
  services: string[]
}

export type PageQuery = { cursor?: string; limit?: number }

export interface ClassMember {
  memberId: Id
  loginId: string
  enabled: boolean
  relations: ('student' | 'teacher')[]
}
export interface TeachingClass {
  classId: Id
  name: string
  gradeLevel?: string
  department?: string
  major?: string
}

export interface ClassImport {
  classes: TeachingClass[]
  memberships: { classId: Id; loginId: string; relation: 'teacher' | 'student' }[]
}

export type Page<T> = { items: T[]; nextCursor?: string }

export type EntitlementSet = {
  products: ProductId[]
  courses: Id[]
  services: string[]
}

export type GrantItem =
  | { kind: 'product'; id: ProductId }
  | { kind: 'course' | 'service' | 'bundle'; id: Id }

export type GrantPeriod = { validFrom: string; validUntil: string }
export type GrantLine = GrantPeriod & { item: GrantItem }

export type GrantRequest = {
  requestId: Id
  contractRef: string
  lines: GrantLine[]
}

export type GrantView = GrantLine & {
  grantId: Id
  revision: number
  rights: EntitlementSet
}

export type PlatformGrantView = GrantView & {
  contractRef: string
  platformAccountId: Id
}

export type GrantPeriodWrite = GrantPeriod & { expectedRevision: number }
export type SchoolEntitlements = { effective: EntitlementSet; sources: GrantView[] }
export type VersionAck = { id: Id; revision: number }
export type DraftWrite<T> = { expectedRevision: number; content: T }
export type ResourceSummary = { id: Id; title: string; revision: number }

export type ProjectSummary = Pick<
  ProjectRecord,
  'projectId' | 'title' | 'status' | 'revision' | 'assignmentId'
> & {
  savedAt: string | null
}

export type CourseDraft = Omit<CourseEdition, 'courseId' | 'version'>

export type DeviceDraft = {
  title: string
  description: string
  definition: Omit<DeviceDefinition, 'ref'>
}

/** 设备预览和发布共享同一组教学标注。 */
export function deviceDefinitionFromDraft(draft: DeviceDraft, ref: AssetRef): DeviceDefinition {
  const text = [draft.title, draft.description].filter(Boolean).join('：')
  return {
    ...draft.definition,
    ref,
    annotations: [{ partPath: [], text }, ...draft.definition.annotations],
  }
}

export type DeviceAsset = AssetEntry & { title: string }

export type DevicePublication = { jobId: Id; deviceId: Id; revision: number } & (
  | { status: 'pending' | 'running' }
  | { status: 'completed'; ref: AssetRef }
  | { status: 'failed'; message: string; partPath?: string[] }
)

export type ProjectView = {
  courseSource?: NonNullable<ExperimentTemplate['courseSource']>
  project: ProjectRecord
  policy: EffectivePolicy
  assets: AssetEntry[]
  task?: Pick<ExperimentTemplate, 'title' | 'objectives' | 'steps' | 'design'>
  assessmentPlan?: { criterionId: Id; scenario: AssetRef; measurement: MeasurementSpec }[]
  grading?: GradingItem[]
}

export type AutomaticCriterion = Exclude<Criterion, { kind: 'manual' }>

export type GradingItem =
  | { status: 'scored'; criterion: AutomaticCriterion; score: number; evidence: string }
  | { status: 'needsVerification'; criterion: AutomaticCriterion; reason: string }
  | { status: 'manual'; criterion: Extract<Criterion, { kind: 'manual' }> }

export type GradeWrite = {
  expectedRevision: number
  score: number
  comment: string
  publish: boolean
}

export type GradeView = {
  projectId: Id
  score: number
  comment: string
  published: boolean
  revision: number
}

export interface ApiRoutes {
  'GET /platform/setup': Route<void, { required: boolean }>
  'POST /platform/setup': Route<{ loginId: string; password: string }, PlatformSessionView>
  'GET /platform/accounts': Route<
    PageQuery,
    Page<PlatformSessionView & { loginId: string }>
  >
  'POST /platform/accounts': Route<
    {
      loginId: string
      password: string
      roles: PlatformSessionView['roles']
    },
    PlatformSessionView
  >
  'PUT /platform/accounts/:id/roles': Route<
    Pick<PlatformSessionView, 'roles'>,
    PlatformSessionView
  >
  'GET /platform/tenants': Route<
    PageQuery,
    Page<{ tenantId: Id; schoolCode: string; name: string }>
  >
  'POST /platform/tenants': Route<
    { schoolCode: string; name: string; admin: { loginId: string; password: string } },
    { tenantId: Id }
  >
  'GET /accounts': Route<PageQuery, Page<SchoolAccount>>
  'POST /accounts/import': Route<
    {
      accounts: Array<{ loginId: string; password: string; roles: SchoolRole[] }>
    },
    { accountCount: number }
  >
  'PUT /accounts/:id': Route<
    { loginId: string; enabled: boolean; roles: SchoolRole[]; password?: string },
    SchoolAccount
  >
  'POST /platform/session': Route<
    { loginId: string; password: string },
    PlatformSessionView
  >
  'GET /platform/session': Route<void, PlatformSessionView>
  'DELETE /platform/session': Route<void, void>
  'GET /platform/ai/providers': Route<void, ModelProviderView[]>
  'POST /platform/ai/providers': Route<
    ModelProviderConfig & { apiKey: string },
    ModelProviderView
  >
  'PUT /platform/ai/providers/:id': Route<
    ModelProviderConfig & { expectedRevision: number; apiKey?: string },
    ModelProviderView
  >
  'GET /platform/ai/models': Route<void, ModelAssignmentsView>
  'PUT /platform/ai/models': Route<
    { expectedRevision: number; assignments: ModelAssignments },
    ModelAssignmentsView
  >
  'GET /platform/tenants/:tenantId/grants': Route<
    PageQuery,
    Page<PlatformGrantView>
  >
  'POST /platform/tenants/:tenantId/grants': Route<GrantRequest, PlatformGrantView[]>
  'PUT /platform/tenants/:tenantId/grants/:grantId/period': Route<
    GrantPeriodWrite,
    PlatformGrantView
  >
  'GET /platform/device-assets': Route<
    PageQuery & { kind: AssetKind },
    Page<DeviceAsset>
  >
  'GET /platform/device-assets/:id/versions/:version': Route<
    void,
    DeviceAsset & { url: string }
  >
  'POST /platform/device-assets': Route<
    { kind: 'visual'; title: string; file: Blob },
    DeviceAsset
  >
  'GET /platform/devices': Route<
    PageQuery,
    Page<ResourceSummary & { published?: AssetRef }>
  >
  'POST /platform/devices': Route<DeviceDraft, VersionAck>
  'GET /platform/devices/:id': Route<
    void,
    VersionAck & { content: DeviceDraft; published?: AssetRef }
  >
  'PUT /platform/devices/:id': Route<DraftWrite<DeviceDraft>, VersionAck>
  'POST /platform/devices/:id/publish': Route<
    { expectedRevision: number; requestId: Id },
    { jobId: Id }
  >
  'GET /platform/device-publications/:id': Route<void, DevicePublication>
  'GET /platform/courses': Route<PageQuery, Page<ResourceSummary>>
  'GET /platform/courses/:id': Route<void, VersionAck & { content: CourseDraft }>
  'POST /platform/courses': Route<CourseDraft, VersionAck>
  'PUT /platform/courses/:id': Route<DraftWrite<CourseDraft>, VersionAck>
  'POST /platform/courses/:id/publish': Route<
    { expectedRevision: number; requestId: Id },
    CourseEdition
  >
  'POST /session': Route<
    { schoolCode: string; loginId: string; password: string },
    SessionView
  >
  'GET /session': Route<void, SessionView>
  'DELETE /session': Route<void, void>
  'GET /entitlements': Route<void, SchoolEntitlements>
  'GET /classes': Route<PageQuery, Page<TeachingClass>>
  'GET /classes/:id/members': Route<PageQuery, Page<ClassMember>>
  'DELETE /classes/:id/teachers/:memberId': Route<void, void>
  'POST /classes/import': Route<
    ClassImport,
    { classCount: number; membershipCount: number }
  >
  'GET /assignments': Route<
    PageQuery & { classId?: Id },
    Page<{
      assignmentId: Id
      title: string
      classId: Id
      teacherId: Id
      projectId?: Id
    }>
  >
  'GET /assignments/:id/projects': Route<
    PageQuery,
    Page<{
      projectId: Id
      memberId: Id
      loginId: string
      status: ProjectRecord['status']
      submittedAt?: string
    }>
  >
  'GET /templates': Route<PageQuery, Page<ResourceSummary>>
  'GET /templates/:id': Route<
    void,
    VersionAck & { content: ExperimentTemplate }
  >
  'POST /templates': Route<ExperimentTemplate, VersionAck>
  'PUT /templates/:id': Route<DraftWrite<ExperimentTemplate>, VersionAck>
  'POST /templates/:id/publish': Route<
    { classId: Id; expectedRevision: number; requestId: Id },
    { assignmentId: Id; publishedAt: string }
  >
  'GET /devices': Route<PageQuery, Page<DeviceDefinition>>
  'GET /courses': Route<
    PageQuery,
    Page<{ courseId: Id; title: string; version: string }>
  >
  'GET /courses/:id': Route<{ version: string }, CourseEdition>
  'POST /courses/:id/chapters/:chapterId/open': Route<{ version: string }, ProjectView>
  'GET /assets/:id/versions/:version': Route<void, AssetEntry & { url: string }>
  'GET /projects': Route<
    PageQuery & { status?: ProjectRecord['status'] },
    Page<ProjectSummary>
  >
  'POST /projects': Route<{ title: string; design: ExperimentDesign }, ProjectView>
  'GET /projects/:id': Route<void, ProjectView>
  'PUT /projects/:id': Route<ProjectWrite, VersionAck>
  'POST /projects/:id/report': Route<{ file: File }, ReportRef>
  'GET /projects/:id/report': Route<ReportRef, { url: string }>
  'POST /projects/:id/submit': Route<
    SubmitProject,
    {
      projectId: Id
      revision: number
      submittedAt: string
      submissionRequestId: Id
    }
  >
  'POST /projects/:id/copy': Route<
    { title: string; expectedRevision: number; requestId: Id },
    ProjectView
  >
  'POST /projects/:id/review': Route<{ requestId: Id }, { jobId: Id }>
  'GET /reviews/:id': Route<void, ReviewStatus>
  'PUT /projects/:id/grade': Route<GradeWrite, GradeView>
  'GET /projects/:id/grade': Route<void, GradeView>
  'GET /agent/conversations': Route<
    PageQuery & AssistantTarget,
    Page<ConversationView>
  >
  'POST /agent/conversations': Route<
    { target: AssistantTarget; requestId: Id },
    ConversationView
  >
  'GET /agent/conversations/:id/turns': Route<PageQuery, Page<HistoryTurn>>
  'DELETE /agent/conversations/:id': Route<void, void>
  'POST /agent/turns': Route<TurnRequest, AsyncIterable<AgentEvent>>
  'POST /agent/turns/:id/results': Route<ToolResult, void>
  'POST /agent/turns/:id/cancel': Route<void, { completedCalls: Id[] }>
}

export const PLATFORM_ROLES = ['operations', 'content-author', 'device-author'] as const
export const MODEL_PURPOSES: readonly ModelPurpose[] = [
  'assistant',
  'compaction',
  'review',
]
export const SCHOOL_ROLES: readonly SchoolRole[] = [
  'student',
  'teacher',
  'school-admin',
]

export function parsePlatformSessionViewAt(
  value: unknown,
  path: string,
): PlatformSessionView {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['platformAccountId', 'roles'], path)
  requireKeys(object, ['platformAccountId', 'roles'], path)
  const rolesPath = joinPath(path, 'roles')
  const roleItems = expectArray(object.roles, rolesPath)
  return {
    platformAccountId: expectString(
      object.platformAccountId,
      joinPath(path, 'platformAccountId'),
    ),
    roles: roleItems.map((item, index) =>
      expectEnum(item, indexPath(rolesPath, index), PLATFORM_ROLES),
    ),
  }
}

export function parseModelSelectionAt(value: unknown, path: string): ModelSelection {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['providerId', 'modelId'], path)
  requireKeys(object, ['providerId', 'modelId'], path)
  return {
    providerId: expectString(object.providerId, joinPath(path, 'providerId')),
    modelId: expectString(object.modelId, joinPath(path, 'modelId')),
  }
}

function parseModelProviderConfigFields(
  object: Record<string, unknown>,
  path: string,
): ModelProviderConfig {
  return {
    name: expectString(object.name, joinPath(path, 'name')),
    baseUrl: expectString(object.baseUrl, joinPath(path, 'baseUrl')),
    modelIds: expectStringArray(object.modelIds, joinPath(path, 'modelIds')),
  }
}

export function parseModelProviderConfigAt(
  value: unknown,
  path: string,
): ModelProviderConfig {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['name', 'baseUrl', 'modelIds'], path)
  requireKeys(object, ['name', 'baseUrl', 'modelIds'], path)
  return parseModelProviderConfigFields(object, path)
}

export function parseModelProviderViewAt(
  value: unknown,
  path: string,
): ModelProviderView {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['name', 'baseUrl', 'modelIds', 'providerId', 'revision', 'keyConfigured'],
    path,
  )
  requireKeys(
    object,
    ['name', 'baseUrl', 'modelIds', 'providerId', 'revision', 'keyConfigured'],
    path,
  )
  return {
    ...parseModelProviderConfigFields(object, path),
    providerId: expectString(object.providerId, joinPath(path, 'providerId')),
    revision: expectNonNegativeInteger(object.revision, joinPath(path, 'revision')),
    keyConfigured: expectBoolean(
      object.keyConfigured,
      joinPath(path, 'keyConfigured'),
    ),
  }
}

export function parseModelAssignmentsAt(
  value: unknown,
  path: string,
): ModelAssignments {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, MODEL_PURPOSES, path)
  requireKeys(object, MODEL_PURPOSES, path)
  return {
    assistant: parseModelSelectionAt(
      object.assistant,
      joinPath(path, 'assistant'),
    ),
    compaction: parseModelSelectionAt(
      object.compaction,
      joinPath(path, 'compaction'),
    ),
    review: parseModelSelectionAt(object.review, joinPath(path, 'review')),
  }
}

export function parseModelAssignmentsViewAt(
  value: unknown,
  path: string,
): ModelAssignmentsView {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['revision', 'assignments'], path)
  requireKeys(object, ['revision', 'assignments'], path)
  return {
    revision: expectNonNegativeInteger(object.revision, joinPath(path, 'revision')),
    assignments:
      object.assignments === null
        ? null
        : parseModelAssignmentsAt(object.assignments, joinPath(path, 'assignments')),
  }
}

export function parseSchoolAccountAt(value: unknown, path: string): SchoolAccount {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['accountId', 'memberId', 'loginId', 'enabled', 'roles'],
    path,
  )
  requireKeys(object, ['accountId', 'memberId', 'loginId', 'enabled', 'roles'], path)
  const rolesPath = joinPath(path, 'roles')
  const roleItems = expectArray(object.roles, rolesPath)
  return {
    accountId: expectString(object.accountId, joinPath(path, 'accountId')),
    memberId: expectString(object.memberId, joinPath(path, 'memberId')),
    loginId: expectString(object.loginId, joinPath(path, 'loginId')),
    enabled: expectBoolean(object.enabled, joinPath(path, 'enabled')),
    roles: roleItems.map((item, index) =>
      expectEnum(item, indexPath(rolesPath, index), SCHOOL_ROLES),
    ),
  }
}

export function parseSessionViewAt(value: unknown, path: string): SessionView {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['accountId', 'tenantId', 'memberId', 'roles', 'loginId', 'schoolName', 'products', 'services'],
    path,
  )
  requireKeys(object, ['accountId', 'tenantId', 'memberId', 'roles', 'loginId', 'schoolName', 'products', 'services'], path)
  const productsPath = joinPath(path, 'products')
  const productItems = expectArray(object.products, productsPath)
  return {
    accountId: expectString(object.accountId, joinPath(path, 'accountId')),
    tenantId: expectString(object.tenantId, joinPath(path, 'tenantId')),
    memberId: expectString(object.memberId, joinPath(path, 'memberId')),
    roles: expectStringArray(object.roles, joinPath(path, 'roles')),
    loginId: expectString(object.loginId, joinPath(path, 'loginId')),
    schoolName: expectString(object.schoolName, joinPath(path, 'schoolName')),
    services: expectStringArray(object.services, joinPath(path, 'services')),
    products: productItems.map((item, index) =>
      expectEnum(item, indexPath(productsPath, index), PRODUCT_IDS),
    ),
  }
}

export function parsePageQueryAt(value: unknown, path: string): PageQuery {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['cursor', 'limit'], path)
  const query: PageQuery = {}
  if (hasOwn(object, 'cursor')) {
    query.cursor = expectString(object.cursor, joinPath(path, 'cursor'))
  }
  if (hasOwn(object, 'limit')) {
    query.limit = expectNonNegativeInteger(object.limit, joinPath(path, 'limit'))
  }
  return query
}

export function parseTeachingClassAt(value: unknown, path: string): TeachingClass {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['classId', 'name', 'gradeLevel', 'department', 'major'],
    path,
  )
  requireKeys(object, ['classId', 'name'], path)
  const teachingClass: TeachingClass = {
    classId: expectString(object.classId, joinPath(path, 'classId')),
    name: expectString(object.name, joinPath(path, 'name')),
  }
  if (hasOwn(object, 'gradeLevel')) {
    teachingClass.gradeLevel = expectString(
      object.gradeLevel,
      joinPath(path, 'gradeLevel'),
    )
  }
  if (hasOwn(object, 'department')) {
    teachingClass.department = expectString(
      object.department,
      joinPath(path, 'department'),
    )
  }
  if (hasOwn(object, 'major')) {
    teachingClass.major = expectString(object.major, joinPath(path, 'major'))
  }
  return teachingClass
}

export function parseClassImportAt(value: unknown, path: string): ClassImport {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['classes', 'memberships'], path)
  requireKeys(object, ['classes', 'memberships'], path)
  const classesPath = joinPath(path, 'classes')
  const classItems = expectArray(object.classes, classesPath)
  const membershipsPath = joinPath(path, 'memberships')
  const membershipItems = expectArray(object.memberships, membershipsPath)
  const memberships = membershipItems.map((item, index) => {
    const itemPath = indexPath(membershipsPath, index)
    const membershipObject = expectObject(item, itemPath)
    rejectUnknownKeys(membershipObject, ['classId', 'loginId', 'relation'], itemPath)
    requireKeys(membershipObject, ['classId', 'loginId', 'relation'], itemPath)
    return {
      classId: expectString(membershipObject.classId, joinPath(itemPath, 'classId')),
      loginId: expectString(membershipObject.loginId, joinPath(itemPath, 'loginId')),
      relation: expectEnum(membershipObject.relation, joinPath(itemPath, 'relation'), [
        'teacher',
        'student',
      ] as const),
    }
  })
  return {
    classes: classItems.map((item, index) =>
      parseTeachingClassAt(item, indexPath(classesPath, index)),
    ),
    memberships,
  }
}

export function parsePage<T>(
  input: unknown,
  parseItem: (value: unknown) => T,
): Page<T> {
  const object = expectObject(input, '')
  rejectUnknownKeys(object, ['items', 'nextCursor'], '')
  requireKeys(object, ['items'], '')
  const items = expectArray(object.items, 'items').map((item) => parseItem(item))
  const page: Page<T> = { items }
  if (hasOwn(object, 'nextCursor')) {
    page.nextCursor = expectString(object.nextCursor, 'nextCursor')
  }
  return page
}

export function parseEntitlementSetAt(
  value: unknown,
  path: string,
): EntitlementSet {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['products', 'courses', 'services'], path)
  requireKeys(object, ['products', 'courses', 'services'], path)
  const productsPath = joinPath(path, 'products')
  const productItems = expectArray(object.products, productsPath)
  return {
    products: productItems.map((item, index) =>
      expectEnum(item, indexPath(productsPath, index), PRODUCT_IDS),
    ),
    courses: expectStringArray(object.courses, joinPath(path, 'courses')),
    services: expectStringArray(object.services, joinPath(path, 'services')),
  }
}

export function parseGrantItemAt(value: unknown, path: string): GrantItem {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['kind', 'id'], path)
  requireKeys(object, ['kind', 'id'], path)
  const kind = expectEnum(object.kind, joinPath(path, 'kind'), [
    'product',
    'course',
    'service',
    'bundle',
  ] as const)
  const idPath = joinPath(path, 'id')
  if (kind === 'product') {
    return { kind, id: expectEnum(object.id, idPath, PRODUCT_IDS) }
  }
  return { kind, id: expectString(object.id, idPath) }
}

function parseGrantPeriodFields(
  object: Record<string, unknown>,
  path: string,
): GrantPeriod {
  const validFrom = expectTimestamp(object.validFrom, joinPath(path, 'validFrom'))
  const validUntil = expectTimestamp(object.validUntil, joinPath(path, 'validUntil'))
  if (Date.parse(validUntil) <= Date.parse(validFrom)) {
    fail(
      'INVALID_INPUT',
      joinPath(path, 'validUntil'),
      '到期时间必须晚于生效时间',
    )
  }
  return { validFrom, validUntil }
}

export function parseGrantPeriodAt(value: unknown, path: string): GrantPeriod {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['validFrom', 'validUntil'], path)
  requireKeys(object, ['validFrom', 'validUntil'], path)
  return parseGrantPeriodFields(object, path)
}

export function parseGrantLineAt(value: unknown, path: string): GrantLine {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['validFrom', 'validUntil', 'item'], path)
  requireKeys(object, ['validFrom', 'validUntil', 'item'], path)
  return {
    ...parseGrantPeriodFields(object, path),
    item: parseGrantItemAt(object.item, joinPath(path, 'item')),
  }
}

export function parseGrantRequestAt(value: unknown, path: string): GrantRequest {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['requestId', 'contractRef', 'lines'], path)
  requireKeys(object, ['requestId', 'contractRef', 'lines'], path)
  const linesPath = joinPath(path, 'lines')
  const lineItems = expectArray(object.lines, linesPath)
  if (lineItems.length === 0) {
    fail('INVALID_INPUT', linesPath, '授权明细不能为空')
  }
  return {
    requestId: expectString(object.requestId, joinPath(path, 'requestId')),
    contractRef: expectString(object.contractRef, joinPath(path, 'contractRef')),
    lines: lineItems.map((item, index) =>
      parseGrantLineAt(item, indexPath(linesPath, index)),
    ),
  }
}

function parseGrantViewFields(
  object: Record<string, unknown>,
  path: string,
): GrantView {
  return {
    ...parseGrantPeriodFields(object, path),
    item: parseGrantItemAt(object.item, joinPath(path, 'item')),
    grantId: expectString(object.grantId, joinPath(path, 'grantId')),
    revision: expectNonNegativeInteger(object.revision, joinPath(path, 'revision')),
    rights: parseEntitlementSetAt(object.rights, joinPath(path, 'rights')),
  }
}

export function parseGrantViewAt(value: unknown, path: string): GrantView {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['validFrom', 'validUntil', 'item', 'grantId', 'revision', 'rights'],
    path,
  )
  requireKeys(
    object,
    ['validFrom', 'validUntil', 'item', 'grantId', 'revision', 'rights'],
    path,
  )
  return parseGrantViewFields(object, path)
}

export function parsePlatformGrantViewAt(
  value: unknown,
  path: string,
): PlatformGrantView {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    [
      'validFrom',
      'validUntil',
      'item',
      'grantId',
      'revision',
      'rights',
      'contractRef',
      'platformAccountId',
    ],
    path,
  )
  requireKeys(
    object,
    [
      'validFrom',
      'validUntil',
      'item',
      'grantId',
      'revision',
      'rights',
      'contractRef',
      'platformAccountId',
    ],
    path,
  )
  return {
    ...parseGrantViewFields(object, path),
    contractRef: expectString(object.contractRef, joinPath(path, 'contractRef')),
    platformAccountId: expectString(
      object.platformAccountId,
      joinPath(path, 'platformAccountId'),
    ),
  }
}

export function parseGrantPeriodWriteAt(
  value: unknown,
  path: string,
): GrantPeriodWrite {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['validFrom', 'validUntil', 'expectedRevision'], path)
  requireKeys(object, ['validFrom', 'validUntil', 'expectedRevision'], path)
  return {
    ...parseGrantPeriodFields(object, path),
    expectedRevision: expectNonNegativeInteger(
      object.expectedRevision,
      joinPath(path, 'expectedRevision'),
    ),
  }
}

export function parseSchoolEntitlementsAt(
  value: unknown,
  path: string,
): SchoolEntitlements {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['effective', 'sources'], path)
  requireKeys(object, ['effective', 'sources'], path)
  const sourcesPath = joinPath(path, 'sources')
  const sourceItems = expectArray(object.sources, sourcesPath)
  return {
    effective: parseEntitlementSetAt(object.effective, joinPath(path, 'effective')),
    sources: sourceItems.map((item, index) =>
      parseGrantViewAt(item, indexPath(sourcesPath, index)),
    ),
  }
}

export function parseVersionAckAt(value: unknown, path: string): VersionAck {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['id', 'revision'], path)
  requireKeys(object, ['id', 'revision'], path)
  return {
    id: expectString(object.id, joinPath(path, 'id')),
    revision: expectNonNegativeInteger(object.revision, joinPath(path, 'revision')),
  }
}

export function parseDraftWrite<T>(
  input: unknown,
  parseContent: (value: unknown) => T,
): DraftWrite<T> {
  const object = expectObject(input, '')
  rejectUnknownKeys(object, ['expectedRevision', 'content'], '')
  requireKeys(object, ['expectedRevision', 'content'], '')
  return {
    expectedRevision: expectNonNegativeInteger(
      object.expectedRevision,
      'expectedRevision',
    ),
    content: parseContent(object.content),
  }
}

export function parseResourceSummaryAt(
  value: unknown,
  path: string,
): ResourceSummary {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['id', 'title', 'revision'], path)
  requireKeys(object, ['id', 'title', 'revision'], path)
  return {
    id: expectString(object.id, joinPath(path, 'id')),
    title: expectString(object.title, joinPath(path, 'title')),
    revision: expectNonNegativeInteger(object.revision, joinPath(path, 'revision')),
  }
}

export function parseProjectSummaryAt(value: unknown, path: string): ProjectSummary {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['projectId', 'title', 'status', 'revision', 'assignmentId', 'savedAt'],
    path,
  )
  requireKeys(object, ['projectId', 'title', 'status', 'revision', 'savedAt'], path)
  const projectId = expectString(object.projectId, joinPath(path, 'projectId'))
  const title = expectString(object.title, joinPath(path, 'title'))
  const status = expectEnum(object.status, joinPath(path, 'status'), [
    'editable',
    'submitted',
  ] as const)
  const revision = expectNonNegativeInteger(object.revision, joinPath(path, 'revision'))
  const savedAt =
    object.savedAt === null
      ? null
      : expectTimestamp(object.savedAt, joinPath(path, 'savedAt'))
  if (status === 'editable') {
    const summary: ProjectSummary = { projectId, title, status, revision, savedAt }
    if (hasOwn(object, 'assignmentId')) {
      summary.assignmentId = expectString(
        object.assignmentId,
        joinPath(path, 'assignmentId'),
      )
    }
    return summary
  }
  requireKeys(object, ['assignmentId'], path)
  return {
    projectId,
    title,
    status,
    revision,
    savedAt,
    assignmentId: expectString(object.assignmentId, joinPath(path, 'assignmentId')),
  }
}

function parseCourseChaptersAt(
  value: unknown,
  path: string,
): CourseEdition['chapters'] {
  const items = expectArray(value, path)
  return items.map((item, index) => {
    const itemPath = indexPath(path, index)
    const chapterObject = expectObject(item, itemPath)
    rejectUnknownKeys(chapterObject, ['id', 'title', 'design', 'steps'], itemPath)
    requireKeys(chapterObject, ['id', 'title', 'design', 'steps'], itemPath)
    const stepsPath = joinPath(itemPath, 'steps')
    const stepItems = expectArray(chapterObject.steps, stepsPath)
    return {
      id: expectString(chapterObject.id, joinPath(itemPath, 'id')),
      title: expectString(chapterObject.title, joinPath(itemPath, 'title')),
      design: parseTeachingDesignAt(chapterObject.design, joinPath(itemPath, 'design')),
      steps: stepItems.map((step, stepIndex) =>
        parseCourseStepAt(step, indexPath(stepsPath, stepIndex)),
      ),
    }
  })
}

export function parseCourseDraftAt(value: unknown, path: string): CourseDraft {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['title', 'chapters'], path)
  requireKeys(object, ['title', 'chapters'], path)
  return {
    title: expectString(object.title, joinPath(path, 'title')),
    chapters: parseCourseChaptersAt(object.chapters, joinPath(path, 'chapters')),
  }
}

export function parseDeviceDraftAt(value: unknown, path: string): DeviceDraft {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['title', 'description', 'definition'], path)
  requireKeys(object, ['title', 'description', 'definition'], path)
  return {
    title: expectString(object.title, joinPath(path, 'title')),
    description: expectString(object.description, joinPath(path, 'description')),
    definition: parseDeviceDefinitionBodyAt(
      object.definition,
      joinPath(path, 'definition'),
    ),
  }
}

export function parseDeviceAssetAt(value: unknown, path: string): DeviceAsset {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['ref', 'kind', 'digest', 'dependencies', 'title'],
    path,
  )
  requireKeys(object, ['ref', 'kind', 'digest', 'dependencies', 'title'], path)
  const entry = parseAssetEntryAt(
    {
      ref: object.ref,
      kind: object.kind,
      digest: object.digest,
      dependencies: object.dependencies,
    },
    path,
  )
  return {
    ...entry,
    title: expectString(object.title, joinPath(path, 'title')),
  }
}

export function parseDevicePublicationAt(
  value: unknown,
  path: string,
): DevicePublication {
  const object = expectObject(value, path)
  requireKeys(object, ['jobId', 'deviceId', 'revision', 'status'], path)
  const base = {
    jobId: expectString(object.jobId, joinPath(path, 'jobId')),
    deviceId: expectString(object.deviceId, joinPath(path, 'deviceId')),
    revision: expectNonNegativeInteger(object.revision, joinPath(path, 'revision')),
  }
  const statusPath = joinPath(path, 'status')
  const status = expectString(object.status, statusPath)
  if (status === 'pending' || status === 'running') {
    rejectUnknownKeys(object, ['jobId', 'deviceId', 'revision', 'status'], path)
    return { ...base, status }
  }
  if (status === 'completed') {
    rejectUnknownKeys(object, ['jobId', 'deviceId', 'revision', 'status', 'ref'], path)
    requireKeys(object, ['ref'], path)
    return {
      ...base,
      status,
      ref: parseAssetRefAt(object.ref, joinPath(path, 'ref')),
    }
  }
  if (status === 'failed') {
    rejectUnknownKeys(
      object,
      ['jobId', 'deviceId', 'revision', 'status', 'message', 'partPath'],
      path,
    )
    requireKeys(object, ['message'], path)
    const publication: DevicePublication = {
      ...base,
      status,
      message: expectString(object.message, joinPath(path, 'message')),
    }
    if (hasOwn(object, 'partPath')) {
      publication.partPath = expectStringArray(
        object.partPath,
        joinPath(path, 'partPath'),
      )
    }
    return publication
  }
  fail('INVALID_INPUT', statusPath, `未知的设备发布状态: ${status}`)
}

export function parseAutomaticCriterionAt(
  value: unknown,
  path: string,
): AutomaticCriterion {
  const criterion = parseCriterionAt(value, path)
  if (criterion.kind === 'manual') {
    fail('INVALID_INPUT', joinPath(path, 'kind'), '该字段只接受自动评分项')
  }
  return criterion
}

export function parseGradingItemAt(value: unknown, path: string): GradingItem {
  const object = expectObject(value, path)
  requireKeys(object, ['status', 'criterion'], path)
  const statusPath = joinPath(path, 'status')
  const status = expectString(object.status, statusPath)
  if (status === 'scored') {
    rejectUnknownKeys(object, ['status', 'criterion', 'score', 'evidence'], path)
    requireKeys(object, ['criterion', 'score', 'evidence'], path)
    return {
      status,
      criterion: parseAutomaticCriterionAt(
        object.criterion,
        joinPath(path, 'criterion'),
      ),
      score: expectNumber(object.score, joinPath(path, 'score')),
      evidence: expectString(object.evidence, joinPath(path, 'evidence')),
    }
  }
  if (status === 'needsVerification') {
    rejectUnknownKeys(object, ['status', 'criterion', 'reason'], path)
    requireKeys(object, ['criterion', 'reason'], path)
    return {
      status,
      criterion: parseAutomaticCriterionAt(
        object.criterion,
        joinPath(path, 'criterion'),
      ),
      reason: expectString(object.reason, joinPath(path, 'reason')),
    }
  }
  if (status === 'manual') {
    rejectUnknownKeys(object, ['status', 'criterion'], path)
    requireKeys(object, ['criterion'], path)
    const criterion = parseCriterionAt(
      object.criterion,
      joinPath(path, 'criterion'),
    )
    if (criterion.kind !== 'manual') {
      fail(
        'INVALID_INPUT',
        joinPath(joinPath(path, 'criterion'), 'kind'),
        'manual 成绩项必须引用 manual 评分项',
      )
    }
    return { status, criterion }
  }
  fail('INVALID_INPUT', statusPath, `未知的评分结果状态: ${status}`)
}

export function parseProjectViewAt(value: unknown, path: string): ProjectView {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['project', 'policy', 'assets', 'courseSource', 'task', 'assessmentPlan', 'grading'],
    path,
  )
  requireKeys(object, ['project', 'policy', 'assets'], path)
  const assetsPath = joinPath(path, 'assets')
  const assetItems = expectArray(object.assets, assetsPath)
  const view: ProjectView = {
    project: parseProjectRecordAt(object.project, joinPath(path, 'project')),
    policy: parseEffectivePolicyAt(object.policy, joinPath(path, 'policy')),
    assets: assetItems.map((item, index) =>
      parseAssetEntryAt(item, indexPath(assetsPath, index)),
    ),
  }
  if (hasOwn(object, 'courseSource')) {
    const sourcePath = joinPath(path, 'courseSource')
    const source = expectObject(object.courseSource, sourcePath)
    rejectUnknownKeys(source, ['courseId', 'version', 'chapterId'], sourcePath)
    view.courseSource = {
      courseId: expectString(source.courseId, joinPath(sourcePath, 'courseId')),
      version: expectString(source.version, joinPath(sourcePath, 'version')),
      chapterId: expectString(source.chapterId, joinPath(sourcePath, 'chapterId')),
    }
  }
  if (hasOwn(object, 'task')) {
    const taskPath = joinPath(path, 'task')
    const taskObject = expectObject(object.task, taskPath)
    rejectUnknownKeys(taskObject, ['title', 'objectives', 'steps', 'design'], taskPath)
    requireKeys(taskObject, ['title', 'objectives', 'steps', 'design'], taskPath)
    view.task = {
      title: expectString(taskObject.title, joinPath(taskPath, 'title')),
      objectives: expectStringArray(
        taskObject.objectives,
        joinPath(taskPath, 'objectives'),
      ),
      steps: expectStringArray(taskObject.steps, joinPath(taskPath, 'steps')),
      design: parseTeachingDesignAt(taskObject.design, joinPath(taskPath, 'design')),
    }
  }
  if (hasOwn(object, 'assessmentPlan')) {
    const planPath = joinPath(path, 'assessmentPlan')
    const planItems = expectArray(object.assessmentPlan, planPath)
    view.assessmentPlan = planItems.map((item, index) => {
      const itemPath = indexPath(planPath, index)
      const planObject = expectObject(item, itemPath)
      rejectUnknownKeys(planObject, ['criterionId', 'scenario', 'measurement'], itemPath)
      requireKeys(planObject, ['criterionId', 'scenario', 'measurement'], itemPath)
      return {
        criterionId: expectString(
          planObject.criterionId,
          joinPath(itemPath, 'criterionId'),
        ),
        scenario: parseAssetRefAt(planObject.scenario, joinPath(itemPath, 'scenario')),
        measurement: parseMeasurementSpecAt(
          planObject.measurement,
          joinPath(itemPath, 'measurement'),
        ),
      }
    })
  }
  if (hasOwn(object, 'grading')) {
    const gradingPath = joinPath(path, 'grading')
    const gradingItems = expectArray(object.grading, gradingPath)
    view.grading = gradingItems.map((item, index) =>
      parseGradingItemAt(item, indexPath(gradingPath, index)),
    )
  }
  return view
}

export function parseGradeWriteAt(value: unknown, path: string): GradeWrite {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['expectedRevision', 'score', 'comment', 'publish'],
    path,
  )
  requireKeys(object, ['expectedRevision', 'score', 'comment', 'publish'], path)
  return {
    expectedRevision: expectNonNegativeInteger(
      object.expectedRevision,
      joinPath(path, 'expectedRevision'),
    ),
    score: expectNumber(object.score, joinPath(path, 'score')),
    comment: expectString(object.comment, joinPath(path, 'comment')),
    publish: expectBoolean(object.publish, joinPath(path, 'publish')),
  }
}

export function parseGradeViewAt(value: unknown, path: string): GradeView {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['projectId', 'score', 'comment', 'published', 'revision'],
    path,
  )
  requireKeys(object, ['projectId', 'score', 'comment', 'published', 'revision'], path)
  return {
    projectId: expectString(object.projectId, joinPath(path, 'projectId')),
    score: expectNumber(object.score, joinPath(path, 'score')),
    comment: expectString(object.comment, joinPath(path, 'comment')),
    published: expectBoolean(object.published, joinPath(path, 'published')),
    revision: expectNonNegativeInteger(object.revision, joinPath(path, 'revision')),
  }
}

export function parseApiFailureAt(value: unknown, path: string): ApiFailure {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    [
      'code',
      'message',
      'requestId',
      'field',
      'errors',
      'currentRevision',
      'missingProducts',
      'missingCourses',
      'missingServices',
    ],
    path,
  )
  requireKeys(object, ['code', 'message', 'requestId'], path)
  const failure: ApiFailure = {
    code: expectString(object.code, joinPath(path, 'code')),
    message: expectString(object.message, joinPath(path, 'message')),
    requestId: expectString(object.requestId, joinPath(path, 'requestId')),
  }
  if (hasOwn(object, 'field')) {
    failure.field = expectString(object.field, joinPath(path, 'field'))
  }
  if (hasOwn(object, 'errors')) {
    const errorsPath = joinPath(path, 'errors')
    const errorItems = expectArray(object.errors, errorsPath)
    failure.errors = errorItems.map((item, index) => {
      const itemPath = indexPath(errorsPath, index)
      const errorObject = expectObject(item, itemPath)
      rejectUnknownKeys(errorObject, ['field', 'message'], itemPath)
      requireKeys(errorObject, ['field', 'message'], itemPath)
      return {
        field: expectString(errorObject.field, joinPath(itemPath, 'field')),
        message: expectString(errorObject.message, joinPath(itemPath, 'message')),
      }
    })
  }
  if (hasOwn(object, 'currentRevision')) {
    failure.currentRevision = expectNonNegativeInteger(
      object.currentRevision,
      joinPath(path, 'currentRevision'),
    )
  }
  if (hasOwn(object, 'missingProducts')) {
    const missingPath = joinPath(path, 'missingProducts')
    const productItems = expectArray(object.missingProducts, missingPath)
    failure.missingProducts = productItems.map((item, index) =>
      expectEnum(item, indexPath(missingPath, index), PRODUCT_IDS),
    )
  }
  if (hasOwn(object, 'missingCourses')) {
    failure.missingCourses = expectStringArray(
      object.missingCourses,
      joinPath(path, 'missingCourses'),
    )
  }
  if (hasOwn(object, 'missingServices')) {
    failure.missingServices = expectStringArray(
      object.missingServices,
      joinPath(path, 'missingServices'),
    )
  }
  return failure
}

export function parsePlatformSessionView(input: unknown): PlatformSessionView {
  return parsePlatformSessionViewAt(input, '')
}

export function parseModelSelection(input: unknown): ModelSelection {
  return parseModelSelectionAt(input, '')
}

export function parseModelProviderConfig(input: unknown): ModelProviderConfig {
  return parseModelProviderConfigAt(input, '')
}

export function parseModelProviderView(input: unknown): ModelProviderView {
  return parseModelProviderViewAt(input, '')
}

export function parseModelAssignments(input: unknown): ModelAssignments {
  return parseModelAssignmentsAt(input, '')
}

export function parseModelAssignmentsView(input: unknown): ModelAssignmentsView {
  return parseModelAssignmentsViewAt(input, '')
}

export function parseSchoolAccount(input: unknown): SchoolAccount {
  return parseSchoolAccountAt(input, '')
}

export function parseSessionView(input: unknown): SessionView {
  return parseSessionViewAt(input, '')
}

export function parsePageQuery(input: unknown): PageQuery {
  return parsePageQueryAt(input, '')
}

export function parseTeachingClass(input: unknown): TeachingClass {
  return parseTeachingClassAt(input, '')
}

export function parseClassImport(input: unknown): ClassImport {
  return parseClassImportAt(input, '')
}

export function parseEntitlementSet(input: unknown): EntitlementSet {
  return parseEntitlementSetAt(input, '')
}

export function parseGrantItem(input: unknown): GrantItem {
  return parseGrantItemAt(input, '')
}

export function parseGrantPeriod(input: unknown): GrantPeriod {
  return parseGrantPeriodAt(input, '')
}

export function parseGrantLine(input: unknown): GrantLine {
  return parseGrantLineAt(input, '')
}

export function parseGrantRequest(input: unknown): GrantRequest {
  return parseGrantRequestAt(input, '')
}

export function parseGrantView(input: unknown): GrantView {
  return parseGrantViewAt(input, '')
}

export function parsePlatformGrantView(input: unknown): PlatformGrantView {
  return parsePlatformGrantViewAt(input, '')
}

export function parseGrantPeriodWrite(input: unknown): GrantPeriodWrite {
  return parseGrantPeriodWriteAt(input, '')
}

export function parseSchoolEntitlements(input: unknown): SchoolEntitlements {
  return parseSchoolEntitlementsAt(input, '')
}

export function parseVersionAck(input: unknown): VersionAck {
  return parseVersionAckAt(input, '')
}

export function parseResourceSummary(input: unknown): ResourceSummary {
  return parseResourceSummaryAt(input, '')
}

export function parseProjectSummary(input: unknown): ProjectSummary {
  return parseProjectSummaryAt(input, '')
}

export function parseCourseDraft(input: unknown): CourseDraft {
  return parseCourseDraftAt(input, '')
}

export function parseDeviceDraft(input: unknown): DeviceDraft {
  return parseDeviceDraftAt(input, '')
}

export function parseDeviceAsset(input: unknown): DeviceAsset {
  return parseDeviceAssetAt(input, '')
}

export function parseDevicePublication(input: unknown): DevicePublication {
  return parseDevicePublicationAt(input, '')
}

export function parseAutomaticCriterion(input: unknown): AutomaticCriterion {
  return parseAutomaticCriterionAt(input, '')
}

export function parseGradingItem(input: unknown): GradingItem {
  return parseGradingItemAt(input, '')
}

export function parseProjectView(input: unknown): ProjectView {
  return parseProjectViewAt(input, '')
}

export function parseGradeWrite(input: unknown): GradeWrite {
  return parseGradeWriteAt(input, '')
}

export function parseGradeView(input: unknown): GradeView {
  return parseGradeViewAt(input, '')
}

export function parseApiFailure(input: unknown): ApiFailure {
  return parseApiFailureAt(input, '')
}
