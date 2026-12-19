import type { AssetRef, CourseEdition, DeviceDefinition, PortSpec, Pose } from '@edu/contracts'
import { DEPTHS, deviceElectricalIssue } from '@edu/contracts'
import {
  assetLabel,
  dedupeAssetRefs,
  loadAssetRecord,
  loadAssetRecords,
  readObjectIssue,
  resolveAssetGraph,
} from './store'
import type { AssetRecord } from './store'
import type { CatalogQueryable, CatalogStorage } from '../types'
import { parseDeviceDefinitionValue } from '../validation'

export class DeviceValidationError extends Error {
  readonly partPath: string[] | undefined

  constructor(message: string, partPath?: string[]) {
    super(message)
    this.name = 'DeviceValidationError'
    this.partPath = partPath
  }
}

export function collectDeviceDependencies(definition: DeviceDefinition): AssetRef[] {
  const refs: AssetRef[] = []
  for (const part of definition.parts) refs.push(part.definition)
  refs.push(...definition.visuals)
  for (const depth of DEPTHS) {
    const model = definition.models[depth]
    if (model === undefined) continue
    if (model.behavior !== undefined) refs.push(model.behavior)
    if (model.electrical !== undefined) refs.push(model.electrical)
    if (model.mechanical !== undefined) refs.push(model.mechanical)
    refs.push(...model.libraries)
  }
  return dedupeAssetRefs(refs)
}

export function collectCourseDesignRefs(chapters: CourseEdition['chapters']): AssetRef[] {
  const refs: AssetRef[] = []
  for (const chapter of chapters) {
    refs.push(...chapter.design.assets)
    for (const device of chapter.design.devices) {
      refs.push(device.definition)
      for (const override of device.partOverrides ?? []) {
        if (override.part !== null) refs.push(override.part.definition)
      }
    }
    for (const step of chapter.steps) {
      if (step.experiment !== undefined) refs.push(step.experiment)
    }
  }
  return dedupeAssetRefs(refs)
}

function assertPose(pose: Pose, field: string, partPath?: string[]): void {
  const norm = Math.hypot(...pose.rotation)
  if (!Number.isFinite(norm) || norm <= 0) {
    throw new DeviceValidationError(`${field}.rotation 必须为非零四元数`, partPath)
  }
}

function assertJointLimits(
  limits: { min: number; max: number } | undefined,
  field: string,
  partPath?: string[],
): void {
  if (limits !== undefined && limits.min > limits.max) {
    throw new DeviceValidationError(`${field}.limits 最小值不能大于最大值`, partPath)
  }
}

function validatePort(port: PortSpec, index: number): void {
  const field = `ports[${index}]`
  if (port.id.length === 0) {
    throw new DeviceValidationError(`${field}.id 不能为空`)
  }
  if (port.unit !== undefined && port.unit.trim().length === 0) {
    throw new DeviceValidationError(`${field}.unit 不能为空`)
  }
  assertPose(port.local, `${field}.local`)
  if (port.kind === 'mechanical' && port.mount !== undefined) {
    assertJointLimits(port.mount.joint.kind === 'fixed' ? undefined : port.mount.joint.limits, `${field}.mount.joint`)
    if (port.mount.shape === 'plane') {
      if (!(port.mount.width > 0) || !(port.mount.height > 0)) {
        throw new DeviceValidationError(`${field}.mount 安装面尺寸必须为正数`)
      }
    }
  }
}

function validateParameters(definition: DeviceDefinition): void {
  for (const [key, parameter] of Object.entries(definition.parameters)) {
    if (key.length === 0) {
      throw new DeviceValidationError('parameters 参数名不能为空')
    }
    if (parameter.unit !== undefined && parameter.unit.trim().length === 0) {
      throw new DeviceValidationError(`parameters.${key}.unit 不能为空`)
    }
    if (
      parameter.min !== undefined &&
      parameter.max !== undefined &&
      parameter.min > parameter.max
    ) {
      throw new DeviceValidationError(`parameters.${key}.min 不能大于 max`)
    }
    if (typeof parameter.value === 'number') {
      if (parameter.min !== undefined && parameter.value < parameter.min) {
        throw new DeviceValidationError(`parameters.${key}.value 小于最小值`)
      }
      if (parameter.max !== undefined && parameter.value > parameter.max) {
        throw new DeviceValidationError(`parameters.${key}.value 大于最大值`)
      }
    }
  }
}

export function describePort(port: PortSpec): string {
  const parts = [`端口 ${port.id}`, port.kind === 'electrical' ? '电气端口' : '机械端口', `方向 ${port.direction}`]
  if (port.unit !== undefined) parts.push(`单位 ${port.unit}`)
  if (port.kind === 'mechanical' && port.mount !== undefined) {
    if (port.mount.shape === 'plane') {
      parts.push(`安装面 ${port.mount.width} m × ${port.mount.height} m`)
    } else {
      parts.push('安装点')
    }
    const joint = port.mount.joint
    if (joint.kind === 'fixed') {
      parts.push('固定约束')
    } else if (joint.limits !== undefined) {
      parts.push(`${joint.kind === 'revolute' ? '旋转' : '滑动'}关节范围 ${joint.limits.min}～${joint.limits.max}`)
    } else {
      parts.push(joint.kind === 'revolute' ? '旋转关节' : '滑动关节')
    }
  }
  return `${parts.join('，')}。`
}

