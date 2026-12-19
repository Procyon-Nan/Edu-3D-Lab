import type {
  AssessmentSummary,
  AssignmentRelease,
  Criterion,
  ExperimentDesign,
} from '@edu/contracts'
import { computeDesignDigest, stableStringify } from './digest'
import { validationError } from './errors'

type SimulationCriterion = Extract<Criterion, { kind: 'simulation' }>

function compareText(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function normalizeDevice(device: ExperimentDesign['devices'][number]): unknown {
  const overrides = [...(device.partOverrides ?? [])].sort((left, right) =>
    compareText(JSON.stringify(left.partPath), JSON.stringify(right.partPath)),
  )
  return {
    id: device.id,
    definition: device.definition,
    transform: device.transform,
    parameters: device.parameters,
    partOverrides: overrides,
  }
}

export function hardwareFingerprint(design: ExperimentDesign): string {
  const products = [...design.products].sort(compareText)
  const devices = [...design.devices]
    .sort((left, right) => compareText(left.id, right.id))
    .map(normalizeDevice)
  const connections = [...design.connections].sort((left, right) =>
    compareText(left.id, right.id),
  )
  return stableStringify({
    products,
    devices,
    connections,
    initial: design.initial,
  })
}

export function validateReleasePolicy(
  design: ExperimentDesign,
  release: AssignmentRelease,
): void {
  const template = release.content
  if (design.depth !== template.design.depth) {
    throw validationError(
      `作业仿真深度固定为 ${template.design.depth}`,
      'design.depth',
    )
  }
  const policy = template.policy
  if (policy.language !== 'free') {
    design.programs.forEach((program, index) => {
      if (program.activeLanguage !== policy.language) {
        throw validationError(
          `作业仅允许 ${policy.language} 语言`,
          `design.programs[${index}].activeLanguage`,
        )
      }
    })
  }
  if (
    policy.lockHardware &&
    hardwareFingerprint(design) !== hardwareFingerprint(template.design)
  ) {
    throw validationError(
      '作业已固定硬件与场景，不能修改设备、连接、参数或初始状态',
      'design',
    )
  }
}

export function simulationCriteria(release: AssignmentRelease): SimulationCriterion[] {
  return release.content.criteria.filter(
    (criterion): criterion is SimulationCriterion => criterion.kind === 'simulation',
  )
}

export function validateAssessment(
  design: ExperimentDesign,
  release: AssignmentRelease,
  assessment: AssessmentSummary | undefined,
): void {
  const criteria = simulationCriteria(release)
  if (criteria.length === 0) {
    if (assessment !== undefined) {
      throw validationError('作业没有仿真测评项，提交不应携带测评摘要', 'assessment')
    }
    return
  }
  if (assessment === undefined) {
    throw validationError('作业包含仿真测评项，提交必须携带测评摘要', 'assessment')
  }
  if (assessment.assignmentId !== release.assignmentId) {
    throw validationError(
      '测评摘要的作业标识与当前发布不一致',
      'assessment.assignmentId',
    )
  }
  if (assessment.designDigest !== computeDesignDigest(design)) {
    throw validationError(
      '测评摘要的设计摘要与提交的最终设计不一致',
      'assessment.designDigest',
    )
  }
  const automatic = new Map(
    release.content.criteria
      .filter(
        (
          criterion,
        ): criterion is Extract<Criterion, { kind: 'design' | 'simulation' }> =>
          criterion.kind !== 'manual',
      )
      .map((criterion) => [criterion.id, criterion]),
  )
  const seen = new Set<string>()
  assessment.measurements.forEach((measurement, index) => {
    const criterion = automatic.get(measurement.criterionId)
    if (criterion === undefined) {
      throw validationError(
        `测评项不属于当前发布的自动评分项: ${measurement.criterionId}`,
        `assessment.measurements[${index}].criterionId`,
      )
    }
    if (seen.has(measurement.criterionId)) {
      throw validationError(
        `测评项重复: ${measurement.criterionId}`,
        `assessment.measurements[${index}].criterionId`,
      )
    }
    seen.add(measurement.criterionId)
    if (!measurement.valid) {
      return
    }
    if (criterion.check.operator === 'is') {
      if (typeof measurement.value !== 'boolean') {
        throw validationError(
          '布尔测评项必须提供布尔值',
          `assessment.measurements[${index}].value`,
        )
      }
      if (measurement.unit !== 'boolean') {
        throw validationError(
          '布尔测评项单位必须为 boolean',
          `assessment.measurements[${index}].unit`,
        )
      }
      return
    }
    if (typeof measurement.value !== 'number') {
      throw validationError(
        '数值测评项必须提供数值',
        `assessment.measurements[${index}].value`,
      )
    }
    if (measurement.unit !== criterion.check.unit) {
      throw validationError(
        `测评项单位必须为 ${criterion.check.unit}`,
        `assessment.measurements[${index}].unit`,
      )
    }
  })
  for (const criterion of criteria) {
    if (!seen.has(criterion.id)) {
      throw validationError(
        `缺少仿真测评项测量结果: ${criterion.id}`,
        'assessment.measurements',
      )
    }
  }
}
