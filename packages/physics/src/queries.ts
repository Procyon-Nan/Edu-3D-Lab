import RAPIER from '@dimforge/rapier3d-compat'
import type { ColliderHandle } from '@dimforge/rapier3d-compat'
import type { Reading, Target } from '@edu/contracts'
import {
  cloneTarget,
  normalizeVec3,
  targetKey,
  transformDirection,
  transformPoint,
} from '@edu/device-model'
import { bodyPose, partKey } from './bodies'
import {
  jointCoordinate,
  jointRelativeSpeed,
} from './joints'
import {
  addVec3,
  readVec3,
  scaleVec3,
  toRapierVector,
} from './math'
import type { Contact, PhysicsContext, ProbeHit } from './types'

interface ColliderPairTargets {
  targetA: Target
  targetB: Target
}

export class ContactTracker {
  private readonly activeColliderPairs = new Map<
    ColliderHandle,
    Map<ColliderHandle, ColliderPairTargets>
  >()
  private readonly activeTargetPairs = new Map<string, { a: Target; b: Target }>()
  private pending: Contact[] = []

  takeContacts(): Contact[] {
    const contacts = this.pending
    this.pending = []
    return contacts
  }

  processEvents(context: PhysicsContext, time: number): void {
    context.eventQueue.drainCollisionEvents((handle1, handle2, started) => {
      const binding1 = context.colliderByHandle.get(handle1)
      const binding2 = context.colliderByHandle.get(handle2)
      if (binding1 === undefined || binding2 === undefined) {
        throw new Error(`碰撞事件引用了未登记的碰撞体 ${String(handle1)} / ${String(handle2)}`)
      }
      const minHandle = handle1 < handle2 ? handle1 : handle2
      const maxHandle = handle1 < handle2 ? handle2 : handle1
      let inner = this.activeColliderPairs.get(minHandle)
      if (started) {
        if (inner === undefined) {
          inner = new Map()
          this.activeColliderPairs.set(minHandle, inner)
        }
        inner.set(maxHandle, {
          targetA: cloneTarget(binding1.part.plan.target),
          targetB: cloneTarget(binding2.part.plan.target),
        })
      } else if (inner !== undefined) {
        inner.delete(maxHandle)
        if (inner.size === 0) {
          this.activeColliderPairs.delete(minHandle)
        }
      }
    })

    const nextTargetPairs = new Map<string, { a: Target; b: Target }>()
    for (const inner of this.activeColliderPairs.values()) {
      for (const pair of inner.values()) {
        const keyA = targetKey(pair.targetA)
        const keyB = targetKey(pair.targetB)
        if (keyA === keyB) {
          continue
        }
        const canonical =
          keyA < keyB
            ? { key: `${keyA}\u0000${keyB}`, a: pair.targetA, b: pair.targetB }
            : { key: `${keyB}\u0000${keyA}`, a: pair.targetB, b: pair.targetA }
        if (!nextTargetPairs.has(canonical.key)) {
          nextTargetPairs.set(canonical.key, { a: canonical.a, b: canonical.b })
        }
      }
    }

    const entered: string[] = []
    const left: string[] = []
    for (const key of nextTargetPairs.keys()) {
      if (!this.activeTargetPairs.has(key)) {
        entered.push(key)
      }
    }
    for (const key of this.activeTargetPairs.keys()) {
      if (!nextTargetPairs.has(key)) {
        left.push(key)
      }
    }
    entered.sort()
    left.sort()
    for (const key of entered) {
      const pair = nextTargetPairs.get(key)!
      this.pending.push({
        a: cloneTarget(pair.a),
        b: cloneTarget(pair.b),
        phase: 'enter',
        time,
      })
    }
    for (const key of left) {
      const pair = this.activeTargetPairs.get(key)!
      this.pending.push({
        a: cloneTarget(pair.a),
        b: cloneTarget(pair.b),
        phase: 'leave',
        time,
      })
    }
    for (const key of left) {
      this.activeTargetPairs.delete(key)
    }
    for (const [key, pair] of nextTargetPairs) {
      this.activeTargetPairs.set(key, pair)
    }
  }
}

export function sampleSignals(context: PhysicsContext): Reading[] {
  const readings: Reading[] = []
  for (const signal of context.signals) {
    const value =
      signal.quantity === 'shaftSpeed'
        ? jointRelativeSpeed(signal.joint)
        : jointCoordinate(signal.joint)
    readings.push({
      channelId: signal.channelId,
      sample: { time: context.time, valid: true, value },
    })
  }
  return readings
}

export function queryProbe(
  context: PhysicsContext,
  target: Target,
  maxDistance?: number,
): ProbeHit | null {
  const part = context.partsByKey.get(partKey(target.deviceId, target.partPath))
  if (part === undefined) {
    throw new Error(
      `设备 "${target.deviceId}" 部件 ${JSON.stringify(target.partPath)} 未提供机械模型，无法执行探头查询`,
    )
  }
  const data = part.plan.model.data
  const emitterLocal =
    readVec3(data, 'emitterFaceLocal') ?? readVec3(data, 'emitterLocal')
  if (emitterLocal === undefined) {
    throw new Error(
      `设备 "${target.deviceId}" 部件 ${JSON.stringify(target.partPath)} 未定义探头发射点`,
    )
  }
  const sensingAxis = readVec3(data, 'sensingAxisLocal')
  if (sensingAxis === undefined) {
    throw new Error(
      `设备 "${target.deviceId}" 部件 ${JSON.stringify(target.partPath)} 未定义探头方向`,
    )
  }
  let distance = maxDistance
  if (distance === undefined) {
    for (const parameterName of ['sensingDistanceM', 'detectionDistanceM']) {
      const value = part.plan.part.parameters[parameterName]
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        distance = value
        break
      }
    }
  }
  if (distance === undefined || !Number.isFinite(distance) || distance <= 0) {
    throw new Error(
      `设备 "${target.deviceId}" 部件 ${JSON.stringify(target.partPath)} 未确定有效的探头探测距离`,
    )
  }
  const pose = bodyPose(part.primary.body)
  const origin = transformPoint(pose, emitterLocal)
  const direction = normalizeVec3(transformDirection(pose, sensingAxis))
  const ray = new RAPIER.Ray(toRapierVector(origin), toRapierVector(direction))
  const hit = context.world.castRay(
    ray,
    distance + 1e-6,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    (collider) => {
      if (collider.isSensor()) {
        return false
      }
      const binding = context.colliderByHandle.get(collider.handle)
      if (binding === undefined) {
        return false
      }
      return binding.part.plan.device.instance.id !== target.deviceId
    },
  )
  if (hit === null) {
    return null
  }
  const binding = context.colliderByHandle.get(hit.collider.handle)
  if (binding === undefined) {
    throw new Error(`探头命中未登记的碰撞体 ${String(hit.collider.handle)}`)
  }
  const hitDistance = Math.min(hit.timeOfImpact, distance)
  return {
    target: cloneTarget(binding.part.plan.target),
    distance: hitDistance,
    point: addVec3(origin, scaleVec3(direction, hitDistance)),
  }
}