export function summarizeParameters(definition: DeviceDefinition): string {
  const entries = Object.entries(definition.parameters)
  if (entries.length === 0) return '该设备未声明可配置参数。'
  return entries
    .map(([key, parameter]) => {
      const unit = parameter.unit === undefined ? '' : ` ${parameter.unit}`
      const range: string[] = []
      if (parameter.min !== undefined) range.push(`最小 ${parameter.min}`)
      if (parameter.max !== undefined) range.push(`最大 ${parameter.max}`)
      const suffix = range.length === 0 ? '' : `（${range.join('，')}）`
      return `${key}=${String(parameter.value)}${unit}${suffix}`
    })
    .join('；')
}

function checkDependencyKinds(
  definition: DeviceDefinition,
  records: Map<string, AssetRecord>,
): void {
  for (const part of definition.parts) {
    const record = records.get(assetLabel(part.definition))
    if (record === undefined) {
      throw new DeviceValidationError(
        `缺失部件资产版本: ${assetLabel(definition.ref)} -> ${assetLabel(part.definition)}`,
        [part.key],
      )
    }
    if (record.kind !== 'device') {
      throw new DeviceValidationError(
        `部件资产类型必须为 device: ${assetLabel(part.definition)}`,
        [part.key],
      )
    }
    if (record.publishedAt === null) {
      throw new DeviceValidationError(
        `部件设备版本尚未发布: ${assetLabel(part.definition)}`,
        [part.key],
      )
    }
    if (record.content === null) {
      throw new DeviceValidationError(
        `部件设备缺少定义内容: ${assetLabel(part.definition)}`,
        [part.key],
      )
    }
  }
  for (const visual of definition.visuals) {
    const record = records.get(assetLabel(visual))
    if (record === undefined) {
      throw new DeviceValidationError(
        `缺失外观资产版本: ${assetLabel(definition.ref)} -> ${assetLabel(visual)}`,
      )
    }
    if (record.kind !== 'visual') {
      throw new DeviceValidationError(`外观资产类型必须为 visual: ${assetLabel(visual)}`)
    }
  }
  const ports = new Set(definition.ports.filter(port => port.kind === 'electrical').map(port => port.id))
  if (Object.keys(definition.models).length === 0) {
    throw new DeviceValidationError('请在「模型」中至少配置一个可用的仿真深度')
  }
  for (const depth of DEPTHS) {
    const model = definition.models[depth]
    if (model === undefined) continue
    const issue = deviceElectricalIssue(definition, depth)
    if (issue) throw new DeviceValidationError(`models.${depth} ${issue}`)
    model.colliders?.forEach((collider, index) => {
      assertPose(collider.local, `models.${depth}.colliders[${index}].local`)
    })
    const checks: Array<[AssetRef | undefined, AssetRecord['kind'], string]> = [
      [model.behavior, 'behavior', 'behavior'],
      [model.electrical, 'electrical', 'electrical'],
      [model.mechanical, 'mechanical', 'mechanical'],
    ]
    for (const [ref, expectedKind, field] of checks) {
      if (ref === undefined) continue
      const record = records.get(assetLabel(ref))
      if (record === undefined) {
        throw new DeviceValidationError(
          `缺失模型资产版本: ${assetLabel(definition.ref)} -> ${assetLabel(ref)}`,
        )
      }
      if (record.kind !== expectedKind) {
        throw new DeviceValidationError(
          `models.${depth}.${field} 资产类型必须为 ${expectedKind}: ${assetLabel(ref)}`,
        )
      }
      const spec = record.content as { depth: string; terminals: { portId: string }[] } | null
      if (!spec || spec.depth !== depth) {
        throw new DeviceValidationError(`请选用在 ${depth} 档登记的模型：${assetLabel(ref)}`)
      }
      if (expectedKind === 'electrical') {
        const missing = spec.terminals.filter(terminal => !ports.has(terminal.portId))
        if (missing.length > 0) {
          throw new DeviceValidationError(
            `电气模型 ${ref.assetId} 缺少电气端口：${missing.map(item => item.portId).join('、')}`,
          )
        }
      }
    }
    for (const library of model.libraries) {
      const record = records.get(assetLabel(library))
      if (record === undefined) {
        throw new DeviceValidationError(
          `缺失程序库资产版本: ${assetLabel(definition.ref)} -> ${assetLabel(library)}`,
        )
      }
      if (record.kind !== 'library') {
        throw new DeviceValidationError(
          `models.${depth}.libraries 资产类型必须为 library: ${assetLabel(library)}`,
        )
      }
    }
  }
}

