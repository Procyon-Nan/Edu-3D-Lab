import {
  ContractError,
  validateAssembly,
  type AssetRef,
  type Connection,
  type DeviceDefinition,
  type DeviceInstance,
  type EditCommand,
  type ExperimentDesign,
  type Id,
  type JointSpec,
  type ParametersMap,
  type PartOverride,
  type PartSpec,
  type Pose,
} from '@edu/contracts'
import {
  clonePose,
  composePose,
  invertPose,
} from './geometry'
import {
  definitionKey,
  effectiveParameters,
  findResolvedPart,
  isPrefixPath,
  isSamePartPath,
  isStrictDescendantPath,
  requireDefinition,
  resolveAssembly,
  resolveAssemblyDevice,
  type ResolvedAssemblyDevice,
  type ResolvedAssemblyPart,
} from './resolve'
import { assertJointSpec, assertPose, type JointConnection } from './snap'

export type PartChangeAction =
  | { kind: 'replace'; definition: AssetRef; local?: Pose; parameters?: ParametersMap }
  | { kind: 'remove' }
  | { kind: 'restore' }

export type PartChangeKind = PartChangeAction['kind']

export interface PartChangePreview {
  action: PartChangeKind
  deviceId: Id
  partPath: string[]
  effectiveDefinition: AssetRef | null
  effectiveLocal: Pose | null
  resultOverride: PartOverride | null
  retained: Connection[]
  broken: Connection[]
  added: Connection[]
  clearedOverrides: PartOverride[]
  commands: EditCommand[]
}

export interface PoseChangePreview {
  commands: EditCommand[]
  updatedConnections: Connection[]
  worldPose: Pose
  override: PartOverride | null
  restoreOriginal: boolean
}

export interface DeviceMovePreview {
  commands: EditCommand[]
  updatedConnections: Connection[]
  transform: Pose
}

export interface ConnectionChangePreview {
  commands: EditCommand[]
  connection: Connection
}

export interface PartPoseChangeOptions {
  parameters?: ParametersMap
  definition?: AssetRef
}

function posesAlmostEqual(a: Pose, b: Pose, tolerance = 1e-9): boolean {
  for (let index = 0; index < 3; index += 1) {
    if (Math.abs(a.position[index] - b.position[index]) > tolerance) return false
  }
  let dot = 0
  for (let index = 0; index < 4; index += 1) {
    dot += a.rotation[index] * b.rotation[index]
  }
  return Math.abs(1 - Math.abs(dot)) < 1e-12
}

function pathTuple(path: readonly string[]): [string, ...string[]] {
  const first = path[0]
  if (first === undefined) {
    throw new Error('部件路径不能为空')
  }
  return [first, ...path.slice(1)]
}

function cloneRef(ref: AssetRef): AssetRef {
  return { assetId: ref.assetId, version: ref.version }
}

function refsEqual(a: AssetRef, b: AssetRef): boolean {
  return a.assetId === b.assetId && a.version === b.version
}

function posesEqual(a: Pose, b: Pose): boolean {
  for (let index = 0; index < 3; index += 1) {
    if (a.position[index] !== b.position[index]) return false
  }
  for (let index = 0; index < 4; index += 1) {
    if (a.rotation[index] !== b.rotation[index]) return false
  }
  return true
}

function parametersEqual(
  a: ParametersMap,
  b: ParametersMap,
): boolean {
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false
    if (a[key] !== b[key]) return false
  }
  return true
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, current: unknown) => {
    if (
      current !== null &&
      typeof current === 'object' &&
      !Array.isArray(current)
    ) {
      const sorted: Record<string, unknown> = {}
      for (const key of Object.keys(current).sort()) {
        sorted[key] = (current as Record<string, unknown>)[key]
      }
      return sorted
    }
    return current
  })
}

function endpointTouchesSubtree(
  endpoint: { deviceId: Id; partPath: string[] },
  deviceId: Id,
  subtreePath: readonly string[],
): boolean {
  return endpoint.deviceId === deviceId && isPrefixPath(subtreePath, endpoint.partPath)
}

