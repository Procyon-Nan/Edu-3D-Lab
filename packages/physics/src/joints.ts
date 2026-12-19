import RAPIER from '@dimforge/rapier3d-compat'
import type { UnitImpulseJoint } from '@dimforge/rapier3d-compat'
import type { ExperimentDesign, Id, Pose, Target, Vec3 } from '@edu/contracts'
import {
  composePose,
  invertPose,
  makeChannelId,
  normalizeVec3,
  poseFromPointAndAxis,
  quatConjugate,
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  rotateVec3,
  targetKey,
} from '@edu/device-model'
import type { PlannedScene } from './bodies'
import { bodyPose, bodyRotation, matchesAnchorPosition, partKey } from './bodies'
import {
  JOINT_FRAME_ALIGNMENT,
  dotVec3,
  readNumber,
  readString,
  scaleVec3,
  subVec3,
  toRapierRotation,
  toRapierVector,
} from './math'
import type {
  BodyRuntime,
  JointConnection,
  JointPlan,
  JointRuntime,
  PhysicsContext,
  ResolvedDrive,
  SignalDescriptor,
} from './types'

/** 资产定义中 SG90 舵机的堵转转矩与转速限制，作为机械臂关节执行器参数。 */
const ARM_SERVO_STALL_TORQUE_NM = 0.176
const ARM_POSITION_STIFFNESS = 40
const ARM_POSITION_DAMPING = 0.2
const ARM_KINEMATIC_MAX_FORCE_NM = 5
const POSITION_ERROR_M = 0.005
const SERVO_NATURAL_FREQUENCY_RAD_S = 60
const SERVO_DAMPING_RATIO = 0.7

function partLabel(deviceId: Id, partPath: readonly string[]): string {
  return `设备 "${deviceId}" 部件 ${JSON.stringify(partPath)}`
}

function localConnectionName(connectionId: string): string {
  const dotIndex = connectionId.lastIndexOf('.')
  if (dotIndex >= 0) {
    return connectionId.slice(dotIndex + 1)
  }
  const colonIndex = connectionId.lastIndexOf(':')
  if (colonIndex >= 0) {
    return connectionId.slice(colonIndex + 1)
  }
  return connectionId
}

function targetFromAnchor(anchor: JointConnection['a']): Target {
  const target: Target = { deviceId: anchor.deviceId, partPath: [...anchor.partPath] }
  if (anchor.portId !== undefined) {
    target.portId = anchor.portId
  }
  return target
}

function targetWithPort(deviceId: Id, partPath: readonly string[], portId: string | undefined): Target {
  const target: Target = { deviceId, partPath: [...partPath] }
  if (portId !== undefined) {
    target.portId = portId
  }
  return target
}

function localNameKey(deviceId: Id, localName: string): string {
  return `${deviceId}\u0000${localName}`
}

function readInitialCoordinate(
  initial: ExperimentDesign['initial'],
  deviceId: Id,
  names: readonly string[],
): number | undefined {
  const record = Object.prototype.hasOwnProperty.call(initial.deviceState, deviceId)
    ? initial.deviceState[deviceId]
    : undefined
  if (record === undefined) {
    return undefined
  }
  for (const name of names) {
    if (!Object.prototype.hasOwnProperty.call(record, name)) {
      continue
    }
    const value = record[name]
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`设备 "${deviceId}" 初始状态 "${name}" 必须是有限数值`)
    }
    return value
  }
  return undefined
}

