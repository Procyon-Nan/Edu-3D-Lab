import { randomUUID } from 'node:crypto'
import {
  ContractError,
  parseDeviceDefinition,
  parseExperimentTemplate,
  parseGradeWrite,
} from '@edu/contracts'
import type {
  AssignmentPolicy,
  AssignmentRelease,
  AssetRef,
  CourseEdition,
  DeviceDefinition,
  EntitlementSet,
  ExperimentDesign,
  ExperimentTemplate,
  GradeView,
  GradeWrite,
  GradingItem,
  Id,
  PageQuery,
  ProductId,
  ResourceSummary,
  VersionAck,
} from '@edu/contracts'
import type {
  AccessCheck,
  ActorContext,
  AssignmentListPage,
  AssignmentListItem,
  AssignmentProjectPage,
  PublishAssignmentInput,
  TeachingCatalogPort,
  TeachingDb,
  TeachingOptions,
  TeachingPorts,
  TemplateCreateInput,
  TemplateDetailView,
  TemplateListView,
  TemplateWriteInput,
} from './types'
import { parseJson, setTenantContext } from './db'
import {
  assetVersionMissingError,
  forbiddenError,
  idempotencyConflictError,
  missingEntitlementError,
  notFoundError,
  projectNotSubmittedError,
  revisionConflictError,
  TeachingError,
  validationError,
  validationMessage,
  withAsyncContractValidation,
  withContractValidation,
  type ValidationIssue,
} from './errors'
import { evaluateGrading } from './grading'
import {
  validateTemplateAgainstDefinitions,
  validateTemplateForPublish,
} from './metrics'
import {
  decodeAssignmentCursor,
  decodeTemplateCursor,
  encodeCursor,
  parsePageWindow,
  type AssignmentCursorKey,
  type TemplateCursorKey,
} from './pagination'
import {
  assignmentReleaseOf,
  getAssignmentById,
  getAssignmentByRequest,
  getLatestGradeRevision,
  getLatestGradeRow,
  getTemplateRow,
  insertAssignmentRow,
  insertGradeRevision,
  insertTemplateRow,
  listAssignmentSummaries,
  listOwnTemplateSummaries,
  templateContentOf,
  updateTemplateRow,
  type AssignmentSummaryFilter,
  type GradeRow,
} from './store'

const REVIEW_SERVICE_ID = 'ai-review'
const SUMMARY_PAGE_BATCH = 20

export function requirementsForTemplate(
  template: ExperimentTemplate,
  options?: { includeAiReview?: boolean },
): EntitlementSet {
  const products = [...new Set(template.design.products)].sort()
  const courses = template.courseSource === undefined ? [] : [template.courseSource.courseId]
  const services = options?.includeAiReview === true && template.policy.aiReview
    ? [REVIEW_SERVICE_ID]
    : []
  return { products, courses, services }
}

function entitlementKey(required: EntitlementSet): string {
  return JSON.stringify({
    products: [...required.products].sort(),
    courses: [...required.courses].sort(),
    services: [...required.services].sort(),
  })
}

function requirementsForSummary(
  productsValue: unknown,
  courseId: string | null,
): EntitlementSet {
  const products = [...new Set(parseJson<ProductId[]>(productsValue))].sort()
  const courses = courseId === null ? [] : [courseId]
  return { products, courses, services: [] }
}

function contractValidationError(error: ContractError, prefix: string): TeachingError {
  let field: string | undefined
  if (error.field !== undefined && error.field.length > 0) {
    field = prefix.length > 0 ? `${prefix}.${error.field}` : error.field
  } else if (prefix.length > 0) {
    field = prefix
  }
  if (field !== undefined) {
    return new TeachingError({
      code: 'INVALID_INPUT',
      status: 422,
      message: error.message,
      field,
      errors: [{ field, message: error.message }],
    })
  }
  return new TeachingError({
    code: 'INVALID_INPUT',
    status: 422,
    message: error.message,
  })
}

function parseTemplateContent(value: unknown, prefix: string): ExperimentTemplate {
  try {
    return parseExperimentTemplate(value)
  } catch (error) {
    if (error instanceof ContractError) {
      throw contractValidationError(error, prefix)
    }
    throw error
  }
}

