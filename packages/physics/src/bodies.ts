import RAPIER from '@dimforge/rapier3d-compat'
import type {
  Collider,
  ColliderDesc,
  RigidBody,
  RigidBodyDesc,
  RigidBodyHandle,
  ColliderHandle,
  World,
} from '@dimforge/rapier3d-compat'
import type { Id, Pose, Vec3 } from '@edu/contracts'
import type { ResolvedDevice, ResolvedPart } from '@edu/device-model'
import {
  clonePose,
  composePose,
  invertPose,
  pathKey,
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
} from '@edu/device-model'
import type {
  BodyRuntime,
  ColliderBinding,
  PartRuntime,
  PlannedBody,
  PlannedPart,
} from './types'
import { findMechanicalModel, type MechanicalColliderSpec } from './mechanicalModels'
import {
  distanceVec3,
  fromRapierRotation,
  readNumber,
  readString,
  readVec3,
  toRapierRotation,
  toRapierVector,
} from './math'

const IDENTITY_ROTATION: Pose['rotation'] = [0, 0, 0, 1]

const SECONDARY_MASS_SHARE = 0.1

export interface PlannedScene {
  parts: PlannedPart[]
  bodies: PlannedBody[]
  bodyById: Map<number, PlannedBody>
  partsByKey: Map<string, PlannedPart>
}

export function partKey(deviceId: Id, partPath: readonly string[]): string {
  return `${deviceId}\u0000${pathKey(partPath)}`
}

function partLabel(deviceId: Id, partPath: readonly string[]): string {
  return `设备 "${deviceId}" 部件 ${pathKey(partPath)}`
}

export function bodyPose(body: RigidBody): Pose {
  const translation = body.translation()
  const rotation = body.rotation()
  return {
    position: [translation.x, translation.y, translation.z],
    rotation: fromRapierRotation(rotation),
  }
}

export function bodyRotation(body: RigidBody): Pose['rotation'] {
  return fromRapierRotation(body.rotation())
}

function shapeCollider(shape: MechanicalColliderSpec['shape']): {
  desc: ColliderDesc
  axisRotation: Pose['rotation'] | undefined
} {
  if (shape.kind === 'box') {
    return {
      desc: RAPIER.ColliderDesc.cuboid(shape.size[0] / 2, shape.size[1] / 2, shape.size[2] / 2),
      axisRotation: undefined,
    }
  }
  if (shape.kind === 'sphere') {
    return { desc: RAPIER.ColliderDesc.ball(shape.radius), axisRotation: undefined }
  }
  let axisRotation: Pose['rotation'] | undefined
  if (shape.axis === 'x') {
    axisRotation = quatFromAxisAngle([0, 0, 1], Math.PI / 2)
  } else if (shape.axis === 'z') {
    axisRotation = quatFromAxisAngle([1, 0, 0], Math.PI / 2)
  }
  return {
    desc: RAPIER.ColliderDesc.cylinder(shape.height / 2, shape.radius),
    axisRotation,
  }
}

function createColliderDesc(spec: MechanicalColliderSpec): ColliderDesc {
  const { desc, axisRotation } = shapeCollider(spec.shape)
  const rotation =
    axisRotation === undefined
      ? spec.local.rotation
      : quatNormalize(quatMultiply(spec.local.rotation, axisRotation))
  return desc
    .setTranslation(spec.local.position[0], spec.local.position[1], spec.local.position[2])
    .setRotation(toRapierRotation(rotation))
}

