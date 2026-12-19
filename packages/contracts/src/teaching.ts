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
  LANGUAGES,
  parseAssessmentSummaryAt,
  parseAssetRefAt,
  parseTeachingDesignAt,
  parsePoseAt,
  parseReportRefAt,
  parseTargetAt,
  parseVec3At,
  type AssetRef,
  type AssessmentSummary,
  type ExperimentDesign,
  type Id,
  type Language,
  type Pose,
  type ReportRef,
  type Target,
  type Vec3,
} from './project'

export interface AssignmentPolicy {
  language: Language | 'free'
  lockHardware: boolean
  assistantMode: 'off' | 'guide' | 'full'
  requireReport: boolean
  aiReview: boolean
  assessmentSeconds: number
}

export type CriterionCheck =
  | { operator: 'is'; target: boolean }
  | { operator: 'lte' | 'gte'; target: number; unit: string }
  | { operator: 'within'; target: number; tolerance: number; unit: string }

export type MeasurementSpec = {
  object: Target
  metricId: Id
}

export type Criterion = {
  id: Id
  description: string
  points: number
} & (
  | { kind: 'manual' }
  | { kind: 'design'; measurement: MeasurementSpec; check: CriterionCheck }
  | {
      kind: 'simulation'
      measurement: MeasurementSpec
      scenario: AssetRef
      check: CriterionCheck
    }
)

export interface ExperimentTemplate {
  title: string
  courseSource?: { courseId: Id; version: string; chapterId: Id }
  objectives: string[]
  steps: string[]
  design: ExperimentDesign
  policy: AssignmentPolicy
  criteria: Criterion[]
}

export interface AssignmentRelease {
  assignmentId: Id
  classId: Id
  teacherId: Id
  publishedAt: string
  content: ExperimentTemplate
}

export type ProjectRecord = {
  projectId: Id
  title: string
  revision: number
  design: ExperimentDesign
  report?: ReportRef
} & (
  | { status: 'editable'; assignmentId?: Id }
  | {
      status: 'submitted'
      assignmentId: Id
      submittedAt: string
      submissionRequestId: Id
      assessment?: AssessmentSummary
    }
)

export type CourseStep = {
  id: Id
  text: string
  target?: { deviceId: Id; partPath: string[] }
  camera?: Pose
  offsets?: { deviceId: Id; partPath: string[]; offset: Vec3 }[]
  experiment?: AssetRef
}

export interface CourseEdition {
  courseId: Id
  version: string
  title: string
  chapters: {
    id: Id
    title: string
    design: ExperimentDesign
    steps: CourseStep[]
  }[]
}

const ASSIGNMENT_LANGUAGES: readonly (Language | 'free')[] = [...LANGUAGES, 'free']

export function parseAssignmentPolicyAt(value: unknown, path: string): AssignmentPolicy {
  const object = expectObject(value, path)
  const fields = [
    'language', 'lockHardware', 'assistantMode', 'requireReport', 'aiReview', 'assessmentSeconds',
  ]
  rejectUnknownKeys(object, fields, path)
  requireKeys(object, fields, path)
  const secondsPath = joinPath(path, 'assessmentSeconds')
  const assessmentSeconds = expectNonNegativeInteger(object.assessmentSeconds, secondsPath)
  if (assessmentSeconds === 0) fail('INVALID_INPUT', secondsPath, '测评时限须为正整数秒')
  return {
    assessmentSeconds,
    language: expectEnum(object.language, joinPath(path, 'language'), ASSIGNMENT_LANGUAGES),
    lockHardware: expectBoolean(object.lockHardware, joinPath(path, 'lockHardware')),
    assistantMode: expectEnum(object.assistantMode, joinPath(path, 'assistantMode'), [
      'off',
      'guide',
      'full',
    ] as const),
    requireReport: expectBoolean(object.requireReport, joinPath(path, 'requireReport')),
    aiReview: expectBoolean(object.aiReview, joinPath(path, 'aiReview')),
  }
}

