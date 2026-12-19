import { randomUUID } from 'node:crypto'
import {
  parseAssessmentSummary,
  parseAssignmentRelease,
  parseDesign,
  parseProjectWrite,
  parseReportRef,
  REPORT_FORMATS,
  parseSubmitProject,
  validateAssembly,
  type ApiRoutes,
  type AssessmentSummary,
  type AssetEntry,
  type AssetRef,
  type AssignmentRelease,
  type DeviceDefinition,
  type EffectivePolicy,
  type EntitlementSet,
  type ExperimentDesign,
  type Id,
  type Page,
  type PageQuery,
  type PartOverride,
  type ProductId,
  type ProjectRecord,
  type ProjectSummary,
  type ProjectView,
  type ProjectWrite,
  type ReportRef,
  type SubmitProject,
  type VersionAck,
} from '@edu/contracts'
import { parseJson, setTenantContext, toIso } from './db'
import { sha256Hex, stableStringify } from './digest'
import {
  assetVersionMissingError,
  forbiddenError,
  idempotencyConflictError,
  mapContractError,
  missingEntitlementError,
  notFoundError,
  projectSubmittedError,
  revisionConflictError,
  validationError,
  withContractErrors,
} from './errors'
import type {
  AccessCheck,
  ActorContext,
  ProjectsDb,
  ProjectsPorts,
} from './ports'
import { simulationCriteria, validateAssessment, validateReleasePolicy } from './policy'
import {
  findChapterProject,
  findProjectCopy,
  findReportFile,
  insertEditableProject,
  insertProjectCopy,
  insertReportFile,
  loadAssignmentRow,
  loadProjectListBatch,
  loadProjectRow,
  lockMemberRow,
  insertAssignmentProjects,
  replaceProjectAssets,
  updateProjectWrite,
  type ProjectListRow,
  type ProjectRow,
  type ProjectWriteUpdateRow,
} from './store'

export interface ProjectsService {
  createAssignmentProjects(release: AssignmentRelease, students: Id[]): Promise<void>
  openChapter(courseId: Id, version: string, chapterId: Id): Promise<ProjectView>
  openProject(id: Id): Promise<ProjectView>
  saveProject(id: Id, write: ProjectWrite): Promise<VersionAck>
  submitProject(
    id: Id,
    write: SubmitProject,
  ): Promise<ApiRoutes['POST /projects/:id/submit']['output']>
  copyAsPersonal(
    id: Id,
    input: ApiRoutes['POST /projects/:id/copy']['input'],
  ): Promise<ProjectView>
  readReport(
    id: Id,
    ref: ReportRef,
  ): Promise<ApiRoutes['GET /projects/:id/report']['output']>
  readSubmitted(id: Id): Promise<Extract<ProjectRecord, { status: 'submitted' }>>
  createProject(input: ApiRoutes['POST /projects']['input']): Promise<ProjectView>
  listProjects(
    query: PageQuery & { status?: ProjectRecord['status'] },
  ): Promise<Page<ProjectSummary>>
  uploadReport(projectId: Id, file: File): Promise<ReportRef>
}

export const REPORT_URL_TTL_SECONDS = 300

interface AssignmentContext {
  classId: Id
  release: AssignmentRelease
}

interface CursorKey {
  savedAt: string | null
  projectId: Id
}

function contractSync<T>(work: () => T): T {
  try {
    return work()
  } catch (error) {
    mapContractError(error)
  }
}

function requireValue<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) {
    throw new Error(message)
  }
  return value
}

function parseProductList(value: unknown): ProductId[] {
  if (value === null || value === undefined) {
    return []
  }
  const parsed = parseJson(value)
  if (!Array.isArray(parsed)) {
    throw new Error('项目产品清单格式无效')
  }
  const products: ProductId[] = []
  for (const item of parsed) {
    if (typeof item !== 'string') {
      throw new Error('项目产品清单格式无效')
    }
    products.push(item as ProductId)
  }
  return products
}

function listRowRequirements(row: ProjectListRow): EntitlementSet {
  const products = new Set<ProductId>()
  for (const product of parseProductList(row.products)) {
    products.add(product)
  }
  for (const product of parseProductList(row.assignment_products)) {
    products.add(product)
  }
  const courses = new Set<Id>()
  if (row.course_id !== null) {
    courses.add(row.course_id)
  }
  if (row.assignment_course_id !== null && row.assignment_course_id.length > 0) {
    courses.add(row.assignment_course_id)
  }
  return {
    products: [...products],
    courses: [...courses],
    services: [],
  }
}

function refKey(ref: AssetRef): string {
  return `${ref.assetId}\u0000${ref.version}`
}

function uniqueRefs(refs: readonly AssetRef[]): AssetRef[] {
  const seen = new Map<string, AssetRef>()
  for (const ref of refs) {
    const key = refKey(ref)
    if (!seen.has(key)) {
      seen.set(key, { assetId: ref.assetId, version: ref.version })
    }
  }
  return [...seen.values()]
}