export function planParts(devices: readonly ResolvedDevice[]): PlannedScene {
  const parts: PlannedPart[] = []
  const bodies: PlannedBody[] = []
  const bodyById = new Map<number, PlannedBody>()
  const partsByKey = new Map<string, PlannedPart>()
  let nextBodyId = 0

  const addBody = (
    partIndex: number,
    label: string,
    localPose: Pose,
    part: ResolvedPart,
    dynamic: boolean,
    massKg: number,
    centerOfMass: Vec3,
    inertiaKgm2: Vec3 | undefined,
    friction: number,
    restitution: number,
    angularDamping: number,
    colliders: MechanicalColliderSpec[],
  ): number => {
    const id = nextBodyId
    nextBodyId += 1
    const restWorld = composePose(part.world, localPose)
    const body: PlannedBody = {
      id,
      partIndex,
      label,
      localPose: clonePose(localPose),
      restWorld: clonePose(restWorld),
      initialWorld: clonePose(restWorld),
      dynamic,
      massKg,
      centerOfMass: [...centerOfMass],
      inertiaKgm2,
      friction,
      restitution,
      angularDamping,
      colliders,
    }
    bodies.push(body)
    bodyById.set(id, body)
    return id
  }

  for (const device of devices) {
    for (const part of device.parts) {
      const depthModel = part.definition.models[device.depth]
      if (depthModel === undefined) {
        throw new Error(
          `${partLabel(device.instance.id, part.path)} 缺少深度 "${device.depth}" 的模型`,
        )
      }
      if (depthModel.mechanical === undefined) {
        continue
      }
      const mechanicalRef = depthModel.mechanical
      const model = findMechanicalModel(mechanicalRef)
      if (model === undefined) {
        throw new Error(
          `${partLabel(device.instance.id, part.path)} 的机械模型 "${mechanicalRef.assetId}@${mechanicalRef.version}" 未在物理内核登记`,
        )
      }

      const partIndex = parts.length
      const key = partKey(device.instance.id, part.path)
      const childKeys = new Set(part.definition.parts.map((child) => child.key))
      const internalJointSpecs = model.joints.filter(
        (joint) => !childKeys.has(joint.bodyA) && !childKeys.has(joint.bodyB),
      )
      const primaryLabel =
        internalJointSpecs.length > 0 ? internalJointSpecs[0]!.bodyA : 'primary'
      const labels: string[] = [primaryLabel]
      for (const joint of internalJointSpecs) {
        for (const label of [joint.bodyA, joint.bodyB]) {
          if (!labels.includes(label)) {
            labels.push(label)
          }
        }
      }
      const secondaryLabels = labels.filter((label) => label !== primaryLabel)
      const localPoseByLabel = new Map<string, Pose>()
      localPoseByLabel.set(primaryLabel, {
        position: [0, 0, 0],
        rotation: [...IDENTITY_ROTATION],
      })
      for (const label of secondaryLabels) {
        const joint =
          internalJointSpecs.find((item) => item.bodyB === label) ??
          internalJointSpecs.find((item) => item.bodyA === label)
        const position: Vec3 = joint === undefined ? [0, 0, 0] : [...joint.anchor]
        localPoseByLabel.set(label, {
          position,
          rotation: [...IDENTITY_ROTATION],
        })
      }

      const colliderLists = new Map<string, MechanicalColliderSpec[]>()
      for (const label of labels) {
        colliderLists.set(label, [])
      }
      for (const collider of depthModel.colliders ?? model.colliders) {
        const ownerLabel = secondaryLabels.includes(collider.id) ? collider.id : primaryLabel
        const ownerPose = localPoseByLabel.get(ownerLabel)!
        const local = composePose(invertPose(ownerPose), collider.local)
        colliderLists.get(ownerLabel)!.push({ ...collider, local })
      }
      if (model.kind === 'container') {
        const halfExtents = readVec3(model.data, 'interiorHalfExtentsM')
        const center = readVec3(model.data, 'placementZoneLocalCenter')
        if (halfExtents !== undefined && center !== undefined) {
          colliderLists.get(primaryLabel)!.push({
            id: 'placement-zone',
            shape: {
              kind: 'box',
              size: [halfExtents[0] * 2, halfExtents[1] * 2, halfExtents[2] * 2],
            },
            local: {
              position: center,
              rotation: [...IDENTITY_ROTATION],
            },
            sensor: true,
            friction: 0,
            restitution: 0,
          })
        }
      }

      const hasSplit = secondaryLabels.length > 0
      const totalSecondaryShare = hasSplit ? SECONDARY_MASS_SHARE : 0
      const secondaryShare = hasSplit ? totalSecondaryShare / secondaryLabels.length : 0
      const dynamic = !model.static
      const friction = model.materialProperties.friction
      const restitution = model.materialProperties.restitution
      const reflectedRotorInertia =
        model.kind === 'motor'
          ? (() => {
              const rotor = readNumber(model.data, 'rotorInertiaKgm2')
              const ratio = readNumber(model.data, 'gearRatio')
              if (rotor === undefined || ratio === undefined) {
                return undefined
              }
              return rotor * ratio * ratio
            })()
          : undefined
      const viscousDamping = readNumber(model.data, 'viscousDampingNmsRad')
      const outputBody = readString(model.data, 'outputBody')

      const primaryBodyId = addBody(
        partIndex,
        primaryLabel,
        localPoseByLabel.get(primaryLabel)!,
        part,
        dynamic,
        model.massKg * (1 - totalSecondaryShare),
        model.centerOfMass,
        model.inertiaKgm2 === undefined ? undefined : [...model.inertiaKgm2],
        friction,
        restitution,
        0,
        colliderLists.get(primaryLabel)!,
      )
      const bodyIds: number[] = [primaryBodyId]
      const bodyIdByLabel = new Map<string, number>([[primaryLabel, primaryBodyId]])
      for (const label of secondaryLabels) {
        let secondaryInertia: Vec3 | undefined
        if (model.inertiaKgm2 !== undefined) {
          if (
            model.kind === 'motor' &&
            (outputBody === undefined || outputBody === label) &&
            reflectedRotorInertia !== undefined
          ) {
            secondaryInertia = [
              reflectedRotorInertia,
              reflectedRotorInertia,
              reflectedRotorInertia,
            ]
          } else {
            secondaryInertia = [
              model.inertiaKgm2[0] * secondaryShare,
              model.inertiaKgm2[1] * secondaryShare,
              model.inertiaKgm2[2] * secondaryShare,
            ]
          }
        }
        let angularDamping = 0
        if (
          model.kind === 'motor' &&
          (outputBody === undefined || outputBody === label) &&
          reflectedRotorInertia !== undefined &&
          reflectedRotorInertia > 0 &&
          viscousDamping !== undefined
        ) {
          angularDamping = viscousDamping / reflectedRotorInertia
        }
        const bodyId = addBody(
          partIndex,
          label,
          localPoseByLabel.get(label)!,
          part,
          dynamic,
          model.massKg * secondaryShare,
          [0, 0, 0],
          secondaryInertia,
          friction,
          restitution,
          angularDamping,
          colliderLists.get(label)!,
        )
        bodyIds.push(bodyId)
        bodyIdByLabel.set(label, bodyId)
      }

      const portBodyId = new Map<string, number>()
      for (const port of part.definition.ports) {
        portBodyId.set(port.id, primaryBodyId)
      }
      for (const joint of internalJointSpecs) {
        if (joint.portB !== undefined && portBodyId.has(joint.portB)) {
          const bodyId = bodyIdByLabel.get(joint.bodyB)
          if (bodyId !== undefined) {
            portBodyId.set(joint.portB, bodyId)
          }
        }
      }
      const firstSecondaryBodyId =
        secondaryLabels.length > 0 ? bodyIdByLabel.get(secondaryLabels[0]!) : undefined
      if (firstSecondaryBodyId !== undefined) {
        for (const dataKey of ['outputPort', 'hornPort', 'knobPort']) {
          const portId = readString(model.data, dataKey)
          if (portId !== undefined && portBodyId.has(portId)) {
            portBodyId.set(portId, firstSecondaryBodyId)
          }
        }
      }
      let secondaryPortId: string | undefined
      for (const dataKey of ['outputPort', 'hornPort', 'knobPort']) {
        const portId = readString(model.data, dataKey)
        if (
          portId !== undefined &&
          firstSecondaryBodyId !== undefined &&
          portBodyId.get(portId) === firstSecondaryBodyId
        ) {
          secondaryPortId = portId
          break
        }
      }
      if (secondaryPortId === undefined && internalJointSpecs[0] !== undefined) {
        const candidate = internalJointSpecs[0].portB ?? internalJointSpecs[0].portA
        if (
          candidate !== undefined &&
          firstSecondaryBodyId !== undefined &&
          portBodyId.get(candidate) === firstSecondaryBodyId
        ) {
          secondaryPortId = candidate
        }
      }

      const plannedPart: PlannedPart = {
        index: partIndex,
        key,
        device,
        part,
        model,
        target: { deviceId: device.instance.id, partPath: [...part.path] },
        primaryLabel,
        bodyIds,
        bodyIdByLabel,
        portBodyId,
        internalJointSpecs,
        secondaryPortId,
      }
      parts.push(plannedPart)
      partsByKey.set(key, plannedPart)
    }
  }

  return { parts, bodies, bodyById, partsByKey }
}

