import type {
  AssetRef,
  AssessmentSummary,
  AssignmentRelease,
  Criterion,
  CriterionCheck,
  ExperimentDesign,
  ExperimentTemplate,
  GradingItem,
  Id,
  MeasurementSpec,
  MetricDefinition,
  Target,
} from '@edu/contracts'
import { describeMeasurementIssue, formatMetricValue } from '@edu/contracts'
import { findMetricDefinition } from './metrics'

export type MeasurementResult =
  | { valid: true; value: number | boolean; unit: string }
  | { valid: false; reason: string }

function samePartPath(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  return left.every((segment, index) => segment === right[index])
}

function endpointMatchesTarget(
  endpoint: { deviceId: string; partPath: string[]; portId?: string },
  target: Target,
): boolean {
  if (endpoint.deviceId !== target.deviceId) return false
  if (!samePartPath(endpoint.partPath, target.partPath)) return false
  if (target.portId !== undefined && endpoint.portId !== target.portId) return false
  return true
}

function measureDesignCriterion(
  design: ExperimentDesign,
  criterion: Extract<Criterion, { kind: 'design' }>,
): MeasurementResult {
  const metric = findMetricDefinition(criterion.measurement.metricId)
  if (metric === undefined) {
    return { valid: false, reason: `未知测评指标: ${criterion.measurement.metricId}` }
  }
  if (metric.id === 'port-connected') {
    const target = criterion.measurement.object
    const connected = design.connections.some(
      ({ a, b }) => endpointMatchesTarget(a, target) || endpointMatchesTarget(b, target),
    )
    return { valid: true, value: connected, unit: metric.unit }
  }
  return { valid: false, reason: `指标 ${metric.id} 缺少设计检查实现` }
}

function measureSimulationCriterion(
  release: AssignmentRelease,
  criterion: Extract<Criterion, { kind: 'simulation' }>,
  assessment: AssessmentSummary | undefined,
): MeasurementResult {
  if (assessment === undefined) {
    return { valid: false, reason: '缺少测量依据：未提交测评摘要' }
  }
  if (assessment.assignmentId !== release.assignmentId) {
    return { valid: false, reason: '缺少测量依据：测评摘要与作业不匹配' }
  }
  const measurement = assessment.measurements.find(
    (item) => item.criterionId === criterion.id,
  )
  if (measurement === undefined) {
    return { valid: false, reason: '缺少测量依据：提交摘要未包含该评分项' }
  }
  if (!measurement.valid) {
    return { valid: false, reason: describeMeasurementIssue(measurement.diagnosticId) }
  }
  const metric = findMetricDefinition(criterion.measurement.metricId)
  if (metric === undefined) {
    return { valid: false, reason: `未知测评指标: ${criterion.measurement.metricId}` }
  }
  if (measurement.unit !== metric.unit) {
    return {
      valid: false,
      reason: `测量单位不匹配：期望 ${metric.unit}，实际 ${measurement.unit}`,
    }
  }
  if (metric.valueType === 'boolean') {
    if (typeof measurement.value !== 'boolean') {
      return { valid: false, reason: '测量值类型不匹配：期望布尔值' }
    }
    return { valid: true, value: measurement.value, unit: measurement.unit }
  }
  if (typeof measurement.value !== 'number' || !Number.isFinite(measurement.value)) {
    return { valid: false, reason: '测量值类型不匹配：期望有限数值' }
  }
  return { valid: true, value: measurement.value, unit: measurement.unit }
}

function evaluateCheck(
  metric: MetricDefinition,
  check: CriterionCheck,
  value: number | boolean,
): { passed: boolean; evidence: string } {
  const measured = formatMetricValue(metric.id, value, metric.unit)
  const target = formatMetricValue(metric.id, check.target, metric.unit)
  const outcome = (passed: boolean, expectation: string) => ({
    passed,
    evidence: `${metric.label} · 实测${measured}，要求${expectation}`,
  })
  if (check.operator === 'is') return outcome(value === check.target, target)
  if (typeof value !== 'number') {
    return { passed: false, evidence: `${metric.label}需要数值测量结果` }
  }
  if (check.operator === 'within') {
    const tolerance = formatMetricValue(metric.id, check.tolerance, metric.unit)
    return outcome(Math.abs(value - check.target) <= check.tolerance, `${check.target} ± ${tolerance}`)
  }
  if (check.operator === 'lte') return outcome(value <= check.target, `不超过 ${target}`)
  return outcome(value >= check.target, `至少 ${target}`)
}

function evaluateCriterion(
  release: AssignmentRelease,
  criterion: Criterion,
  design: ExperimentDesign,
  assessment: AssessmentSummary | undefined,
): GradingItem {
  if (criterion.kind === 'manual') {
    return { status: 'manual', criterion }
  }
  const measurement = criterion.kind === 'design'
    ? measureDesignCriterion(design, criterion)
    : measureSimulationCriterion(release, criterion, assessment)
  if (!measurement.valid) {
    return { status: 'needsVerification', criterion, reason: measurement.reason }
  }
  const metric = findMetricDefinition(criterion.measurement.metricId)
  if (metric === undefined) {
    return {
      status: 'needsVerification',
      criterion,
      reason: `未知测评指标: ${criterion.measurement.metricId}`,
    }
  }
  const evaluated = evaluateCheck(metric, criterion.check, measurement.value)
  return {
    status: 'scored',
    criterion,
    score: evaluated.passed ? criterion.points : 0,
    evidence: evaluated.evidence,
  }
}

export function evaluateGrading(
  release: AssignmentRelease,
  design: ExperimentDesign,
  assessment: AssessmentSummary | undefined,
): GradingItem[] {
  return release.content.criteria.map((criterion) =>
    evaluateCriterion(release, criterion, design, assessment),
  )
}

export function assessmentPlanOf(
  template: ExperimentTemplate,
): { criterionId: Id; scenario: AssetRef; measurement: MeasurementSpec }[] {
  const plan: { criterionId: Id; scenario: AssetRef; measurement: MeasurementSpec }[] = []
  for (const criterion of template.criteria) {
    if (criterion.kind !== 'simulation') continue
    plan.push({
      criterionId: criterion.id,
      scenario: criterion.scenario,
      measurement: criterion.measurement,
    })
  }
  return plan
}