async function resolvePartDefinition(
  db: CatalogQueryable,
  root: DeviceDefinition,
  partPath: readonly string[],
  cache: Map<string, DeviceDefinition>,
): Promise<DeviceDefinition> {
  let current = root
  for (const [index, segment] of partPath.entries()) {
    const part = current.parts.find((item) => item.key === segment)
    if (part === undefined) {
      throw new DeviceValidationError(
        `预装连接引用了不存在的部件路径: ${partPath.join('.')}`,
        partPath.length > 0 ? [...partPath] : undefined,
      )
    }
    const last = index === partPath.length - 1
    if (part.access === 'sealed' || (!last && part.access !== 'assembly')) {
      throw new DeviceValidationError(`预装连接无法访问部件 ${partPath.join('.')}`, [...partPath])
    }
    const key = assetLabel(part.definition)
    const cached = cache.get(key)
    if (cached !== undefined) {
      current = cached
      continue
    }
    const record = await loadAssetRecord(db, part.definition)
    if (record === null || record.kind !== 'device' || record.content === null) {
      throw new DeviceValidationError(
        `预装连接无法加载部件定义: ${key}`,
        partPath.length > 0 ? [...partPath] : undefined,
      )
    }
    const parsed = parseDeviceDefinitionValue(record.content, `definition(${key})`)
    cache.set(key, parsed)
    current = parsed
  }
  return current
}

async function validateAssemblyConnections(
  db: CatalogQueryable,
  definition: DeviceDefinition,
): Promise<void> {
  const connections = definition.assemblyConnections
  if (connections === undefined) return
  const definitionCache = new Map<string, DeviceDefinition>()
  const connectionIds = new Set<string>()
  for (let index = 0; index < connections.length; index += 1) {
    const connection = connections[index]
    const field = `assemblyConnections[${index}]`
    if (connectionIds.has(connection.id)) {
      throw new DeviceValidationError(`${field}.id 重复: ${connection.id}`)
    }
    connectionIds.add(connection.id)
    if (connection.kind === 'wire') {
      for (const side of ['a', 'b'] as const) {
        const endpoint = connection[side]
        const target = await resolvePartDefinition(db, definition, endpoint.partPath, definitionCache)
        if (!target.ports.some((port) => port.kind === 'electrical' && port.id === endpoint.portId)) {
          throw new DeviceValidationError(
            `${field}.${side}.portId 缺少电气端口 ${endpoint.partPath.join('.') || '<root>'}.${endpoint.portId}`,
            endpoint.partPath.length > 0 ? [...endpoint.partPath] : undefined,
          )
        }
      }
      continue
    }
    assertJointLimits(connection.joint.kind === 'fixed' ? undefined : connection.joint.limits, `${field}.joint`)
    for (const side of ['a', 'b'] as const) {
      const anchor = connection[side]
      assertPose(anchor.local, `${field}.${side}.local`, anchor.partPath.length > 0 ? [...anchor.partPath] : undefined)
      const target = await resolvePartDefinition(db, definition, anchor.partPath, definitionCache)
      if (anchor.portId !== undefined && !target.ports.some((port) => port.kind === 'mechanical' && port.id === anchor.portId)) {
        throw new DeviceValidationError(
          `${field}.${side}.portId 缺少机械端口 ${anchor.partPath.join('.') || '<root>'}.${anchor.portId}`,
          anchor.partPath.length > 0 ? [...anchor.partPath] : undefined,
        )
      }
    }
  }
}

export interface DeviceValidationResult {
  readonly dependencies: AssetRef[]
  readonly dependencyRecords: AssetRecord[]
}

export async function validateDeviceDefinition(
  db: CatalogQueryable,
  definition: DeviceDefinition,
  storage: CatalogStorage | undefined,
): Promise<DeviceValidationResult> {
  if (definition.ref.assetId.length === 0 || definition.ref.version.length === 0) {
    throw new DeviceValidationError('设备 ref 不能为空')
  }
  validateParameters(definition)
  definition.ports.forEach((port, index) => validatePort(port, index))
  for (let index = 0; index < definition.parts.length; index += 1) {
    const part = definition.parts[index]
    if (part.key.length === 0) {
      throw new DeviceValidationError(`parts[${index}].key 不能为空`)
    }
    assertPose(part.local, `parts[${index}].local`, [part.key])
  }

  const dependencies = collectDeviceDependencies(definition)
  const directRecords = await loadAssetRecords(db, dependencies)
  checkDependencyKinds(definition, directRecords)
  await validateAssemblyConnections(db, definition)

  const graph = await resolveAssetGraph(db, dependencies, {
    publishedOnly: false,
    errorPathPrefix: [assetLabel(definition.ref)],
  })

  for (const record of graph.records) {
    const issue = await readObjectIssue(storage, record)
    if (issue !== null) {
      throw new DeviceValidationError(`资产对象不可读: ${assetLabel(record)}: ${issue}`)
    }
  }
  return { dependencies, dependencyRecords: graph.records }
}
