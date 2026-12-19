import type {
  Connection,
  DeviceDefinition,
  DeviceInstance,
  EditCommand,
  ExperimentDesign,
  Id,
  JointSpec,
  PortSpec,
  Pose,
} from '@edu/contracts'
import type { AssemblyPreview } from '@edu/workbench'
import {
  mountAnchorPortIds,
  parameterNumber,
  roleOfDefinition,
  type DefinitionCatalog,
  type IndustrialRole,
} from '../shared/devices'
import {
  axisFrameRotation,
  clonePose,
  composePose,
  degToRad,
  invertPose,
  radToDeg,
  type AxisName,
} from '../shared/geometry'

type MechanicalPort = Extract<PortSpec, { kind: 'mechanical' }>
type MountedMechanicalPort = MechanicalPort & { mount: NonNullable<MechanicalPort['mount']> }
type JointConnection = Extract<Connection, { kind: 'joint' }>

export interface MountPortOption {
  deviceId: Id
  deviceLabel: string
  definition: DeviceDefinition
  portId: string
  port: MountedMechanicalPort
  role: IndustrialRole
  worldPose: Pose
  mountLocal: Pose
}

export interface ChildPortOption {
  portId: string
  port: MountedMechanicalPort
  jointKind: JointSpec['kind']
  shape: 'point' | 'plane'
}

export interface MountCandidate {
  mode: 'add' | 'align'
  childDeviceId: Id
  childDefinition: DeviceDefinition
  hostDeviceId: Id
  hostPortId: string
  childPortId: string
  pose: Pose
  connection: JointConnection
  commands: EditCommand[]
  preview: AssemblyPreview
  descendantMoves: Array<{ deviceId: Id; pose: Pose }>
  offsetM: [number, number]
  replacedConnectionId: Id | null
}

export interface AssemblyPlanResult {
  candidate: MountCandidate | null
  error: string | null
}

function isMountedPort(port: PortSpec): port is MountedMechanicalPort {
  return port.kind === 'mechanical' && port.mount !== undefined
}

function jointKindCompatible(host: MountedMechanicalPort, child: MountedMechanicalPort): boolean {
  const hostMount = host.mount
  const childMount = child.mount
  if (hostMount.shape !== childMount.shape) return false
  return hostMount.joint.kind === childMount.joint.kind
}

export function listMountOptions(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
): MountPortOption[] {
  const result: MountPortOption[] = []
  for (const device of design.devices) {
    const definition = catalog.get(device.definition)
    if (definition === undefined) continue
    const role = roleOfDefinition(definition, design.depth)
    for (const port of definition.ports) {
      if (!isMountedPort(port)) continue
      result.push({
        deviceId: device.id,
        deviceLabel: `${device.id} · ${definition.ref.assetId}`,
        definition,
        portId: port.id,
        port,
        role,
        worldPose: composePose(device.transform, port.local),
        mountLocal: clonePose(port.local),
      })
    }
  }
  return result
}

export function listMountOptionsForHost(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
): MountPortOption[] {
  return listMountOptions(design, catalog).filter(
    (option) =>
      option.role === 'table' || option.portId === 'sensor-mount',
  )
}

export function listCompatibleChildPorts(
  definition: DeviceDefinition,
  hostPort: MountedMechanicalPort,
): ChildPortOption[] {
  const result: ChildPortOption[] = []
  for (const port of definition.ports) {
    if (!isMountedPort(port)) continue
    if (!jointKindCompatible(hostPort, port)) continue
    result.push({
      portId: port.id,
      port,
      jointKind: port.mount.joint.kind,
      shape: port.mount.shape,
    })
  }
  return result
}

export function preferredChildPort(
  definition: DeviceDefinition,
  hostPort: MountedMechanicalPort,
): ChildPortOption | null {
  const options = listCompatibleChildPorts(definition, hostPort)
  if (options.length === 0) return null
  return (
    options.find((option) => option.portId === 'base-mount') ??
    options.find((option) => option.portId === 'mount') ??
    options[0] ??
    null
  )
}

export interface CatalogEntry {
  definition: DeviceDefinition
  role: IndustrialRole
  childPort: ChildPortOption
  suggested: boolean
}

export function listCatalogForHost(
  hostPortId: string,
  hostPort: MountedMechanicalPort,
  definition: DeviceDefinition,
  depth: ExperimentDesign['depth'],
): CatalogEntry | null {
  const role = roleOfDefinition(definition, depth)
  if (
    role !== 'conveyor' &&
    role !== 'robot-arm' &&
    role !== 'sorting-bin' &&
    role !== 'workpiece' &&
    role !== 'color-sensor'
  ) {
    return null
  }
  const childPort = preferredChildPort(definition, hostPort)
  if (childPort === null) return null
  const suggested =
    (hostPortId === 'sensor-mount' && role === 'color-sensor') ||
    (hostPortId.includes('conveyor') && role === 'conveyor') ||
    (hostPortId.includes('arm') && role === 'robot-arm') ||
    (hostPortId.includes('bin') && role === 'sorting-bin')
  return { definition, role, childPort, suggested }
}