function collectRootRefs(design: ExperimentDesign): AssetRef[] {
  const refs: AssetRef[] = []
  for (const device of design.devices) {
    refs.push(device.definition)
    for (const override of device.partOverrides ?? []) {
      if (override.part !== null) {
        refs.push(override.part.definition)
      }
    }
  }
  return uniqueRefs(refs)
}

function buildRequirements(
  designs: readonly ExperimentDesign[],
  release: AssignmentRelease | null,
  courseId: Id | null = null,
): EntitlementSet {
  const products = new Set<ProductId>()
  const courses = new Set<Id>()
  if (courseId !== null) courses.add(courseId)
  for (const design of designs) {
    for (const product of design.products) {
      products.add(product)
    }
  }
  if (release !== null) {
    for (const product of release.content.design.products) {
      products.add(product)
    }
    const source = release.content.courseSource
    if (source !== undefined) {
      courses.add(source.courseId)
    }
  }
  return {
    products: [...products].sort(),
    courses: [...courses].sort(),
    services: [],
  }
}

function requirementsKey(requirements: EntitlementSet): string {
  return JSON.stringify({
    products: [...new Set(requirements.products)].sort(),
    courses: [...new Set(requirements.courses)].sort(),
    services: [...new Set(requirements.services)].sort(),
  })
}

function storedReportRef(row: ProjectRow): ReportRef | undefined {
  if (row.report_id !== null && row.report_version !== null) {
    return { fileId: row.report_id, version: row.report_version }
  }
  return undefined
}

function reportRefsEqual(
  stored: ReportRef | undefined,
  incoming: ReportRef | undefined,
): boolean {
  if (stored === undefined || incoming === undefined) {
    return stored === undefined && incoming === undefined
  }
  return stored.fileId === incoming.fileId && stored.version === incoming.version
}

function optionalJsonEqual(left: unknown, right: unknown): boolean {
  if (left === undefined || right === undefined) {
    return left === right
  }
  return stableStringify(left) === stableStringify(right)
}

function parseStoredDesign(value: unknown): ExperimentDesign {
  return contractSync(() => parseDesign(parseJson(value)))
}

function parseStoredRelease(value: unknown): AssignmentRelease {
  return contractSync(() => parseAssignmentRelease(parseJson(value)))
}

function parseStoredAssessment(value: unknown): AssessmentSummary {
  return contractSync(() => parseAssessmentSummary(parseJson(value)))
}

function tenantObjectKey(tenantId: Id, ...segments: string[]): string {
  const encode = (segment: string): string => {
    if (segment.length === 0) {
      throw new Error('对象存储键片段不能为空')
    }
    return encodeURIComponent(segment)
  }
  return ['tenants', encode(tenantId), ...segments.map(encode)].join('/')
}

function encodeCursor(key: CursorKey): string {
  return Buffer.from(JSON.stringify({ s: key.savedAt, p: key.projectId }), 'utf8').toString(
    'base64url',
  )
}

function decodeCursor(cursor: string): CursorKey {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    throw validationError('cursor 无效', 'cursor')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw validationError('cursor 无效', 'cursor')
  }
  const record = parsed as Record<string, unknown>
  if (
    !('s' in record) ||
    !('p' in record) ||
    (record.s !== null &&
      (typeof record.s !== 'string' || Number.isNaN(Date.parse(record.s)))) ||
    typeof record.p !== 'string' ||
    record.p.length === 0
  ) {
    throw validationError('cursor 无效', 'cursor')
  }
  return { savedAt: record.s as string | null, projectId: record.p }
}

function buildSubmittedRecord(
  row: ProjectRow,
  design: ExperimentDesign,
): Extract<ProjectRecord, { status: 'submitted' }> {
  const record: Extract<ProjectRecord, { status: 'submitted' }> = {
    projectId: row.project_id,
    title: row.title,
    revision: row.revision,
    design,
    status: 'submitted',
    assignmentId: requireValue(row.assignment_id, '已提交项目缺少作业标识'),
    submittedAt: toIso(requireValue(row.submitted_at, '已提交项目缺少提交时间')),
    submissionRequestId: requireValue(
      row.submission_request_id,
      '已提交项目缺少提交请求标识',
    ),
  }
  const report = storedReportRef(row)
  if (report !== undefined) {
    record.report = report
  }
  if (row.assessment !== null) {
    record.assessment = parseStoredAssessment(row.assessment)
  }
  return record
}

function buildProjectRecord(row: ProjectRow, design: ExperimentDesign): ProjectRecord {
  if (row.status === 'submitted') {
    return buildSubmittedRecord(row, design)
  }
  const record: Extract<ProjectRecord, { status: 'editable' }> = {
    projectId: row.project_id,
    title: row.title,
    revision: row.revision,
    design,
    status: 'editable',
  }
  const report = storedReportRef(row)
  if (report !== undefined) {
    record.report = report
  }
  if (row.assignment_id !== null) {
    record.assignmentId = row.assignment_id
  }
  return record
}

