import * as THREE from 'three/webgpu'
import type { Pose, Target, Vec3 } from '@edu/contracts'
import {
  clonePose,
  composePose,
  inverseTransformPoint,
  poseFromPointAndAxis,
  projectPointOnMount,
  quatConjugate,
  rotateVec3,
  transformPoint,
} from '@edu/device-model'
import type { PickHit } from './types'
import type { PortBinding, SceneBindings } from './binding'

export interface PickContext {
  canvas: HTMLCanvasElement
  camera: THREE.PerspectiveCamera
  bindings: SceneBindings
}

interface HelperPickInfo {
  kind: 'port' | 'mount'
  deviceId: string
  partKey: string
  portId: string
}

function readPickInfo(object: THREE.Object3D): HelperPickInfo | null {
  const value = object.userData.pick as HelperPickInfo | undefined
  return value === undefined ? null : value
}

function targetFor(part: { deviceId: string; partPath: string[] }, portId?: string): Target {
  if (portId === undefined) {
    return { deviceId: part.deviceId, partPath: [...part.partPath] }
  }
  return { deviceId: part.deviceId, partPath: [...part.partPath], portId }
}

function snapHit(
  bindings: SceneBindings,
  info: HelperPickInfo,
  worldPoint: Vec3,
): PickHit | null {
  const part = bindings.getPartByKey(info.partKey)
  const port = part?.ports.get(info.portId)
  if (part === undefined || port === undefined) return null
  if (port.spec.kind !== 'mechanical' || port.spec.mount === undefined) return null
  const offset = projectPointOnMount(port.spec, port.world, worldPoint)
  const localPosition = transformPoint(port.local, offset)
  const local: Pose = {
    position: localPosition,
    rotation: [...port.local.rotation],
  }
  const world = composePose(part.currentWorld, local)
  return {
    ...targetFor(part, port.portId),
    local,
    world,
    mount: port.spec.mount,
  }
}

function portHit(bindings: SceneBindings, info: HelperPickInfo): PickHit | null {
  const part = bindings.getPartByKey(info.partKey)
  const port: PortBinding | undefined = part?.ports.get(info.portId)
  if (part === undefined || port === undefined) return null
  return {
    ...targetFor(part, port.portId),
    local: clonePose(port.local),
    world: clonePose(port.world),
  }
}

export function pickAt(
  context: PickContext,
  point: { x: number, y: number },
  mode?: 'snap' | 'free',
  raycaster: THREE.Raycaster = new THREE.Raycaster(),
): PickHit | null {
  const canvas = context.canvas
  const rect = canvas.getBoundingClientRect()
  const width = rect.width > 0 ? rect.width : canvas.clientWidth
  const height = rect.height > 0 ? rect.height : canvas.clientHeight
  if (width <= 0 || height <= 0) return null
  const ndc = new THREE.Vector2((point.x / width) * 2 - 1, 1 - (point.y / height) * 2)
  context.camera.updateMatrixWorld()
  context.bindings.scene.updateMatrixWorld(true)
  raycaster.setFromCamera(ndc, context.camera)

  const pickMeshes = context.bindings.getPickMeshes()
  const partHits = raycaster.intersectObjects([...pickMeshes], false)
  const nearestPartHit = partHits[0] ?? null
  const helpers = context.bindings.getHelperObjects()
  const helperHits = raycaster.intersectObjects([...helpers], false)

  if (mode === 'snap') {
    for (const hit of helperHits) {
      const info = readPickInfo(hit.object)
      if (info === null || info.kind !== 'mount') continue
      if (nearestPartHit !== null && hit.distance > nearestPartHit.distance + 0.006) continue
      const snapped = snapHit(context.bindings, info, [hit.point.x, hit.point.y, hit.point.z])
      if (snapped !== null) return snapped
      break
    }
  }

  for (const hit of helperHits) {
    const info = readPickInfo(hit.object)
    if (info === null) continue
    if (nearestPartHit !== null && hit.distance > nearestPartHit.distance + 0.005) continue
    const result = portHit(context.bindings, info)
    if (result !== null) return result
    break
  }

  for (const hit of partHits) {
    const key = hit.object.userData.partKey as string | undefined
    const part = context.bindings.getPartByKey(key)
    if (part === undefined) continue
    if (hit.face === null || hit.face === undefined) continue
    const worldPoint: Vec3 = [hit.point.x, hit.point.y, hit.point.z]
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)
    const worldNormalVector = hit.face.normal.clone().applyMatrix3(normalMatrix).normalize()
    const worldNormal: Vec3 = [worldNormalVector.x, worldNormalVector.y, worldNormalVector.z]
    const localPoint = inverseTransformPoint(part.currentWorld, worldPoint)
    const localNormal = rotateVec3(quatConjugate(part.currentWorld.rotation), worldNormal)
    const local = poseFromPointAndAxis(localPoint, localNormal)
    const world = composePose(part.currentWorld, local)
    return {
      ...targetFor(part),
      local,
      world,
    }
  }
  return null
}