function definitionDefaultColor(
  definition: DeviceDefinition,
  key: string,
): string | null {
  const meta = definition.parameters[key]
  if (meta === undefined) return null
  return typeof meta.value === 'string' && meta.value.length > 0 ? meta.value : null
}

function mountingBaseId(definition: DeviceDefinition, role: IndustrialRole): string {
  switch (role) {
    case 'table':
      return 'table'
    case 'conveyor':
      return 'conveyor'
    case 'color-sensor':
      return 'sensor'
    case 'robot-arm':
      return 'arm'
    case 'sorting-bin':
      return `bin-${definitionDefaultColor(definition, 'acceptedColor') ?? 'sort'}`
    case 'workpiece':
      return `workpiece-${definitionDefaultColor(definition, 'opticalColor') ?? 'item'}`
    default:
      return definition.ref.assetId.replace(/[^a-zA-Z0-9_-]/g, '-')
  }
}

function uniqueId(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base
  let index = 2
  while (taken.has(`${base}-${index}`)) index += 1
  return `${base}-${index}`
}

export function uniqueDeviceId(
  design: ExperimentDesign,
  definition: DeviceDefinition,
  depth: ExperimentDesign['depth'],
): Id {
  return uniqueId(
    mountingBaseId(definition, roleOfDefinition(definition, depth)),
    new Set(design.devices.map((device) => device.id)),
  )
}

export function uniqueConnectionId(
  design: ExperimentDesign,
  base: string,
  ignoredIds: readonly Id[] = [],
): Id {
  const taken = new Set(design.connections.map((connection) => connection.id))
  for (const id of ignoredIds) taken.delete(id)
  return uniqueId(base, taken)
}

export interface ParentLink {
  connection: JointConnection
  parentDeviceId: Id
}

function isMountedRootPort(definition: DeviceDefinition, portId: string | undefined): boolean {
  if (portId === undefined) return false
  const port = definition.ports.find((item) => item.id === portId)
  return port !== undefined && isMountedPort(port)
}

export function findParentConnection(
  design: ExperimentDesign,
  deviceId: Id,
  catalog: DefinitionCatalog,
): ParentLink | null {
  const device = design.devices.find((item) => item.id === deviceId)
  if (device === undefined) return null
  const definition = catalog.get(device.definition)
  if (definition === undefined) return null
  for (const connection of design.connections) {
    if (connection.kind !== 'joint') continue
    const aIsChild =
      connection.a.deviceId === deviceId &&
      connection.b.deviceId !== deviceId &&
      mountAnchorPortIds().includes(connection.a.portId ?? '') &&
      isMountedRootPort(definition, connection.a.portId)
    if (aIsChild) {
      return { connection, parentDeviceId: connection.b.deviceId }
    }
    const bIsChild =
      connection.b.deviceId === deviceId &&
      connection.a.deviceId !== deviceId &&
      mountAnchorPortIds().includes(connection.b.portId ?? '') &&
      isMountedRootPort(definition, connection.b.portId)
    if (bIsChild) {
      return { connection, parentDeviceId: connection.a.deviceId }
    }
  }
  return null
}

function directParentMap(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
): Map<Id, ParentLink> {
  const map = new Map<Id, ParentLink>()
  for (const device of design.devices) {
    const link = findParentConnection(design, device.id, catalog)
    if (link !== null) map.set(device.id, link)
  }
  return map
}

function collectSubtreeIds(
  deviceId: Id,
  parentMap: ReadonlyMap<Id, ParentLink>,
): Set<Id> {
  const children = new Map<Id, Id[]>()
  for (const [childId, link] of parentMap) {
    const list = children.get(link.parentDeviceId) ?? []
    list.push(childId)
    children.set(link.parentDeviceId, list)
  }
  const result = new Set<Id>()
  const queue: Id[] = [deviceId]
  while (queue.length > 0) {
    const current = queue.shift() as Id
    for (const child of children.get(current) ?? []) {
      if (result.has(child) || child === deviceId) continue
      result.add(child)
      queue.push(child)
    }
  }
  return result
}

