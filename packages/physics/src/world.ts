import RAPIER from '@dimforge/rapier3d-compat'
import type { BodyPose, ExperimentDesign, Id, Reading, Target, Vec3 } from '@edu/contracts'
import type { Connection } from '@edu/contracts'
import type { PhysicsHooks } from '@dimforge/rapier3d-compat'
import type { Drive, ResolvedDevice } from '@edu/device-model'
import { cloneTarget } from '@edu/device-model'
import { bodyPose, createRuntimeBodies, partKey, planParts } from './bodies'
import {
  applyDriveCommand,
  applyInitialJointStates,
  applyTorquesForStep,
  buildJointContext,
  createRuntimeJoints,
  planInternalJoints,
  planProjectJoints,
  resolveDrive,
  updateJointSpeeds,
} from './joints'
import { ContactTracker, queryProbe, sampleSignals } from './queries'
import type {
  ColliderBinding,
  Contact,
  JointConnection,
  JointPlan,
  Physics,
  PhysicsContext,
  PlannedBody,
  ProbeHit,
  ResolvedDrive,
} from './types'

const STANDARD_GRAVITY = 9.81
const MAX_STEP_SECONDS = 1 / 240
const MIN_STEP_SECONDS = MAX_STEP_SECONDS / 4
const TIME_EPSILON = 1e-12

let initPromise: Promise<void> | undefined

/** 初始化 Rapier 兼容版 WASM。调度器在调用 createPhysics 前等待一次即可。 */
export function initPhysics(): Promise<void> {
  if (initPromise === undefined) {
    initPromise = RAPIER.init()
  }
  return initPromise
}

interface PendingDrive {
  time: number
  value: number
  resolved: ResolvedDrive
  order: number
}

interface RuntimeState {
  context: PhysicsContext
  contacts: ContactTracker
  hooks: PhysicsHooks
}

function resolveGravity(initial: ExperimentDesign['initial']): number {
  const raw = initial.environment.gravity
  if (raw === undefined) {
    return STANDARD_GRAVITY
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    throw new Error('环境参数 "gravity" 必须是非负有限数值')
  }
  return raw
}

function buildRuntime(
  devices: readonly ResolvedDevice[],
  jointConnections: readonly JointConnection[],
  initial: ExperimentDesign['initial'],
): RuntimeState {
  const planned = planParts(devices)
  const internalPlans = planInternalJoints(planned, initial)
  const projectPlans = planProjectJoints(planned, jointConnections, initial)
  const allPlans = [...internalPlans, ...projectPlans]
  applyInitialJointStates(planned, allPlans)

  const gravity = resolveGravity(initial)
  const world = new RAPIER.World({ x: 0, y: -gravity, z: 0 })
  world.integrationParameters.normalizedPredictionDistance = 0.0005
  world.integrationParameters.normalizedAllowedLinearError = 0.0005
  world.integrationParameters.numSolverIterations = 8
  const fixedClusterByBody = computeFixedClusters(planned.bodies, allPlans)
  const created = createRuntimeBodies(world, planned)
  const jointRuntimes = createRuntimeJoints(world, allPlans, created.bodyById)
  world.timestep = 0
  world.step()

  const devicesById = new Map<Id, ResolvedDevice>()
  for (const device of devices) {
    devicesById.set(device.instance.id, device)
  }

  const context: PhysicsContext = {
    world,
    eventQueue: new RAPIER.EventQueue(true),
    gravity,
    devicesById,
    partsByKey: created.partsByKey,
    bodyById: created.bodyById,
    bodyByHandle: created.bodyByHandle,
    colliderByHandle: created.colliderByHandle,
    fixedClusterByBody,
    jointsByKey: new Map(),
    internalByPort: new Map(),
    internalByPart: new Map(),
    projectByAnchorPort: new Map(),
    projectByChildBody: new Map(),
    byLocalName: new Map(),
    byConnectionId: new Map(),
    wheelJoint: new Map(),
    signals: [],
    initial,
    time: 0,
  }
  buildJointContext(context, jointRuntimes)
  const hooks: PhysicsHooks = {
    filterContactPair(collider1, collider2) {
      const first = context.colliderByHandle.get(collider1)
      const second = context.colliderByHandle.get(collider2)
      if (first === undefined || second === undefined) {
        return null
      }
      if (sameCollisionCluster(context, first, second)) {
        return null
      }
      return RAPIER.SolverFlags.COMPUTE_IMPULSE
    },
    filterIntersectionPair(collider1, collider2) {
      const first = context.colliderByHandle.get(collider1)
      const second = context.colliderByHandle.get(collider2)
      if (first === undefined || second === undefined) {
        return false
      }
      return !sameCollisionCluster(context, first, second)
    },
  }
  return { context, contacts: new ContactTracker(), hooks }
}