export function parseCriterionCheckAt(value: unknown, path: string): CriterionCheck {
  const object = expectObject(value, path)
  requireKeys(object, ['operator'], path)
  const operator = expectString(object.operator, joinPath(path, 'operator'))
  if (operator === 'is') {
    rejectUnknownKeys(object, ['operator', 'target'], path)
    requireKeys(object, ['target'], path)
    return {
      operator: 'is',
      target: expectBoolean(object.target, joinPath(path, 'target')),
    }
  }
  if (operator === 'lte' || operator === 'gte') {
    rejectUnknownKeys(object, ['operator', 'target', 'unit'], path)
    requireKeys(object, ['target', 'unit'], path)
    return {
      operator,
      target: expectNumber(object.target, joinPath(path, 'target')),
      unit: expectString(object.unit, joinPath(path, 'unit')),
    }
  }
  if (operator === 'within') {
    rejectUnknownKeys(object, ['operator', 'target', 'tolerance', 'unit'], path)
    requireKeys(object, ['target', 'tolerance', 'unit'], path)
    const tolerance = expectNumber(object.tolerance, joinPath(path, 'tolerance'))
    if (tolerance < 0) {
      fail('INVALID_INPUT', joinPath(path, 'tolerance'), '容差不能为负')
    }
    return {
      operator: 'within',
      target: expectNumber(object.target, joinPath(path, 'target')),
      tolerance,
      unit: expectString(object.unit, joinPath(path, 'unit')),
    }
  }
  fail('INVALID_INPUT', joinPath(path, 'operator'), `未知的比较操作: ${operator}`)
}

export function parseMeasurementSpecAt(value: unknown, path: string): MeasurementSpec {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['object', 'metricId'], path)
  requireKeys(object, ['object', 'metricId'], path)
  return {
    object: parseTargetAt(object.object, joinPath(path, 'object')),
    metricId: expectString(object.metricId, joinPath(path, 'metricId')),
  }
}

export function parseCriterionAt(value: unknown, path: string): Criterion {
  const object = expectObject(value, path)
  requireKeys(object, ['id', 'description', 'points', 'kind'], path)
  const id = expectString(object.id, joinPath(path, 'id'))
  const description = expectString(object.description, joinPath(path, 'description'))
  const points = expectNumber(object.points, joinPath(path, 'points'))
  const kind = expectString(object.kind, joinPath(path, 'kind'))
  const base = { id, description, points }
  if (kind === 'manual') {
    rejectUnknownKeys(object, ['id', 'description', 'points', 'kind'], path)
    return { ...base, kind: 'manual' }
  }
  if (kind === 'design') {
    rejectUnknownKeys(
      object,
      ['id', 'description', 'points', 'kind', 'measurement', 'check'],
      path,
    )
    requireKeys(object, ['measurement', 'check'], path)
    return {
      ...base,
      kind: 'design',
      measurement: parseMeasurementSpecAt(object.measurement, joinPath(path, 'measurement')),
      check: parseCriterionCheckAt(object.check, joinPath(path, 'check')),
    }
  }
  if (kind === 'simulation') {
    rejectUnknownKeys(
      object,
      ['id', 'description', 'points', 'kind', 'measurement', 'scenario', 'check'],
      path,
    )
    requireKeys(object, ['measurement', 'scenario', 'check'], path)
    return {
      ...base,
      kind: 'simulation',
      measurement: parseMeasurementSpecAt(object.measurement, joinPath(path, 'measurement')),
      scenario: parseAssetRefAt(object.scenario, joinPath(path, 'scenario')),
      check: parseCriterionCheckAt(object.check, joinPath(path, 'check')),
    }
  }
  fail('INVALID_INPUT', joinPath(path, 'kind'), `未知的评分项类型: ${kind}`)
}

