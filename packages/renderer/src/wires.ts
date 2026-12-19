import * as THREE from 'three/webgpu'
import type { Connection, Endpoint, Id, Vec3 } from '@edu/contracts'
import { inverseTransformPoint } from '@edu/device-model'
import type { DetailLevel } from './types'
import type { ResourceStore, ResourceScope } from './resources'
import { partKey, type PartBinding, type PortBinding, type SceneBindings } from './binding'
import { wireMaterialId } from './palette'
import { clamp } from './math'
import { routeWire, type RouteBox } from './routing'

type WireConnection = Extract<Connection, { kind: 'wire' }>

interface WireBinding {
  id: Id
  connection: WireConnection
  group: THREE.Group
  tube: THREE.Mesh | null
  tubeGeometry: THREE.TubeGeometry | null
  caps: THREE.Mesh[]
  material: THREE.Material
  ownedMaterial: THREE.Material | null
  route: { a: Vec3; b: Vec3; revision: number } | null
  radius: number
  routeLane: number
}

// 端帽半径为线径半径的 1.45 倍。端点移动在半径的四分之一内时仍完整覆盖导线端部。
function withinCap(previous: Vec3, point: Vec3, radius: number): boolean {
  const x = previous[0] - point[0]
  const y = previous[1] - point[1]
  const z = previous[2] - point[2]
  return x * x + y * y + z * z <= radius * radius / 16
}