function sameCollisionCluster(
  context: PhysicsContext,
  first: ColliderBinding,
  second: ColliderBinding,
): boolean {
  if (
    first.part.plan.device.instance.id ===
    second.part.plan.device.instance.id
  ) {
    return true
  }
  const clusterA = context.fixedClusterByBody.get(first.body.plan.id)
  const clusterB = context.fixedClusterByBody.get(second.body.plan.id)
  return clusterA !== undefined && clusterA === clusterB
}

function computeFixedClusters(
  bodies: readonly PlannedBody[],
  joints: readonly JointPlan[],
): Map<number, number> {
  const parent = new Map<number, number>()
  for (const body of bodies) {
    parent.set(body.id, body.id)
  }
  const find = (id: number): number => {
    let root = id
    while (parent.get(root) !== root) {
      root = parent.get(root)!
    }
    let current = id
    while (parent.get(current) !== root) {
      const next = parent.get(current)!
      parent.set(current, root)
      current = next
    }
    return root
  }
  for (const joint of joints) {
    if (joint.kind !== 'fixed') {
      continue
    }
    const rootA = find(joint.bodyAId)
    const rootB = find(joint.bodyBId)
    if (rootA !== rootB) {
      parent.set(rootA, rootB)
    }
  }
  const clusters = new Map<number, number>()
  for (const body of bodies) {
    clusters.set(body.id, find(body.id))
  }
  return clusters
}

function releaseRuntime(runtime: RuntimeState): void {
  runtime.context.world.free()
  runtime.context.eventQueue.free()
}

function samplePoses(context: PhysicsContext): BodyPose[] {
  const poses: BodyPose[] = []
  for (const part of context.partsByKey.values()) {
    poses.push({
      target: cloneTarget(part.plan.target),
      pose: bodyPose(part.primary.body),
    })
  }
  return poses
}

class PhysicsImpl implements Physics {
  private readonly devices: readonly ResolvedDevice[]
  private readonly joints: readonly JointConnection[]
  private readonly initial: ExperimentDesign['initial']
  private runtime: RuntimeState | null
  private pendingDrives: PendingDrive[] = []
  private driveOrder = 0
  private pendingTime = 0
  private physicsTime = 0

  constructor(
    devices: readonly ResolvedDevice[],
    joints: readonly JointConnection[],
    initial: ExperimentDesign['initial'],
  ) {
    this.devices = [...devices]
    this.joints = [...joints]
    this.initial = initial
    this.runtime = buildRuntime(this.devices, this.joints, this.initial)
  }

  private requireRuntime(): RuntimeState {
    if (this.runtime === null) {
      throw new Error('物理世界已释放')
    }
    return this.runtime
  }

