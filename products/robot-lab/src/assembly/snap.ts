import type {
  Connection,
  DeviceDefinition,
  DeviceInstance,
  EditCommand,
  Endpoint,
  Id,
  JointAnchor,
  JointSpec,
  ParametersMap,
  Pose,
  Target,
} from '@edu/contracts'
import { clonePose, composePose, solveAlignedPose } from './geometry'
import { findMechanicalPort, type ResolvedMountTarget } from './mounts'

export type JointConnection = Extract<Connection, { kind: 'joint' }>
export type WireConnection = Extract<Connection, { kind: 'wire' }>

export interface PlaneOffset {
  u: number
  v: number
}

export interface AnchorRef {
  deviceId: Id
  partPath: string[]
  portId?: string
  local: Pose
}

export interface AssemblySolveInput {
  target: ResolvedMountTarget
  sourceDefinition: DeviceDefinition
  sourcePortId?: string
  sourceAnchorLocal?: Pose
  planeOffset?: PlaneOffset
  joint?: JointSpec
}

export interface ManualAlignmentInput {
  targetPartWorld: Pose
  targetAnchorLocal: Pose
  sourceAnchorLocal: Pose
  joint: JointSpec
}

export interface AssemblySolution {
  targetAnchorLocal: Pose
  sourceAnchorLocal: Pose
  sourcePose: Pose
  joint: JointSpec
}

