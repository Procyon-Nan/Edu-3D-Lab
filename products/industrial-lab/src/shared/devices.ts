import type {
  AssetRef,
  Depth,
  DeviceDefinition,
  DeviceInstance,
  ParametersMap,
  PortSpec,
  Pose,
} from '@edu/contracts'
import { clonePose, composePose, identityPose } from './geometry'

export type IndustrialRole =
  | 'table'
  | 'conveyor'
  | 'color-sensor'
  | 'robot-arm'
  | 'sorting-bin'
  | 'workpiece'
  | 'support'

export interface DefinitionCatalog {
  list(): readonly DeviceDefinition[]
  get(ref: AssetRef): DeviceDefinition | undefined
}

export interface ResolvedDevicePart {
  path: string[]
  definition: DeviceDefinition
  local: Pose
  world: Pose
  /** 定义默认参数与部件覆盖参数合并后的标量参数。 */
  parameters: ParametersMap
  overrides: ParametersMap
}

export interface ResolvedDeviceTree {
  device: DeviceInstance
  root: DeviceDefinition
  parts: ResolvedDevicePart[]
  byPath: Map<string, ResolvedDevicePart>
}

export function refKey(ref: AssetRef): string {
  return `${ref.assetId}\u0000${ref.version}`
}

export function pathKey(path: readonly string[]): string {
  return JSON.stringify(path)
}

export function createDefinitionCatalog(
  definitions: readonly DeviceDefinition[],
): DefinitionCatalog {
  const byRef = new Map<string, DeviceDefinition>()
  for (const definition of definitions) {
    byRef.set(refKey(definition.ref), definition)
  }
  return {
    list: () => definitions,
    get: (ref) => byRef.get(refKey(ref)),
  }
}

export function behaviorFamily(definition: DeviceDefinition, depth: Depth): string | null {
  const ref = definition.models[depth]?.behavior
  if (ref === undefined) return null
  const match = /^behavior-(.+)-(?:basic|standard|advanced)$/.exec(ref.assetId)
  return match ? match[1] ?? null : null
}

export function roleOfFamily(family: string | null): IndustrialRole {
  switch (family) {
    case 'table':
      return 'table'
    case 'conveyor':
      return 'conveyor'
    case 'color-sensor':
      return 'color-sensor'
    case 'robot-arm':
      return 'robot-arm'
    case 'sorting-bin':
      return 'sorting-bin'
    case 'workpiece':
      return 'workpiece'
    default:
      return 'support'
  }
}

export function roleOfDefinition(definition: DeviceDefinition, depth: Depth): IndustrialRole {
  return roleOfFamily(behaviorFamily(definition, depth))
}

export const ROLE_LABELS: Readonly<Record<IndustrialRole, string>> = {
  table: '工作台/机架',
  conveyor: '输送段',
  'color-sensor': '颜色传感器',
  'robot-arm': '机械臂',
  'sorting-bin': '分拣料盒',
  workpiece: '物料',
  support: '配套设备',
}

export function effectiveDefinitionParameters(definition: DeviceDefinition): ParametersMap {
  const result: ParametersMap = {}
  for (const [key, meta] of Object.entries(definition.parameters)) {
    result[key] = meta.value
  }
  return result
}

export function effectiveDeviceParameters(
  device: DeviceInstance,
  definition: DeviceDefinition,
): ParametersMap {
  return { ...effectiveDefinitionParameters(definition), ...device.parameters }
}

export function requireDefinition(
  ref: AssetRef,
  catalog: DefinitionCatalog,
): DeviceDefinition {
  const definition = catalog.get(ref)
  if (definition === undefined) {
    throw new Error(`缺少设备定义 ${ref.assetId}@${ref.version}`)
  }
  return definition
}

