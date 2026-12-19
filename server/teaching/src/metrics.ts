import { ContractError, METRIC_CATALOG, validateAssembly } from '@edu/contracts'
import type {
  AssetRef,
  Criterion,
  MetricDefinition,
  DeviceDefinition,
  ExperimentDesign,
  ExperimentTemplate,
  Id,
  PartOverride,
  Target,
} from '@edu/contracts'
import type { ValidationIssue } from './errors'

export function findMetricDefinition(metricId: Id): MetricDefinition | undefined {
  return METRIC_CATALOG.find((metric) => metric.id === metricId)
}

function refKey(ref: AssetRef): string {
  return `${ref.assetId}\u0000${ref.version}`
}

function indexDefinitions(
  definitions: readonly DeviceDefinition[],
): Map<string, DeviceDefinition> {
  const index = new Map<string, DeviceDefinition>()
  for (const definition of definitions) {
    const key = refKey(definition.ref)
    if (!index.has(key)) index.set(key, definition)
  }
  return index
}

function designField(field: string | undefined): string {
  if (field === undefined || field.length === 0) return 'design'
  if (field === 'design' || field.startsWith('design.')) return field
  return `design.${field}`
}

function collectUsedDefinitionRefs(
  design: ExperimentDesign,
  definitions: ReadonlyMap<string, DeviceDefinition>,
): Map<string, AssetRef> {
  const used = new Map<string, AssetRef>()
  const active = new Set<string>()
  const visit = (
    ref: AssetRef,
    prefix: readonly string[],
    overrides: ReadonlyMap<string, PartOverride>,
  ): void => {
    const key = refKey(ref)
    if (!used.has(key)) {
      used.set(key, { assetId: ref.assetId, version: ref.version })
    }
    const definition = definitions.get(key)
    if (definition === undefined || active.has(key)) return
    active.add(key)
    for (const part of definition.parts) {
      const path = [...prefix, part.key]
      const override = overrides.get(JSON.stringify(path))
      if (override !== undefined) {
        if (override.part === null) continue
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
  return used
}

function validateCriterionTarget(
  target: Target,
  template: ExperimentTemplate,
  definitions: ReadonlyMap<string, DeviceDefinition>,
  criterionIndex: number,
  issues: ValidationIssue[],
): void {
  const targetPath = `criteria[${criterionIndex}].measurement.object`
  const deviceIndex = template.design.devices.findIndex(
    (device) => device.id === target.deviceId,
  )
  if (deviceIndex < 0) {
    issues.push({
      field: `${targetPath}.deviceId`,
      message: `评分项目标设备不存在: ${target.deviceId}`,
    })
    return
  }
  const device = template.design.devices[deviceIndex]
  const rootDefinition = definitions.get(refKey(device.definition))
  if (rootDefinition === undefined) return
  const overrides = new Map<string, PartOverride>()
  for (const override of device.partOverrides ?? []) {
    overrides.set(JSON.stringify(override.partPath), override)
  }
  let current = rootDefinition
  const walked: string[] = []
  for (let depth = 0; depth < target.partPath.length; depth += 1) {
    const segment = target.partPath[depth]
    const part = current.parts.find((candidate) => candidate.key === segment)
    if (part === undefined) {
      issues.push({
        field: `${targetPath}.partPath`,
        message: `设备 ${JSON.stringify(device.id)} 部件路径 ${JSON.stringify(target.partPath)}：部件 ${JSON.stringify(segment)} 不存在于设备定义 ${current.ref.assetId}@${current.ref.version}`,
      })
      return
    }
    const childPath = [...walked, segment]
    const isFinal = depth === target.partPath.length - 1
    if (!isFinal && part.access !== 'assembly') {
      issues.push({
        field: `${targetPath}.partPath`,
        message: `设备 ${JSON.stringify(device.id)} 的部件路径 ${JSON.stringify(childPath)} 经过非 assembly 部件（access 为 ${part.access}），无法到达评分目标`,
      })
      return
    }
    if (isFinal && part.access === 'sealed') {
      issues.push({
        field: `${targetPath}.partPath`,
        message: `设备 ${JSON.stringify(device.id)} 的部件路径 ${JSON.stringify(childPath)} 为 sealed，不能作为评分目标`,
      })
      return
    }
    const override = overrides.get(JSON.stringify(childPath))
    let next: DeviceDefinition | undefined
    if (override !== undefined) {
      if (override.part === null) {
        issues.push({
          field: `${targetPath}.partPath`,
          message: `设备 ${JSON.stringify(device.id)} 的部件路径 ${JSON.stringify(childPath)} 已拆空，评分目标不存在`,
        })
        return
      }
      next = definitions.get(refKey(override.part.definition))
      if (next === undefined) {
        issues.push({
          field: `${targetPath}.partPath`,
          message: `设备 ${JSON.stringify(device.id)} 的部件路径 ${JSON.stringify(childPath)} 替换定义 ${override.part.definition.assetId}@${override.part.definition.version} 未解析`,
        })
        return
      }
    } else {
      next = definitions.get(refKey(part.definition))
      if (next === undefined) {
        issues.push({
          field: `${targetPath}.partPath`,
          message: `设备 ${JSON.stringify(device.id)} 的部件路径 ${JSON.stringify(childPath)} 定义 ${part.definition.assetId}@${part.definition.version} 未解析`,
        })
        return
      }
    }
    current = next
    walked.push(segment)
  }
  if (target.portId !== undefined) {
    const port = current.ports.find((candidate) => candidate.id === target.portId)
    if (port === undefined) {
      issues.push({
        field: `${targetPath}.portId`,
        message: `设备 ${JSON.stringify(device.id)} 部件路径 ${JSON.stringify(target.partPath)} 的定义 ${current.ref.assetId}@${current.ref.version} 不存在端口 ${JSON.stringify(target.portId)}`,
      })
    }
  }
}

export function validateTemplateAgainstDefinitions(
  template: ExperimentTemplate,
  definitions: readonly DeviceDefinition[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const definitionIndex = indexDefinitions(definitions)
  try {
    validateAssembly(template.design, [...definitions])
  } catch (error) {
    if (error instanceof ContractError) {
      issues.push({ field: designField(error.field), message: error.message })
    } else {
      throw error
    }
  }
  const used = collectUsedDefinitionRefs(template.design, definitionIndex)
  for (const ref of used.values()) {
    const definition = definitionIndex.get(refKey(ref))
    if (definition === undefined) continue
    if (definition.models[template.design.depth] === undefined) {
      issues.push({
        field: 'design.depth',
        message: `设备 ${ref.assetId}@${ref.version} 缺少当前仿真深度 ${template.design.depth} 的模型`,
      })
    }
  }
  template.criteria.forEach((criterion, index) => {
    if (criterion.kind === 'manual') return
    validateCriterionTarget(
      criterion.measurement.object,
      template,
      definitionIndex,
      index,
      issues,
    )
  })
  return issues
}

function validateAutomaticCriterion(
  criterion: Exclude<Criterion, { kind: 'manual' }>,
  template: ExperimentTemplate,
  index: number,
  issues: ValidationIssue[],
): void {
  const basePath = `criteria[${index}]`
  const measurementPath = `${basePath}.measurement`
  const targetPath = `${measurementPath}.object`
  const checkPath = `${basePath}.check`
  if (criterion.points < 0) {
    issues.push({ field: `${basePath}.points`, message: '分值不能为负' })
  }
  const metric = findMetricDefinition(criterion.measurement.metricId)
  if (metric === undefined) {
    issues.push({
      field: `${measurementPath}.metricId`,
      message: `未知测评指标: ${criterion.measurement.metricId}`,
    })
    return
  }
  if (metric.kind !== criterion.kind) {
    issues.push({
      field: `${basePath}.kind`,
      message: `指标 ${metric.id} 不支持${criterion.kind === 'design' ? '设计检查' : '仿真测量'}`,
    })
  }
  if (!metric.depths.includes(template.design.depth)) {
    issues.push({
      field: `${measurementPath}.metricId`,
      message: `指标 ${metric.id} 在当前仿真深度 ${template.design.depth} 不可用`,
    })
  }
  if (!metric.products.some((product) => template.design.products.includes(product))) {
    issues.push({
      field: `${measurementPath}.metricId`,
      message: `指标 ${metric.id} 不适用于当前实验的设备能力`,
    })
  }
  const target = criterion.measurement.object
  if (metric.target === 'device') {
    if (target.partPath.length > 0) {
      issues.push({
        field: `${targetPath}.partPath`,
        message: `指标 ${metric.id} 的测量对象必须是设备根节点`,
      })
    }
    if (target.portId !== undefined) {
      issues.push({
        field: `${targetPath}.portId`,
        message: `指标 ${metric.id} 的测量对象不能指定端口`,
      })
    }
  } else {
    if (target.portId === undefined || target.portId.length === 0) {
      issues.push({
        field: `${targetPath}.portId`,
        message: `指标 ${metric.id} 的测量对象必须指定端口`,
      })
    }
  }
  if (!metric.operators.includes(criterion.check.operator)) {
    issues.push({
      field: `${checkPath}.operator`,
      message: `指标 ${metric.id} 不支持比较条件 ${criterion.check.operator}`,
    })
    return
  }
  if (metric.valueType === 'boolean') {
    if (criterion.check.operator !== 'is') {
      issues.push({
        field: `${checkPath}.operator`,
        message: `布尔指标 ${metric.id} 只能使用 is 比较`,
      })
    }
    return
  }
  if (criterion.check.operator === 'is') {
    issues.push({
      field: `${checkPath}.operator`,
      message: `数值指标 ${metric.id} 不能使用 is 比较`,
    })
    return
  }
  if (criterion.check.unit !== metric.unit) {
    issues.push({
      field: `${checkPath}.unit`,
      message: `指标 ${metric.id} 的单位必须是 ${metric.unit}`,
    })
  }
}

export function validateTemplateForPublish(
  template: ExperimentTemplate,
  definitions?: readonly DeviceDefinition[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  template.criteria.forEach((criterion, index) => {
    if (criterion.kind === 'manual') {
      if (criterion.points < 0) {
        issues.push({ field: `criteria[${index}].points`, message: '分值不能为负' })
      }
      return
    }
    validateAutomaticCriterion(criterion, template, index, issues)
  })
  if (definitions !== undefined) {
    issues.push(...validateTemplateAgainstDefinitions(template, definitions))
  }
  return issues
}