function connectionTouchesSubtree(
  connection: Connection,
  deviceId: Id,
  subtreePath: readonly string[],
): boolean {
  return (
    endpointTouchesSubtree(connection.a, deviceId, subtreePath) ||
    endpointTouchesSubtree(connection.b, deviceId, subtreePath)
  )
}

function findOriginalSpec(
  device: DeviceInstance,
  targetPath: readonly string[],
  definitions: readonly DeviceDefinition[],
): { spec: PartSpec; parentDefinition: DeviceDefinition } | null {
  const index = new Map<string, DeviceDefinition>()
  for (const definition of definitions) {
    index.set(definitionKey(definition.ref), definition)
  }
  let currentDefinition = requireDefinition(index, device.definition)
  for (let depth = 0; depth < targetPath.length; depth += 1) {
    const segment = targetPath[depth]
    if (segment === undefined) return null
    const spec = currentDefinition.parts.find((part) => part.key === segment)
    if (spec === undefined) return null
    const isFinal = depth === targetPath.length - 1
    if (isFinal) {
      return { spec, parentDefinition: currentDefinition }
    }
    const prefix = targetPath.slice(0, depth + 1)
    const override = (device.partOverrides ?? []).find((item) =>
      isSamePartPath(item.partPath, prefix),
    )
    if (override !== undefined) {
      if (override.part === null) return null
      currentDefinition = requireDefinition(index, override.part.definition)
    } else {
      currentDefinition = requireDefinition(index, spec.definition)
    }
  }
  return null
}

function matchesOriginalPart(
  device: DeviceInstance,
  targetPath: readonly string[],
  part: NonNullable<PartOverride['part']>,
  definitions: readonly DeviceDefinition[],
): boolean {
  const original = findOriginalSpec(device, targetPath, definitions)
  if (original === null) return false
  if (!refsEqual(original.spec.definition, part.definition)) return false
  if (!posesEqual(original.spec.local, part.local)) return false
  const index = new Map<string, DeviceDefinition>()
  for (const definition of definitions) {
    index.set(definitionKey(definition.ref), definition)
  }
  const definition = requireDefinition(index, part.definition)
  const defaults: ParametersMap = {}
  for (const [key, meta] of Object.entries(definition.parameters)) {
    defaults[key] = meta.value
  }
  const resolved = effectiveParameters(definition, part.parameters)
  return parametersEqual(resolved, defaults)
}

function validateCandidate(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
): void {
  validateAssembly(design, [...definitions])
}

function expandAssemblyConnection(
  deviceId: Id,
  prefix: readonly string[],
  localConnection: NonNullable<DeviceDefinition['assemblyConnections']>[number],
): Connection {
  const id = `${deviceId}:${
    prefix.length > 0
      ? `${prefix.join('.')}.${localConnection.id}`
      : localConnection.id
  }`
  if (localConnection.kind === 'wire') {
    return {
      id,
      kind: 'wire',
      parameters: { ...localConnection.parameters },
      a: {
        deviceId,
        partPath: [...prefix, ...localConnection.a.partPath],
        portId: localConnection.a.portId,
      },
      b: {
        deviceId,
        partPath: [...prefix, ...localConnection.b.partPath],
        portId: localConnection.b.portId,
      },
    }
  }
  const a = {
    deviceId,
    partPath: [...prefix, ...localConnection.a.partPath],
    local: clonePose(localConnection.a.local),
  }
  const b = {
    deviceId,
    partPath: [...prefix, ...localConnection.b.partPath],
    local: clonePose(localConnection.b.local),
  }
  const anchorA: Extract<Connection, { kind: 'joint' }>['a'] = { ...a }
  if (localConnection.a.portId !== undefined) anchorA.portId = localConnection.a.portId
  const anchorB: Extract<Connection, { kind: 'joint' }>['b'] = { ...b }
  if (localConnection.b.portId !== undefined) anchorB.portId = localConnection.b.portId
  return {
    id,
    kind: 'joint',
    parameters: { ...localConnection.parameters },
    a: anchorA,
    b: anchorB,
    joint: structuredClone(localConnection.joint),
  }
}