export function planInternalJoints(
  planned: PlannedScene,
  initial: ExperimentDesign['initial'],
): JointPlan[] {
  const plans: JointPlan[] = []
  for (const part of planned.parts) {
    if (part.internalJointSpecs.length === 0) {
      continue
    }
    for (const spec of part.internalJointSpecs) {
      const bodyAId = part.bodyIdByLabel.get(spec.bodyA)
      const bodyBId = part.bodyIdByLabel.get(spec.bodyB)
      if (bodyAId === undefined || bodyBId === undefined) {
        throw new Error(
          `${partLabel(part.device.instance.id, part.part.path)} 的内部关节 "${spec.id}" 引用了未知刚体 "${spec.bodyA}" / "${spec.bodyB}"`,
        )
      }
      const bodyA = planned.bodyById.get(bodyAId)!
      const bodyB = planned.bodyById.get(bodyBId)!
      const axis = normalizeVec3(spec.axis)
      const anchorFrame = poseFromPointAndAxis(spec.anchor, axis)
      const anchorA = composePose(invertPose(bodyA.localPose), anchorFrame)
      const anchorB = composePose(invertPose(bodyB.localPose), anchorFrame)
      const axisA = normalizeVec3(rotateVec3(anchorA.rotation, [0, 0, 1]))
      const axisB = normalizeVec3(rotateVec3(anchorB.rotation, [0, 0, 1]))
      const limits =
        spec.limits === undefined
          ? undefined
          : { min: spec.limits.min, max: spec.limits.max }
      const deviceId = part.device.instance.id
      const initialCoordinate =
        readInitialCoordinate(initial, deviceId, [spec.id]) ?? 0
      plans.push({
        key: `internal:${part.key}:${spec.id}`,
        source: 'internal',
        kind: spec.kind,
        bodyAId,
        bodyBId,
        anchorA,
        anchorB,
        axisA,
        axisB,
        limits,
        deviceId,
        depth: part.device.depth,
        localName: spec.id,
        connectionId: undefined,
        initialCoordinate,
        internal: {
          partKey: part.key,
          partPath: [...part.part.path],
          specId: spec.id,
          portId: part.secondaryPortId,
          mechanical: spec,
        },
        project: null,
      })
    }
  }
  return plans
}

interface ResolvedAnchor {
  bodyId: number
  anchorLocal: Pose
  target: Target
}

function resolveAnchor(planned: PlannedScene, anchor: JointConnection['a']): ResolvedAnchor {
  const key = partKey(anchor.deviceId, anchor.partPath)
  const part = planned.partsByKey.get(key)
  if (part === undefined) {
    throw new Error(
      `${partLabel(anchor.deviceId, anchor.partPath)} 未提供机械模型，无法建立机械连接`,
    )
  }
  let bodyId: number | undefined
  if (anchor.portId !== undefined) {
    bodyId = part.portBodyId.get(anchor.portId)
    if (bodyId === undefined) {
      throw new Error(
        `${partLabel(anchor.deviceId, anchor.partPath)} 端口 "${anchor.portId}" 不存在或未映射到刚体`,
      )
    }
  } else {
    const matching = part.bodyIds
      .map((id) => planned.bodyById.get(id)!)
      .find((body) => matchesAnchorPosition(body, anchor.local.position))
    bodyId = matching?.id ?? part.bodyIdByLabel.get(part.primaryLabel)!
  }
  const body = planned.bodyById.get(bodyId)!
  return {
    bodyId,
    anchorLocal: composePose(invertPose(body.localPose), anchor.local),
    target: targetFromAnchor(anchor),
  }
}

export function planProjectJoints(
  planned: PlannedScene,
  connections: readonly JointConnection[],
  initial: ExperimentDesign['initial'],
): JointPlan[] {
  const plans: JointPlan[] = []
  for (const connection of connections) {
    const anchorA = resolveAnchor(planned, connection.a)
    const anchorB = resolveAnchor(planned, connection.b)
    const kind = connection.joint.kind
    const limits =
      connection.joint.kind === 'fixed' || connection.joint.limits === undefined
        ? undefined
        : { min: connection.joint.limits.min, max: connection.joint.limits.max }
    const axisA = normalizeVec3(rotateVec3(anchorA.anchorLocal.rotation, [0, 0, 1]))
    const axisB = normalizeVec3(rotateVec3(anchorB.anchorLocal.rotation, [0, 0, 1]))
    const localName = localConnectionName(connection.id)
    const partB = planned.partsByKey.get(partKey(connection.b.deviceId, connection.b.partPath))!
    let initialCoordinate = readInitialCoordinate(initial, connection.b.deviceId, [
      localName,
      connection.id,
    ])
    if (initialCoordinate === undefined && connection.a.deviceId !== connection.b.deviceId) {
      initialCoordinate = readInitialCoordinate(initial, connection.a.deviceId, [
        localName,
        connection.id,
      ])
    }
    plans.push({
      key: `project:${connection.id}`,
      source: 'project',
      kind,
      bodyAId: anchorA.bodyId,
      bodyBId: anchorB.bodyId,
      anchorA: anchorA.anchorLocal,
      anchorB: anchorB.anchorLocal,
      axisA,
      axisB,
      limits,
      deviceId: connection.b.deviceId,
      depth: partB.device.depth,
      localName,
      connectionId: connection.id,
      initialCoordinate: initialCoordinate ?? 0,
      internal: null,
      project: {
        connection,
        targetA: anchorA.target,
        targetB: anchorB.target,
      },
    })
  }
  return plans
}