function assertFiniteNumber(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${label}必须是有限数值`)
  }
}

export function assertPose(pose: Pose, label: string): void {
  for (let index = 0; index < 3; index += 1) {
    assertFiniteNumber(pose.position[index], `${label}位置[${index}]`)
  }
  for (let index = 0; index < 4; index += 1) {
    assertFiniteNumber(pose.rotation[index], `${label}旋转[${index}]`)
  }
  const norm = Math.hypot(
    pose.rotation[0],
    pose.rotation[1],
    pose.rotation[2],
    pose.rotation[3],
  )
  if (norm === 0) {
    throw new Error(`${label}四元数长度不能为零`)
  }
}

export function assertJointSpec(joint: JointSpec): void {
  if (joint.kind === 'fixed') return
  if (joint.limits === undefined) return
  assertFiniteNumber(joint.limits.min, '关节限位下限')
  assertFiniteNumber(joint.limits.max, '关节限位上限')
  if (joint.limits.min > joint.limits.max) {
    throw new Error('关节限位下限不能大于上限')
  }
}

export function mountAnchorPose(
  portLocal: Pose,
  mount: ResolvedMountTarget['mount'],
  offset?: PlaneOffset,
): Pose {
  assertPose(portLocal, '安装端口位姿')
  if (mount.shape === 'point') {
    if (offset !== undefined && (offset.u !== 0 || offset.v !== 0)) {
      throw new Error('点安装位不支持面内偏移')
    }
    return clonePose(portLocal)
  }
  const u = offset?.u ?? 0
  const v = offset?.v ?? 0
  assertFiniteNumber(u, '安装面 U 偏移')
  assertFiniteNumber(v, '安装面 V 偏移')
  const halfWidth = mount.width / 2
  const halfHeight = mount.height / 2
  if (Math.abs(u) > halfWidth + 1e-9 || Math.abs(v) > halfHeight + 1e-9) {
    throw new RangeError(
      `安装面偏移 (${u}, ${v}) m 超出范围 ±${halfWidth} × ±${halfHeight} m`,
    )
  }
  return composePose(portLocal, {
    position: [u, v, 0],
    rotation: [0, 0, 0, 1],
  })
}

function resolveSourceAnchor(
  sourceDefinition: DeviceDefinition,
  sourcePortId?: string,
  sourceAnchorLocal?: Pose,
): Pose {
  if (sourcePortId !== undefined && sourceAnchorLocal !== undefined) {
    throw new Error('源锚点不能同时指定端口与自由位姿')
  }
  if (sourcePortId !== undefined) {
    const port = findMechanicalPort(sourceDefinition, sourcePortId)
    if (port === undefined) {
      throw new Error(
        `设备定义 ${sourceDefinition.ref.assetId}@${sourceDefinition.ref.version} 不存在机械端口 "${sourcePortId}"`,
      )
    }
    return clonePose(port.local)
  }
  if (sourceAnchorLocal === undefined) {
    throw new Error('请指定源部件的机械端口或自由锚点')
  }
  assertPose(sourceAnchorLocal, '源锚点')
  return clonePose(sourceAnchorLocal)
}

export function solveMountAlignment(input: AssemblySolveInput): AssemblySolution {
  assertPose(input.target.partWorld, '目标部件位姿')
  assertPose(input.target.local, '目标安装端口位姿')
  const targetAnchorLocal = mountAnchorPose(
    input.target.local,
    input.target.mount,
    input.planeOffset,
  )
  const sourceAnchorLocal = resolveSourceAnchor(
    input.sourceDefinition,
    input.sourcePortId,
    input.sourceAnchorLocal,
  )
  const joint = structuredClone(input.joint ?? input.target.mount.joint)
  assertJointSpec(joint)
  const sourcePose = solveAlignedPose(
    input.target.partWorld,
    targetAnchorLocal,
    sourceAnchorLocal,
  )
  return { targetAnchorLocal, sourceAnchorLocal, sourcePose, joint }
}

export function solveManualAlignment(input: ManualAlignmentInput): AssemblySolution {
  assertPose(input.targetPartWorld, '目标部件位姿')
  assertPose(input.targetAnchorLocal, '目标锚点')
  assertPose(input.sourceAnchorLocal, '源锚点')
  assertJointSpec(input.joint)
  const targetAnchorLocal = clonePose(input.targetAnchorLocal)
  const sourceAnchorLocal = clonePose(input.sourceAnchorLocal)
  const joint = structuredClone(input.joint)
  const sourcePose = solveAlignedPose(
    input.targetPartWorld,
    targetAnchorLocal,
    sourceAnchorLocal,
  )
  return { targetAnchorLocal, sourceAnchorLocal, sourcePose, joint }
}

export function createJointConnection(
  id: Id,
  a: AnchorRef,
  b: AnchorRef,
  joint: JointSpec,
  parameters: ParametersMap = {},
): JointConnection {
  assertPose(a.local, '关节锚点 A')
  assertPose(b.local, '关节锚点 B')
  assertJointSpec(joint)
  const anchorA: JointAnchor = {
    deviceId: a.deviceId,
    partPath: [...a.partPath],
    local: clonePose(a.local),
  }
  if (a.portId !== undefined) anchorA.portId = a.portId
  const anchorB: JointAnchor = {
    deviceId: b.deviceId,
    partPath: [...b.partPath],
    local: clonePose(b.local),
  }
  if (b.portId !== undefined) anchorB.portId = b.portId
  return {
    id,
    kind: 'joint',
    a: anchorA,
    b: anchorB,
    joint: structuredClone(joint),
    parameters: { ...parameters },
  }
}

export function createWireConnection(
  id: Id,
  a: Endpoint,
  b: Endpoint,
  parameters: ParametersMap = {},
): WireConnection {
  return {
    id,
    kind: 'wire',
    a: { deviceId: a.deviceId, partPath: [...a.partPath], portId: a.portId },
    b: { deviceId: b.deviceId, partPath: [...b.partPath], portId: b.portId },
    parameters: { ...parameters },
  }
}

export interface AddDeviceInput {
  device: DeviceInstance
  joint: JointConnection
  wires?: readonly WireConnection[]
}

export function buildAddDeviceCommands(input: AddDeviceInput): EditCommand[] {
  const commands: EditCommand[] = [
    { kind: 'device.add', device: structuredClone(input.device) },
    { kind: 'connect', connection: structuredClone(input.joint) },
  ]
  for (const wire of input.wires ?? []) {
    commands.push({ kind: 'connect', connection: structuredClone(wire) })
  }
  return commands
}

export function targetOfAnchor(anchor: AnchorRef): Target {
  const target: Target = {
    deviceId: anchor.deviceId,
    partPath: [...anchor.partPath],
  }
  if (anchor.portId !== undefined) target.portId = anchor.portId
  return target
}

export function deviceInstance(
  id: Id,
  definition: DeviceDefinition,
  transform: Pose,
  parameters: ParametersMap = {},
): DeviceInstance {
  return {
    id,
    definition: {
      assetId: definition.ref.assetId,
      version: definition.ref.version,
    },
    transform: clonePose(transform),
    parameters: { ...parameters },
  }
}