function buildProjectView(
  record: ProjectRecord,
  design: ExperimentDesign,
  release: AssignmentRelease | null,
  assets: AssetEntry[],
  readOnly: boolean,
): ProjectView {
  const policy: EffectivePolicy = {
    products: [...design.products],
    readOnly,
  }
  if (release !== null) {
    policy.assignment = release.content.policy
  }
  const view: ProjectView = {
    project: record,
    policy,
    assets,
  }
  if (release !== null) {
    const source = release.content.courseSource
    if (source !== undefined) {
      view.courseSource = {
        courseId: source.courseId,
        version: source.version,
        chapterId: source.chapterId,
      }
    }
    view.task = {
      title: release.content.title,
      objectives: [...release.content.objectives],
      steps: [...release.content.steps],
      design: release.content.design,
    }
    const plan = simulationCriteria(release).map((criterion) => ({
      criterionId: criterion.id,
      scenario: criterion.scenario,
      measurement: criterion.measurement,
    }))
    if (plan.length > 0) {
      view.assessmentPlan = plan
    }
  }
  return view
}

function applyCourseSource(view: ProjectView, row: ProjectRow): ProjectView {
  if (row.course_id !== null) {
    view.courseSource = {
      courseId: row.course_id,
      version: requireValue(row.course_version, '自学项目缺少课程版本'),
      chapterId: requireValue(row.chapter_id, '自学项目缺少章节标识'),
    }
  }
  return view
}

function buildProjectSummary(
  row: Pick<ProjectRow, 'project_id' | 'title' | 'status' | 'revision' | 'assignment_id'>,
  savedAt: string | null,
): ProjectSummary {
  if (row.status === 'submitted') {
    return {
      projectId: row.project_id,
      title: row.title,
      status: 'submitted',
      revision: row.revision,
      savedAt,
      assignmentId: requireValue(row.assignment_id, '已提交项目缺少作业标识'),
    }
  }
  const summary: ProjectSummary = {
    projectId: row.project_id,
    title: row.title,
    status: 'editable',
    revision: row.revision,
    savedAt,
  }
  if (row.assignment_id !== null) {
    summary.assignmentId = row.assignment_id
  }
  return summary
}

function collectUsedDefinitionRefs(
  design: ExperimentDesign,
  definitions: Map<string, DeviceDefinition>,
): AssetRef[] {
  const used = new Map<string, AssetRef>()
  const active = new Set<string>()
  const visit = (
    ref: AssetRef,
    prefix: string[],
    overrides: Map<string, PartOverride>,
  ): void => {
    const key = refKey(ref)
    if (!used.has(key)) {
      used.set(key, { assetId: ref.assetId, version: ref.version })
    }
    const definition = definitions.get(key)
    if (definition === undefined) {
      return
    }
    if (active.has(key)) {
      return
    }
    active.add(key)
    for (const part of definition.parts) {
      const path = [...prefix, part.key]
      const override = overrides.get(JSON.stringify(path))
      if (override !== undefined) {
        if (override.part === null) {
          continue
        }
        visit(override.part.definition, path, overrides)
      } else {
        visit(part.definition, path, overrides)
      }
    }
    active.delete(key)
  }
  for (const device of design.devices) {
    const overrides = new Map<string, PartOverride>()
    for (const override of device.partOverrides ?? []) {
      overrides.set(JSON.stringify(override.partPath), override)
    }
    visit(device.definition, [], overrides)
  }
  return [...used.values()]
}