export class PartRuntimeImpl implements PartRuntime {
  readonly plan: PlannedPart
  readonly bodies = new Map<string, BodyRuntime>()
  primary!: BodyRuntime

  constructor(plan: PlannedPart) {
    this.plan = plan
  }
}

export interface CreatedBodies {
  parts: PartRuntime[]
  partsByKey: Map<string, PartRuntime>
  bodyById: Map<number, BodyRuntime>
  bodyByHandle: Map<RigidBodyHandle, BodyRuntime>
  colliderByHandle: Map<ColliderHandle, ColliderBinding>
}

export function createRuntimeBodies(
  world: World,
  planned: PlannedScene,
): CreatedBodies {
  const created = new Map<number, { body: RigidBody; handle: RigidBodyHandle }>()
  for (const plan of planned.bodies) {
    const pose = plan.initialWorld
    let desc: RigidBodyDesc
    if (plan.dynamic) {
      if (plan.inertiaKgm2 === undefined) {
        const part = planned.parts[plan.partIndex]!
        throw new Error(
          `${partLabel(part.device.instance.id, part.part.path)} 的动态机械模型缺少惯性张量`,
        )
      }
      desc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pose.position[0], pose.position[1], pose.position[2])
        .setRotation(toRapierRotation(pose.rotation))
        .setAdditionalMassProperties(
          plan.massKg,
          toRapierVector(plan.centerOfMass),
          toRapierVector(plan.inertiaKgm2),
          { x: 0, y: 0, z: 0, w: 1 },
        )
        .setCanSleep(false)
      if (plan.angularDamping > 0) {
        desc = desc.setAngularDamping(plan.angularDamping)
      }
    } else {
      desc = RAPIER.RigidBodyDesc.fixed()
        .setTranslation(pose.position[0], pose.position[1], pose.position[2])
        .setRotation(toRapierRotation(pose.rotation))
    }
    const body = world.createRigidBody(desc)
    created.set(plan.id, { body, handle: body.handle })
  }

  const partRuntimeByIndex = new Map<number, PartRuntimeImpl>()
  const parts: PartRuntime[] = []
  for (const partPlan of planned.parts) {
    const runtime = new PartRuntimeImpl(partPlan)
    partRuntimeByIndex.set(partPlan.index, runtime)
    parts.push(runtime)
  }

  const bodyById = new Map<number, BodyRuntime>()
  const bodyByHandle = new Map<RigidBodyHandle, BodyRuntime>()
  for (const bodyPlan of planned.bodies) {
    const partRuntime = partRuntimeByIndex.get(bodyPlan.partIndex)
    if (partRuntime === undefined) {
      throw new Error(`刚体计划 ${bodyPlan.id} 缺少所属部件 ${bodyPlan.partIndex}`)
    }
    const createdBody = created.get(bodyPlan.id)
    if (createdBody === undefined) {
      throw new Error(`刚体计划 ${bodyPlan.id} 未创建 Rapier 刚体`)
    }
    const runtime: BodyRuntime = {
      plan: bodyPlan,
      part: partRuntime,
      body: createdBody.body,
      handle: createdBody.handle,
    }
    partRuntime.bodies.set(bodyPlan.label, runtime)
    if (bodyPlan.label === partRuntime.plan.primaryLabel) {
      partRuntime.primary = runtime
    }
    bodyById.set(bodyPlan.id, runtime)
    bodyByHandle.set(runtime.handle, runtime)
  }

  const colliderByHandle = new Map<ColliderHandle, ColliderBinding>()
  for (const bodyPlan of planned.bodies) {
    const runtime = bodyById.get(bodyPlan.id)!
    for (const colliderSpec of bodyPlan.colliders) {
      let desc = createColliderDesc(colliderSpec)
      desc = desc
        .setDensity(0)
        .setFriction(colliderSpec.friction ?? bodyPlan.friction)
        .setRestitution(colliderSpec.restitution ?? bodyPlan.restitution)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
        .setActiveHooks(
          RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS |
            RAPIER.ActiveHooks.FILTER_INTERSECTION_PAIRS,
        )
      if (colliderSpec.sensor === true) {
        desc = desc.setSensor(true)
      }
      const collider: Collider = world.createCollider(desc, runtime.body)
      colliderByHandle.set(collider.handle, { body: runtime, part: runtime.part })
    }
    if (bodyPlan.dynamic) {
      runtime.body.recomputeMassPropertiesFromColliders()
    }
  }

  const partsByKey = new Map<string, PartRuntime>()
  for (const part of parts) {
    partsByKey.set(part.plan.key, part)
  }
  return { parts, partsByKey, bodyById, bodyByHandle, colliderByHandle }
}

export function matchesAnchorPosition(body: PlannedBody, position: Vec3): boolean {
  return distanceVec3(body.localPose.position, position) < 1e-6
}