function validateOffset(
  host: MountedMechanicalPort,
  child: MountedMechanicalPort,
  offsetM: [number, number],
): { offset: [number, number]; error: string | null } {
  if (!Number.isFinite(offsetM[0]) || !Number.isFinite(offsetM[1])) {
    return { offset: [0, 0], error: '安装面偏移必须是有限数值' }
  }
  const hostMount = host.mount
  const childMount = child.mount
  if (hostMount.shape !== 'plane' || childMount.shape !== 'plane') {
    if (Math.abs(offsetM[0]) > 1e-9 || Math.abs(offsetM[1]) > 1e-9) {
      return {
        offset: [0, 0],
        error: '当前安装端口不是平面安装面，不能设置面内偏移',
      }
    }
    return { offset: [0, 0], error: null }
  }
  const maxX = Math.max(0, (hostMount.width - childMount.width) / 2)
  const maxY = Math.max(0, (hostMount.height - childMount.height) / 2)
  if (childMount.width > hostMount.width + 1e-9 || childMount.height > hostMount.height + 1e-9) {
    return {
      offset: [0, 0],
      error: `子设备安装面 ${(childMount.width * 1000).toFixed(1)} × ${(childMount.height * 1000).toFixed(1)} mm 大于宿主安装面 ${(hostMount.width * 1000).toFixed(1)} × ${(hostMount.height * 1000).toFixed(1)} mm`,
    }
  }
  if (Math.abs(offsetM[0]) > maxX + 1e-9 || Math.abs(offsetM[1]) > maxY + 1e-9) {
    return {
      offset: [0, 0],
      error: `安装面偏移超出允许范围 X ±${(maxX * 1000).toFixed(1)} mm、Y ±${(maxY * 1000).toFixed(1)} mm`,
    }
  }
  return { offset: offsetM, error: null }
}

function offsetAnchor(port: MountedMechanicalPort, offset: [number, number]): Pose {
  const local = clonePose(port.local)
  if (offset[0] === 0 && offset[1] === 0) return local
  return composePose(local, {
    position: [offset[0], offset[1], 0],
    rotation: [0, 0, 0, 1],
  })
}

function jointFromMount(hostPort: MountedMechanicalPort): JointSpec {
  return structuredClone(hostPort.mount.joint)
}

function buildConnection(
  id: Id,
  hostDeviceId: Id,
  hostPortId: string,
  hostAnchorLocal: Pose,
  childDeviceId: Id,
  childPortId: string,
  childAnchorLocal: Pose,
  joint: JointSpec,
): JointConnection {
  return {
    id,
    kind: 'joint',
    parameters: {},
    a: {
      deviceId: hostDeviceId,
      partPath: [],
      portId: hostPortId,
      local: hostAnchorLocal,
    },
    b: {
      deviceId: childDeviceId,
      partPath: [],
      portId: childPortId,
      local: childAnchorLocal,
    },
    joint,
  }
}

function findHostPort(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
  hostDeviceId: Id,
  hostPortId: string,
): { definition: DeviceDefinition; port: MountedMechanicalPort; device: DeviceInstance } | null {
  const device = design.devices.find((item) => item.id === hostDeviceId)
  if (device === undefined) return null
  const definition = catalog.get(device.definition)
  if (definition === undefined) return null
  const port = definition.ports.find((item) => item.id === hostPortId)
  if (port === undefined || !isMountedPort(port)) return null
  return { definition, port, device }
}

export interface AlignExistingInput {
  childDeviceId: Id
  hostDeviceId: Id
  hostPortId: string
  offsetM: [number, number]
}

