import { METRIC_CATALOG } from '@edu/contracts'
import { sceneRef } from '@edu/assets'
import type {
  AssetRef,
  Criterion,
  CriterionCheck,
  Depth,
  ExperimentDesign,
  Id,
} from '@edu/contracts'
import {
  cloneTarget,
  kindOfTarget,
  listSceneObjects,
  resolveDeviceTarget,
  type CriteriaDeviceDefinitions,
  type SceneObjectOption,
  type TargetKind,
} from '../links/targets'

export type CriterionOperator = CriterionCheck['operator']
export type CriterionMetricScope = 'design' | 'simulation'
export type CriterionMetricValueType = 'boolean' | 'number'
export type CriterionTargetKind = TargetKind

export interface CriterionMetricBase {
  id: Id
  label: string
  description?: string
  valueType: CriterionMetricValueType
  unit?: string
  operators: readonly CriterionOperator[]
  targetKinds: readonly CriterionTargetKind[]
  depths: readonly Depth[]
}

export type CriterionMetricDefinition = CriterionMetricBase &
  (
    | { scope: 'design' }
    | { scope: 'simulation'; scenario: AssetRef }
  )

export function metricsForDesign(design: ExperimentDesign): CriterionMetricDefinition[] {
  return METRIC_CATALOG
    .filter((metric) => metric.products.some((id) => design.products.includes(id)))
    .map(({ kind, target, id, label, valueType, unit, operators, depths }) => {
      const entry = { id, label, valueType, unit, operators, depths, targetKinds: [target] }
      if (kind === 'design') return { ...entry, scope: kind }
      return { ...entry, scope: kind, scenario: sceneRef('robot') }
    })
}

export const DEPTH_LABELS: Record<Depth, string> = {
  basic: '基础',
  standard: '标准',
  advanced: '进阶',
}

export function depthLabel(depth: Depth): string {
  return DEPTH_LABELS[depth]
}

export function nextCriterionId(criteria: readonly Criterion[]): Id {
  const taken = new Set(criteria.map((item) => item.id))
  let index = 1
  while (taken.has(`criterion-${index}`)) index += 1
  return `criterion-${index}`
}

export function listCompatibleTargets(
  design: ExperimentDesign,
  definitions: CriteriaDeviceDefinitions,
  metric?: CriterionMetricDefinition,
): SceneObjectOption[] {
  const all = listSceneObjects(design, definitions)
  if (!metric) return all
  const allowed = new Set<TargetKind>(metric.targetKinds)
  return all.filter((option) => allowed.has(option.kind))
}

export function defaultCheck(metric: CriterionMetricDefinition): CriterionCheck {
  if (metric.valueType === 'boolean') {
    return { operator: 'is', target: true }
  }
  const numeric = metric.operators.filter(
    (operator): operator is 'lte' | 'gte' | 'within' => operator !== 'is',
  )
  const operator = numeric[0] ?? 'lte'
  const unit = metric.unit ?? ''
  if (operator === 'within') {
    return { operator: 'within', target: 0, tolerance: 0, unit }
  }
  return { operator, target: 0, unit }
}

export function createManualCriterion(criteria: readonly Criterion[]): Criterion {
  return {
    id: nextCriterionId(criteria),
    description: '',
    points: 0,
    kind: 'manual',
  }
}

export function createAutomaticCriterion(
  metric: CriterionMetricDefinition,
  criteria: readonly Criterion[],
  design: ExperimentDesign,
  definitions: CriteriaDeviceDefinitions,
): Criterion | null {
  const targetOption = listCompatibleTargets(design, definitions, metric)[0]
  if (!targetOption) return null
  const base = {
    id: nextCriterionId(criteria),
    description: metric.label,
    points: 0,
  }
  const measurement = {
    object: cloneTarget(targetOption.target),
    metricId: metric.id,
  }
  const check = defaultCheck(metric)
  if (metric.scope === 'simulation') {
    return {
      ...base,
      kind: 'simulation',
      measurement,
      scenario: { assetId: metric.scenario.assetId, version: metric.scenario.version },
      check,
    }
  }
  return {
    ...base,
    kind: 'design',
    measurement,
    check,
  }
}

export function findMetric(
  metrics: readonly CriterionMetricDefinition[] | undefined,
  metricId: Id,
): CriterionMetricDefinition | undefined {
  return metrics?.find((item) => item.id === metricId)
}

export function availableMetrics(
  metrics: readonly CriterionMetricDefinition[] | undefined,
  depth: Depth,
): CriterionMetricDefinition[] {
  if (!metrics) return []
  return metrics.filter((metric) => metric.depths.includes(depth))
}