function hashString(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export class WireLayer {
  private readonly wires = new Map<Id, WireBinding>()
  private scope: ResourceScope
  private detail: DetailLevel
  private nextRouteLane = 0
  private boxesRevision = -1
  private obstacleBoxes: RouteBox[] = []

  constructor(
    private readonly scene: THREE.Scene,
    private readonly bindings: SceneBindings,
    private readonly resources: ResourceStore,
    detail: DetailLevel,
  ) {
    this.detail = detail
    this.scope = this.resources.createScope('wires', detail)
  }

  private getRouteBoxes(): readonly RouteBox[] {
    const revision = this.bindings.structureRevision
    if (this.boxesRevision !== revision) {
      this.obstacleBoxes = this.bindings.visiblePartBoxes()
      this.boxesRevision = revision
    }
    return this.obstacleBoxes
  }

  setDetail(detail: DetailLevel): void {
    if (detail === this.detail) return
    this.clear()
    this.scope.release()
    this.detail = detail
    this.scope = this.resources.createScope('wires', detail)
  }

  sync(design: { connections: Connection[] }): void {
    const activeIds = new Set<Id>()
    for (const connection of design.connections) {
      if (connection.kind !== 'wire') continue
      activeIds.add(connection.id)
      const existing = this.wires.get(connection.id)
      if (existing && existing.connection.parameters.color === connection.parameters.color
          && existing.connection.parameters.lead === connection.parameters.lead) {
        existing.connection = connection
        this.refreshWire(existing)
      } else {
        if (existing) this.removeWire(connection.id)
        this.createWire(connection)
      }
    }
    for (const id of [...this.wires.keys()]) {
      if (!activeIds.has(id)) this.removeWire(id)
    }
  }

  refreshPositions(): void {
    for (const binding of this.wires.values()) {
      this.refreshWire(binding)
    }
  }

  removeForDevices(deviceIds: readonly Id[]): void {
    const changed = new Set(deviceIds)
    for (const [id, binding] of [...this.wires]) {
      if (
        changed.has(binding.connection.a.deviceId) ||
        changed.has(binding.connection.b.deviceId)
      ) {
        this.removeWire(id)
      }
    }
  }

  private createWire(connection: WireConnection): void {
    const group = new THREE.Group()
    group.name = `wire:${connection.id}`
    group.userData.wire = true
    const materialId = wireMaterialId(connection.parameters.color)
    let ownedMaterial: THREE.Material | null = null
    let material: THREE.Material
    const rawColor = connection.parameters.color
    if (typeof rawColor === 'string' && /^#[0-9a-f]{6}$/i.test(rawColor)) {
      material = new THREE.MeshPhysicalMaterial({
        color: rawColor,
        roughness: 0.44,
        metalness: 0,
        clearcoat: 0.16,
        clearcoatRoughness: 0.38,
      })
      ownedMaterial = material
    } else {
      material = this.scope.material(materialId)
    }
    const binding: WireBinding = {
      id: connection.id,
      connection,
      group,
      tube: null,
      tubeGeometry: null,
      caps: [],
      material,
      ownedMaterial,
      route: null,
      radius: 0.00085,
      routeLane: this.nextRouteLane++ % 4,
    }
    this.wires.set(connection.id, binding)
    this.refreshWire(binding)
  }

  private removeWire(id: Id): void {
    const binding = this.wires.get(id)
    if (binding === undefined) return
    if (binding.tubeGeometry !== null) binding.tubeGeometry.dispose()
    if (binding.group.parent !== null) binding.group.parent.remove(binding.group)
    if (binding.ownedMaterial !== null) binding.ownedMaterial.dispose()
    this.wires.delete(id)
  }

  clear(): void {
    for (const id of [...this.wires.keys()]) this.removeWire(id)
    this.nextRouteLane = 0
  }

  dispose(): void {
    this.clear()
    this.scope.release()
  }

  private resolvePort(endpoint: Endpoint): { port: PortBinding; part: PartBinding } {
    const part = this.bindings.findPart(endpoint.deviceId, endpoint.partPath)
    const port = part?.ports.get(endpoint.portId)
    if (part === undefined || port === undefined) {
      throw new Error(
        `导线端点不存在：设备 "${endpoint.deviceId}" 部件 ${JSON.stringify(endpoint.partPath)} 端口 "${endpoint.portId}"`,
      )
    }
    return { port, part }
  }

  private refreshWire(binding: WireBinding): void {
    const { connection } = binding
    const { a, b } = connection
    const portA = this.resolvePort(a)
    const portB = this.resolvePort(b)
    binding.group.visible = this.bindings.isVisible(portA.part) && this.bindings.isVisible(portB.part)
    const sameDevice = a.deviceId === b.deviceId
    const device = sameDevice ? this.bindings.findDevice(a.deviceId) : undefined
    const parentedToRoot = device !== undefined
    const parent: THREE.Object3D = parentedToRoot ? device.root.group : this.scene
    const rootPose = parentedToRoot ? device.root.currentWorld : null

    const worldA = portA.port.world.position
    const worldB = portB.port.world.position
    // 同一设备上的导线在设备局部空间布线，车身平移和倾斜由父节点统一处理。
    const pointA = rootPose ? inverseTransformPoint(rootPose, worldA) : [...worldA] as Vec3
    const pointB = rootPose ? inverseTransformPoint(rootPose, worldB) : [...worldB] as Vec3
    const route = binding.route
    const revision = this.bindings.structureRevision
    if (route && route.revision === revision && binding.group.parent === parent &&
        withinCap(route.a, pointA, binding.radius) && withinCap(route.b, pointB, binding.radius)) {
      return
    }
    binding.route = { a: pointA, b: pointB, revision }

    if (binding.tube !== null) {
      binding.tube.removeFromParent()
      binding.tube = null
    }
    if (binding.tubeGeometry !== null) {
      binding.tubeGeometry.dispose()
      binding.tubeGeometry = null
    }
    for (const cap of binding.caps) cap.removeFromParent()
    binding.caps = []

    if (binding.group.parent !== parent) {
      if (binding.group.parent !== null) binding.group.parent.remove(binding.group)
      parent.add(binding.group)
    }

    const colorName = connection.parameters.color
    const isLead = connection.parameters.lead === true
    const isPower =
      typeof colorName === 'string' && ['red', 'black'].includes(colorName.toLowerCase())
    const wireRadius = isPower ? 0.00125 : 0.00085
    const radius = isLead ? 0.00055 : wireRadius
    binding.radius = radius

    const delta: Vec3 = [pointB[0] - pointA[0], pointB[1] - pointA[1], pointB[2] - pointA[2]]
    const distance = Math.hypot(delta[0], delta[1], delta[2])
    const naturalPoints = buildNaturalControlPoints(
      pointA,
      pointB,
      [0, 1, 0],
      connection.id,
      isLead,
      distance,
    )
    let routedPoints: Vec3[] | null = null
    if (!parentedToRoot) {
      routedPoints = routeWire({
        id: connection.id,
        worldA: [worldA[0], worldA[1], worldA[2]],
        worldB: [worldB[0], worldB[1], worldB[2]],
        ownKeyA: partKey(a.deviceId, a.partPath),
        ownKeyB: partKey(b.deviceId, b.partPath),
        radius,
        lane: binding.routeLane,
        sameDevice,
        naturalPoints,
        boxes: this.getRouteBoxes(),
      })
    }
    const curve = new THREE.CatmullRomCurve3(
      (routedPoints ?? naturalPoints).map((point) => new THREE.Vector3(point[0], point[1], point[2])),
      false,
      'centripetal',
      0.5,
    )
    const pathLength = routedPoints === null ? distance : curve.getLength()
    const tubularSegments =
      this.detail === 'low'
        ? Math.max(12, Math.min(20, Math.round(pathLength / 0.015) + 10))
        : Math.max(18, Math.min(40, Math.round(pathLength / 0.01) + 12))
    const radialSegments = { low: 5, medium: 6, high: 8 }[this.detail]
    binding.tubeGeometry = new THREE.TubeGeometry(
      curve,
      tubularSegments,
      radius,
      radialSegments,
      false,
    )
    const tube = new THREE.Mesh(binding.tubeGeometry, binding.material)
    tube.castShadow = true
    tube.receiveShadow = true
    tube.userData.pickable = false
    binding.group.add(tube)
    binding.tube = tube

    const capGeometry = this.scope.geometry('wire-cap-sphere', () => new THREE.SphereGeometry(1, 10, 8))
    for (const point of [pointA, pointB]) {
      const cap = new THREE.Mesh(capGeometry, binding.material)
      cap.position.set(point[0], point[1], point[2])
      cap.scale.setScalar(radius * 1.45)
      cap.castShadow = false
      cap.userData.pickable = false
      binding.group.add(cap)
      binding.caps.push(cap)
    }
  }
}

function buildNaturalControlPoints(
  pointA: Vec3,
  pointB: Vec3,
  up: Vec3,
  id: Id,
  isLead: boolean,
  distance: number,
): Vec3[] {
  const baseHeight = isLead
    ? 0.003 + distance * 0.12
    : clamp(0.005 + distance * 0.19, 0.006, 0.06)
  const mid: Vec3 = [
    (pointA[0] + pointB[0]) / 2,
    (pointA[1] + pointB[1]) / 2,
    (pointA[2] + pointB[2]) / 2,
  ]
  const lateral = lateralVector(pointA, pointB, up)
  const fan = ((hashString(id) % 9) - 4) * Math.min(0.0025, distance * 0.06)
  const c1: Vec3 = [
    pointA[0] + up[0] * baseHeight * 0.45,
    pointA[1] + up[1] * baseHeight * 0.45,
    pointA[2] + up[2] * baseHeight * 0.45,
  ]
  const c2: Vec3 = [
    mid[0] + up[0] * baseHeight + lateral[0] * fan,
    mid[1] + up[1] * baseHeight + lateral[1] * fan,
    mid[2] + up[2] * baseHeight + lateral[2] * fan,
  ]
  const c3: Vec3 = [
    pointB[0] + up[0] * baseHeight * 0.45,
    pointB[1] + up[1] * baseHeight * 0.45,
    pointB[2] + up[2] * baseHeight * 0.45,
  ]
  return [pointA, c1, c2, c3, pointB]
}

function lateralVector(a: Vec3, b: Vec3, up: Vec3): Vec3 {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const dz = b[2] - a[2]
  let lx = dy * up[2] - dz * up[1]
  let ly = dz * up[0] - dx * up[2]
  let lz = dx * up[1] - dy * up[0]
  const length = Math.hypot(lx, ly, lz)
  if (length < 1e-7) {
    lx = 1
    ly = 0
    lz = 0
  } else {
    lx /= length
    ly /= length
    lz /= length
  }
  return [lx, ly, lz]
}