function collectSubtreeAssemblyConnections(
  device: ResolvedAssemblyDevice,
  subtreePath: readonly string[],
): Connection[] {
  const result: Connection[] = []
  for (const part of device.parts) {
    if (!isPrefixPath(subtreePath, part.path)) continue
    for (const localConnection of part.definition.assemblyConnections ?? []) {
      result.push(expandAssemblyConnection(device.instance.id, part.path, localConnection))
    }
  }
  return result
}

function collectRestoreAssemblyConnections(
  device: ResolvedAssemblyDevice,
  subtreePath: readonly string[],
): Connection[] {
  const result = collectSubtreeAssemblyConnections(device, subtreePath)
  const seen = new Set(result.map((connection) => connection.id))
  for (const part of device.parts) {
    for (const localConnection of part.definition.assemblyConnections ?? []) {
      const expanded = expandAssemblyConnection(
        device.instance.id,
        part.path,
        localConnection,
      )
      if (seen.has(expanded.id)) continue
      const aInside = endpointTouchesSubtree(
        expanded.a,
        device.instance.id,
        subtreePath,
      )
      const bInside = endpointTouchesSubtree(
        expanded.b,
        device.instance.id,
        subtreePath,
      )
      if (aInside === bInside) continue
      result.push(expanded)
      seen.add(expanded.id)
    }
  }
  return result
}

function pathEditabilityReason(
  device: DeviceInstance,
  targetPath: readonly string[],
  definitions: readonly DeviceDefinition[],
): string | null {
  const index = new Map(definitions.map((item) => [definitionKey(item.ref), item]))
  let currentDefinition = requireDefinition(index, device.definition)
  for (let depth = 0; depth < targetPath.length; depth += 1) {
    const segment = targetPath[depth]
    if (segment === undefined) return '部件路径不完整'
    const spec = currentDefinition.parts.find((part) => part.key === segment)
    if (spec === undefined) return `部件 ${JSON.stringify(segment)} 不存在`
    const isFinal = depth === targetPath.length - 1
    if (isFinal) {
      if (spec.access === 'sealed') return '封装部件不能拆换'
      return null
    }
    if (spec.access !== 'assembly') {
      return `父部件 ${segment} 的 access 为 ${spec.access}，仅 assembly 可进入下一层`
    }
    const prefix = targetPath.slice(0, depth + 1)
    const override = (device.partOverrides ?? []).find((item) =>
      isSamePartPath(item.partPath, prefix),
    )
    if (override !== undefined) {
      if (override.part === null) return `父部件 ${segment} 已拆空`
      currentDefinition = requireDefinition(index, override.part.definition)
    } else {
      currentDefinition = requireDefinition(index, spec.definition)
    }
  }
  return null
}

function buildNextOverrides(
  device: DeviceInstance,
  targetPath: readonly string[],
  replacement: PartOverride['part'],
  restoreOriginal: boolean,
): { overrides: PartOverride[] | undefined; cleared: PartOverride[] } {
  const existing = device.partOverrides ?? []
  const next: PartOverride[] = []
  const cleared: PartOverride[] = []
  let replaced = false
  for (const override of existing) {
    if (isSamePartPath(override.partPath, targetPath)) {
      if (!restoreOriginal) {
        next.push({
          partPath: pathTuple(targetPath),
          part: replacement,
        })
      }
      replaced = true
      continue
    }
    if (isStrictDescendantPath(override.partPath, targetPath)) {
      cleared.push(override)
      continue
    }
    next.push(override)
  }
  if (!replaced && !restoreOriginal) {
    next.push({ partPath: pathTuple(targetPath), part: replacement })
  }
  if (next.length === 0) {
    return { overrides: undefined, cleared }
  }
  return { overrides: next, cleared }
}