interface JointEdge {
  joint: JointPlan
  toBodyId: number
}

export function applyInitialJointStates(
  planned: PlannedScene,
  jointPlans: readonly JointPlan[],
): void {
  const adjacency = new Map<number, JointEdge[]>()
  const indegree = new Map<number, number>()
  for (const body of planned.bodies) {
    adjacency.set(body.id, [])
    indegree.set(body.id, 0)
  }
  for (const joint of jointPlans) {
    adjacency.get(joint.bodyAId)!.push({ joint, toBodyId: joint.bodyBId })
    indegree.set(joint.bodyBId, (indegree.get(joint.bodyBId) ?? 0) + 1)
  }

  const queue: number[] = []
  for (const [bodyId, count] of indegree) {
    if (count === 0) {
      queue.push(bodyId)
    }
  }

  const processed = new Set<string>()
  const bodyById = planned.bodyById

  const applyToSubtree = (
    startBodyId: number,
    transform: (pose: Pose) => Pose,
  ): void => {
    const visited = new Set<number>()
    const stack = [startBodyId]
    while (stack.length > 0) {
      const current = stack.pop()!
      if (visited.has(current)) {
        continue
      }
      visited.add(current)
      const body = bodyById.get(current)
      if (body !== undefined) {
        body.initialWorld = transform(body.initialWorld)
      }
      for (const edge of adjacency.get(current) ?? []) {
        stack.push(edge.toBodyId)
      }
    }
  }

  while (queue.length > 0) {
    const bodyId = queue.shift()!
    for (const edge of adjacency.get(bodyId) ?? []) {
      const joint = edge.joint
      if (
        joint.kind !== 'fixed' &&
        joint.initialCoordinate !== 0 &&
        !processed.has(joint.key)
      ) {
        const bodyA = bodyById.get(joint.bodyAId)
        if (bodyA === undefined) {
          throw new Error(`关节 "${joint.key}" 的刚体 ${joint.bodyAId} 不存在`)
        }
        const anchorWorld = composePose(bodyA.initialWorld, joint.anchorA)
        const axisWorld = normalizeVec3(rotateVec3(anchorWorld.rotation, [0, 0, 1]))
        const coordinate = joint.initialCoordinate
        if (joint.kind === 'revolute') {
          const rotation = quatFromAxisAngle(axisWorld, coordinate)
          applyToSubtree(edge.toBodyId, (pose) => {
            const offset = subVec3(pose.position, anchorWorld.position)
            const rotated = rotateVec3(rotation, offset)
            return {
              position: [
                anchorWorld.position[0] + rotated[0],
                anchorWorld.position[1] + rotated[1],
                anchorWorld.position[2] + rotated[2],
              ],
              rotation: quatNormalize(quatMultiply(rotation, pose.rotation)),
            }
          })
        } else {
          const offset = scaleVec3(axisWorld, coordinate)
          applyToSubtree(edge.toBodyId, (pose) => ({
            position: [
              pose.position[0] + offset[0],
              pose.position[1] + offset[1],
              pose.position[2] + offset[2],
            ],
            rotation: [...pose.rotation],
          }))
        }
      }
      processed.add(joint.key)
      const remaining = (indegree.get(edge.toBodyId) ?? 0) - 1
      indegree.set(edge.toBodyId, remaining)
      if (remaining === 0) {
        queue.push(edge.toBodyId)
      }
    }
  }

  for (const joint of jointPlans) {
    if (
      !processed.has(joint.key) &&
      joint.kind !== 'fixed' &&
      joint.initialCoordinate !== 0
    ) {
      throw new Error(`关节 "${joint.key}" 位于环形约束中，无法应用初始关节坐标`)
    }
  }
}