export function parseExperimentTemplateAt(
  value: unknown,
  path: string,
): ExperimentTemplate {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['title', 'courseSource', 'objectives', 'steps', 'design', 'policy', 'criteria'],
    path,
  )
  requireKeys(
    object,
    ['title', 'objectives', 'steps', 'design', 'policy', 'criteria'],
    path,
  )
  const design = parseTeachingDesignAt(object.design, joinPath(path, 'design'))
  const criteriaPath = joinPath(path, 'criteria')
  const criterionItems = expectArray(object.criteria, criteriaPath)
  const criteria: Criterion[] = []
  const criterionIds = new Set<string>()
  const deviceIds = new Set(design.devices.map((device) => device.id))
  for (let index = 0; index < criterionItems.length; index += 1) {
    const itemPath = indexPath(criteriaPath, index)
    const criterion = parseCriterionAt(criterionItems[index], itemPath)
    if (criterionIds.has(criterion.id)) {
      fail('INVALID_INPUT', joinPath(itemPath, 'id'), `评分项 ID 重复: ${criterion.id}`)
    }
    criterionIds.add(criterion.id)
    if (criterion.kind !== 'manual') {
      const targetDeviceId = criterion.measurement.object.deviceId
      if (!deviceIds.has(targetDeviceId)) {
        fail(
          'INVALID_INPUT',
          joinPath(joinPath(joinPath(itemPath, 'measurement'), 'object'), 'deviceId'),
          `评分项目标设备不存在: ${targetDeviceId}`,
        )
      }
    }
    criteria.push(criterion)
  }
  const template: ExperimentTemplate = {
    title: expectString(object.title, joinPath(path, 'title')),
    objectives: expectStringArray(object.objectives, joinPath(path, 'objectives')),
    steps: expectStringArray(object.steps, joinPath(path, 'steps')),
    design,
    policy: parseAssignmentPolicyAt(object.policy, joinPath(path, 'policy')),
    criteria,
  }
  if (hasOwn(object, 'courseSource')) {
    const sourcePath = joinPath(path, 'courseSource')
    const source = expectObject(object.courseSource, sourcePath)
    rejectUnknownKeys(source, ['courseId', 'version', 'chapterId'], sourcePath)
    requireKeys(source, ['courseId', 'version', 'chapterId'], sourcePath)
    template.courseSource = {
      courseId: expectString(source.courseId, joinPath(sourcePath, 'courseId')),
      version: expectString(source.version, joinPath(sourcePath, 'version')),
      chapterId: expectString(source.chapterId, joinPath(sourcePath, 'chapterId')),
    }
  }
  return template
}

export function parseAssignmentReleaseAt(
  value: unknown,
  path: string,
): AssignmentRelease {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['assignmentId', 'classId', 'teacherId', 'publishedAt', 'content'],
    path,
  )
  requireKeys(
    object,
    ['assignmentId', 'classId', 'teacherId', 'publishedAt', 'content'],
    path,
  )
  return {
    assignmentId: expectString(object.assignmentId, joinPath(path, 'assignmentId')),
    classId: expectString(object.classId, joinPath(path, 'classId')),
    teacherId: expectString(object.teacherId, joinPath(path, 'teacherId')),
    publishedAt: expectTimestamp(object.publishedAt, joinPath(path, 'publishedAt')),
    content: parseExperimentTemplateAt(object.content, joinPath(path, 'content')),
  }
}

export function parseProjectRecordAt(value: unknown, path: string): ProjectRecord {
  const object = expectObject(value, path)
  requireKeys(object, ['projectId', 'title', 'revision', 'status', 'design'], path)
  const projectId = expectString(object.projectId, joinPath(path, 'projectId'))
  const title = expectString(object.title, joinPath(path, 'title'))
  const revision = expectNonNegativeInteger(object.revision, joinPath(path, 'revision'))
  const design = parseTeachingDesignAt(object.design, joinPath(path, 'design'))
  const status = expectString(object.status, joinPath(path, 'status'))
  const report = hasOwn(object, 'report')
    ? parseReportRefAt(object.report, joinPath(path, 'report'))
    : undefined
  if (status === 'editable') {
    rejectUnknownKeys(
      object,
      ['projectId', 'title', 'revision', 'status', 'design', 'report', 'assignmentId'],
      path,
    )
    const editable: ProjectRecord = {
      projectId,
      title,
      revision,
      design,
      status: 'editable',
    }
    if (report !== undefined) {
      editable.report = report
    }
    if (hasOwn(object, 'assignmentId')) {
      editable.assignmentId = expectString(
        object.assignmentId,
        joinPath(path, 'assignmentId'),
      )
    }
    return editable
  }
  if (status === 'submitted') {
    rejectUnknownKeys(
      object,
      [
        'projectId',
        'title',
        'revision',
        'status',
        'design',
        'report',
        'assignmentId',
        'submittedAt',
        'submissionRequestId',
        'assessment',
      ],
      path,
    )
    requireKeys(object, ['assignmentId', 'submittedAt', 'submissionRequestId'], path)
    const submitted: ProjectRecord = {
      projectId,
      title,
      revision,
      design,
      status: 'submitted',
      assignmentId: expectString(object.assignmentId, joinPath(path, 'assignmentId')),
      submittedAt: expectTimestamp(object.submittedAt, joinPath(path, 'submittedAt')),
      submissionRequestId: expectString(
        object.submissionRequestId,
        joinPath(path, 'submissionRequestId'),
      ),
    }
    if (report !== undefined) {
      submitted.report = report
    }
    if (hasOwn(object, 'assessment')) {
      submitted.assessment = parseAssessmentSummaryAt(
        object.assessment,
        joinPath(path, 'assessment'),
      )
    }
    return submitted
  }
  fail('INVALID_INPUT', joinPath(path, 'status'), `未知的项目状态: ${status}`)
}