export function previewPartChange(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
  deviceId: Id,
  partPath: readonly string[],
  action: PartChangeAction,
): PartChangePreview {
  if (partPath.length === 0) {
    throw new Error('不能对根设备执行部件换件或拆除')
  }
  const deviceBefore = design.devices.find((item) => item.id === deviceId)
  if (deviceBefore === undefined) {
    throw new Error(`设备 "${deviceId}" 不存在`)
  }
  const resolvedBefore = resolveAssemblyDevice(deviceBefore, definitions)
  const partBefore = findResolvedPart(resolvedBefore, partPath)
  const isRemovedSlot =
    partBefore === undefined &&
    resolvedBefore.removedPaths.some((path) => isSamePartPath(path, partPath))
  if (partBefore === undefined) {
    if (!(action.kind === 'restore' && isRemovedSlot)) {
      throw new Error(`设备 "${deviceId}" 的部件路径 ${JSON.stringify(partPath)} 不存在`)
    }
    const reason = pathEditabilityReason(deviceBefore, partPath, definitions)
    if (reason !== null) {
      throw new Error(`设备 "${deviceId}" 的部件 ${partPath.join('.')} 不可恢复：${reason}`)
    }
  } else if (!partBefore.editable || partBefore.access === 'sealed') {
    throw new Error(`设备 "${deviceId}" 的部件 ${partPath.join('.')} 为封装层级，不能拆换`)
  }
  const original = findOriginalSpec(deviceBefore, partPath, definitions)

  let payload: PartOverride['part']
  if (action.kind === 'remove') {
    payload = null
  } else if (action.kind === 'restore') {
    if (original === null) {
      throw new Error(`无法定位部件 ${partPath.join('.')} 的原装定义`)
    }
    payload = {
      definition: cloneRef(original.spec.definition),
      local: clonePose(original.spec.local),
      parameters: {},
    }
  } else {
    const index = new Map(definitions.map((item) => [definitionKey(item.ref), item]))
    const replacementDefinition = index.get(definitionKey(action.definition))
    if (replacementDefinition === undefined) {
      throw new Error(
        `缺少设备定义 ${action.definition.assetId}@${action.definition.version}`,
      )
    }
    const local = clonePose(action.local ?? partBefore!.local)
    assertPose(local, '替换件局部位姿')
    const parameters: ParametersMap = { ...(action.parameters ?? {}) }
    payload = {
      definition: cloneRef(action.definition),
      local,
      parameters,
    }
  }

  const restoreOriginal =
    payload !== null &&
    matchesOriginalPart(deviceBefore, partPath, payload, definitions)
  const nextOverrides = buildNextOverrides(
    deviceBefore,
    partPath,
    payload,
    restoreOriginal,
  )

  const candidateDesign = structuredClone(design)
  const candidateDevice = candidateDesign.devices.find((item) => item.id === deviceId)
  if (candidateDevice === undefined) {
    throw new Error(`设备 "${deviceId}" 不存在`)
  }
  if (nextOverrides.overrides === undefined) {
    delete candidateDevice.partOverrides
  } else {
    candidateDevice.partOverrides = nextOverrides.overrides
  }

  try {
    validateCandidate({ ...candidateDesign, connections: [] }, definitions)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`换件后设计无效：${detail}`)
  }

  const retained: Connection[] = []
  const broken: Connection[] = []
  const nonTouching: Connection[] = []
  for (const connection of design.connections) {
    if (!connectionTouchesSubtree(connection, deviceId, partPath)) {
      nonTouching.push(connection)
      continue
    }
    if (payload === null) {
      broken.push(connection)
      continue
    }
    const probe: ExperimentDesign = {
      ...candidateDesign,
      connections: [connection],
    }
    try {
      validateCandidate(probe, definitions)
      retained.push(connection)
    } catch (error) {
      if (error instanceof ContractError) {
        broken.push(connection)
      } else {
        throw error
      }
    }
  }

  const added: Connection[] = []
  const explicitConnects: Connection[] = []
  const pool: Connection[] = [...nonTouching, ...retained]
  if (payload !== null) {
    const candidateResolved = resolveAssemblyDevice(candidateDevice, definitions)
    const engineAddedIds = new Set(
      collectSubtreeAssemblyConnections(candidateResolved, partPath).map(
        (connection) => connection.id,
      ),
    )
    const moduleConnections =
      action.kind === 'restore' && isRemovedSlot
        ? collectRestoreAssemblyConnections(candidateResolved, partPath)
        : collectSubtreeAssemblyConnections(candidateResolved, partPath)
    for (const moduleConnection of moduleConnections) {
      const existingIndex = pool.findIndex((item) => item.id === moduleConnection.id)
      if (existingIndex === -1) {
        pool.push(moduleConnection)
        added.push(moduleConnection)
        if (!engineAddedIds.has(moduleConnection.id)) {
          explicitConnects.push(moduleConnection)
        }
        continue
      }
      const current = pool[existingIndex]
      if (current !== undefined && stableJson(current) !== stableJson(moduleConnection)) {
        pool[existingIndex] = moduleConnection
        added.push(moduleConnection)
        if (!engineAddedIds.has(moduleConnection.id)) {
          explicitConnects.push(moduleConnection)
        }
      }
    }
  }

  try {
    validateCandidate({ ...candidateDesign, connections: pool }, definitions)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`换件后连接无效：${detail}`)
  }

  const commands: EditCommand[] = []
  const existingAtPath = (deviceBefore.partOverrides ?? []).some((item) =>
    isSamePartPath(item.partPath, partPath),
  )
  if (action.kind !== 'restore' || existingAtPath || nextOverrides.cleared.length > 0) {
    commands.push({
      kind: 'part.set',
      deviceId,
      change: {
        partPath: pathTuple(partPath),
        part: structuredClone(payload),
      },
    })
  }
  for (const connection of explicitConnects) {
    commands.push({ kind: 'connect', connection: structuredClone(connection) })
  }

  let resultOverride: PartOverride | null
  if (payload === null) {
    resultOverride = { partPath: pathTuple(partPath), part: null }
  } else if (restoreOriginal) {
    resultOverride = null
  } else {
    resultOverride = { partPath: pathTuple(partPath), part: structuredClone(payload) }
  }

  return {
    action: action.kind,
    deviceId,
    partPath: [...partPath],
    effectiveDefinition: payload === null ? null : cloneRef(payload.definition),
    effectiveLocal: payload === null ? null : clonePose(payload.local),
    resultOverride,
    retained,
    broken,
    added,
    clearedOverrides: nextOverrides.cleared,
    commands,
  }
}