export function planAlignExisting(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
  input: AlignExistingInput,
): AssemblyPlanResult {
  const childDevice = design.devices.find((item) => item.id === input.childDeviceId)
  if (childDevice === undefined) {
    return { candidate: null, error: `设备 ${input.childDeviceId} 不存在` }
  }
  const childDefinition = catalog.get(childDevice.definition)
  if (childDefinition === undefined) {
    return {
      candidate: null,
      error: `设备 ${input.childDeviceId} 缺少定义 ${childDevice.definition.assetId}@${childDevice.definition.version}`,
    }
  }
  const host = findHostPort(design, catalog, input.hostDeviceId, input.hostPortId)
  if (host === null) {
    return {
      candidate: null,
      error: `安装位 ${input.hostDeviceId}:${input.hostPortId} 不存在或不是机械安装面`,
    }
  }
  if (input.hostDeviceId === input.childDeviceId) {
    return { candidate: null, error: '不能将设备安装到自身' }
  }
  const parentMap = directParentMap(design, catalog)
  const subtree = collectSubtreeIds(input.childDeviceId, parentMap)
  if (subtree.has(input.hostDeviceId)) {
    return {
      candidate: null,
      error: `不能将设备 ${input.childDeviceId} 安装到其下级设备 ${input.hostDeviceId}`,
    }
  }
  const parentLink = parentMap.get(input.childDeviceId) ?? null
  let childPortId: string | null = null
  if (parentLink !== null && parentLink.parentDeviceId === input.hostDeviceId) {
    const anchorOnChild =
      parentLink.connection.a.deviceId === input.childDeviceId
        ? parentLink.connection.a
        : parentLink.connection.b
    const candidate = anchorOnChild.portId
    if (candidate !== undefined) {
      const port = childDefinition.ports.find((item) => item.id === candidate)
      if (port !== undefined && isMountedPort(port) && jointKindCompatible(host.port, port)) {
        childPortId = candidate
      }
    }
  }
  if (childPortId === null) {
    const preferred = preferredChildPort(childDefinition, host.port)
    if (preferred === null) {
      return {
        candidate: null,
        error: `设备 ${input.childDeviceId} 没有与 ${input.hostDeviceId}:${input.hostPortId} 兼容的安装端口`,
      }
    }
    childPortId = preferred.portId
  }
  const childPortSpec = childDefinition.ports.find((item) => item.id === childPortId)
  if (childPortSpec === undefined || !isMountedPort(childPortSpec)) {
    return {
      candidate: null,
      error: `设备 ${input.childDeviceId} 缺少安装端口 ${childPortId}`,
    }
  }
  const offsetResult = validateOffset(host.port, childPortSpec, input.offsetM)
  if (offsetResult.error !== null) {
    return { candidate: null, error: offsetResult.error }
  }
  const hostAnchorLocal = offsetAnchor(host.port, offsetResult.offset)
  const childAnchorLocal = clonePose(childPortSpec.local)
  const newPose = composePose(
    composePose(host.device.transform, hostAnchorLocal),
    invertPose(childAnchorLocal),
  )

  const sameHost = parentLink !== null && parentLink.parentDeviceId === input.hostDeviceId
  const connectionId = sameHost
    ? parentLink.connection.id
    : uniqueConnectionId(design, `joint-${input.hostDeviceId}-${input.childDeviceId}`, [
        ...(parentLink === null ? [] : [parentLink.connection.id]),
      ])
  const joint = sameHost ? structuredClone(parentLink.connection.joint) : jointFromMount(host.port)
  const connection = buildConnection(
    connectionId,
    input.hostDeviceId,
    input.hostPortId,
    hostAnchorLocal,
    input.childDeviceId,
    childPortId,
    childAnchorLocal,
    joint,
  )

  const delta = composePose(newPose, invertPose(childDevice.transform))
  const movedChildren: Array<{ deviceId: Id; pose: Pose }> = []
  for (const descendantId of subtree) {
    const descendant = design.devices.find((item) => item.id === descendantId)
    if (descendant === undefined) continue
    movedChildren.push({
      deviceId: descendantId,
      pose: composePose(delta, descendant.transform),
    })
  }
  const moves: Array<{ deviceId: Id; pose: Pose }> = [
    { deviceId: input.childDeviceId, pose: newPose },
    ...movedChildren,
  ]
  const commands: EditCommand[] = moves.map((move) => ({
    kind: 'device.move',
    deviceId: move.deviceId,
    pose: move.pose,
  }))
  if (parentLink !== null) {
    commands.push({ kind: 'disconnect', connectionId: parentLink.connection.id })
  }
  commands.push({ kind: 'connect', connection })

  return {
    candidate: {
      mode: 'align',
      childDeviceId: input.childDeviceId,
      childDefinition,
      hostDeviceId: input.hostDeviceId,
      hostPortId: input.hostPortId,
      childPortId,
      pose: newPose,
      connection,
      commands,
      preview: {
        deviceId: input.childDeviceId,
        pose: newPose,
        connection,
      },
      descendantMoves: movedChildren,
      offsetM: offsetResult.offset,
      replacedConnectionId: parentLink === null ? null : parentLink.connection.id,
    },
    error: null,
  }
}

export interface MountNewInput {
  definitionKey: string
  childPortId: string
  hostDeviceId: Id
  hostPortId: string
  offsetM: [number, number]
}

export function definitionKey(definition: DeviceDefinition): string {
  return `${definition.ref.assetId}\u0000${definition.ref.version}`
}