export function createProjects(
  db: ProjectsDb,
  actor: ActorContext,
  ports: ProjectsPorts,
): ProjectsService {
  function currentTime(): Date {
    return ports.now !== undefined ? ports.now() : new Date()
  }

  async function requireUpdatedRow(
    updated: ProjectWriteUpdateRow | null,
    projectId: Id,
    expectedRevision: number,
    ownerMessage: string,
  ): Promise<ProjectWriteUpdateRow> {
    if (updated !== null) {
      return updated
    }
    const current = await loadProjectRow(db, actor.tenantId, projectId, false)
    if (current === null) {
      throw notFoundError('项目不存在')
    }
    if (current.owner_id !== actor.memberId) {
      throw forbiddenError(ownerMessage)
    }
    if (current.status === 'submitted') {
      throw projectSubmittedError()
    }
    if (current.revision !== expectedRevision) {
      throw revisionConflictError(current.revision)
    }
    throw new Error('项目条件更新未命中且当前状态未变化')
  }

  async function resolveAssetsCovered(
    refs: readonly AssetRef[],
    field: string,
  ): Promise<AssetEntry[]> {
    const requested = uniqueRefs(refs)
    if (requested.length === 0) {
      return []
    }
    const entries = await withContractErrors(() =>
      ports.catalog.resolveAssets(requested.map((ref) => ({ ...ref }))),
    )
    const present = new Set(entries.map((entry) => refKey(entry.ref)))
    const missing = requested.filter((ref) => !present.has(refKey(ref)))
    if (missing.length > 0) {
      throw assetVersionMissingError(missing, field)
    }
    return entries
  }

  async function loadDefinitions(
    design: ExperimentDesign,
  ): Promise<Map<string, DeviceDefinition>> {
    const requested = new Set<string>()
    const definitions = new Map<string, DeviceDefinition>()
    const pending = collectRootRefs(design)
    while (true) {
      const batch = pending.filter((ref) => !requested.has(refKey(ref)))
      if (batch.length === 0) {
        break
      }
      for (const ref of batch) {
        requested.add(refKey(ref))
      }
      const returned = await withContractErrors(() =>
        ports.catalog.resolveDeviceDefinitions(
          batch.map((ref) => ({ ...ref })),
        ),
      )
      for (const definition of returned) {
        const key = refKey(definition.ref)
        if (!definitions.has(key)) {
          definitions.set(key, definition)
          for (const part of definition.parts) {
            if (!requested.has(refKey(part.definition))) {
              pending.push(part.definition)
            }
          }
        }
      }
      const missing = batch.filter((ref) => !definitions.has(refKey(ref)))
      if (missing.length > 0) {
        throw assetVersionMissingError(missing, 'design.devices')
      }
    }
    return definitions
  }

  async function validateDesignForWrite(
    design: ExperimentDesign,
    release: AssignmentRelease | null,
  ): Promise<AssetEntry[]> {
    const definitions = await loadDefinitions(design)
    await withContractErrors(() => {
      validateAssembly(design, [...definitions.values()])
    })
    const usedRefs = collectUsedDefinitionRefs(design, definitions)
    for (const ref of usedRefs) {
      const definition = definitions.get(refKey(ref))
      if (definition === undefined) {
        throw assetVersionMissingError([ref], 'design.devices')
      }
      if (definition.models[design.depth] === undefined) {
        throw validationError(
          `设备 ${ref.assetId}@${ref.version} 缺少当前仿真深度 ${design.depth} 的模型`,
          'design.depth',
        )
      }
    }

    const expected = new Map<string, AssetRef>()
    for (const ref of collectRootRefs(design)) {
      expected.set(refKey(ref), ref)
    }
    for (const definition of definitions.values()) {
      for (const part of definition.parts) {
        expected.set(refKey(part.definition), part.definition)
      }
      const model = definition.models[design.depth]
      if (model !== undefined) {
        for (const library of model.libraries) {
          expected.set(refKey(library), library)
        }
      }
    }

    const manifest = uniqueRefs(design.assets)
    const manifestKeys = new Set(manifest.map(refKey))
    const missingExpected = [...expected.values()].filter(
      (ref) => !manifestKeys.has(refKey(ref)),
    )
    if (missingExpected.length > 0) {
      const listing = missingExpected
        .map((ref) => `${ref.assetId}@${ref.version}`)
        .join(', ')
      throw validationError(`资产清单缺少依赖引用: ${listing}`, 'design.assets')
    }
    if (release !== null) {
      const locked = uniqueRefs(release.content.design.assets)
      const missingLocked = locked.filter((ref) => !manifestKeys.has(refKey(ref)))
      if (missingLocked.length > 0) {
        const listing = missingLocked
          .map((ref) => `${ref.assetId}@${ref.version}`)
          .join(', ')
        throw validationError(
          `资产清单缺少作业发布锁定的引用: ${listing}`,
          'design.assets',
        )
      }
      if (release.content.policy.lockHardware) {
        const lockedKeys = new Set(locked.map(refKey))
        const added = manifest.filter((ref) => !lockedKeys.has(refKey(ref)))
        if (added.length > 0) {
          const listing = added.map((ref) => `${ref.assetId}@${ref.version}`).join(', ')
          throw validationError(
            `作业已固定硬件，不能新增资产引用: ${listing}`,
            'design.assets',
          )
        }
      }
    }

    const requested = uniqueRefs([...manifest, ...collectRootRefs(design)])
    return resolveAssetsCovered(requested, 'design.assets')
  }

  async function loadAssignmentContext(
    assignmentId: Id,
  ): Promise<AssignmentContext> {
    const row = await loadAssignmentRow(db, actor.tenantId, assignmentId)
    if (row === null) {
      throw notFoundError('作业发布不存在')
    }
    return {
      classId: row.class_id,
      release: parseStoredRelease(row.content),
    }
  }

  async function loadAccess(requirements: EntitlementSet): Promise<AccessCheck> {
    if (requirements.products.length === 0) throw validationError('项目未指定使用的产品', 'products')
    return ports.entitlements.checkAccess(requirements)
  }

  async function ensureAccess(requirements: EntitlementSet): Promise<AccessCheck> {
    const access = await loadAccess(requirements)
    if (!access.allowed) {
      throw missingEntitlementError(access)
    }
    return access
  }

  async function assertReportFile(projectId: Id, ref: ReportRef): Promise<void> {
    const row = await findReportFile(
      db,
      actor.tenantId,
      projectId,
      ref.fileId,
      ref.version,
    )
    if (row === null) {
      throw validationError('报告引用不存在或不属于当前项目', 'report')
    }
  }

  async function replaySubmitted(
    row: ProjectRow,
    storedDesign: ExperimentDesign,
    release: AssignmentRelease,
    parsed: SubmitProject,
  ): Promise<Awaited<ApiRoutes['POST /projects/:id/submit']['output']>> {
    await ensureAccess(buildRequirements([storedDesign], release, row.course_id))
    if (row.submission_request_id !== parsed.requestId) {
      throw projectSubmittedError()
    }
    const storedAssessment =
      row.assessment === null ? undefined : parseStoredAssessment(row.assessment)
    if (
      parsed.expectedRevision !== row.revision - 1 ||
      stableStringify(parsed.design) !== stableStringify(storedDesign) ||
      !reportRefsEqual(storedReportRef(row), parsed.report) ||
      !optionalJsonEqual(storedAssessment, parsed.assessment)
    ) {
      throw idempotencyConflictError()
    }
    return {
      projectId: row.project_id,
      revision: row.revision,
      submittedAt: toIso(requireValue(row.submitted_at, '已提交项目缺少提交时间')),
      submissionRequestId: requireValue(
        row.submission_request_id,
        '已提交项目缺少提交请求标识',
      ),
    }
  }

  async function createAssignmentProjects(
    release: AssignmentRelease,
    students: Id[],
  ): Promise<void> {
    await setTenantContext(db, actor.tenantId)
    const title = release.content.title
    await insertAssignmentProjects(
      db,
      actor.tenantId,
      release.assignmentId,
      title,
      students,
      release.content.design,
    )
  }

  async function openChapter(courseId: Id, version: string, chapterId: Id): Promise<ProjectView> {
    await setTenantContext(db, actor.tenantId)
    await lockMemberRow(db, actor.tenantId, actor.memberId)
    const existing = await findChapterProject(
      db,
      actor.tenantId,
      actor.memberId,
      courseId,
      version,
      chapterId,
    )
    if (existing !== undefined) {
      return openProject(existing)
    }

    const edition = await ports.catalog.loadEdition(courseId, version)
    const chapter = edition.chapters.find((item) => item.id === chapterId)
    if (chapter === undefined) {
      throw notFoundError('该课程版本中没有此章节')
    }
    const title = chapter.title
    const { design } = chapter
    await ensureAccess(buildRequirements([design], null, courseId))
    const assets = await validateDesignForWrite(design, null)
    const projectId = randomUUID()
    const courseSource = { courseId, version, chapterId }
    const row = await insertEditableProject(db, {
      tenantId: actor.tenantId,
      projectId,
      ownerId: actor.memberId,
      title,
      assignmentId: null,
      courseSource,
      design,
      savedAtNow: true,
    })
    await replaceProjectAssets(db, actor.tenantId, projectId, design.assets)
    return applyCourseSource(
      buildProjectView(buildProjectRecord(row, design), design, null, assets, false),
      row,
    )
  }

  async function openProject(id: Id): Promise<ProjectView> {
    await setTenantContext(db, actor.tenantId)
    const row = await loadProjectRow(db, actor.tenantId, id, false)
    if (row === null) {
      throw notFoundError('项目不存在')
    }
    let assignment: AssignmentContext | null = null
    if (row.assignment_id !== null) {
      assignment = await loadAssignmentContext(row.assignment_id)
    }
    const design = parseStoredDesign(row.design)
    if (row.owner_id !== actor.memberId) {
      if (row.status !== 'submitted' || assignment === null) {
        throw forbiddenError('无权访问该项目')
      }
      await ports.identity.requireClassManagement(assignment.classId)
    }
    await ensureAccess(buildRequirements([design], assignment?.release ?? null, row.course_id))
    const record = buildProjectRecord(row, design)
    const refs = uniqueRefs([
      ...design.assets,
      ...collectRootRefs(design),
      ...(assignment !== null ? assignment.release.content.design.assets : []),
    ])
    const assets = await resolveAssetsCovered(refs, 'assets')
    const view = buildProjectView(
      record,
      design,
      assignment?.release ?? null,
      assets,
      row.status === 'submitted',
    )
    return applyCourseSource(view, row)
  }

  async function saveProject(id: Id, write: ProjectWrite): Promise<VersionAck> {
    await setTenantContext(db, actor.tenantId)
    const parsed = contractSync(() => parseProjectWrite(write))
    const row = await loadProjectRow(db, actor.tenantId, id, true)
    if (row === null) {
      throw notFoundError('项目不存在')
    }
    if (row.owner_id !== actor.memberId) {
      throw forbiddenError('只能修改本人的项目')
    }
    let assignment: AssignmentContext | null = null
    if (row.assignment_id !== null) {
      assignment = await loadAssignmentContext(row.assignment_id)
    }
    const storedDesign = parseStoredDesign(row.design)
    const release = assignment?.release ?? null
    await ensureAccess(buildRequirements([storedDesign, parsed.design], release, row.course_id))
    if (row.status === 'submitted') {
      throw projectSubmittedError()
    }
    if (row.revision !== parsed.expectedRevision) {
      throw revisionConflictError(row.revision)
    }
    if (release !== null) {
      validateReleasePolicy(parsed.design, release)
    }
    if (parsed.report !== undefined) {
      await assertReportFile(id, parsed.report)
    }
    await validateDesignForWrite(parsed.design, release)
    const updated = await requireUpdatedRow(
      await updateProjectWrite(db, {
        tenantId: actor.tenantId,
        projectId: id,
        ownerId: actor.memberId,
        expectedRevision: parsed.expectedRevision,
        design: parsed.design,
        report: parsed.report,
        submissionRequestId: null,
        assessment: null,
      }),
      id,
      parsed.expectedRevision,
      '只能修改本人的项目',
    )
    if (!optionalJsonEqual(storedDesign.assets, parsed.design.assets)) {
      await replaceProjectAssets(db, actor.tenantId, id, parsed.design.assets)
    }
    return { id: updated.project_id, revision: updated.revision }
  }

  async function submitProject(
    id: Id,
    write: SubmitProject,
  ): Promise<ApiRoutes['POST /projects/:id/submit']['output']> {
    await setTenantContext(db, actor.tenantId)
    const parsed = contractSync(() => parseSubmitProject(write))
    const row = await loadProjectRow(db, actor.tenantId, id, true)
    if (row === null) {
      throw notFoundError('项目不存在')
    }
    if (row.owner_id !== actor.memberId) {
      throw forbiddenError('只能提交本人的项目')
    }
    if (row.assignment_id === null) {
      throw validationError('只有作业副本可以提交', 'projectId')
    }
    const assignment = await loadAssignmentContext(row.assignment_id)
    const storedDesign = parseStoredDesign(row.design)
    if (row.status === 'submitted') {
      return replaySubmitted(row, storedDesign, assignment.release, parsed)
    }
    await ensureAccess(
      buildRequirements([storedDesign, parsed.design], assignment.release, row.course_id),
    )
    if (row.revision !== parsed.expectedRevision) {
      throw revisionConflictError(row.revision)
    }
    validateReleasePolicy(parsed.design, assignment.release)
    validateAssessment(parsed.design, assignment.release, parsed.assessment)
    if (
      assignment.release.content.policy.requireReport &&
      parsed.report === undefined
    ) {
      throw validationError('该作业要求随项目提交实验报告', 'report')
    }
    if (parsed.report !== undefined) {
      await assertReportFile(id, parsed.report)
    }
    await validateDesignForWrite(parsed.design, assignment.release)
    const assessment =
      parsed.assessment === undefined ? null : parsed.assessment
    const updated = await requireUpdatedRow(
      await updateProjectWrite(db, {
        tenantId: actor.tenantId,
        projectId: id,
        ownerId: actor.memberId,
        expectedRevision: parsed.expectedRevision,
        design: parsed.design,
        report: parsed.report,
        submissionRequestId: parsed.requestId,
        assessment,
      }),
      id,
      parsed.expectedRevision,
      '只能提交本人的项目',
    )
    if (!optionalJsonEqual(storedDesign.assets, parsed.design.assets)) {
      await replaceProjectAssets(db, actor.tenantId, id, parsed.design.assets)
    }
    return {
      projectId: updated.project_id,
      revision: updated.revision,
      submittedAt: toIso(requireValue(updated.submitted_at, '提交后未返回提交时间')),
      submissionRequestId: requireValue(
        updated.submission_request_id,
        '提交后未返回提交请求标识',
      ),
    }
  }

  async function copyAsPersonal(
    id: Id,
    input: ApiRoutes['POST /projects/:id/copy']['input'],
  ): Promise<ProjectView> {
    const { title, expectedRevision, requestId } = input
    await setTenantContext(db, actor.tenantId)
    await lockMemberRow(db, actor.tenantId, actor.memberId)
    const existing = await findProjectCopy(
      db,
      actor.tenantId,
      actor.memberId,
      requestId,
    )
    if (existing !== null) {
      if (
        existing.source_project_id !== id ||
        existing.source_revision !== expectedRevision ||
        existing.title !== title
      ) {
        throw idempotencyConflictError()
      }
      const copyRow = await loadProjectRow(
        db,
        actor.tenantId,
        existing.project_id,
        false,
      )
      if (copyRow === null) {
        throw notFoundError('项目副本不存在')
      }
      const copyDesign = parseStoredDesign(copyRow.design)
      await ensureAccess(buildRequirements([copyDesign], null))
      const entries = await resolveAssetsCovered(
        uniqueRefs([...copyDesign.assets, ...collectRootRefs(copyDesign)]),
        'assets',
      )
      return buildProjectView(
        buildProjectRecord(copyRow, copyDesign),
        copyDesign,
        null,
        entries,
        copyRow.status === 'submitted',
      )
    }

    const sourceRow = await loadProjectRow(db, actor.tenantId, id, false)
    if (sourceRow === null) {
      throw notFoundError('项目不存在')
    }
    if (sourceRow.owner_id !== actor.memberId) {
      throw forbiddenError('只能另存本人的项目')
    }
    if (sourceRow.revision !== expectedRevision) {
      throw revisionConflictError(sourceRow.revision)
    }
    const sourceDesign = parseStoredDesign(sourceRow.design)
    await ensureAccess(buildRequirements([sourceDesign], null))
    const projectId = randomUUID()
    const inserted = await insertEditableProject(db, {
      tenantId: actor.tenantId,
      projectId,
      ownerId: actor.memberId,
      title,
      assignmentId: null,
      savedAtNow: true,
      design: sourceDesign,
    })
    await replaceProjectAssets(db, actor.tenantId, projectId, sourceDesign.assets)
    await insertProjectCopy(db, {
      tenantId: actor.tenantId,
      ownerId: actor.memberId,
      requestId,
      sourceProjectId: id,
      sourceRevision: expectedRevision,
      projectId,
      title,
    })
    const entries = await resolveAssetsCovered(
      uniqueRefs([...sourceDesign.assets, ...collectRootRefs(sourceDesign)]),
      'assets',
    )
    return buildProjectView(
      buildProjectRecord(inserted, sourceDesign),
      sourceDesign,
      null,
      entries,
      false,
    )
  }

  async function readReport(
    id: Id,
    ref: ReportRef,
  ): Promise<ApiRoutes['GET /projects/:id/report']['output']> {
    await setTenantContext(db, actor.tenantId)
    const parsedRef = contractSync(() => parseReportRef(ref))
    const row = await loadProjectRow(db, actor.tenantId, id, false)
    if (row === null) {
      throw notFoundError('项目不存在')
    }
    let assignment: AssignmentContext | null = null
    if (row.assignment_id !== null) {
      assignment = await loadAssignmentContext(row.assignment_id)
    }
    if (row.owner_id !== actor.memberId) {
      if (row.status !== 'submitted' || assignment === null) {
        throw forbiddenError('无权读取该项目报告')
      }
      await ports.identity.requireClassManagement(assignment.classId)
    }
    const design = parseStoredDesign(row.design)
    const access = await ensureAccess(
      buildRequirements([design], assignment?.release ?? null, row.course_id),
    )
    if (
      row.report_id === null ||
      row.report_version === null ||
      row.report_id !== parsedRef.fileId ||
      row.report_version !== parsedRef.version
    ) {
      throw notFoundError('报告未绑定到当前项目')
    }
    const file = await findReportFile(
      db,
      actor.tenantId,
      row.project_id,
      parsedRef.fileId,
      parsedRef.version,
    )
    if (file === null) {
      throw notFoundError('报告文件不存在')
    }
    let ttl = REPORT_URL_TTL_SECONDS
    if (access.accessUntil !== null) {
      const remaining = Math.floor(
        (Date.parse(access.accessUntil) - currentTime().getTime()) / 1000,
      )
      if (remaining <= 0) {
        throw missingEntitlementError(access)
      }
      ttl = Math.min(ttl, remaining)
    }
    const url = await ports.storage.createDownloadUrl(file.object_key, ttl)
    return { url }
  }

  async function readSubmitted(
    id: Id,
  ): Promise<Extract<ProjectRecord, { status: 'submitted' }>> {
    await setTenantContext(db, actor.tenantId)
    const row = await loadProjectRow(db, actor.tenantId, id, false)
    if (row === null) {
      throw notFoundError('项目不存在')
    }
    const isOwner = row.owner_id === actor.memberId
    if (row.status !== 'submitted') {
      if (isOwner) {
        throw validationError('项目尚未提交', 'projectId')
      }
      throw forbiddenError('无权读取该项目')
    }
    let assignment: AssignmentContext | null = null
    if (row.assignment_id !== null) {
      assignment = await loadAssignmentContext(row.assignment_id)
    }
    if (!isOwner) {
      if (assignment === null) {
        throw forbiddenError('无权读取该项目')
      }
      await ports.identity.requireClassManagement(assignment.classId)
    }
    const design = parseStoredDesign(row.design)
    await ensureAccess(buildRequirements([design], assignment?.release ?? null, row.course_id))
    return buildSubmittedRecord(row, design)
  }

  async function createProject(
    input: ApiRoutes['POST /projects']['input'],
  ): Promise<ProjectView> {
    const { title, design } = input
    await setTenantContext(db, actor.tenantId)
    await ensureAccess(buildRequirements([design], null))
    const entries = await validateDesignForWrite(design, null)
    const projectId = randomUUID()
    const inserted = await insertEditableProject(db, {
      tenantId: actor.tenantId,
      projectId,
      ownerId: actor.memberId,
      title,
      assignmentId: null,
      savedAtNow: true,
      design,
    })
    await replaceProjectAssets(db, actor.tenantId, projectId, design.assets)
    return buildProjectView(
      buildProjectRecord(inserted, design),
      design,
      null,
      entries,
      false,
    )
  }

  async function listProjects(
    query: PageQuery & { status?: ProjectRecord['status'] },
  ): Promise<Page<ProjectSummary>> {
    if (typeof query !== 'object' || query === null || Array.isArray(query)) {
      throw validationError('查询参数无效')
    }
    await setTenantContext(db, actor.tenantId)
    const limit = query.limit ?? 50
    if (!Number.isInteger(limit) || limit < 1) {
      throw validationError('limit 必须是正整数', 'limit')
    }
    if (
      query.status !== undefined &&
      query.status !== 'editable' &&
      query.status !== 'submitted'
    ) {
      throw validationError('status 只能是 editable 或 submitted', 'status')
    }
    if (query.cursor !== undefined && typeof query.cursor !== 'string') {
      throw validationError('cursor 无效', 'cursor')
    }
    const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor)
    const accessCache = new Map<string, Promise<AccessCheck>>()
    const authorized: { summary: ProjectSummary; cursor: CursorKey }[] = []
    let batchCursor = cursor
    while (authorized.length <= limit) {
      const batch = await loadProjectListBatch(
        db,
        actor.tenantId,
        actor.memberId,
        query.status ?? null,
        batchCursor,
        limit + 1,
      )
      if (batch.length === 0) {
        break
      }
      for (const row of batch) {
        const requirements = listRowRequirements(row)
        const key = requirementsKey(requirements)
        let pendingAccess = accessCache.get(key)
        if (pendingAccess === undefined) {
          pendingAccess = loadAccess(requirements)
          accessCache.set(key, pendingAccess)
        }
        const access = await pendingAccess
        if (!access.allowed) {
          continue
        }
        const savedAt = row.saved_at === null ? null : toIso(row.saved_at)
        authorized.push({
          summary: buildProjectSummary(row, savedAt),
          cursor: {
            savedAt:
              row.saved_at === null
                ? null
                : requireValue(row.saved_at_cursor, '项目列表保存时间游标缺失'),
            projectId: row.project_id,
          },
        })
        if (authorized.length > limit) {
          break
        }
      }
      if (authorized.length > limit || batch.length < limit + 1) {
        break
      }
      const last = batch[batch.length - 1]!
      batchCursor = {
        savedAt:
          last.saved_at === null
            ? null
            : requireValue(last.saved_at_cursor, '项目列表保存时间游标缺失'),
        projectId: last.project_id,
      }
    }
    const items = authorized.slice(0, limit).map((entry) => entry.summary)
    const page: Page<ProjectSummary> = { items }
    if (authorized.length > limit) {
      const last = authorized[limit - 1]!
      page.nextCursor = encodeCursor(last.cursor)
    }
    return page
  }

  async function uploadReport(projectId: Id, file: File): Promise<ReportRef> {
    await setTenantContext(db, actor.tenantId)
    const row = await loadProjectRow(db, actor.tenantId, projectId, true)
    if (row === null) {
      throw notFoundError('项目不存在')
    }
    if (row.owner_id !== actor.memberId) {
      throw forbiddenError('只能向本人的项目上传报告')
    }
    let assignment: AssignmentContext | null = null
    if (row.assignment_id !== null) {
      assignment = await loadAssignmentContext(row.assignment_id)
    }
    const design = parseStoredDesign(row.design)
    await ensureAccess(buildRequirements([design], assignment?.release ?? null, row.course_id))
    if (row.status === 'submitted') {
      throw projectSubmittedError()
    }
    const name = file.name.toLowerCase()
    const format = REPORT_FORMATS.find(({ extension }) => name.endsWith(extension))
    if (!format) throw validationError('实验报告仅支持 .docx、.md 和 .txt 文件', 'file')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const digest = sha256Hex(bytes)
    const fileId = randomUUID()
    const version = 'v1'
    const key = tenantObjectKey(
      actor.tenantId,
      'projects',
      projectId,
      'reports',
      fileId,
      version,
    )
    const stored = await ports.storage.putObject({
      key,
      body: bytes,
      contentType: format.mime,
      contentDisposition: `attachment; filename="report-${fileId}${format.extension}"; filename*=UTF-8''${encodeURIComponent(file.name).replaceAll("'", '%27')}`,
    })
    if (stored.digest !== digest) {
      throw new Error(`报告对象摘要与上传内容不一致: ${key}`)
    }
    await insertReportFile(db, {
      tenantId: actor.tenantId,
      projectId,
      fileId,
      fileVersion: version,
      objectKey: key,
      digest,
    })
    return { fileId, version }
  }

  return {
    createAssignmentProjects,
    openChapter,
    openProject,
    saveProject,
    submitProject,
    copyAsPersonal,
    readReport,
    readSubmitted,
    createProject,
    listProjects,
    uploadReport,
  }
}