export function createRuntimeJoints(
  world: RAPIER.World,
  jointPlans: readonly JointPlan[],
  bodyById: ReadonlyMap<number, BodyRuntime>,
): JointRuntime[] {
  const runtimes: JointRuntime[] = []
  for (const plan of jointPlans) {
    const bodyA = bodyById.get(plan.bodyAId)
    const bodyB = bodyById.get(plan.bodyBId)
    if (bodyA === undefined || bodyB === undefined) {
      throw new Error(`关节 "${plan.key}" 的刚体引用不存在`)
    }
    const posA = toRapierVector(plan.anchorA.position)
    const posB = toRapierVector(plan.anchorB.position)
    let joint
    if (plan.kind === 'fixed') {
      const data = RAPIER.JointData.fixed(
        posA,
        toRapierRotation(plan.anchorA.rotation),
        posB,
        toRapierRotation(plan.anchorB.rotation),
      )
      joint = world.createImpulseJoint(data, bodyA.body, bodyB.body, true)
      joint.setContactsEnabled(false)
    } else if (plan.kind === 'revolute') {
      const data = RAPIER.JointData.revoluteWithAxes(
        posA,
        posB,
        toRapierVector(plan.axisA),
        toRapierVector(plan.axisB),
      )
      joint = world.createImpulseJoint(data, bodyA.body, bodyB.body, true)
      joint.setLocalFrame1(
        posA,
        toRapierRotation(quatMultiply(plan.anchorA.rotation, JOINT_FRAME_ALIGNMENT)),
      )
      joint.setLocalFrame2(
        posB,
        toRapierRotation(quatMultiply(plan.anchorB.rotation, JOINT_FRAME_ALIGNMENT)),
      )
      joint.setContactsEnabled(false)
      if (plan.limits !== undefined) {
        ;(joint as UnitImpulseJoint).setLimits(plan.limits.min, plan.limits.max)
      }
    } else {
      const data = RAPIER.JointData.prismatic(
        posA,
        posB,
        toRapierVector(plan.axisA),
      )
      joint = world.createImpulseJoint(data, bodyA.body, bodyB.body, true)
      joint.setLocalFrame1(
        posA,
        toRapierRotation(quatMultiply(plan.anchorA.rotation, JOINT_FRAME_ALIGNMENT)),
      )
      joint.setLocalFrame2(
        posB,
        toRapierRotation(quatMultiply(plan.anchorB.rotation, JOINT_FRAME_ALIGNMENT)),
      )
      joint.setContactsEnabled(false)
      if (plan.limits !== undefined) {
        ;(joint as UnitImpulseJoint).setLimits(plan.limits.min, plan.limits.max)
      }
    }
    const runtime: JointRuntime = {
      plan,
      joint,
      bodyA,
      bodyB,
      command: { kind: 'none' },
      motorMode: 'none',
      relativeSpeed: 0,
      previousRelativeRotation: [0, 0, 0, 1],
      previousLinearCoordinate: 0,
    }
    initializeJointSpeedSample(runtime)
    runtimes.push(runtime)
  }
  return runtimes
}

function jointAnchorFrames(joint: JointRuntime): { anchorA: Pose; anchorB: Pose } {
  const poseA = bodyPose(joint.bodyA.body)
  const poseB = bodyPose(joint.bodyB.body)
  return {
    anchorA: composePose(poseA, joint.plan.anchorA),
    anchorB: composePose(poseB, joint.plan.anchorB),
  }
}

function revoluteRelativeRotation(anchorA: Pose, anchorB: Pose): Pose['rotation'] {
  return quatNormalize(
    quatMultiply(quatConjugate(anchorA.rotation), anchorB.rotation),
  )
}

function prismaticCoordinate(anchorA: Pose, anchorB: Pose): number {
  const axisWorld = normalizeVec3(rotateVec3(anchorA.rotation, [0, 0, 1]))
  return dotVec3(subVec3(anchorB.position, anchorA.position), axisWorld)
}

function initializeJointSpeedSample(joint: JointRuntime): void {
  if (joint.plan.kind === 'fixed') {
    return
  }
  const { anchorA, anchorB } = jointAnchorFrames(joint)
  if (joint.plan.kind === 'revolute') {
    joint.previousRelativeRotation = revoluteRelativeRotation(anchorA, anchorB)
    return
  }
  joint.previousLinearCoordinate = prismaticCoordinate(anchorA, anchorB)
}

export function jointCoordinate(joint: JointRuntime): number {
  const { anchorA, anchorB } = jointAnchorFrames(joint)
  if (joint.plan.kind === 'revolute') {
    const relative = revoluteRelativeRotation(anchorA, anchorB)
    return 2 * Math.atan2(relative[2], relative[3])
  }
  return prismaticCoordinate(anchorA, anchorB)
}