export function planMountNew(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
  input: MountNewInput,
): AssemblyPlanResult {
  const definition = catalog
    .list()
    .find((item) => definitionKey(item) === input.definitionKey)
  if (definition === undefined) {
    return { candidate: null, error: '所选设备定义不存在' }
  }
  const host = findHostPort(design, catalog, input.hostDeviceId, input.hostPortId)
  if (host === null) {
    return {
      candidate: null,
      error: `安装位 ${input.hostDeviceId}:${input.hostPortId} 不存在或不是机械安装面`,
    }
  }
  const childPort = definition.ports.find((item) => item.id === input.childPortId)
  if (childPort === undefined || !isMountedPort(childPort)) {
    return {
      candidate: null,
      error: `设备定义 ${definition.ref.assetId} 缺少安装端口 ${input.childPortId}`,
    }
  }
  if (!jointKindCompatible(host.port, childPort)) {
    return {
      candidate: null,
      error: `安装端口 ${input.childPortId} 与 ${input.hostDeviceId}:${input.hostPortId} 的安装面或关节类型不兼容`,
    }
  }
  const offsetResult = validateOffset(host.port, childPort, input.offsetM)
  if (offsetResult.error !== null) {
    return { candidate: null, error: offsetResult.error }
  }
  const deviceId = uniqueDeviceId(design, definition, design.depth)
  const hostAnchorLocal = offsetAnchor(host.port, offsetResult.offset)
  const childAnchorLocal = clonePose(childPort.local)
  const newPose = composePose(
    composePose(host.device.transform, hostAnchorLocal),
    invertPose(childAnchorLocal),
  )
  const connectionId = uniqueConnectionId(design, `joint-${input.hostDeviceId}-${deviceId}`)
  const connection = buildConnection(
    connectionId,
    input.hostDeviceId,
    input.hostPortId,
    hostAnchorLocal,
    deviceId,
    input.childPortId,
    childAnchorLocal,
    jointFromMount(host.port),
  )
  const device: DeviceInstance = {
    id: deviceId,
    definition: definition.ref,
    transform: newPose,
    parameters: {},
  }
  const commands: EditCommand[] = [
    { kind: 'device.add', device },
    { kind: 'connect', connection },
  ]
  return {
    candidate: {
      mode: 'add',
      childDeviceId: deviceId,
      childDefinition: definition,
      hostDeviceId: input.hostDeviceId,
      hostPortId: input.hostPortId,
      childPortId: input.childPortId,
      pose: newPose,
      connection,
      commands,
      preview: { deviceId, pose: newPose, connection },
      descendantMoves: [],
      offsetM: offsetResult.offset,
      replacedConnectionId: null,
    },
    error: null,
  }
}

export interface PlaneOffsetRange {
  maxX: number
  maxY: number
  hostShape: 'point' | 'plane' | 'none'
  childShape: 'point' | 'plane' | 'none'
}

export function planeOffsetRange(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
  childDeviceId: Id | null,
  definitionKeyForNew: string | null,
  hostDeviceId: Id,
  hostPortId: string,
): PlaneOffsetRange {
  const host = findHostPort(design, catalog, hostDeviceId, hostPortId)
  if (host === null) {
    return { maxX: 0, maxY: 0, hostShape: 'none', childShape: 'none' }
  }
  let childPort: MountedMechanicalPort | null = null
  if (childDeviceId !== null) {
    const device = design.devices.find((item) => item.id === childDeviceId)
    const definition = device === undefined ? undefined : catalog.get(device.definition)
    const parentLink = device === undefined ? null : findParentConnection(design, device.id, catalog)
    if (definition !== undefined) {
      const anchorOnChild = parentLink && [parentLink.connection.a, parentLink.connection.b]
        .find(endpoint => endpoint.deviceId === device?.id)
      const existingPort = definition.ports.find(
        (item) => item.id === anchorOnChild?.portId && isMountedPort(item),
      )
      if (existingPort !== undefined && isMountedPort(existingPort)) {
        childPort = existingPort
      } else {
        childPort = preferredChildPort(definition, host.port)?.port ?? null
      }
    }
  } else if (definitionKeyForNew !== null) {
    const definition = catalog
      .list()
      .find((item) => definitionKey(item) === definitionKeyForNew)
    if (definition !== undefined) {
      childPort = preferredChildPort(definition, host.port)?.port ?? null
    }
  }
  const hostShape = host.port.mount.shape
  const childShape = childPort === null ? 'none' : childPort.mount.shape
  if (
    childPort === null ||
    host.port.mount.shape !== 'plane' ||
    childPort.mount.shape !== 'plane'
  ) {
    return { maxX: 0, maxY: 0, hostShape, childShape }
  }
  return {
    maxX: Math.max(0, (host.port.mount.width - childPort.mount.width) / 2),
    maxY: Math.max(0, (host.port.mount.height - childPort.mount.height) / 2),
    hostShape: 'plane',
    childShape: 'plane',
  }
}

