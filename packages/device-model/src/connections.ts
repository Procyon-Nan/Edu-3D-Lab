import type {
  Connection,
  Endpoint,
  Id,
  JointAnchor,
  JointSpec,
  Pose,
  PortSpec,
  Target,
  Vec3,
} from '@edu/contracts'
import { DeviceModelError, locationLabel } from './errors'
import { clonePose, composePose, inverseTransformPoint } from './pose'
import {
  findResolvedDevice,
  getResolvedPart,
  resolvePort,
  type ResolvedDevice,
  type ResolvedPort,
} from './resolve'

export type WireConnection = Extract<Connection, { kind: 'wire' }>
export type JointConnection = Extract<Connection, { kind: 'joint' }>
export type PresetTarget = Target & { portId: string }

export interface ResolvedJointAnchor {
  deviceId: Id
  partPath: string[]
  portId?: string
  port?: ResolvedPort
  local: Pose
  world: Pose
}

export interface ResolvedWireConnection {
  kind: 'wire'
  connection: WireConnection
  a: ResolvedPort
  b: ResolvedPort
}

export interface ResolvedJointConnection {
  kind: 'joint'
  connection: JointConnection
  a: ResolvedJointAnchor
  b: ResolvedJointAnchor
  joint: JointSpec
}

export type ResolvedConnection = ResolvedWireConnection | ResolvedJointConnection

export interface ResolvedMount {
  deviceId: Id
  partPath: string[]
  portId: string
  port: PortSpec
  mount: NonNullable<Extract<PortSpec, { kind: 'mechanical' }>['mount']>
  local: Pose
  world: Pose
}

export function resolveEndpoint(
  devices: readonly ResolvedDevice[],
  endpoint: Endpoint,
): ResolvedPort {
  const device = findResolvedDevice(devices, endpoint.deviceId)
  if (device === undefined) {
    throw new DeviceModelError({
      code: 'DEVICE_NOT_FOUND',
      message: `未找到设备 "${endpoint.deviceId}"`,
      deviceId: endpoint.deviceId,
      partPath: endpoint.partPath,
    })
  }
  return resolvePort(device, endpoint.partPath, endpoint.portId)
}

export function resolveWireEndpoints(
  devices: readonly ResolvedDevice[],
  connection: WireConnection,
): { a: ResolvedPort; b: ResolvedPort } {
  const a = resolveEndpoint(devices, connection.a)
  const b = resolveEndpoint(devices, connection.b)
  requireElectricalPort(a, '导线端点')
  requireElectricalPort(b, '导线端点')
  return { a, b }
}

export function resolveJointAnchor(
  devices: readonly ResolvedDevice[],
  anchor: JointAnchor,
): ResolvedJointAnchor {
  const device = findResolvedDevice(devices, anchor.deviceId)
  if (device === undefined) {
    throw new DeviceModelError({
      code: 'DEVICE_NOT_FOUND',
      message: `未找到设备 "${anchor.deviceId}"`,
      deviceId: anchor.deviceId,
      partPath: anchor.partPath,
    })
  }
  const part = getResolvedPart(device, anchor.partPath)
  let port: ResolvedPort | undefined
  if (anchor.portId !== undefined) {
    port = resolvePort(device, anchor.partPath, anchor.portId)
    requireMechanicalPort(port, '机械连接锚点')
  }

  return {
    deviceId: anchor.deviceId,
    partPath: [...part.path],
    ...(port === undefined ? {} : { portId: port.portId, port }),
    local: clonePose(anchor.local),
    world: composePose(part.world, anchor.local),
  }
}

export function resolveConnection(
  devices: readonly ResolvedDevice[],
  connection: Connection,
): ResolvedConnection {
  if (connection.kind === 'wire') {
    const { a, b } = resolveWireEndpoints(devices, connection)
    return { kind: 'wire', connection, a, b }
  }
  const a = resolveJointAnchor(devices, connection.a)
  const b = resolveJointAnchor(devices, connection.b)
  return { kind: 'joint', connection, a, b, joint: connection.joint }
}

export function validateConnection(
  devices: readonly ResolvedDevice[],
  connection: Connection,
): void {
  resolveConnection(devices, connection)
}

export function resolveMount(
  device: ResolvedDevice,
  partPath: readonly string[],
  portId: string,
): ResolvedMount {
  const resolvedPort = resolvePort(device, partPath, portId)
  const portSpec = resolvedPort.spec
  if (portSpec.kind !== 'mechanical') {
    throw new DeviceModelError({
      code: 'PORT_KIND_MISMATCH',
      message: `${locationLabel(resolvedPort.deviceId, resolvedPort.partPath, resolvedPort.portId)} 需要机械端口`,
      deviceId: resolvedPort.deviceId,
      partPath: resolvedPort.partPath,
      portId: resolvedPort.portId,
    })
  }
  if (portSpec.mount === undefined) {
    throw new DeviceModelError({
      code: 'MOUNT_NOT_FOUND',
      message: `${locationLabel(resolvedPort.deviceId, resolvedPort.partPath, resolvedPort.portId)} 未声明机械安装位`,
      deviceId: resolvedPort.deviceId,
      partPath: resolvedPort.partPath,
      portId: resolvedPort.portId,
    })
  }
  return {
    deviceId: resolvedPort.deviceId,
    partPath: [...resolvedPort.partPath],
    portId: resolvedPort.portId,
    port: portSpec,
    mount: portSpec.mount,
    local: clonePose(resolvedPort.local),
    world: clonePose(resolvedPort.world),
  }
}

export function poseOnMount(port: PortSpec, offset?: Vec3): Pose {
  requireMount(port)
  const translation: Vec3 = offset === undefined ? [0, 0, 0] : [offset[0], offset[1], offset[2]]
  return composePose(port.local, { position: translation, rotation: [0, 0, 0, 1] })
}

export function projectPointOnMount(port: PortSpec, mountWorld: Pose, worldPoint: Vec3): Vec3 {
  const mount = requireMount(port)
  const localPoint = inverseTransformPoint(mountWorld, worldPoint)
  if (mount.shape === 'plane') {
    return [localPoint[0], localPoint[1], 0]
  }
  return [0, 0, 0]
}

function requireMount(port: PortSpec): NonNullable<Extract<PortSpec, { kind: 'mechanical' }>['mount']> {
  if (port.kind !== 'mechanical') {
    throw new DeviceModelError({
      code: 'PORT_KIND_MISMATCH',
      message: `端口 "${port.id}" 不是机械端口`,
      portId: port.id,
    })
  }
  if (port.mount === undefined) {
    throw new DeviceModelError({
      code: 'MOUNT_NOT_FOUND',
      message: `端口 "${port.id}" 未声明机械安装位`,
      portId: port.id,
    })
  }
  return port.mount
}

function requireElectricalPort(port: ResolvedPort, role: string): void {
  if (port.spec.kind === 'electrical') return
  throw new DeviceModelError({
    code: 'PORT_KIND_MISMATCH',
    message: `${locationLabel(port.deviceId, port.partPath, port.portId)} ${role}需要电气端口`,
    deviceId: port.deviceId,
    partPath: port.partPath,
    portId: port.portId,
  })
}

function requireMechanicalPort(port: ResolvedPort, role: string): void {
  if (port.spec.kind === 'mechanical') return
  throw new DeviceModelError({
    code: 'PORT_KIND_MISMATCH',
    message: `${locationLabel(port.deviceId, port.partPath, port.portId)} ${role}需要机械端口`,
    deviceId: port.deviceId,
    partPath: port.partPath,
    portId: port.portId,
  })
}