export function checkUnit(check: CriterionCheck): string {
  return check.operator === 'is' ? '' : check.unit
}

function validateCheckShape(check: CriterionCheck): string[] {
  const issues: string[] = []
  if (check.operator === 'is') {
    if (typeof check.target !== 'boolean') {
      issues.push('布尔判断目标必须是布尔值')
    }
    return issues
  }
  if (typeof check.target !== 'number' || !Number.isFinite(check.target)) {
    issues.push('数值判断目标必须是有限数值')
  }
  if (typeof check.unit !== 'string') {
    issues.push('数值判断需要指定单位')
  }
  if (check.operator === 'within') {
    if (typeof check.tolerance !== 'number' || !Number.isFinite(check.tolerance)) {
      issues.push('容差必须是有限数值')
    } else if (check.tolerance < 0) {
      issues.push('容差不能为负')
    }
  }
  return issues
}

function validateAgainstMetric(
  criterion: Extract<Criterion, { kind: 'design' | 'simulation' }>,
  metric: CriterionMetricDefinition,
  design: ExperimentDesign,
  targetKind: TargetKind | null,
): string[] {
  const issues: string[] = []
  if (criterion.kind !== metric.scope) {
    issues.push(
      metric.scope === 'simulation'
        ? '该指标需要运行仿真，评分项应为仿真项'
        : '该指标读取设计，评分项应为设计项',
    )
  }
  if (!metric.depths.includes(design.depth)) {
    issues.push(`当前仿真深度（${depthLabel(design.depth)}）不支持指标 ${metric.label}`)
  }
  if (targetKind !== null && !metric.targetKinds.includes(targetKind)) {
    issues.push('当前观察对象类型不适用于该指标')
  }
  if (metric.valueType === 'boolean') {
    if (criterion.check.operator !== 'is') {
      issues.push('布尔指标需要使用“是/否”判断')
    } else if (!metric.operators.includes('is')) {
      issues.push('该指标未声明布尔判断能力')
    }
  } else {
    if (criterion.check.operator === 'is') {
      issues.push('数值指标需要使用上限、下限或容差判断')
    } else {
      if (!metric.operators.includes(criterion.check.operator)) {
        issues.push('该指标不支持当前比较方式')
      }
      const expectedUnit = metric.unit ?? ''
      if (criterion.check.unit !== expectedUnit) {
        issues.push(expectedUnit ? `单位应为 ${expectedUnit}` : '该指标为无量纲数值')
      }
    }
  }
  return issues
}

export function validateCriterion(
  criterion: Criterion,
  design: ExperimentDesign,
  definitions: CriteriaDeviceDefinitions,
  metrics?: readonly CriterionMetricDefinition[],
): string[] {
  if (!Number.isFinite(criterion.points)) {
    return ['分值必须是有限数值']
  }
  if (criterion.kind === 'manual') return []

  const issues: string[] = []
  const resolution = resolveDeviceTarget(design, criterion.measurement.object, definitions)
  if (!resolution.ok) {
    issues.push(`观察目标失效：${resolution.message}`)
  }
  const targetKind = resolution.ok ? resolution.kind : kindOfTarget(criterion.measurement.object)
  if (criterion.measurement.metricId.trim().length === 0) {
    issues.push('缺少测量指标')
  }
  if (criterion.kind === 'simulation') {
    if (criterion.scenario.assetId.trim().length === 0) {
      issues.push('仿真项缺少场景资产 ID')
    }
    if (criterion.scenario.version.trim().length === 0) {
      issues.push('仿真项缺少场景版本')
    }
  }

  if (metrics !== undefined) {
    const metric = findMetric(metrics, criterion.measurement.metricId)
    if (!metric) {
      issues.push(`指标不在平台清单中：${criterion.measurement.metricId}`)
    } else {
      issues.push(...validateAgainstMetric(criterion, metric, design, targetKind))
    }
  }

  issues.push(...validateCheckShape(criterion.check))
  return issues
}

export function validateCriteriaList(
  criteria: readonly Criterion[],
  design: ExperimentDesign,
  definitions: CriteriaDeviceDefinitions,
  metrics?: readonly CriterionMetricDefinition[],
): Map<number, string[]> {
  const result = new Map<number, string[]>()
  const counts = new Map<string, number>()
  for (const criterion of criteria) {
    counts.set(criterion.id, (counts.get(criterion.id) ?? 0) + 1)
  }
  criteria.forEach((criterion, index) => {
    const issues = validateCriterion(criterion, design, definitions, metrics)
    if ((counts.get(criterion.id) ?? 0) > 1) {
      issues.unshift(`评分项 ID 重复：${criterion.id}`)
    }
    if (issues.length > 0) result.set(index, issues)
  })
  return result
}