function validateTemplateWrite(
  write: TemplateWriteInput,
): { expectedRevision: number; content: unknown } {
  if (typeof write !== 'object' || write === null) {
    throw validationMessage('', '请求正文必须是对象')
  }
  const record = write as unknown as Record<string, unknown>
  const issues: ValidationIssue[] = []
  const expectedRevision = record.expectedRevision
  if (
    typeof expectedRevision !== 'number' ||
    !Number.isInteger(expectedRevision) ||
    expectedRevision < 1
  ) {
    issues.push({ field: 'expectedRevision', message: 'expectedRevision 必须是正整数' })
  }
  if (issues.length > 0) throw validationError(issues)
  return {
    expectedRevision: expectedRevision as number,
    content: record.content,
  }
}

function validatePublishInput(input: PublishAssignmentInput): PublishAssignmentInput {
  if (typeof input !== 'object' || input === null) {
    throw validationMessage('', '请求正文必须是对象')
  }
  const record = input as unknown as Record<string, unknown>
  const issues: ValidationIssue[] = []
  const allowedKeys = new Set(['classId', 'expectedRevision', 'requestId'])
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) {
      issues.push({ field: key, message: `未知字段: ${key}` })
    }
  }
  if (typeof record.classId !== 'string' || record.classId.length === 0) {
    issues.push({ field: 'classId', message: 'classId 必须是非空字符串' })
  }
  if (
    typeof record.expectedRevision !== 'number' ||
    !Number.isInteger(record.expectedRevision) ||
    record.expectedRevision < 1
  ) {
    issues.push({ field: 'expectedRevision', message: 'expectedRevision 必须是正整数' })
  }
  if (typeof record.requestId !== 'string' || record.requestId.length === 0) {
    issues.push({ field: 'requestId', message: 'requestId 必须是非空字符串' })
  }
  if (issues.length > 0) throw validationError(issues)
  return {
    classId: record.classId as string,
    expectedRevision: record.expectedRevision as number,
    requestId: record.requestId as string,
  }
}

function collectDesignRefs(design: ExperimentDesign, refs: AssetRef[]): void {
  for (const asset of design.assets) {
    refs.push(asset)
  }
  for (const device of design.devices) {
    refs.push(device.definition)
    for (const override of device.partOverrides ?? []) {
      if (override.part !== null) {
        refs.push(override.part.definition)
      }
    }
  }
}