export function updateJointSpeeds(context: PhysicsContext, dt: number): void {
  for (const joint of context.jointsByKey.values()) {
    if (joint.plan.kind === 'fixed') {
      joint.relativeSpeed = 0
      continue
    }
    const { anchorA, anchorB } = jointAnchorFrames(joint)
    if (joint.plan.kind === 'revolute') {
      const relative = revoluteRelativeRotation(anchorA, anchorB)
      const step = quatNormalize(
        quatMultiply(quatConjugate(joint.previousRelativeRotation), relative),
      )
      const z = step[3] < 0 ? -step[2] : step[2]
      const w = step[3] < 0 ? -step[3] : step[3]
      joint.relativeSpeed = (2 * Math.atan2(z, w)) / dt
      joint.previousRelativeRotation = relative
      continue
    }
    const coordinate = prismaticCoordinate(anchorA, anchorB)
    joint.relativeSpeed = (coordinate - joint.previousLinearCoordinate) / dt
    joint.previousLinearCoordinate = coordinate
  }
}

export function jointRelativeSpeed(joint: JointRuntime): number {
  return joint.relativeSpeed
}

function isMotorJoint(joint: JointRuntime): boolean {
  return (
    joint.plan.internal !== null &&
    joint.bodyA.part.plan.model.kind === 'motor'
  )
}

function isArmMechanism(joint: JointRuntime): boolean {
  const kindA = joint.bodyA.part.plan.model.kind
  const kindB = joint.bodyB.part.plan.model.kind
  return (
    kindA === 'arm-base' ||
    kindA === 'jointed-link' ||
    kindB === 'arm-base' ||
    kindB === 'jointed-link'
  )
}

function lineModelToDrive(joint: JointRuntime): ResolvedDrive {
  if (joint.plan.internal !== null) {
    const kind = joint.bodyA.part.plan.model.kind
    if (kind === 'motor') {
      return { joint, mode: 'torque' }
    }
    return { joint, mode: 'position' }
  }
  if (joint.plan.kind === 'fixed') {
    throw new Error(`关节 "${joint.plan.key}" 为固定约束，不能接收驱动量`)
  }
  return { joint, mode: 'position' }
}

function rootDeviceRotation(context: PhysicsContext, deviceId: Id): Pose['rotation'] {
  const rootPart = context.partsByKey.get(partKey(deviceId, []))
  if (rootPart !== undefined) {
    return bodyRotation(rootPart.primary.body)
  }
  const device = context.devicesById.get(deviceId)
  if (device === undefined) {
    throw new Error(`未找到设备 "${deviceId}"`)
  }
  return [...device.instance.transform.rotation]
}

function wheelVelocitySign(context: PhysicsContext, joint: JointRuntime): number {
  const axisWorld = jointAxisWorld(joint)
  const rollAxis = rotateVec3(rootDeviceRotation(context, joint.plan.deviceId), [1, 0, 0])
  return dotVec3(axisWorld, rollAxis)
}

function motorStallTorque(joint: JointRuntime): number {
  const part = joint.bodyA.part
  const fromModel = readNumber(part.plan.model.data, 'stallTorqueNm')
  if (fromModel !== undefined && fromModel > 0) {
    return fromModel
  }
  const fromParameters = part.plan.part.parameters.stallTorqueNm
  if (
    typeof fromParameters === 'number' &&
    Number.isFinite(fromParameters) &&
    fromParameters > 0
  ) {
    return fromParameters
  }
  throw new Error(
    `${partLabel(part.plan.device.instance.id, part.plan.part.path)} 缺少电机堵转转矩，无法建立轮轴速度驱动`,
  )
}

function lookupPart(
  context: PhysicsContext,
  deviceId: Id,
  partPath: readonly string[],
) {
  return context.partsByKey.get(partKey(deviceId, partPath))
}