function buildIndexedDesign(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
): Map<string, ResolvedAssemblyDevice> {
  const resolved = resolveAssembly(design, definitions)
  return new Map(resolved.map((device) => [device.instance.id, device]))
}

export function previewPartPoseChange(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
  deviceId: Id,
  partPath: readonly string[],
  localPose: Pose,
  options?: PartPoseChangeOptions,
): PoseChangePreview {
  if (partPath.length === 0) {
    throw new Error('根设备位姿应通过设备移动命令调整')
  }
  assertPose(localPose, '部件局部位姿')
  const deviceBefore = design.devices.find((item) => item.id === deviceId)
  if (deviceBefore === undefined) {
    throw new Error(`设备 "${deviceId}" 不存在`)
  }
  const deviceResolved = resolveAssemblyDevice(deviceBefore, definitions)
  const part = findResolvedPart(deviceResolved, partPath)
  if (part === undefined) {
    throw new Error(`设备 "${deviceId}" 的部件路径 ${JSON.stringify(partPath)} 不存在`)
  }
  if (!part.editable || part.access === 'sealed') {
    throw new Error(`设备 "${deviceId}" 的部件 ${partPath.join('.')} 不可调整位姿`)
  }
  if (part.parentPath === null) {
    throw new Error('根设备位姿应通过设备移动命令调整')
  }
  const parentPart = findResolvedPart(deviceResolved, part.parentPath)
  if (parentPart === undefined) {
    throw new Error(`未找到部件 ${partPath.join('.')} 的父部件`)
  }
  const newWorld = composePose(parentPart.world, localPose)
  const delta = composePose(newWorld, invertPose(part.world))

  const parameters: ParametersMap = {
    ...(options?.parameters ??
      (part.override?.part !== null && part.override?.part !== undefined
        ? part.override.part.parameters
        : {})),
  }
  const payload: NonNullable<PartOverride['part']> = {
    definition: cloneRef(options?.definition ?? part.definition.ref),
    local: clonePose(localPose),
    parameters,
  }
  const restoreOriginal = matchesOriginalPart(deviceBefore, partPath, payload, definitions)
  const nextOverrides = buildNextOverrides(
    deviceBefore,
    partPath,
    payload,
    restoreOriginal,
  )

  const allDevices = buildIndexedDesign(design, definitions)
  const updatedById = new Map<Id, Connection>()
  for (const connection of design.connections) {
    if (connection.kind !== 'joint') continue
    const aIn = endpointTouchesSubtree(connection.a, deviceId, partPath)
    const bIn = endpointTouchesSubtree(connection.b, deviceId, partPath)
    if (aIn === bIn) continue
    const inside = aIn ? connection.a : connection.b
    const outside = aIn ? connection.b : connection.a
    const insidePart = findResolvedPart(deviceResolved, inside.partPath)
    if (insidePart === undefined) {
      throw new Error(`连接 ${connection.id} 引用的部件不存在`)
    }
    const oldInsideWorld = composePose(insidePart.world, inside.local)
    const newInsideWorld = composePose(delta, oldInsideWorld)
    const outsideDevice = allDevices.get(outside.deviceId)
    if (outsideDevice === undefined) {
      throw new Error(`连接 ${connection.id} 引用的设备 "${outside.deviceId}" 不存在`)
    }
    const outsidePart = findResolvedPart(outsideDevice, outside.partPath)
    if (outsidePart === undefined) {
      throw new Error(`连接 ${connection.id} 引用的外侧部件不存在`)
    }
    const newOutsideLocal = composePose(invertPose(outsidePart.world), newInsideWorld)
    if (posesAlmostEqual(outside.local, newOutsideLocal)) continue
    const updated = structuredClone(connection) as JointConnection
    if (aIn) {
      updated.b.local = newOutsideLocal
    } else {
      updated.a.local = newOutsideLocal
    }
    updatedById.set(connection.id, updated)
  }

  const candidateDesign = structuredClone(design)
  const candidateDevice = candidateDesign.devices.find((item) => item.id === deviceId)
  if (candidateDevice === undefined) {
    throw new Error(`设备 "${deviceId}" 不存在`)
  }
  if (nextOverrides.overrides === undefined) {
    delete candidateDevice.partOverrides
  } else {
    candidateDevice.partOverrides = nextOverrides.overrides
  }
  candidateDesign.connections = design.connections.map(
    (connection) => updatedById.get(connection.id) ?? connection,
  )
  try {
    validateCandidate(candidateDesign, definitions)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`位姿调整后设计无效：${detail}`)
  }

  const updatedConnections = [...updatedById.values()]
  const commands: EditCommand[] = [
    {
      kind: 'part.set',
      deviceId,
      change: {
        partPath: pathTuple(partPath),
        part: structuredClone(payload),
      },
    },
  ]
  for (const connection of updatedConnections) {
    commands.push({ kind: 'disconnect', connectionId: connection.id })
    commands.push({ kind: 'connect', connection: structuredClone(connection) })
  }

  return {
    commands,
    updatedConnections,
    worldPose: newWorld,
    override: restoreOriginal
      ? null
      : { partPath: pathTuple(partPath), part: structuredClone(payload) },
    restoreOriginal,
  }
}