function dedupeAssetRefs(refs: readonly AssetRef[]): AssetRef[] {
  const seen = new Set<string>()
  const result: AssetRef[] = []
  for (const ref of refs) {
    const key = `${ref.assetId}\u0000${ref.version}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push({ assetId: ref.assetId, version: ref.version })
  }
  return result
}

function canonicalAssetRefs(refs: readonly AssetRef[]): AssetRef[] {
  return dedupeAssetRefs(refs).sort((left, right) => {
    const assetOrder = left.assetId.localeCompare(right.assetId)
    return assetOrder !== 0 ? assetOrder : left.version.localeCompare(right.version)
  })
}

interface DeviceRefRequest {
  ref: AssetRef
  field: string
  context: string | undefined
}

function assetRefKey(ref: AssetRef): string {
  return `${ref.assetId}\u0000${ref.version}`
}

async function loadTemplateDeviceDefinitions(
  design: ExperimentDesign,
  catalog: TeachingCatalogPort,
): Promise<DeviceDefinition[]> {
  const pending: DeviceRefRequest[] = []
  design.devices.forEach((device, deviceIndex) => {
    pending.push({
      ref: device.definition,
      field: `design.devices[${deviceIndex}].definition`,
      context: undefined,
    })
    ;(device.partOverrides ?? []).forEach((override, overrideIndex) => {
      if (override.part !== null) {
        pending.push({
          ref: override.part.definition,
          field: `design.devices[${deviceIndex}].partOverrides[${overrideIndex}].part.definition`,
          context: undefined,
        })
      }
    })
  })
  const requested = new Map<string, DeviceRefRequest>()
  const definitions = new Map<string, DeviceDefinition>()
  while (true) {
    const batch: DeviceRefRequest[] = []
    for (const item of pending) {
      const key = assetRefKey(item.ref)
      if (definitions.has(key) || requested.has(key)) continue
      requested.set(key, item)
      batch.push(item)
    }
    if (batch.length === 0) break
    const returned = await withAsyncContractValidation(() =>
      catalog.resolveDeviceDefinitions(batch.map((item) => ({ ...item.ref }))),
    )
    for (const raw of returned) {
      const definition = withContractValidation(() => parseDeviceDefinition(raw))
      const key = assetRefKey(definition.ref)
      if (definitions.has(key)) continue
      definitions.set(key, definition)
      const source = requested.get(key) ?? batch[0]
      for (const part of definition.parts) {
        pending.push({
          ref: part.definition,
          field: source.field,
          context: `设备定义 ${definition.ref.assetId}@${definition.ref.version} 的部件 ${JSON.stringify(part.key)}`,
        })
      }
    }
    const missing = batch.filter((item) => !definitions.has(assetRefKey(item.ref)))
    if (missing.length > 0) {
      throw assetVersionMissingError(missing.map((item) => ({
        ref: item.ref,
        field: item.field,
        message: item.context === undefined
          ? `缺少已发布的设备定义: ${item.ref.assetId}@${item.ref.version}`
          : `${item.context} 引用的设备定义 ${item.ref.assetId}@${item.ref.version} 未发布或不存在`,
      })))
    }
  }
  return [...definitions.values()]
}

async function freezeTemplateContent(
  template: ExperimentTemplate,
  catalog: TeachingCatalogPort,
): Promise<ExperimentTemplate> {
  const refs: AssetRef[] = []
  collectDesignRefs(template.design, refs)
  for (const criterion of template.criteria) {
    if (criterion.kind === 'simulation') {
      refs.push(criterion.scenario)
    }
  }
  if (template.courseSource !== undefined) {
    const courseSource = template.courseSource
    const edition: CourseEdition = await catalog.loadEdition(
      courseSource.courseId,
      courseSource.version,
    )
    const chapter = edition.chapters.find((item) => item.id === courseSource.chapterId)
    if (chapter === undefined) {
      throw validationMessage(
        'courseSource.chapterId',
        `来源课程章节不存在: ${courseSource.chapterId}`,
      )
    }
    collectDesignRefs(chapter.design, refs)
    for (const step of chapter.steps) {
      if (step.experiment !== undefined) {
        refs.push(step.experiment)
      }
    }
  }
  const initialRefs = dedupeAssetRefs(refs)
  const entries = initialRefs.length === 0
    ? []
    : await catalog.resolveAssets(initialRefs)
  const complete = [...initialRefs]
  for (const entry of entries) {
    complete.push(entry.ref)
    complete.push(...entry.dependencies)
  }
  return {
    ...template,
    design: {
      ...template.design,
      assets: canonicalAssetRefs(complete),
    },
  }
}

function gradeViewOf(projectId: Id, row: GradeRow): GradeView {
  return {
    projectId,
    score: Number(row.score),
    comment: row.feedback,
    published: row.published_at !== null,
    revision: row.revision,
  }
}

export class TeachingService {
  private readonly db: TeachingDb
  private readonly actor: ActorContext
  private readonly ports: TeachingPorts
  private readonly clock: () => Date
  private readonly roles: readonly string[]

  constructor(
    db: TeachingDb,
    actor: ActorContext,
    ports: TeachingPorts,
    options?: TeachingOptions,
  ) {
    this.db = db
    this.actor = actor
    this.ports = ports
    this.clock = options?.clock ?? (() => new Date())
    this.roles = actor.roles
  }

  private requireTeachingRole(): void {
    if (!this.roles.includes('teacher') && !this.roles.includes('school-admin')) {
      throw forbiddenError('需要教师或院校管理员权限')
    }
  }

  private async requireAccess(required: EntitlementSet): Promise<void> {
    const access = await this.ports.entitlements.checkAccess(required)
    if (!access.allowed) {
      throw missingEntitlementError(access)
    }
  }

  private async accessAllowed(
    required: EntitlementSet,
    cache: Map<string, AccessCheck>,
  ): Promise<boolean> {
    const key = entitlementKey(required)
    const cached = cache.get(key)
    if (cached !== undefined) return cached.allowed
    const access = await this.ports.entitlements.checkAccess(required)
    cache.set(key, access)
    return access.allowed
  }

  private async canAccessAssignment(
    assignmentId: Id,
    classId: Id,
  ): Promise<boolean> {
    if (this.roles.includes('school-admin')) return true
    if (this.roles.includes('teacher')) {
      const managed = await this.ports.identity.listManagedClassIds()
      if (managed.includes(classId)) return true
    }
    const project = await this.ports.projects.findAssignmentProject(
      assignmentId,
      this.actor.memberId,
    )
    return project !== null
  }

  async listTemplates(page: PageQuery): Promise<TemplateListView> {
    await setTenantContext(this.db, this.actor.tenantId)
    this.requireTeachingRole()
    const window = parsePageWindow(page)
    let queryCursor: TemplateCursorKey | undefined = window.cursor === undefined
      ? undefined
      : decodeTemplateCursor(window.cursor)
    const cache = new Map<string, AccessCheck>()
    const items: ResourceSummary[] = []
    let lastSelectedKey: TemplateCursorKey | undefined
    let hasMore = false
    while (!hasMore) {
      const batchSize = Math.max(
        window.limit - items.length + 1,
        SUMMARY_PAGE_BATCH,
      )
      const rows = await listOwnTemplateSummaries(
        this.db,
        this.actor.tenantId,
        this.actor.memberId,
        queryCursor,
        batchSize,
      )
      if (rows.length === 0) break
      const rawExhausted = rows.length < batchSize
      for (const row of rows) {
        const allowed = await this.accessAllowed(
          requirementsForSummary(row.products, row.course_id),
          cache,
        )
        if (!allowed) continue
        if (items.length === window.limit) {
          hasMore = true
          break
        }
        items.push({
          id: row.template_id,
          title: row.title,
          revision: row.revision,
        })
        lastSelectedKey = {
          updatedAt: row.cursor_updated_at,
          templateId: row.template_id,
        }
      }
      if (hasMore || rawExhausted) break
      const lastRow = rows[rows.length - 1]
      queryCursor = {
        updatedAt: lastRow.cursor_updated_at,
        templateId: lastRow.template_id,
      }
    }
    const result: TemplateListView = { items }
    if (hasMore && lastSelectedKey !== undefined) {
      result.nextCursor = encodeCursor(lastSelectedKey)
    }
    return result
  }

  async getTemplate(templateId: Id): Promise<TemplateDetailView> {
    await setTenantContext(this.db, this.actor.tenantId)
    this.requireTeachingRole()
    if (typeof templateId !== 'string' || templateId.length === 0) {
      throw validationMessage('id', '模板 ID 必须是非空字符串')
    }
    const row = await getTemplateRow(this.db, this.actor.tenantId, templateId)
    if (row === null) throw notFoundError('模板不存在')
    if (row.owner_id !== this.actor.memberId) {
      throw forbiddenError('只有创建者可以访问个人模板')
    }
    const content = templateContentOf(row)
    await this.requireAccess(requirementsForTemplate(content))
    return {
      id: row.template_id,
      revision: row.revision,
      content,
    }
  }

  async createTemplate(input: TemplateCreateInput): Promise<VersionAck> {
    await setTenantContext(this.db, this.actor.tenantId)
    this.requireTeachingRole()
    const content = parseTemplateContent(input, '')
    await this.requireAccess(requirementsForTemplate(content))
    const templateId = randomUUID()
    const revision = await insertTemplateRow(
      this.db,
      this.actor.tenantId,
      templateId,
      this.actor.memberId,
      content,
    )
    return { id: templateId, revision }
  }

  async updateTemplate(
    templateId: Id,
    write: TemplateWriteInput,
  ): Promise<VersionAck> {
    await setTenantContext(this.db, this.actor.tenantId)
    this.requireTeachingRole()
    if (typeof templateId !== 'string' || templateId.length === 0) {
      throw validationMessage('id', '模板 ID 必须是非空字符串')
    }
    const parsed = validateTemplateWrite(write)
    const content = parseTemplateContent(parsed.content, 'content')
    const row = await getTemplateRow(this.db, this.actor.tenantId, templateId)
    if (row === null) throw notFoundError('模板不存在')
    if (row.owner_id !== this.actor.memberId) {
      throw forbiddenError('只有创建者可以修改个人模板')
    }
    await this.requireAccess(requirementsForTemplate(content))
    if (row.revision !== parsed.expectedRevision) {
      throw revisionConflictError(row.revision)
    }
    const revision = await updateTemplateRow(
      this.db,
      this.actor.tenantId,
      templateId,
      this.actor.memberId,
      parsed.expectedRevision,
      content,
    )
    if (revision === null) {
      const current = await getTemplateRow(this.db, this.actor.tenantId, templateId)
      if (current === null) throw notFoundError('模板不存在')
      throw revisionConflictError(current.revision)
    }
    return { id: templateId, revision }
  }

  async publishAssignment(
    templateId: Id,
    input: PublishAssignmentInput,
  ): Promise<{ release: AssignmentRelease; created: boolean }> {
    await setTenantContext(this.db, this.actor.tenantId)
    this.requireTeachingRole()
    if (typeof templateId !== 'string' || templateId.length === 0) {
      throw validationMessage('id', '模板 ID 必须是非空字符串')
    }
    const parsed = validatePublishInput(input)
    const templateRow = await getTemplateRow(this.db, this.actor.tenantId, templateId)
    if (templateRow === null) throw notFoundError('模板不存在')
    if (templateRow.owner_id !== this.actor.memberId) {
      throw forbiddenError('只有创建者可以发布个人模板')
    }
    await this.ports.identity.requireClassManagement(parsed.classId)
    const existing = await getAssignmentByRequest(
      this.db,
      this.actor.tenantId,
      this.actor.memberId,
      parsed.requestId,
    )
    if (existing !== null) {
      if (
        existing.class_id !== parsed.classId ||
        existing.template_id !== templateId ||
        existing.template_revision !== parsed.expectedRevision
      ) {
        throw idempotencyConflictError()
      }
      const release = assignmentReleaseOf(existing)
      await this.requireAccess(
        requirementsForTemplate(release.content, { includeAiReview: true }),
      )
      return { release, created: false }
    }
    if (templateRow.revision !== parsed.expectedRevision) {
      throw revisionConflictError(templateRow.revision)
    }
    const template = parseTemplateContent(templateRow.content, '')
    const issues = validateTemplateForPublish(template)
    if (issues.length > 0) throw validationError(issues)
    await this.requireAccess(
      requirementsForTemplate(template, { includeAiReview: true }),
    )
    const definitions = await loadTemplateDeviceDefinitions(
      template.design,
      this.ports.catalog,
    )
    const definitionIssues = validateTemplateAgainstDefinitions(template, definitions)
    if (definitionIssues.length > 0) throw validationError(definitionIssues)
    const lockedContent = await freezeTemplateContent(template, this.ports.catalog)
    const publishedAt = this.clock().toISOString()
    const assignmentId = randomUUID()
    const release: AssignmentRelease = {
      assignmentId,
      classId: parsed.classId,
      teacherId: this.actor.memberId,
      publishedAt,
      content: lockedContent,
    }
    const inserted = await insertAssignmentRow(this.db, this.actor.tenantId, {
      assignmentId,
      classId: parsed.classId,
      templateId,
      teacherId: this.actor.memberId,
      publishRequestId: parsed.requestId,
      templateRevision: parsed.expectedRevision,
      publishedAt,
      release,
    })
    if (inserted) return { release, created: true }
    const concurrent = await getAssignmentByRequest(
      this.db,
      this.actor.tenantId,
      this.actor.memberId,
      parsed.requestId,
    )
    if (concurrent === null) {
      throw new TeachingError({
        code: 'PUBLISH_CONFLICT',
        status: 409,
        message: '发布请求冲突，无法读取已有发布记录',
      })
    }
    if (
      concurrent.class_id !== parsed.classId ||
      concurrent.template_id !== templateId ||
      concurrent.template_revision !== parsed.expectedRevision
    ) {
      throw idempotencyConflictError()
    }
    const concurrentRelease = assignmentReleaseOf(concurrent)
    await this.requireAccess(
      requirementsForTemplate(concurrentRelease.content, { includeAiReview: true }),
    )
    return { release: concurrentRelease, created: false }
  }

  async listAssignments(
    query: PageQuery & { classId?: Id },
  ): Promise<AssignmentListPage> {
    await setTenantContext(this.db, this.actor.tenantId)
    if (typeof query !== 'object' || query === null) {
      throw validationMessage('', '查询参数必须是对象')
    }
    const window = parsePageWindow(query)
    if (
      query.classId !== undefined &&
      (typeof query.classId !== 'string' || query.classId.length === 0)
    ) {
      throw validationMessage('classId', 'classId 必须是非空字符串')
    }
    const cursorKey: AssignmentCursorKey | undefined = window.cursor === undefined
      ? undefined
      : decodeAssignmentCursor(window.cursor)
    const isAdmin = this.roles.includes('school-admin')
    const isTeacher = this.roles.includes('teacher')
    const isStudent = this.roles.includes('student')
    if (!isAdmin && !isTeacher && !isStudent) {
      throw forbiddenError('没有查看作业列表的权限')
    }
    let classIds: Id[] = []
    if (!isAdmin && isTeacher) {
      const managed = await this.ports.identity.listManagedClassIds()
      classIds = query.classId === undefined
        ? managed
        : managed.filter((classId) => classId === query.classId)
    }
    const projectByAssignment = new Map<Id, Id>()
    if (isStudent) {
      const ownProjects = await this.ports.projects.listOwnerAssignmentProjects(
        this.actor.memberId,
      )
      for (const item of ownProjects) {
        projectByAssignment.set(item.assignmentId, item.projectId)
      }
    }
    const assignmentIds = [...projectByAssignment.keys()]
    if (!isAdmin && classIds.length === 0 && assignmentIds.length === 0) {
      return { items: [] }
    }
    const filter: AssignmentSummaryFilter = {
      unrestricted: isAdmin,
      classIds,
      assignmentIds,
      classIdFilter: query.classId,
    }
    const cache = new Map<string, AccessCheck>()
    const items: AssignmentListItem[] = []
    let queryCursor = cursorKey
    let lastSelectedKey: AssignmentCursorKey | undefined
    let hasMore = false
    while (!hasMore) {
      const batchSize = Math.max(
        window.limit - items.length + 1,
        SUMMARY_PAGE_BATCH,
      )
      const rows = await listAssignmentSummaries(
        this.db,
        this.actor.tenantId,
        filter,
        queryCursor,
        batchSize,
      )
      if (rows.length === 0) break
      const rawExhausted = rows.length < batchSize
      for (const row of rows) {
        const allowed = await this.accessAllowed(
          requirementsForSummary(row.products, row.course_id),
          cache,
        )
        if (!allowed) continue
        if (items.length === window.limit) {
          hasMore = true
          break
        }
        const item: AssignmentListItem = {
          assignmentId: row.assignment_id,
          title: row.title,
          classId: row.class_id,
          teacherId: row.teacher_id,
        }
        const projectId = projectByAssignment.get(row.assignment_id)
        if (projectId !== undefined) item.projectId = projectId
        items.push(item)
        lastSelectedKey = {
          publishedAt: row.cursor_published_at,
          assignmentId: row.assignment_id,
        }
      }
      if (hasMore || rawExhausted) break
      const lastRow = rows[rows.length - 1]
      queryCursor = {
        publishedAt: lastRow.cursor_published_at,
        assignmentId: lastRow.assignment_id,
      }
    }
    const result: AssignmentListPage = { items }
    if (hasMore && lastSelectedKey !== undefined) {
      result.nextCursor = encodeCursor(lastSelectedKey)
    }
    return result
  }

  async listAssignmentProjects(
    assignmentId: Id,
    page: PageQuery,
  ): Promise<AssignmentProjectPage> {
    await setTenantContext(this.db, this.actor.tenantId)
    if (typeof assignmentId !== 'string' || assignmentId.length === 0) {
      throw validationMessage('id', '作业发布 ID 必须是非空字符串')
    }
    parsePageWindow(page)
    const assignment = await getAssignmentById(
      this.db,
      this.actor.tenantId,
      assignmentId,
    )
    if (assignment === null) throw notFoundError('作业发布不存在')
    await this.ports.identity.requireClassManagement(assignment.class_id)
    const release = assignmentReleaseOf(assignment)
    await this.requireAccess(requirementsForTemplate(release.content))
    return this.ports.projects.listAssignmentProjects(assignmentId, page)
  }

  async loadAssignmentRelease(assignmentId: Id): Promise<AssignmentRelease> {
    await setTenantContext(this.db, this.actor.tenantId)
    if (typeof assignmentId !== 'string' || assignmentId.length === 0) {
      throw validationMessage('id', '作业发布 ID 必须是非空字符串')
    }
    const assignment = await getAssignmentById(
      this.db,
      this.actor.tenantId,
      assignmentId,
    )
    if (assignment === null) throw notFoundError('作业发布不存在')
    const allowed = await this.canAccessAssignment(
      assignment.assignment_id,
      assignment.class_id,
    )
    if (!allowed) throw forbiddenError('没有访问该作业的权限')
    const release = assignmentReleaseOf(assignment)
    await this.requireAccess(requirementsForTemplate(release.content))
    return release
  }

  async loadPolicy(assignmentId: Id): Promise<AssignmentPolicy> {
    const release = await this.loadAssignmentRelease(assignmentId)
    return release.content.policy
  }

  async readGrading(projectId: Id): Promise<GradingItem[]> {
    await setTenantContext(this.db, this.actor.tenantId)
    const project = await this.ports.projects.readProject(projectId)
    if (project === null) throw notFoundError('项目不存在')
    if (project.assignmentId === undefined) {
      throw validationMessage('projectId', '项目未关联作业发布')
    }
    const assignment = await getAssignmentById(
      this.db,
      this.actor.tenantId,
      project.assignmentId,
    )
    if (assignment === null) throw notFoundError('作业发布不存在')
    await this.ports.identity.requireClassManagement(assignment.class_id)
    const release = assignmentReleaseOf(assignment)
    await this.requireAccess(requirementsForTemplate(release.content))
    if (project.status !== 'submitted') {
      throw projectNotSubmittedError()
    }
    return evaluateGrading(release, project.design, project.assessment)
  }

  async recordGrade(projectId: Id, grade: GradeWrite): Promise<GradeView> {
    await setTenantContext(this.db, this.actor.tenantId)
    const parsed = withContractValidation(() => parseGradeWrite(grade))
    const project = await this.ports.projects.readProject(projectId)
    if (project === null) throw notFoundError('项目不存在')
    if (project.assignmentId === undefined) {
      throw validationMessage('projectId', '项目未关联作业发布')
    }
    const assignment = await getAssignmentById(
      this.db,
      this.actor.tenantId,
      project.assignmentId,
    )
    if (assignment === null) throw notFoundError('作业发布不存在')
    await this.ports.identity.requireClassManagement(assignment.class_id)
    const release = assignmentReleaseOf(assignment)
    await this.requireAccess(requirementsForTemplate(release.content))
    if (project.status !== 'submitted') {
      throw projectNotSubmittedError()
    }
    const revision = parsed.expectedRevision + 1
    const inserted = await insertGradeRevision(this.db, this.actor.tenantId, {
      projectId,
      reviewerId: this.actor.memberId,
      revision,
      expectedRevision: parsed.expectedRevision,
      score: parsed.score,
      comment: parsed.comment,
      publish: parsed.publish,
    })
    if (!inserted) {
      const currentRevision = await getLatestGradeRevision(
        this.db,
        this.actor.tenantId,
        projectId,
      )
      throw revisionConflictError(currentRevision)
    }
    return {
      projectId,
      score: parsed.score,
      comment: parsed.comment,
      published: parsed.publish,
      revision,
    }
  }

  async readGrade(projectId: Id): Promise<GradeView> {
    await setTenantContext(this.db, this.actor.tenantId)
    const project = await this.ports.projects.readProject(projectId)
    if (project === null) throw notFoundError('项目不存在')
    if (project.assignmentId === undefined) {
      throw notFoundError('成绩不存在')
    }
    const assignment = await getAssignmentById(
      this.db,
      this.actor.tenantId,
      project.assignmentId,
    )
    if (assignment === null) throw notFoundError('作业发布不存在')
    const isOwner = project.ownerId === this.actor.memberId
    let isManager = this.roles.includes('school-admin')
    if (!isManager) {
      if (isOwner) {
        if (this.roles.includes('teacher')) {
          const managed = await this.ports.identity.listManagedClassIds()
          isManager = managed.includes(assignment.class_id)
        }
      } else {
        await this.ports.identity.requireClassManagement(assignment.class_id)
        isManager = true
      }
    }
    const release = assignmentReleaseOf(assignment)
    await this.requireAccess(requirementsForTemplate(release.content))
    const row = await getLatestGradeRow(
      this.db,
      this.actor.tenantId,
      projectId,
      !isManager,
    )
    if (row === null) throw notFoundError('成绩不存在')
    return gradeViewOf(projectId, row)
  }
}

export function createTeaching(
  db: TeachingDb,
  actor: ActorContext,
  ports: TeachingPorts,
  options?: TeachingOptions,
): TeachingService {
  return new TeachingService(db, actor, ports, options)
}