export function resolveDrive(context: PhysicsContext, target: Target): ResolvedDrive {
  if (target.portId !== undefined) {
    const internal = context.internalByPort.get(targetKey(target))
    if (internal !== undefined) {
      return lineModelToDrive(internal)
    }
  }
  const part = lookupPart(context, target.deviceId, target.partPath)
  if (part !== undefined && part.plan.model.kind === 'wheel') {
    const joint = context.wheelJoint.get(part.plan.key)
    if (joint === undefined) {
      throw new Error(
        `${partLabel(target.deviceId, target.partPath)} 未连接到可转动关节，无法接收轮轴速度驱动`,
      )
    }
    return { joint, mode: 'velocity' }
  }
  if (target.portId !== undefined) {
    const project = context.projectByAnchorPort.get(targetKey(target))
    if (project !== undefined) {
      return lineModelToDrive(project)
    }
    const byLocal = context.byLocalName.get(localNameKey(target.deviceId, target.portId))
    if (byLocal !== undefined) {
      return lineModelToDrive(byLocal)
    }
    if (target.portId.startsWith('pwm-')) {
      const suffix = target.portId.slice('pwm-'.length)
      const matches: JointRuntime[] = []
      for (const [key, joint] of context.byLocalName) {
        if (!key.startsWith(`${target.deviceId}\u0000`)) {
          continue
        }
        if (joint.plan.localName === suffix || joint.plan.localName.endsWith(`-${suffix}`)) {
          matches.push(joint)
        }
      }
      if (matches.length === 1) {
        return lineModelToDrive(matches[0]!)
      }
    }
  }
  if (part !== undefined) {
    if (part.plan.model.kind === 'motor' || part.plan.model.kind === 'servo') {
      const internal = context.internalByPart.get(part.plan.key)
      if (internal !== undefined) {
        return lineModelToDrive(internal)
      }
    }
    const childJoint = context.projectByChildBody.get(part.primary.plan.id)
    if (childJoint !== undefined) {
      return lineModelToDrive(childJoint)
    }
  }
  throw new Error(
    `无法解析驱动目标 ${JSON.stringify(target)}：目标既不是电机轴端口、车轮、关节锚点，也不是可运动的子部件`,
  )
}

export interface PositionMotorSpec {
  maxForce: number
  stiffness: number
  damping: number
}

function jointAxisWorld(joint: JointRuntime): Vec3 {
  return normalizeVec3(rotateVec3(bodyRotation(joint.bodyA.body), joint.plan.axisA))
}

function rotationalInertiaAboutJoint(joint: JointRuntime): number {
  const plan = joint.bodyB.plan
  const inertia = plan.inertiaKgm2
  const meanInertia =
    inertia === undefined ? 0 : (inertia[0] + inertia[1] + inertia[2]) / 3
  const axis = jointAxisWorld(joint)
  const anchor = composePose(bodyPose(joint.bodyA.body), joint.plan.anchorA).position
  const com = joint.bodyB.body.worldCom()
  const offset = subVec3([com.x, com.y, com.z], anchor)
  const along = dotVec3(offset, axis)
  const perpendicular = subVec3(offset, scaleVec3(axis, along))
  return meanInertia + plan.massKg * dotVec3(perpendicular, perpendicular)
}

function resolvePositionMotor(context: PhysicsContext, joint: JointRuntime): PositionMotorSpec {
  if (joint.plan.internal !== null) {
    const part = joint.bodyA.part
    if (part.plan.model.kind === 'servo') {
      const torqueParameter = part.plan.part.parameters.stallTorqueNm
      const maxForce =
        typeof torqueParameter === 'number' && Number.isFinite(torqueParameter) && torqueParameter > 0
          ? torqueParameter
          : ARM_SERVO_STALL_TORQUE_NM
      const inertia = rotationalInertiaAboutJoint(joint)
      const omega = SERVO_NATURAL_FREQUENCY_RAD_S
      return {
        maxForce,
        stiffness: inertia * omega * omega,
        damping: 2 * SERVO_DAMPING_RATIO * inertia * omega,
      }
    }
    return {
      maxForce: ARM_KINEMATIC_MAX_FORCE_NM,
      stiffness: ARM_POSITION_STIFFNESS,
      damping: ARM_POSITION_DAMPING,
    }
  }
  if (joint.plan.kind === 'prismatic') {
    const mass = joint.bodyB.body.mass()
    if (mass <= 0) {
      throw new Error(`关节 "${joint.plan.key}" 的滑动部件缺少质量，无法配置驱动力`)
    }
    const maxForce = 4 * mass * context.gravity
    const stiffness = maxForce / POSITION_ERROR_M
    const damping = Math.sqrt(stiffness * mass)
    return { maxForce, stiffness, damping }
  }
  if (isArmMechanism(joint)) {
    if (joint.plan.depth === 'advanced') {
      return {
        maxForce: ARM_SERVO_STALL_TORQUE_NM,
        stiffness: 20,
        damping: ARM_POSITION_DAMPING,
      }
    }
    return {
      maxForce: ARM_KINEMATIC_MAX_FORCE_NM,
      stiffness: ARM_POSITION_STIFFNESS,
      damping: ARM_POSITION_DAMPING,
    }
  }
  return {
    maxForce: ARM_KINEMATIC_MAX_FORCE_NM,
    stiffness: ARM_POSITION_STIFFNESS,
    damping: ARM_POSITION_DAMPING,
  }
}