  advance(until: number, drives: Drive[]): void {
    if (!Number.isFinite(until)) {
      throw new RangeError('物理推进目标时刻必须是有限数值')
    }
    const runtime = this.requireRuntime()
    const context = runtime.context
    if (until < context.time - TIME_EPSILON) {
      throw new RangeError(`物理推进目标时刻 ${until} 早于当前时刻 ${context.time}`)
    }
    for (const drive of drives) {
      if (!Number.isFinite(drive.time)) {
        throw new RangeError('驱动事件时刻必须是有限数值')
      }
      if (!Number.isFinite(drive.value)) {
        throw new RangeError('驱动事件数值必须是有限数值')
      }
      this.pendingDrives.push({
        time: drive.time,
        value: drive.value,
        resolved: resolveDrive(context, drive.target),
        order: this.driveOrder,
      })
      this.driveOrder += 1
    }
    if (this.pendingDrives.length > 1) {
      this.pendingDrives.sort((a, b) => a.time - b.time || a.order - b.order)
    }
    while (
      this.pendingDrives.length > 0 &&
      this.pendingDrives[0]!.time <= until + TIME_EPSILON
    ) {
      const item = this.pendingDrives[0]!
      if (item.time > context.time + TIME_EPSILON) {
        this.advanceTo(context, runtime.contacts, runtime.hooks, item.time)
      }
      this.pendingDrives.shift()
      applyDriveCommand(context, item.resolved, item.value)
    }
    this.advanceTo(context, runtime.contacts, runtime.hooks, until)
  }

  private advanceTo(
    context: PhysicsContext,
    contacts: ContactTracker,
    hooks: PhysicsHooks,
    target: number,
  ): void {
    const delta = target - context.time
    if (delta <= TIME_EPSILON) {
      context.time = target
      return
    }
    this.pendingTime += delta
    context.time = target
    if (this.pendingTime < MIN_STEP_SECONDS - TIME_EPSILON) {
      return
    }
    const steps = Math.max(
      1,
      Math.ceil(this.pendingTime / MAX_STEP_SECONDS - 1e-9),
    )
    const dt = this.pendingTime / steps
    this.pendingTime = 0
    for (let step = 0; step < steps; step += 1) {
      this.physicsTime += dt
      context.world.timestep = dt
      applyTorquesForStep(context, dt)
      context.world.step(context.eventQueue, hooks)
      updateJointSpeeds(context, dt)
      contacts.processEvents(context, this.physicsTime)
    }
  }

  setPosition(target: Target, [x, y, z]: Vec3): void {
    const { context } = this.requireRuntime()
    const key = partKey(target.deviceId, target.partPath)
    const part = context.partsByKey.get(key)
    if (!part) throw new Error(`找不到要移动的刚体 ${key}`)
    const { body } = part.primary
    body.setTranslation({ x, y, z }, true)
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    body.setAngvel({ x: 0, y: 0, z: 0 }, true)
  }

  sampleSignals(): Reading[] {
    return sampleSignals(this.requireRuntime().context)
  }

  sample(): { poses: BodyPose[]; contacts: Contact[]; signals: Reading[] } {
    const runtime = this.requireRuntime()
    return {
      poses: samplePoses(runtime.context),
      contacts: runtime.contacts.takeContacts(),
      signals: sampleSignals(runtime.context),
    }
  }

  queryProbe(target: Target, maxDistance?: number): ProbeHit | null {
    const runtime = this.requireRuntime()
    return queryProbe(runtime.context, target, maxDistance)
  }

  reset(): void {
    const runtime = this.requireRuntime()
    releaseRuntime(runtime)
    this.pendingDrives = []
    this.driveOrder = 0
    this.pendingTime = 0
    this.physicsTime = 0
    this.runtime = buildRuntime(this.devices, this.joints, this.initial)
  }

  dispose(): void {
    if (this.runtime === null) {
      return
    }
    releaseRuntime(this.runtime)
    this.runtime = null
    this.pendingDrives = []
    this.pendingTime = 0
    this.physicsTime = 0
  }
}

export function createPhysics(
  devices: ResolvedDevice[],
  joints: Extract<Connection, { kind: 'joint' }>[],
  initial: ExperimentDesign['initial'],
): Physics {
  return new PhysicsImpl(devices, joints, initial)
}