export function readExistingPlaneOffset(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
  childDeviceId: Id,
  hostDeviceId: Id,
  hostPortId: string,
): [number, number] {
  const host = findHostPort(design, catalog, hostDeviceId, hostPortId)
  if (host === null) return [0, 0]
  const parentLink = findParentConnection(design, childDeviceId, catalog)
  if (parentLink === null || parentLink.parentDeviceId !== hostDeviceId) return [0, 0]
  const anchorOnHost =
    parentLink.connection.a.deviceId === hostDeviceId
      ? parentLink.connection.a
      : parentLink.connection.b
  if (anchorOnHost.portId !== hostPortId) return [0, 0]
  const relative = composePose(invertPose(host.port.local), anchorOnHost.local)
  return [relative.position[0], relative.position[1]]
}

// 手动关节 ---------------------------------------------------------------

export interface ManualJointInput {
  hostDeviceId: Id
  hostPortId: string
  childDeviceId: Id | null
  newDefinitionKey: string | null
  childPortId: string | null
  kind: JointSpec['kind']
  axis: AxisName
  /** 引擎单位：旋转关节为弧度，滑动关节为米。 */
  limitA: number | null
  limitB: number | null
}

export interface ManualJointCandidate {
  connection: JointConnection
  commands: EditCommand[]
  preview: AssemblyPreview
  childDeviceId: Id
  childPose: Pose
}

export interface ManualJointPlanResult {
  candidate: ManualJointCandidate | null
  error: string | null
}

function buildJointSpec(
  kind: JointSpec['kind'],
  limitA: number | null,
  limitB: number | null,
): { joint: JointSpec | null; error: string | null } {
  if (kind === 'fixed') {
    return { joint: { kind: 'fixed' }, error: null }
  }
  if (limitA === null || limitB === null || !Number.isFinite(limitA) || !Number.isFinite(limitB)) {
    return { joint: null, error: '关节行程上下限必须是有限数值' }
  }
  if (limitA > limitB) {
    return { joint: null, error: '关节行程下限不能大于上限' }
  }
  return {
    joint: { kind, limits: { min: limitA, max: limitB } },
    error: null,
  }
}

function findRootMechanicalPort(
  definition: DeviceDefinition,
  portId: string,
): MechanicalPort | null {
  const port = definition.ports.find((item) => item.id === portId)
  if (port === undefined || port.kind !== 'mechanical') return null
  return port
}