function configurePositionMotor(
  joint: JointRuntime,
  target: number,
  spec: PositionMotorSpec,
): void {
  const unit = joint.joint as UnitImpulseJoint
  unit.configureMotorModel(RAPIER.MotorModel.ForceBased)
  unit.setMotorMaxForce(spec.maxForce)
  unit.configureMotorPosition(target, spec.stiffness, spec.damping)
  joint.command = { kind: 'position', target }
  joint.motorMode = 'position'
}

function configureTorqueCommand(joint: JointRuntime, torque: number): void {
  if (joint.motorMode !== 'none') {
    const unit = joint.joint as UnitImpulseJoint
    unit.setMotorMaxForce(0)
    joint.motorMode = 'none'
  }
  joint.command = { kind: 'torque', torque }
}

function configureVelocityCommand(
  joint: JointRuntime,
  target: number,
  maxTorque: number,
): void {
  const unit = joint.joint as UnitImpulseJoint
  unit.configureMotorModel(RAPIER.MotorModel.ForceBased)
  unit.setMotorMaxForce(maxTorque)
  unit.configureMotorVelocity(target, 1)
  joint.command = { kind: 'velocity', target }
  joint.motorMode = 'velocity'
}

export function applyDriveCommand(
  context: PhysicsContext,
  resolved: ResolvedDrive,
  value: number,
): void {
  const joint = resolved.joint
  if (resolved.mode === 'torque') {
    configureTorqueCommand(joint, value)
    return
  }
  if (resolved.mode === 'velocity') {
    const sign = wheelVelocitySign(context, joint)
    const maxTorque = motorStallTorque(joint)
    configureVelocityCommand(joint, value * sign, maxTorque)
    return
  }
  configurePositionMotor(joint, value, resolvePositionMotor(context, joint))
}

export function applyTorqueStep(joint: JointRuntime, dt: number): void {
  if (joint.command.kind !== 'torque' || joint.command.torque === 0) {
    return
  }
  const impulse = scaleVec3(jointAxisWorld(joint), joint.command.torque * dt)
  if (joint.bodyB.body.isDynamic()) {
    joint.bodyB.body.applyTorqueImpulse(toRapierVector(impulse), true)
  }
  if (joint.bodyA.body.isDynamic()) {
    joint.bodyA.body.applyTorqueImpulse(
      toRapierVector(scaleVec3(impulse, -1)),
      true,
    )
  }
}

function isMotorOutputJoint(joint: JointRuntime): boolean {
  if (!isMotorJoint(joint) || joint.plan.kind !== 'revolute') {
    return false
  }
  const outputBody = readString(joint.bodyA.part.plan.model.data, 'outputBody')
  return outputBody === undefined || joint.bodyB.plan.label === outputBody
}

function buildWheelJointIndex(
  context: PhysicsContext,
  joints: readonly JointRuntime[],
): void {
  const parentsByChild = new Map<number, JointRuntime[]>()
  for (const joint of joints) {
    const childId = joint.plan.bodyBId
    const list = parentsByChild.get(childId)
    if (list === undefined) {
      parentsByChild.set(childId, [joint])
    } else {
      list.push(joint)
    }
  }
  for (const part of context.partsByKey.values()) {
    if (part.plan.model.kind !== 'wheel') {
      continue
    }
    let bodyId = part.primary.plan.id
    const visited = new Set<number>()
    let found: JointRuntime | undefined
    while (!visited.has(bodyId)) {
      visited.add(bodyId)
      const candidates = parentsByChild.get(bodyId) ?? []
      if (candidates.length === 0) {
        break
      }
      const movable = candidates.find((candidate) => candidate.plan.kind !== 'fixed')
      const joint = movable ?? candidates[0]!
      if (joint.plan.kind !== 'fixed') {
        found = joint
        break
      }
      bodyId = joint.plan.bodyAId
    }
    if (found === undefined) {
      throw new Error(
        `${partLabel(part.plan.device.instance.id, part.plan.part.path)} 未连接到可转动关节`,
      )
    }
    context.wheelJoint.set(part.plan.key, found)
  }
}