export function previewDeviceMove(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
  deviceId: Id,
  transform: Pose,
): DeviceMovePreview {
  assertPose(transform, '设备位姿')
  const allDevices = buildIndexedDesign(design, definitions)
  const targetDevice = allDevices.get(deviceId)
  if (targetDevice === undefined) {
    throw new Error(`设备 "${deviceId}" 不存在`)
  }
  const delta = composePose(transform, invertPose(targetDevice.instance.transform))
  const updatedById = new Map<Id, Connection>()
  for (const connection of design.connections) {
    if (connection.kind !== 'joint') continue
    const aTarget = connection.a.deviceId === deviceId
    const bTarget = connection.b.deviceId === deviceId
    if (aTarget === bTarget) continue
    const inside = aTarget ? connection.a : connection.b
    const outside = aTarget ? connection.b : connection.a
    const insidePart = findResolvedPart(targetDevice, inside.partPath)
    if (insidePart === undefined) {
      throw new Error(`连接 ${connection.id} 引用的部件不存在`)
    }
    const oldInsideWorld = composePose(insidePart.world, inside.local)
    const newInsideWorld = composePose(delta, oldInsideWorld)
    const outsideDevice = allDevices.get(outside.deviceId)
    if (outsideDevice === undefined) {
      throw new Error(`连接 ${connection.id} 引用的设备 "${outside.deviceId}" 不存在`)
    }
    const outsidePart = findResolvedPart(outsideDevice, outside.partPath)
    if (outsidePart === undefined) {
      throw new Error(`连接 ${connection.id} 引用的外侧部件不存在`)
    }
    const newOutsideLocal = composePose(invertPose(outsidePart.world), newInsideWorld)
    const updated = structuredClone(connection) as JointConnection
    if (aTarget) {
      updated.b.local = newOutsideLocal
    } else {
      updated.a.local = newOutsideLocal
    }
    updatedById.set(connection.id, updated)
  }

  const candidateDesign = structuredClone(design)
  const candidateDevice = candidateDesign.devices.find((item) => item.id === deviceId)
  if (candidateDevice === undefined) {
    throw new Error(`设备 "${deviceId}" 不存在`)
  }
  candidateDevice.transform = clonePose(transform)
  candidateDesign.connections = design.connections.map(
    (connection) => updatedById.get(connection.id) ?? connection,
  )
  try {
    validateCandidate(candidateDesign, definitions)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`设备位姿调整后设计无效：${detail}`)
  }

  const updatedConnections = [...updatedById.values()]
  const commands: EditCommand[] = [
    { kind: 'device.move', deviceId, pose: clonePose(transform) },
  ]
  for (const connection of updatedConnections) {
    commands.push({ kind: 'disconnect', connectionId: connection.id })
    commands.push({ kind: 'connect', connection: structuredClone(connection) })
  }
  return { commands, updatedConnections, transform: clonePose(transform) }
}