export function planManualJoint(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
  input: ManualJointInput,
): ManualJointPlanResult {
  const hostDevice = design.devices.find((item) => item.id === input.hostDeviceId)
  if (hostDevice === undefined) {
    return { candidate: null, error: `设备 ${input.hostDeviceId} 不存在` }
  }
  const hostDefinition = catalog.get(hostDevice.definition)
  if (hostDefinition === undefined) {
    return { candidate: null, error: `设备 ${input.hostDeviceId} 缺少定义` }
  }
  const hostPort = findRootMechanicalPort(hostDefinition, input.hostPortId)
  if (hostPort === null) {
    return {
      candidate: null,
      error: `设备 ${input.hostDeviceId} 没有机械端口 ${input.hostPortId}`,
    }
  }
  if (input.childPortId === null) {
    return { candidate: null, error: '未选择子设备端口' }
  }
  const jointResult = buildJointSpec(input.kind, input.limitA, input.limitB)
  if (jointResult.joint === null) {
    return { candidate: null, error: jointResult.error ?? '关节参数无效' }
  }

  let childDeviceId: Id
  let childDefinition: DeviceDefinition
  let childDevice: DeviceInstance | null = null
  let parentLink: ParentLink | null = null
  let subtree: Set<Id> = new Set()
  if (input.childDeviceId !== null) {
    const existing = design.devices.find((item) => item.id === input.childDeviceId)
    if (existing === undefined) {
      return { candidate: null, error: `设备 ${input.childDeviceId} 不存在` }
    }
    const definition = catalog.get(existing.definition)
    if (definition === undefined) {
      return { candidate: null, error: `设备 ${input.childDeviceId} 缺少定义` }
    }
    if (existing.id === input.hostDeviceId) {
      return { candidate: null, error: '不能将设备连接到自身' }
    }
    const parentMap = directParentMap(design, catalog)
    subtree = collectSubtreeIds(existing.id, parentMap)
    if (subtree.has(input.hostDeviceId)) {
      return {
        candidate: null,
        error: `不能将设备 ${existing.id} 连接到其下级设备 ${input.hostDeviceId}`,
      }
    }
    childDeviceId = existing.id
    childDefinition = definition
    childDevice = existing
    parentLink = parentMap.get(existing.id) ?? null
  } else {
    if (input.newDefinitionKey === null) {
      return { candidate: null, error: '未选择子设备定义' }
    }
    const definition = catalog
      .list()
      .find((item) => definitionKey(item) === input.newDefinitionKey)
    if (definition === undefined) {
      return { candidate: null, error: '所选设备定义不存在' }
    }
    childDefinition = definition
    childDeviceId = uniqueDeviceId(design, definition, design.depth)
  }

  const childPort = findRootMechanicalPort(childDefinition, input.childPortId)
  if (childPort === null) {
    return {
      candidate: null,
      error: `设备 ${childDefinition.ref.assetId} 没有机械端口 ${input.childPortId}`,
    }
  }

  const axisRotation = axisFrameRotation(input.axis)
  const hostAnchorLocal = composePose(hostPort.local, {
    position: [0, 0, 0],
    rotation: axisRotation,
  })
  const childAnchorLocal = composePose(childPort.local, {
    position: [0, 0, 0],
    rotation: axisRotation,
  })
  const childPose = composePose(
    composePose(hostDevice.transform, hostAnchorLocal),
    invertPose(childAnchorLocal),
  )

  let connectionId: Id
  const commands: EditCommand[] = []
  if (childDevice !== null) {
    connectionId =
      parentLink !== null && parentLink.parentDeviceId === input.hostDeviceId
        ? parentLink.connection.id
        : uniqueConnectionId(design, `joint-${input.hostDeviceId}-${childDevice.id}`, [
            ...(parentLink === null ? [] : [parentLink.connection.id]),
          ])
    const delta = composePose(childPose, invertPose(childDevice.transform))
    commands.push({ kind: 'device.move', deviceId: childDevice.id, pose: childPose })
    for (const descendantId of subtree) {
      const descendant = design.devices.find((item) => item.id === descendantId)
      if (descendant === undefined) continue
      commands.push({
        kind: 'device.move',
        deviceId: descendantId,
        pose: composePose(delta, descendant.transform),
      })
    }
    if (parentLink !== null) {
      commands.push({ kind: 'disconnect', connectionId: parentLink.connection.id })
    }
  } else {
    connectionId = uniqueConnectionId(design, `joint-${input.hostDeviceId}-${childDeviceId}`)
    const childInstance: DeviceInstance = {
      id: childDeviceId,
      definition: childDefinition.ref,
      transform: childPose,
      parameters: {},
    }
    commands.push({ kind: 'device.add', device: childInstance })
  }
  const connection = buildConnection(
    connectionId,
    input.hostDeviceId,
    input.hostPortId,
    hostAnchorLocal,
    childDeviceId,
    input.childPortId,
    childAnchorLocal,
    jointResult.joint,
  )
  commands.push({ kind: 'connect', connection })
  return {
    candidate: {
      connection,
      commands,
      preview: { deviceId: childDeviceId, pose: childPose, connection },
      childDeviceId,
      childPose,
    },
    error: null,
  }
}

export interface JointConnectionEntry {
  connection: JointConnection
  label: string
  deviceA: Id
  deviceB: Id
  portA: string | null
  portB: string | null
}

export function listJointConnections(design: ExperimentDesign): JointConnectionEntry[] {
  const result: JointConnectionEntry[] = []
  for (const connection of design.connections) {
    if (connection.kind !== 'joint') continue
    result.push({
      connection,
      label: `${connection.id} · ${connection.a.deviceId}${connection.a.portId ? `:${connection.a.portId}` : ''} ↔ ${connection.b.deviceId}${connection.b.portId ? `:${connection.b.portId}` : ''}`,
      deviceA: connection.a.deviceId,
      deviceB: connection.b.deviceId,
      portA: connection.a.portId ?? null,
      portB: connection.b.portId ?? null,
    })
  }
  return result
}

export function jointLimitsInUiUnits(joint: JointSpec): {
  kind: JointSpec['kind']
  a: number | null
  b: number | null
  unit: string
} {
  if (joint.kind === 'fixed') {
    return { kind: 'fixed', a: null, b: null, unit: '' }
  }
  if (joint.kind === 'revolute') {
    const limits = joint.limits
    if (limits === undefined) return { kind: 'revolute', a: null, b: null, unit: '°' }
    return { kind: 'revolute', a: radToDeg(limits.min), b: radToDeg(limits.max), unit: '°' }
  }
  const limits = joint.limits
  if (limits === undefined) return { kind: 'prismatic', a: null, b: null, unit: 'mm' }
  return { kind: 'prismatic', a: limits.min * 1000, b: limits.max * 1000, unit: 'mm' }
}

export function jointLimitsFromUiUnits(
  kind: JointSpec['kind'],
  a: number | null,
  b: number | null,
): { limitA: number | null; limitB: number | null } {
  if (kind === 'fixed') return { limitA: null, limitB: null }
  if (kind === 'revolute') {
    return {
      limitA: a === null ? null : degToRad(a),
      limitB: b === null ? null : degToRad(b),
    }
  }
  return {
    limitA: a === null ? null : a / 1000,
    limitB: b === null ? null : b / 1000,
  }
}