export function parseCourseStepAt(value: unknown, path: string): CourseStep {
  const object = expectObject(value, path)
  rejectUnknownKeys(
    object,
    ['id', 'text', 'target', 'camera', 'offsets', 'experiment'],
    path,
  )
  requireKeys(object, ['id', 'text'], path)
  const step: CourseStep = {
    id: expectString(object.id, joinPath(path, 'id')),
    text: expectString(object.text, joinPath(path, 'text')),
  }
  if (hasOwn(object, 'target')) {
    const targetPath = joinPath(path, 'target')
    const targetObject = expectObject(object.target, targetPath)
    rejectUnknownKeys(targetObject, ['deviceId', 'partPath'], targetPath)
    requireKeys(targetObject, ['deviceId', 'partPath'], targetPath)
    step.target = {
      deviceId: expectString(targetObject.deviceId, joinPath(targetPath, 'deviceId')),
      partPath: expectStringArray(targetObject.partPath, joinPath(targetPath, 'partPath')),
    }
  }
  if (hasOwn(object, 'camera')) {
    step.camera = parsePoseAt(object.camera, joinPath(path, 'camera'))
  }
  if (hasOwn(object, 'offsets')) {
    const offsetsPath = joinPath(path, 'offsets')
    const offsetItems = expectArray(object.offsets, offsetsPath)
    step.offsets = offsetItems.map((item, index) => {
      const itemPath = indexPath(offsetsPath, index)
      const offsetObject = expectObject(item, itemPath)
      rejectUnknownKeys(offsetObject, ['deviceId', 'partPath', 'offset'], itemPath)
      requireKeys(offsetObject, ['deviceId', 'partPath', 'offset'], itemPath)
      return {
        deviceId: expectString(offsetObject.deviceId, joinPath(itemPath, 'deviceId')),
        partPath: expectStringArray(offsetObject.partPath, joinPath(itemPath, 'partPath')),
        offset: parseVec3At(offsetObject.offset, joinPath(itemPath, 'offset')),
      }
    })
  }
  if (hasOwn(object, 'experiment')) {
    step.experiment = parseAssetRefAt(object.experiment, joinPath(path, 'experiment'))
  }
  return step
}

export function parseCourseEditionAt(value: unknown, path: string): CourseEdition {
  const object = expectObject(value, path)
  rejectUnknownKeys(object, ['courseId', 'version', 'title', 'chapters'], path)
  requireKeys(object, ['courseId', 'version', 'title', 'chapters'], path)
  const chaptersPath = joinPath(path, 'chapters')
  const chapterItems = expectArray(object.chapters, chaptersPath)
  const chapters = chapterItems.map((item, index) => {
    const itemPath = indexPath(chaptersPath, index)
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
  return {
    courseId: expectString(object.courseId, joinPath(path, 'courseId')),
    version: expectString(object.version, joinPath(path, 'version')),
    title: expectString(object.title, joinPath(path, 'title')),
    chapters,
  }
}

export function parseAssignmentPolicy(input: unknown): AssignmentPolicy {
  return parseAssignmentPolicyAt(input, '')
}

export function parseCriterion(input: unknown): Criterion {
  return parseCriterionAt(input, '')
}

export function parseCriterionCheck(input: unknown): CriterionCheck {
  return parseCriterionCheckAt(input, '')
}

export function parseMeasurementSpec(input: unknown): MeasurementSpec {
  return parseMeasurementSpecAt(input, '')
}

export function parseExperimentTemplate(input: unknown): ExperimentTemplate {
  return parseExperimentTemplateAt(input, '')
}

export function parseAssignmentRelease(input: unknown): AssignmentRelease {
  return parseAssignmentReleaseAt(input, '')
}

export function parseProjectRecord(input: unknown): ProjectRecord {
  return parseProjectRecordAt(input, '')
}

export function parseCourseStep(input: unknown): CourseStep {
  return parseCourseStepAt(input, '')
}

export function parseCourseEdition(input: unknown): CourseEdition {
  return parseCourseEditionAt(input, '')
}