export function resolveDeviceTree(
  device: DeviceInstance,
  catalog: DefinitionCatalog,
): ResolvedDeviceTree {
  const root = requireDefinition(device.definition, catalog)
  const parts: ResolvedDevicePart[] = []
  const byPath = new Map<string, ResolvedDevicePart>()

  const visit = (
    definition: DeviceDefinition,
    path: string[],
    local: Pose,
    world: Pose,
    overrides: ParametersMap,
    ancestors: Set<string>,
  ): void => {
    const parameters = { ...effectiveDefinitionParameters(definition), ...overrides }
    const node: ResolvedDevicePart = {
      path,
      definition,
      local,
      world,
      parameters,
      overrides,
    }
    parts.push(node)
    byPath.set(pathKey(path), node)

    for (const part of definition.parts) {
      const childPath = [...path, part.key]
      const override = (device.partOverrides ?? []).find(
        (item) => pathKey(item.partPath) === pathKey(childPath),
      )
      if (override !== undefined && override.part === null) {
        continue
      }
      const childRef = override?.part?.definition ?? part.definition
      const childLocal = override?.part?.local ?? part.local
      const childOverrides = override?.part?.parameters ?? {}
      const childKey = refKey(childRef)
      if (ancestors.has(childKey)) {
        const label = childPath.join('.')
        throw new Error(`设备 ${device.id} 的部件 ${label} 存在循环引用`)
      }
      const childDefinition = catalog.get(childRef)
      if (childDefinition === undefined) {
        const label = childPath.join('.')
        throw new Error(
          `设备 ${device.id} 的部件 ${label} 缺少定义 ${childRef.assetId}@${childRef.version}`,
        )
      }
      const childWorld = composePose(world, childLocal)
      const nextAncestors = new Set(ancestors)
      nextAncestors.add(childKey)
      visit(
        childDefinition,
        childPath,
        clonePose(childLocal),
        childWorld,
        { ...childOverrides },
        nextAncestors,
      )
    }
  }

  visit(
    root,
    [],
    identityPose(),
    identityPose(),
    { ...device.parameters },
    new Set([refKey(root.ref)]),
  )

  return { device, root, parts, byPath }
}

export interface PartPortLookup {
  node: ResolvedDevicePart
  port: PortSpec
  /** 端口相对设备根的位姿。 */
  localToDevice: Pose
}

export function findPartPort(
  tree: ResolvedDeviceTree,
  partPath: readonly string[],
  portId: string,
): PartPortLookup | null {
  const node = tree.byPath.get(pathKey(partPath))
  if (node === undefined) return null
  const port = node.definition.ports.find((item) => item.id === portId)
  if (port === undefined) return null
  return {
    node,
    port,
    localToDevice: composePose(node.world, port.local),
  }
}

export function rootMountPorts(definition: DeviceDefinition): PortSpec[] {
  return definition.ports.filter(
    (port) => port.kind === 'mechanical' && port.mount !== undefined,
  )
}

export function rootMechanicalPorts(definition: DeviceDefinition): PortSpec[] {
  return definition.ports.filter((port) => port.kind === 'mechanical')
}

export function mountAnchorPortIds(): readonly string[] {
  return ['base-mount', 'mount']
}

export function isMountingPort(definition: DeviceDefinition, portId: string | undefined): boolean {
  if (portId === undefined) return false
  if (!mountAnchorPortIds().includes(portId)) return false
  const port = definition.ports.find((item) => item.id === portId)
  return port?.kind === 'mechanical' && port.mount !== undefined
}

export function parameterNumber(
  device: DeviceInstance,
  definition: DeviceDefinition,
  key: string,
): number | null {
  const override = device.parameters[key]
  if (typeof override === 'number' && Number.isFinite(override)) return override
  const meta = definition.parameters[key]
  if (meta !== undefined && typeof meta.value === 'number' && Number.isFinite(meta.value)) {
    return meta.value
  }
  return null
}

export function parameterString(
  device: DeviceInstance,
  definition: DeviceDefinition,
  key: string,
): string | null {
  const override = device.parameters[key]
  if (typeof override === 'string') return override
  const meta = definition.parameters[key]
  if (meta !== undefined && typeof meta.value === 'string') return meta.value
  return null
}

export function parameterBoolean(
  device: DeviceInstance,
  definition: DeviceDefinition,
  key: string,
): boolean | null {
  const override = device.parameters[key]
  if (typeof override === 'boolean') return override
  const meta = definition.parameters[key]
  if (meta !== undefined && typeof meta.value === 'boolean') return meta.value
  return null
}

export interface DeviceRecord {
  device: DeviceInstance
  definition: DeviceDefinition
  role: IndustrialRole
  family: string | null
}

export function collectDeviceRecords(
  design: { devices: readonly DeviceInstance[]; depth: Depth },
  catalog: DefinitionCatalog,
): Map<string, DeviceRecord> {
  const records = new Map<string, DeviceRecord>()
  for (const device of design.devices) {
    const definition = catalog.get(device.definition)
    if (definition === undefined) continue
    const family = behaviorFamily(definition, design.depth)
    records.set(device.id, {
      device,
      definition,
      family,
      role: roleOfFamily(family),
    })
  }
  return records
}