export interface JointEditInput {
  connectionId: Id
  kind: JointSpec['kind']
  axis: AxisName
  /** 引擎单位：旋转关节为弧度，滑动关节为米。 */
  limitA: number | null
  limitB: number | null
}

export interface JointEditCandidate {
  connection: JointConnection
  commands: EditCommand[]
  preview: AssemblyPreview
}

export interface JointEditPlanResult {
  candidate: JointEditCandidate | null
  error: string | null
}

export function planJointEdit(
  design: ExperimentDesign,
  input: JointEditInput,
): JointEditPlanResult {
  const existing = design.connections.find((item) => item.id === input.connectionId)
  if (existing === undefined || existing.kind !== 'joint') {
    return { candidate: null, error: `关节连接 ${input.connectionId} 不存在` }
  }
  const jointResult = buildJointSpec(input.kind, input.limitA, input.limitB)
  if (jointResult.joint === null) {
    return { candidate: null, error: jointResult.error ?? '关节参数无效' }
  }
  const axisRotation = axisFrameRotation(input.axis)
  const newAnchorA = composePose(existing.a.local, {
    position: [0, 0, 0],
    rotation: axisRotation,
  })
  const newAnchorB = composePose(existing.b.local, {
    position: [0, 0, 0],
    rotation: axisRotation,
  })
  const updated: JointConnection = {
    id: existing.id,
    kind: 'joint',
    parameters: { ...existing.parameters },
    a: { ...existing.a, local: newAnchorA },
    b: { ...existing.b, local: newAnchorB },
    joint: jointResult.joint,
  }
  const childDevice = design.devices.find((item) => item.id === existing.b.deviceId)
  if (childDevice === undefined) {
    return { candidate: null, error: `设备 ${existing.b.deviceId} 不存在` }
  }
  return {
    candidate: {
      connection: updated,
      commands: [
        { kind: 'disconnect', connectionId: existing.id },
        { kind: 'connect', connection: updated },
      ],
      preview: {
        deviceId: existing.b.deviceId,
        pose: childDevice.transform,
        connection: updated,
      },
    },
    error: null,
  }
}

export function beltFeedPose(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
  conveyorId: Id,
  materialId: Id,
  directionOverride?: 1 | -1,
): { pose: Pose | null; error: string | null } {
  const conveyor = design.devices.find((item) => item.id === conveyorId)
  if (conveyor === undefined) return { pose: null, error: `输送段 ${conveyorId} 不存在` }
  const conveyorDef = catalog.get(conveyor.definition)
  if (conveyorDef === undefined) return { pose: null, error: `输送段 ${conveyorId} 缺少定义` }
  const material = design.devices.find((item) => item.id === materialId)
  if (material === undefined) return { pose: null, error: `物料 ${materialId} 不存在` }
  const materialDef = catalog.get(material.definition)
  if (materialDef === undefined) return { pose: null, error: `物料 ${materialId} 缺少定义` }
  const length = parameterNumber(conveyor, conveyorDef, 'beltLengthM')
  const beltTop = parameterNumber(conveyor, conveyorDef, 'beltTopLocalY')
  const size = parameterNumber(material, materialDef, 'sizeM')
  const state = design.initial.deviceState[conveyorId]
  const direction: 1 | -1 =
    directionOverride ??
    (state?.direction === -1 ||
    (typeof state?.beltSpeedMps === 'number' && state.beltSpeedMps < 0)
      ? -1
      : 1)
  if (length === null || beltTop === null || size === null) {
    return { pose: null, error: '输送段或物料缺少长度/尺寸参数' }
  }
  const x = direction === 1 ? -length / 2 + size / 2 : length / 2 - size / 2
  const local: Pose = {
    position: [x, beltTop, 0],
    rotation: [0, 0, 0, 1],
  }
  const world = composePose(conveyor.transform, local)
  return {
    pose: { position: world.position, rotation: [0, 0, 0, 1] },
    error: null,
  }
}

export function readDeviceColor(device: DeviceInstance, catalog: DefinitionCatalog): string {
  const definition = catalog.get(device.definition)
  if (definition === undefined) return ''
  const params = definition.parameters
  const overrideColor = device.parameters.opticalColor ?? device.parameters.acceptedColor
  if (typeof overrideColor === 'string') return overrideColor
  const optical = params.opticalColor?.value
  if (typeof optical === 'string') return optical
  const accepted = params.acceptedColor?.value
  return typeof accepted === 'string' ? accepted : ''
}
