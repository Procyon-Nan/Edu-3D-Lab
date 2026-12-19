import type { DeviceDefinition, JointAnchor, JointSpec, MountSpec, PortSpec, Pose, Vec3 } from '@edu/contracts'

type AssemblyConnection = NonNullable<DeviceDefinition['assemblyConnections']>[number]

export function elec(
  id: string,
  local: Pose,
  direction: PortSpec['direction'] = 'passive',
  unit?: string,
): PortSpec {
  const port: PortSpec = { id, local, direction, kind: 'electrical' }
  if (unit) {
    port.unit = unit
  }
  return port
}

export function mech(id: string, local: Pose, mount?: MountSpec): PortSpec {
  if (mount) {
    return { id, local, direction: 'passive', kind: 'mechanical', mount }
  }
  return { id, local, direction: 'passive', kind: 'mechanical' }
}

export function pointMount(joint: JointSpec): MountSpec {
  return { shape: 'point', joint }
}

export function planeMount(width: number, height: number, joint: JointSpec): MountSpec {
  return { shape: 'plane', width, height, joint }
}

export function fixedJoint(): JointSpec {
  return { kind: 'fixed' }
}

export function revoluteJoint(limits?: { min: number; max: number }): JointSpec {
  if (limits) {
    return { kind: 'revolute', limits }
  }
  return { kind: 'revolute' }
}

export function prismaticJoint(limits?: { min: number; max: number }): JointSpec {
  if (limits) {
    return { kind: 'prismatic', limits }
  }
  return { kind: 'prismatic' }
}

export interface RelativeEndpoint {
  partPath: string[]
  portId: string
}

export interface RelativeAnchor {
  partPath: string[]
  portId?: string
  local: Pose
}

export function jointConnection(
  id: string,
  a: RelativeAnchor,
  b: RelativeAnchor,
  joint: JointSpec,
): AssemblyConnection {
  const anchorA: Omit<JointAnchor, 'deviceId'> = {
    partPath: a.partPath,
    local: a.local,
  }
  if (a.portId) {
    anchorA.portId = a.portId
  }
  const anchorB: Omit<JointAnchor, 'deviceId'> = {
    partPath: b.partPath,
    local: b.local,
  }
  if (b.portId) {
    anchorB.portId = b.portId
  }
  return {
    id,
    kind: 'joint',
    a: anchorA,
    b: anchorB,
    joint,
    parameters: {},
  }
}

export function wireConnection(
  id: string,
  a: RelativeEndpoint,
  b: RelativeEndpoint,
  parameters: Record<string, string | number | boolean> = {},
): AssemblyConnection {
  return {
    id,
    kind: 'wire',
    a,
    b,
    parameters,
  }
}

export function param(
  value: string | number | boolean,
  unit?: string,
  min?: number,
  max?: number,
): DeviceDefinition['parameters'][string] {
  const entry: DeviceDefinition['parameters'][string] = { value }
  if (unit !== undefined) {
    entry.unit = unit
  }
  if (min !== undefined) {
    entry.min = min
  }
  if (max !== undefined) {
    entry.max = max
  }
  return entry
}

export function anchorAtPort(partPath: string[], portId: string, local: Pose): RelativeAnchor {
  return { partPath, portId, local }
}

export function wireEnd(partPath: string[], portId: string): RelativeEndpoint {
  return { partPath, portId }
}

export function localPose(position: Vec3, rotation: Pose['rotation']): Pose {
  return { position: [...position] as Vec3, rotation: [...rotation] as Pose['rotation'] }
}

export function getPort(definition: DeviceDefinition, portId: string): PortSpec {
  const port = definition.ports.find((item) => item.id === portId)
  if (!port) {
    throw new Error(`Port ${portId} not found in ${definition.ref.assetId}`)
  }
  return port
}

export function portPose(definition: DeviceDefinition, portId: string): Pose {
  return getPort(definition, portId).local
}