export function buildConnectionReplacementCommands(
  connections: readonly Connection[],
): EditCommand[] {
  const commands: EditCommand[] = []
  for (const connection of connections) {
    commands.push({ kind: 'disconnect', connectionId: connection.id })
    commands.push({ kind: 'connect', connection: structuredClone(connection) })
  }
  return commands
}

export function previewConnectionChange(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
  connection: Connection,
): ConnectionChangePreview {
  const index = design.connections.findIndex((item) => item.id === connection.id)
  if (index === -1) {
    throw new Error(`连接 "${connection.id}" 不存在`)
  }
  if (connection.kind === 'joint') {
    assertJointSpec(connection.joint)
  }
  const candidateDesign = structuredClone(design)
  candidateDesign.connections = design.connections.map((item, itemIndex) =>
    itemIndex === index ? structuredClone(connection) : item,
  )
  try {
    validateCandidate(candidateDesign, definitions)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`连接修改后设计无效：${detail}`)
  }
  return {
    commands: buildConnectionReplacementCommands([connection]),
    connection: structuredClone(connection),
  }
}

export function uniqueDeviceId(design: ExperimentDesign, base: string): Id {
  const cleaned = base
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const stem = cleaned.length > 0 ? cleaned : 'part'
  const existing = new Set(design.devices.map((device) => device.id))
  if (!existing.has(stem)) return stem
  let suffix = 2
  while (existing.has(`${stem}-${suffix}`)) {
    suffix += 1
  }
  return `${stem}-${suffix}`
}

export function uniqueConnectionId(
  design: ExperimentDesign,
  base: string,
  reserved?: ReadonlySet<Id>,
): Id {
  const cleaned = base
    .trim()
    .replace(/[^A-Za-z0-9_.:-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const stem = cleaned.length > 0 ? cleaned : 'connection'
  const existing = new Set(design.connections.map((connection) => connection.id))
  const taken = (id: Id): boolean => existing.has(id) || reserved?.has(id) === true
  if (!taken(stem)) return stem
  let suffix = 2
  while (taken(`${stem}-${suffix}`)) {
    suffix += 1
  }
  return `${stem}-${suffix}`
}

export function jointKindLabel(joint: JointSpec): string {
  switch (joint.kind) {
    case 'fixed':
      return '固定'
    case 'revolute':
      return '旋转'
    case 'prismatic':
      return '滑动'
  }
}

export function partAccessRequired(
  part: ResolvedAssemblyPart,
): string | null {
  if (part.editable) return null
  if (part.access === 'sealed') return '封装部件随外层管理'
  if (part.encapsulated) return '位于封装层级内，按外层部件管理'
  return '当前层级不可编辑'
}