function buildSignalDescriptors(
  joints: readonly JointRuntime[],
): SignalDescriptor[] {
  const descriptors: SignalDescriptor[] = []
  for (const joint of joints) {
    if (joint.plan.kind === 'fixed') {
      continue
    }
    if (joint.plan.internal !== null) {
      const part = joint.bodyA.part
      const target = targetWithPort(
        joint.plan.deviceId,
        joint.plan.internal.partPath,
        joint.plan.internal.portId,
      )
      const quantity = joint.plan.kind === 'revolute' ? 'angle' : 'displacement'
      descriptors.push({
        channelId: makeChannelId(target, quantity),
        target,
        quantity,
        joint,
      })
      if (isMotorOutputJoint(joint)) {
        if (joint.plan.internal.portId === undefined) {
          throw new Error(
            `${partLabel(part.plan.device.instance.id, part.plan.part.path)} 的电机机械模型缺少输出轴端口`,
          )
        }
        descriptors.push({
          channelId: makeChannelId(target, 'shaftSpeed'),
          target,
          quantity: 'shaftSpeed',
          joint,
        })
      }
      continue
    }
    if (joint.plan.project === null) {
      continue
    }
    const target = joint.plan.project.targetB
    const quantity = joint.plan.kind === 'revolute' ? 'angle' : 'displacement'
    descriptors.push({
      channelId: makeChannelId(target, quantity),
      target,
      quantity,
      joint,
    })
  }
  return descriptors
}

function setupDefaultArmPositioning(
  context: PhysicsContext,
  joints: readonly JointRuntime[],
): void {
  for (const joint of joints) {
    if (joint.plan.kind === 'fixed') {
      continue
    }
    if (joint.plan.source !== 'project' || !isArmMechanism(joint)) {
      continue
    }
    const spec = resolvePositionMotor(context, joint)
    configurePositionMotor(joint, joint.plan.initialCoordinate, spec)
  }
}

export function buildJointContext(
  context: PhysicsContext,
  joints: readonly JointRuntime[],
): void {
  for (const joint of joints) {
    context.jointsByKey.set(joint.plan.key, joint)
    const localKey = localNameKey(joint.plan.deviceId, joint.plan.localName)
    context.byLocalName.set(localKey, joint)
    if (joint.plan.connectionId !== undefined) {
      context.byConnectionId.set(joint.plan.connectionId, joint)
    }
    if (joint.plan.internal !== null) {
      const internal = joint.plan.internal
      const partKeyValue = partKey(joint.plan.deviceId, internal.partPath)
      if (internal.portId !== undefined) {
        const target = targetWithPort(joint.plan.deviceId, internal.partPath, internal.portId)
        context.internalByPort.set(targetKey(target), joint)
      }
      const existing = context.internalByPart.get(partKeyValue)
      if (
        existing === undefined ||
        (existing.plan.internal?.portId === undefined && internal.portId !== undefined)
      ) {
        context.internalByPart.set(partKeyValue, joint)
      }
    }
    if (joint.plan.project !== null) {
      const project = joint.plan.project
      const anchorA = project.connection.a
      const anchorB = project.connection.b
      if (anchorA.portId !== undefined) {
        context.projectByAnchorPort.set(targetKey(project.targetA), joint)
      }
      if (anchorB.portId !== undefined) {
        context.projectByAnchorPort.set(targetKey(project.targetB), joint)
      }
      if (joint.plan.kind !== 'fixed') {
        context.projectByChildBody.set(joint.plan.bodyBId, joint)
      }
    }
  }
  buildWheelJointIndex(context, joints)
  context.signals = buildSignalDescriptors(joints)
  setupDefaultArmPositioning(context, joints)
}

export function applyTorquesForStep(context: PhysicsContext, dt: number): void {
  for (const joint of context.jointsByKey.values()) {
    applyTorqueStep(joint, dt)
  }
}
