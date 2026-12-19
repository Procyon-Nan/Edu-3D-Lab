import * as THREE from 'three/webgpu'
import type {
  DeviceDefinition,
  DeviceInstance,
  ExperimentDesign,
  Id,
  JointSpec,
  ParametersMap,
  Pose,
  PortSpec,
  Target,
  Vec3,
} from '@edu/contracts'
import {
  clonePose,
  composePose,
  findDefinition,
  inverseTransformPoint,
  invertPose,
  isPrefixPath,
  isSamePath,
  parseChannelId,
  targetForChannel,
  quatFromAxisAngle,
  resolveDesignGeometry,
  rotateVec3,
  type DeviceGeometry,
  type PartGeometry,
} from '@edu/device-model'
import { buildBuiltinVisual, type BuiltinControl, type BuiltinIndicatorBinding } from './builtin'
import type { PowerSupplyDisplay, PowerSupplyDisplayState } from './power-supply-display'
import { annotationText } from './palette'
import type { DetailLevel, ViewportOptions } from './types'
import type { ResourceScope, ResourceStore } from './resources'
import type { RouteBox } from './routing'
import { applyPoseToObject, darkenColor } from './math'

export interface PortBinding {
  deviceId: Id
  partPath: string[]
  portId: string
  spec: PortSpec
  local: Pose
  world: Pose
  helper: THREE.Object3D | null
}

export interface IndicatorBinding extends BuiltinIndicatorBinding {
  deviceId: Id
  partPath: string[]
}

export interface PartBinding {
  deviceId: Id
  partPath: string[]
  key: string
  definition: DeviceDefinition
  parameters: ParametersMap
  parentKey: string | null
  group: THREE.Group
  content: THREE.Group
  baselineLocal: Pose
  currentLocal: Pose
  currentWorld: Pose
  depth: number
  ports: Map<string, PortBinding>
  helperObjects: THREE.Object3D[]
  indicators: IndicatorBinding[]
  control: BuiltinControl | null
  display: PowerSupplyDisplay | null
  builtinRoot: THREE.Group | null
  builtinScope: ResourceScope | null
  builtinMaterials: THREE.Material[]
  glbScope: ResourceScope | null
  visualToken: number
  wheelAxis: Vec3 | null
  isWheel: boolean
  wheelAngle: number
  initialWheelAngle: number
}

export interface DeviceBinding {
  deviceId: Id
  root: PartBinding
  parts: PartBinding[]
  instance: DeviceInstance
  hasGlbVisual: boolean
}

interface JointBinding {
  connectionId: Id
  deviceId: Id
  parent: PartBinding
  child: PartBinding
  parentAnchorLocal: Pose
  childAnchorLocal: Pose
  joint: JointSpec
  value: number
}

export interface SignalSample {
  target: Target
  quantity: string
  value: number
}

export interface BindingsOptions {
  resolveVisual?: NonNullable<ViewportOptions['resolveVisual']>
  glbUrls?: Record<string, string>
  onVisualUpgraded?: (part: PartBinding) => void
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function partKey(deviceId: Id, partPath: readonly string[]): string {
  return `${deviceId}\u0000${JSON.stringify(partPath)}`
}

function readDeviceStateValue(
  deviceState: Record<Id, ParametersMap>,
  deviceId: Id,
  connectionId: Id,
): number {
  const state = deviceState[deviceId]
  if (state === undefined) return 0
  const direct = state[connectionId]
  if (typeof direct === 'number') return direct
  const prefix = `${deviceId}:`
  if (connectionId.startsWith(prefix)) {
    const remainder = connectionId.slice(prefix.length)
    const local = state[remainder]
    if (typeof local === 'number') return local
    const dot = remainder.lastIndexOf('.')
    if (dot >= 0) {
      const tail = state[remainder.slice(dot + 1)]
      if (typeof tail === 'number') return tail
    }
  }
  const tail = connectionId.slice(connectionId.lastIndexOf('.') + 1)
  const tailValue = state[tail]
  return typeof tailValue === 'number' ? tailValue : 0
}

function readWheelInitialAngle(
  design: ExperimentDesign,
  deviceId: Id,
  partPath: readonly string[],
): number {
  const state = design.initial.deviceState[deviceId]
  if (state === undefined) return 0
  const last = partPath[partPath.length - 1] ?? ''
  let key = `${last}AngleRad`
  if (partPath.length === 2 && partPath[0] === 'drive-left' && last === 'wheel') {
    key = 'leftWheelAngleRad'
  } else if (partPath.length === 2 && partPath[0] === 'drive-right' && last === 'wheel') {
    key = 'rightWheelAngleRad'
  }
  const value = state[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function detectWheelAxis(definition: DeviceDefinition): Vec3 | null {
  const hub = definition.ports.find((port) => port.id === 'hub' && port.kind === 'mechanical')
  const shaft = definition.ports.find((port) => port.id === 'shaft' && port.kind === 'mechanical')
  const port = hub ?? shaft
  if (port !== undefined) {
    const axis = rotateVec3(port.local.rotation, [0, 0, 1])
    if (Math.hypot(axis[0], axis[1], axis[2]) > 0.5) return axis
  }
  if (definition.ref.assetId.includes('wheel')) return [1, 0, 0]
  return null
}

function isWheelDefinition(definition: DeviceDefinition): boolean {
  if (definition.ports.some((port) => port.id === 'hub' && port.kind === 'mechanical')) {
    return true
  }
  return definition.ref.assetId.includes('wheel')
}

function jointMotionPose(joint: JointSpec, value: number): Pose {
  if (joint.kind === 'revolute') {
    return { position: [0, 0, 0], rotation: quatFromAxisAngle([0, 0, 1], value) }
  }
  if (joint.kind === 'prismatic') {
    return { position: [0, 0, value], rotation: [0, 0, 0, 1] }
  }
  return { position: [0, 0, 0], rotation: [0, 0, 0, 1] }
}

function signalToLevel(quantity: string, value: number): number {
  if (!Number.isFinite(value)) return 0
  if (quantity === 'brightness') return Math.min(1, Math.max(0, value))
  if (quantity === 'digital') return value > 0.5 ? 1 : 0
  if (quantity === 'voltage') return Math.min(1, Math.max(0, value / 3.3))
  if (quantity === 'current') return Math.min(1, Math.max(0, Math.abs(value) / 0.02))
  if (quantity === 'reflectance') return Math.min(1, Math.max(0, value))
  return Math.min(1, Math.max(0, value))
}

function applyIndicatorVisual(indicator: IndicatorBinding, level: number | null): void {
  if (level === null) {
    indicator.material.color.copy(darkenColor(indicator.color, 0.72))
    indicator.material.emissive.set(indicator.color)
    indicator.material.emissiveIntensity = 0.18
    return
  }
  if (level <= 0.001) {
    indicator.material.color.copy(darkenColor(indicator.color, 0.42))
    indicator.material.emissive.set(indicator.color)
    indicator.material.emissiveIntensity = 0.03
    return
  }
  indicator.material.color.set(indicator.color)
  indicator.material.emissive.set(indicator.color)
  indicator.material.emissiveIntensity = 0.35 + Math.min(1.35, level) * 1.9
}

export class SceneBindings {
  readonly hiddenParts = new Set<string>()
  readonly scene: THREE.Scene
  structureRevision = 0
  private readonly resources: ResourceStore
  private sharedScope: ResourceScope | null = null
  private detail: DetailLevel = 'high'
  private session = 0
  private disposed = false
  private readonly options: BindingsOptions
  private design: ExperimentDesign | null = null
  private definitions: DeviceDefinition[] = []
  private readonly devices = new Map<Id, DeviceBinding>()
  private readonly parts = new Map<string, PartBinding>()
  private readonly joints = new Map<Id, JointBinding>()
  private readonly poseOverrides = new Map<string, Pose>()
  private readonly viewOffsets = new Map<string, Vec3>()
  private signals: readonly SignalSample[] = []
  private readonly pickMeshes: THREE.Mesh[] = []
  private readonly helperObjects: THREE.Object3D[] = []
  private visualTokenCounter = 0
  private totalWheelAngle = new Map<string, number>()

  constructor(scene: THREE.Scene, resources: ResourceStore, options: BindingsOptions = {}) {
    this.scene = scene
    this.resources = resources
    this.options = options
  }

  get currentDesign(): ExperimentDesign | null {
    return this.design
  }

  isReady(): boolean {
    return this.design !== null
  }

  loadScene(
    design: ExperimentDesign,
    definitions: DeviceDefinition[],
    detail: DetailLevel,
    session: number,
  ): Promise<void>[] {
    this.clear()
    this.detail = detail
    this.design = design
    this.definitions = definitions
    this.session = session
    this.sharedScope = this.resources.createScope('scene-helpers', detail)
    const resolvedDevices = resolveDesignGeometry(design, definitions)
    const upgrades: Promise<void>[] = []
    for (const resolved of resolvedDevices) {
      const device = this.buildDevice(resolved, design)
      this.devices.set(device.deviceId, device)
    }
    this.syncJoints(design, false)
    this.applyKinematics()
    this.applyIndicatorSignals([])
    this.refreshPickMeshes()
    this.structureRevision += 1
    for (const device of this.devices.values()) {
      for (const part of device.parts) {
        const url = this.resolveVisualUrl(part.definition)
        if (url === undefined) continue
        device.hasGlbVisual = true
        upgrades.push(this.upgradeVisual(part, url, session, part.visualToken))
      }
    }
    return upgrades
  }

  rebuildForDetail(detail: DetailLevel, session: number): Promise<void>[] {
    if (this.design === null) return []
    const design = this.design
    const definitions = this.definitions
    const savedJointValues = new Map<Id, number>()
    for (const [id, joint] of this.joints) savedJointValues.set(id, joint.value)
    const savedOverrides = new Map(this.poseOverrides)
    const savedOffsets = new Map(this.viewOffsets)
    const savedWheels = new Map<string, number>()
    for (const [key, part] of this.parts) {
      if (part.isWheel) savedWheels.set(key, part.wheelAngle)
    }
    const savedSignals = this.signals
    const upgrades = this.loadScene(design, definitions, detail, session)
    for (const [id, value] of savedJointValues) {
      const joint = this.joints.get(id)
      if (joint !== undefined) joint.value = value
    }
    for (const [key, pose] of savedOverrides) {
      if (this.parts.has(key)) this.poseOverrides.set(key, pose)
    }
    for (const [key, offset] of savedOffsets) {
      if (this.parts.has(key)) this.viewOffsets.set(key, offset)
    }
    for (const [key, angle] of savedWheels) {
      const part = this.parts.get(key)
      if (part !== undefined && part.isWheel) part.wheelAngle = angle
    }
    this.applyKinematics()
    this.applyIndicatorSignals(savedSignals)
    return upgrades
  }

  getDetail(): DetailLevel {
    return this.detail
  }

  setSession(session: number): void {
    this.session = session
  }

  private resolveVisualUrl(definition: DeviceDefinition): string | Promise<string> | undefined {
    const isUrl = (value: string): boolean =>
      /^(https?:|data:|blob:|\/)/.test(value) || value.toLowerCase().endsWith('.glb')
    for (const ref of definition.visuals) {
      const exact = this.options.glbUrls?.[`${ref.assetId}@${ref.version}`]
      if (exact !== undefined) return exact
      const byId = this.options.glbUrls?.[ref.assetId]
      if (byId !== undefined) return byId
      const resolved = this.options.resolveVisual?.(ref, definition)
      if (resolved !== undefined) return resolved
      if (isUrl(ref.assetId)) return ref.assetId
    }
    const deviceExact = this.options.glbUrls?.[`${definition.ref.assetId}@${definition.ref.version}`]
    if (deviceExact !== undefined) return deviceExact
    const deviceById = this.options.glbUrls?.[definition.ref.assetId]
    if (deviceById !== undefined) return deviceById
    return undefined
  }

  private buildDevice(resolved: DeviceGeometry, design: ExperimentDesign): DeviceBinding {
    const deviceId = resolved.instance.id
    const deviceParts: PartBinding[] = []
    let root: PartBinding | null = null
    const sortedParts = [...resolved.parts].sort((a, b) => a.path.length - b.path.length)
    for (const resolvedPart of sortedParts) {
      const part = this.buildPart(deviceId, resolvedPart, design)
      deviceParts.push(part)
      if (part.partPath.length === 0) root = part
    }
    if (root === null) {
      throw new Error(`设备 "${resolved.instance.id}" 缺少根部件`)
    }
    return {
      deviceId,
      root,
      parts: deviceParts,
      instance: resolved.instance,
      hasGlbVisual: false,
    }
  }

  private buildPart(
    deviceId: Id,
    resolvedPart: PartGeometry,
    design: ExperimentDesign,
  ): PartBinding {
    const definition = resolvedPart.definition
    const path = [...resolvedPart.path]
    const key = partKey(deviceId, path)
    const parentPath = path.slice(0, -1)
    const parentKey = path.length === 0 ? null : partKey(deviceId, parentPath)
    const group = new THREE.Group()
    group.visible = !this.hiddenParts.has(key)
    group.name = `part:${deviceId}:${path.join('.') || '$'}`
    const content = new THREE.Group()
    content.name = 'visual'
    group.add(content)
    const version = `${definition.ref.assetId}@${definition.ref.version}`
    const scope = this.resources.createScope(version, this.detail)
    const built = buildBuiltinVisual(definition, this.detail, scope)
    content.add(built.group)
    const indicatorBindings: IndicatorBinding[] = built.indicators.map((indicator) => ({
      ...indicator,
      deviceId,
      partPath: path,
    }))
    const wheelAxis = detectWheelAxis(definition)
    const isWheel = isWheelDefinition(definition)
    const initialWheelAngle = readWheelInitialAngle(design, deviceId, path)
    const part: PartBinding = {
      deviceId,
      partPath: path,
      key,
      definition,
      parameters: resolvedPart.parameters,
      parentKey,
      group,
      content,
      baselineLocal: clonePose(resolvedPart.local),
      currentLocal: clonePose(resolvedPart.local),
      currentWorld: clonePose(resolvedPart.world),
      depth: path.length,
      ports: new Map(),
      helperObjects: [],
      indicators: indicatorBindings,
      control: built.control,
      display: built.display,
      builtinRoot: built.group,
      builtinScope: scope,
      builtinMaterials: built.ownedMaterials,
      glbScope: null,
      visualToken: ++this.visualTokenCounter,
      wheelAxis,
      isWheel,
      wheelAngle: initialWheelAngle,
      initialWheelAngle,
    }
    this.createPortHelpers(part)
    this.parts.set(key, part)
    if (parentKey === null) {
      this.scene.add(group)
    } else {
      const parent = this.parts.get(parentKey)
      if (parent === undefined) {
        throw new Error(`设备 "${deviceId}" 部件路径 ${JSON.stringify(path)} 缺少上级部件`)
      }
      parent.group.add(group)
    }
    applyPoseToObject(group, part.currentLocal)
    return part
  }

  private createPortHelpers(part: PartBinding): void {
    const shared = this.sharedScope
    if (shared === null) return
    const helperMaterial = shared.material('pad-gold')
    for (const spec of part.definition.ports) {
      const local = clonePose(spec.local)
      const world = composePose(part.currentWorld, local)
      const port: PortBinding = {
        deviceId: part.deviceId,
        partPath: part.partPath,
        portId: spec.id,
        spec,
        local,
        world,
        helper: null,
      }
      const helper = this.createHelperMesh(spec, shared, helperMaterial)
      helper.position.set(local.position[0], local.position[1], local.position[2])
      const [qx, qy, qz, qw] = local.rotation
      helper.quaternion.set(qx, qy, qz, qw).normalize()
      helper.visible = false
      const kind = spec.kind === 'mechanical' && spec.mount !== undefined ? 'mount' : 'port'
      helper.userData.pick = { kind, deviceId: part.deviceId, partKey: part.key, portId: spec.id }
      helper.userData.helper = true
      part.group.add(helper)
      part.helperObjects.push(helper)
      port.helper = helper
      part.ports.set(spec.id, port)
    }
  }

  private createHelperMesh(
    spec: PortSpec,
    scope: ResourceScope,
    material: THREE.Material,
  ): THREE.Mesh {
    if (spec.kind === 'mechanical' && spec.mount !== undefined) {
      if (spec.mount.shape === 'plane') {
        const w = spec.mount.width
        const h = spec.mount.height
        const geometry = scope.geometry(`mount-plane:${w}:${h}`, () => new THREE.PlaneGeometry(w, h))
        return new THREE.Mesh(geometry, material)
      }
      const geometry = scope.geometry('mount-point:0.007', () => new THREE.SphereGeometry(0.007, 10, 8))
      return new THREE.Mesh(geometry, material)
    }
    const radius = spec.kind === 'electrical' ? 0.0011 : 0.004
    const geometry = scope.geometry(`port-sphere:${radius}`, () => new THREE.SphereGeometry(radius, 10, 8))
    return new THREE.Mesh(geometry, material)
  }

  private async upgradeVisual(
    part: PartBinding,
    url: string | Promise<string>,
    session: number,
    token: number,
  ): Promise<void> {
    const scope = this.resources.createScope(`glb:${part.definition.ref.assetId}@${part.definition.ref.version}`, this.detail)
    let scene: THREE.Group
    try {
      scene = await scope.glb(await url)
    } catch (error) {
      scope.release()
      const stale =
        this.disposed ||
        this.session !== session ||
        part.visualToken !== token ||
        this.parts.get(part.key) !== part
      if (stale) return
      throw error
    }
    const stale =
      this.disposed ||
      this.session !== session ||
      part.visualToken !== token ||
      this.parts.get(part.key) !== part
    if (stale) {
      scope.release()
      return
    }
    const clone = scene.clone(true)
    clone.traverse((item) => {
      const mesh = item as THREE.Mesh
      if (mesh.isMesh) {
        mesh.castShadow = true
        mesh.receiveShadow = true
      }
    })
    if (part.builtinRoot !== null) {
      part.content.remove(part.builtinRoot)
      part.builtinRoot = null
    }
    for (const material of part.builtinMaterials) material.dispose()
    part.builtinMaterials = []
    part.indicators = []
    if (part.display !== null) {
      part.display.dispose()
      part.display = null
    }
    if (part.builtinScope !== null) {
      part.builtinScope.release()
      part.builtinScope = null
    }
    part.content.add(clone)
    part.glbScope = scope
    this.refreshPickMeshes()
    this.structureRevision += 1
    this.options.onVisualUpgraded?.(part)
  }

  private syncJoints(design: ExperimentDesign, keepExisting: boolean): void {
    const next = new Map<Id, JointBinding>()
    for (const connection of design.connections) {
      if (connection.kind !== 'joint' || connection.joint.kind === 'fixed') continue
      const aDevice = connection.a.deviceId
      const bDevice = connection.b.deviceId
      if (aDevice !== bDevice) continue
      if (connection.b.partPath.length === 0) continue
      const aKey = partKey(aDevice, connection.a.partPath)
      const bKey = partKey(bDevice, connection.b.partPath)
      const a = this.parts.get(aKey)
      const b = this.parts.get(bKey)
      if (a === undefined || b === undefined) {
        throw new Error(
          `关节连接 "${connection.id}" 的锚点部件不存在：${aKey} / ${bKey}`,
        )
      }
      let child = b
      let parent = a
      let childAnchor = connection.b
      let parentAnchor = connection.a
      if (connection.a.partPath.length > connection.b.partPath.length) {
        child = a
        parent = b
        childAnchor = connection.a
        parentAnchor = connection.b
      }
      if (child.partPath.length === 0) continue
      const existing = keepExisting ? this.joints.get(connection.id) : undefined
      const value =
        existing !== undefined
          ? existing.value
          : readDeviceStateValue(design.initial.deviceState, aDevice, connection.id)
      next.set(connection.id, {
        connectionId: connection.id,
        deviceId: aDevice,
        parent,
        child,
        parentAnchorLocal: clonePose(parentAnchor.local),
        childAnchorLocal: clonePose(childAnchor.local),
        joint: connection.joint,
        value,
      })
    }
    this.joints.clear()
    for (const [id, joint] of next) this.joints.set(id, joint)
  }

  applyChanges(design: ExperimentDesign, deviceIds: readonly Id[]): void {
    if (this.design === null) {
      throw new Error('视口尚未加载场景')
    }
    this.design = design
    const changed = new Set(deviceIds)
    for (const deviceId of changed) {
      const existing = this.devices.get(deviceId)
      const instance = design.devices.find((entry) => entry.id === deviceId)
      if (existing !== undefined) {
        this.removeDevice(deviceId)
      }
      if (instance === undefined) continue
      const definition = findDefinition(this.definitions, instance.definition)
      if (definition === undefined) {
        throw new Error(
          `设备 "${deviceId}" 引用的定义 "${instance.definition.assetId}@${instance.definition.version}" 未在场景定义目录中`,
        )
      }
      const resolved = resolveDesignGeometry(
        { ...design, devices: [instance], connections: [] },
        this.definitions,
      )[0]
      if (resolved === undefined) {
        throw new Error(`无法解析设备 "${deviceId}"`)
      }
      const device = this.buildDevice(resolved, design)
      this.devices.set(deviceId, device)
      for (const part of device.parts) {
        const url = this.resolveVisualUrl(part.definition)
        if (url !== undefined) {
          device.hasGlbVisual = true
          void this.upgradeVisual(part, url, this.session, part.visualToken).catch((error: unknown) => {
            console.error('异步 GLB 视觉加载失败', error)
          })
        }
      }
      for (const part of device.parts) {
        this.poseOverrides.delete(part.key)
      }
    }
    for (const deviceId of [...this.devices.keys()]) {
      if (!design.devices.some((device) => device.id === deviceId)) {
        this.removeDevice(deviceId)
      }
    }
    this.syncJoints(design, true)
    this.applyKinematics()
    this.applyIndicatorSignals(this.signals)
    this.refreshPickMeshes()
    this.structureRevision += 1
  }

  private removeDevice(deviceId: Id): void {
    const device = this.devices.get(deviceId)
    if (device === undefined) return
    for (const part of device.parts) {
      this.disposePart(part)
    }
    this.devices.delete(deviceId)
  }

  private disposePart(part: PartBinding): void {
    if (part.group.parent !== null) part.group.parent.remove(part.group)
    for (const material of part.builtinMaterials) material.dispose()
    part.builtinMaterials = []
    if (part.display !== null) {
      part.display.dispose()
      part.display = null
    }
    if (part.builtinScope !== null) {
      part.builtinScope.release()
      part.builtinScope = null
    }
    if (part.glbScope !== null) {
      part.glbScope.release()
      part.glbScope = null
    }
    this.parts.delete(part.key)
  }

  clear(): void {
    for (const [key, part] of [...this.parts]) {
      this.disposePart(part)
      this.parts.delete(key)
    }
    this.devices.clear()
    this.joints.clear()
    this.poseOverrides.clear()
    this.viewOffsets.clear()
    this.signals = []
    this.pickMeshes.length = 0
    this.helperObjects.length = 0
    if (this.sharedScope !== null) {
      this.sharedScope.release()
      this.sharedScope = null
    }
    this.design = null
  }

  dispose(): void {
    this.disposed = true
    this.clear()
  }

  isVisible(part: PartBinding): boolean {
    for (let node: THREE.Object3D | null = part.group; node; node = node.parent) {
      if (!node.visible) return false
    }
    return true
  }

  setVisible(target: Target, visible: boolean): void {
    const part = this.findPart(target.deviceId, target.partPath)
    if (!part) throw new Error('场景中找不到选中的部件')
    if (visible) this.hiddenParts.delete(part.key)
    else this.hiddenParts.add(part.key)
    part.group.visible = visible
    this.refreshPickMeshes()
    this.structureRevision += 1
  }

  refreshPickMeshes(): void {
    this.pickMeshes.length = 0
    this.helperObjects.length = 0
    for (const part of this.parts.values()) {
      if (!this.isVisible(part)) continue
      part.content.traverse((item) => {
        const mesh = item as THREE.Mesh
        if (!mesh.isMesh) return
        mesh.userData.pickable = true
        mesh.userData.partKey = part.key
        this.pickMeshes.push(mesh)
      })
      for (const helper of part.helperObjects) {
        helper.userData.partKey = part.key
        this.helperObjects.push(helper)
      }
    }
  }

  getPickMeshes(): readonly THREE.Mesh[] {
    return this.pickMeshes
  }

  getHelperObjects(): readonly THREE.Object3D[] {
    return this.helperObjects
  }

  getPartByKey(key: string | undefined): PartBinding | undefined {
    if (key === undefined) return undefined
    return this.parts.get(key)
  }

  findDevice(deviceId: Id): DeviceBinding | undefined {
    return this.devices.get(deviceId)
  }

  findPart(deviceId: Id, partPath: readonly string[]): PartBinding | undefined {
    return this.parts.get(partKey(deviceId, partPath))
  }

  findPort(deviceId: Id, partPath: readonly string[], portId: string): PortBinding | undefined {
    return this.findPart(deviceId, partPath)?.ports.get(portId)
  }

  listDevices(): DeviceBinding[] {
    return [...this.devices.values()]
  }

  listParts(): PartBinding[] {
    return [...this.parts.values()]
  }

  getRootLocal(deviceId: Id): Pose | null {
    const device = this.devices.get(deviceId)
    return device === undefined ? null : clonePose(device.root.currentLocal)
  }

  getRelativePose(deviceId: Id, partPath: readonly string[]): Pose | null {
    const device = this.devices.get(deviceId)
    const part = this.findPart(deviceId, partPath)
    if (device === undefined || part === undefined) return null
    return composePose(invertPose(device.root.currentWorld), part.currentWorld)
  }

  getPortWorldPose(deviceId: Id, partPath: readonly string[], portId: string): Pose | null {
    const port = this.findPort(deviceId, partPath, portId)
    return port === undefined ? null : clonePose(port.world)
  }

  getPartLocalFromWorld(deviceId: Id, partPath: readonly string[], worldPoint: Vec3): Vec3 | null {
    const part = this.findPart(deviceId, partPath)
    if (part === undefined) return null
    return inverseTransformPoint(part.currentWorld, worldPoint)
  }

  /* --------------------------------- pose state ---------------------------- */

  setPoseOverrides(overrides: ReadonlyMap<string, Pose>): void {
    this.poseOverrides.clear()
    for (const [key, pose] of overrides) this.poseOverrides.set(key, clonePose(pose))
  }

  setViewOffsets(offsets: ReadonlyMap<string, Vec3>): void {
    this.viewOffsets.clear()
    for (const [key, offset] of offsets) this.viewOffsets.set(key, [offset[0], offset[1], offset[2]])
  }

  getJointValue(connectionId: Id): number | undefined {
    return this.joints.get(connectionId)?.value
  }

  setJointValue(connectionId: Id, value: number): boolean {
    const joint = this.joints.get(connectionId)
    if (joint === undefined) return false
    joint.value = value
    return true
  }

  resetJoints(): void {
    const design = this.design
    if (design === null) return
    for (const joint of this.joints.values()) {
      joint.value = readDeviceStateValue(design.initial.deviceState, joint.deviceId, joint.connectionId)
    }
  }

  findJointByTarget(target: Target, quantity: 'angle' | 'displacement'): JointBinding | undefined {
    for (const joint of this.joints.values()) {
      if (joint.deviceId !== target.deviceId) continue
      if (quantity === 'angle' && joint.joint.kind !== 'revolute') continue
      if (quantity === 'displacement' && joint.joint.kind !== 'prismatic') continue
      if (isSamePath(target.partPath, joint.child.partPath)) return joint
      if (isSamePath(target.partPath, joint.parent.partPath) && target.portId !== undefined) {
        const anchorPort = joint.parent.ports.get(target.portId)
        if (anchorPort !== undefined) return joint
      }
      if (target.portId === joint.connectionId) return joint
    }
    return undefined
  }

  resetWheelAngles(): void {
    this.totalWheelAngle.clear()
    for (const part of this.parts.values()) {
      part.wheelAngle = part.initialWheelAngle
    }
  }

  setWheelAngle(partKeyValue: string, angle: number): void {
    const part = this.parts.get(partKeyValue)
    if (part === undefined || !part.isWheel) return
    part.wheelAngle = angle
    this.totalWheelAngle.set(partKeyValue, angle)
  }

  addWheelAngle(partKeyValue: string, delta: number): void {
    const part = this.parts.get(partKeyValue)
    if (part === undefined || !part.isWheel) return
    part.wheelAngle += delta
    this.totalWheelAngle.set(partKeyValue, part.wheelAngle)
  }

  wheelKeyForTarget(target: Target): string | null {
    const direct = this.findPart(target.deviceId, target.partPath)
    if (direct !== undefined && direct.isWheel) return direct.key
    if (direct !== undefined && target.portId !== undefined) {
      for (const part of this.parts.values()) {
        if (part.deviceId !== target.deviceId) continue
        if (part.partPath.length <= direct.partPath.length) continue
        if (!isPrefixPath(direct.partPath, part.partPath)) continue
        if (part.isWheel) return part.key
      }
    }
    return null
  }

  applyKinematics(): void {
    const ordered = [...this.devices.values()]
    for (const device of ordered) {
      const parts = [...device.parts].sort((a, b) => a.depth - b.depth)
      const computed = new Map<string, Pose>()
      for (const part of parts) {
        const parentWorld =
          part.parentKey === null ? null : computed.get(part.parentKey) ?? null
        let world =
          parentWorld === null
            ? clonePose(part.baselineLocal)
            : composePose(parentWorld, part.baselineLocal)
        const joint = this.findJointForChild(part.key)
        if (joint !== undefined) {
          const parentJointWorld = computed.get(joint.parent.key)
          if (parentJointWorld !== undefined) {
            const motion = jointMotionPose(joint.joint, joint.value)
            const anchorWorld = composePose(parentJointWorld, joint.parentAnchorLocal)
            world = composePose(composePose(anchorWorld, motion), invertPose(joint.childAnchorLocal))
          }
        }
        let local =
          parentWorld === null ? clonePose(world) : composePose(invertPose(parentWorld), world)
        const offset = this.viewOffsets.get(part.key)
        if (offset !== undefined) {
          local = {
            position: [
              local.position[0] + offset[0],
              local.position[1] + offset[1],
              local.position[2] + offset[2],
            ],
            rotation: local.rotation,
          }
          world = parentWorld === null ? clonePose(local) : composePose(parentWorld, local)
        }
        const override = this.poseOverrides.get(part.key)
        if (override !== undefined) {
          world = clonePose(override)
          local = parentWorld === null ? clonePose(world) : composePose(invertPose(parentWorld), world)
        }
        part.currentLocal = local
        part.currentWorld = world
        computed.set(part.key, world)
        applyPoseToObject(part.group, local)
        if (part.wheelAxis !== null) {
          const axis = new THREE.Vector3(
            part.wheelAxis[0],
            part.wheelAxis[1],
            part.wheelAxis[2],
          ).normalize()
          part.content.quaternion.setFromAxisAngle(axis, part.wheelAngle)
        }
        for (const port of part.ports.values()) {
          port.world = composePose(world, port.local)
        }
      }
    }
  }

  private findJointForChild(key: string): JointBinding | undefined {
    for (const joint of this.joints.values()) {
      if (joint.child.key === key) return joint
    }
    return undefined
  }

  /* ---------------------------------- signals -------------------------------- */

  applyIndicatorSignals(samples: readonly SignalSample[]): void {
    this.signals = samples
    const design = this.design
    if (design === null) return
    for (const part of this.parts.values()) {
      if (part.control) {
        const { handle, input } = part.control
        const quantity = input === 'position' ? 'knobPosition' : 'digital'
        const reading = samples.find(sample =>
          sample.quantity === quantity && sample.target.deviceId === part.deviceId &&
          sample.target.portId === undefined && isSamePath(sample.target.partPath, part.partPath),
        )
        const value = reading?.value ?? design.initial.deviceState[part.deviceId]?.[input] ?? part.parameters[input]
        if (input === 'position') {
          const travel = Number(part.parameters.rotationDeg) * Math.PI / 180
          handle.rotation.z = (0.5 - Number(value ?? 0.5)) * travel
        } else {
          handle.rotation.z = value ? -Math.PI / 8 : Math.PI / 8
        }
      }
      for (const indicator of part.indicators) {
        const level = this.resolveIndicatorLevel(indicator, part, design, samples)
        applyIndicatorVisual(indicator, level)
      }
      if (part.display !== null) {
        part.display.update(this.powerSupplyDisplayState(part, design, samples))
      }
    }
  }

  private powerSupplyDisplayState(
    part: PartBinding,
    design: ExperimentDesign,
    samples: readonly SignalSample[],
  ): PowerSupplyDisplayState {
    const findSample = (quantity: string): SignalSample | undefined =>
      samples.find((sample) =>
        sample.quantity === quantity &&
        sample.target.deviceId === part.deviceId &&
        sample.target.portId === undefined &&
        isSamePath(sample.target.partPath, part.partPath),
      )
    const digital = findSample('digital')
    if (digital) {
      return {
        mode: digital.value > 0.5 ? 'live' : 'off',
        voltageV: findSample('voltage')?.value ?? null,
        currentA: findSample('current')?.value ?? null,
      }
    }
    const state = design.initial.deviceState[part.deviceId]
    return {
      mode: state?.outputEnabled ? 'set' : 'off',
      voltageV: finiteNumber(state?.setVoltageV ?? part.parameters.setVoltageV),
      currentA: finiteNumber(state?.setCurrentLimitA ?? part.parameters.setCurrentLimitA),
    }
  }

  private resolveIndicatorLevel(
    indicator: IndicatorBinding,
    part: PartBinding,
    design: ExperimentDesign,
    samples: readonly SignalSample[],
  ): number | null {
    const state = design.initial.deviceState[part.deviceId]
    const binding = indicator.binding
    if (binding === 'supply.outputEnabled') {
      const output = samples.find(({ target, quantity }) =>
        quantity === 'digital' && target.deviceId === part.deviceId &&
        target.portId === undefined && isSamePath(target.partPath, part.partPath),
      )
      if (output) return output.value
      const enabled = state?.outputEnabled ?? part.parameters.outputEnabled
      if (typeof enabled === 'boolean') return enabled ? 1 : 0
      if (typeof enabled === 'number') return enabled > 0 ? 1 : 0
    }
    if (binding === 'board.power') {
      const power = state?.power
      if (typeof power === 'number') return power > 0 ? 1 : 0
      if (typeof power === 'boolean') return power ? 1 : 0
      return Number(samples.some(({ target }) =>
        target.deviceId === part.deviceId && isSamePath(target.partPath, part.partPath),
      ))
    }
    if (binding.startsWith('gpio.')) {
      const pin = binding.slice('gpio.'.length)
      let level: number | null = null
      for (const { target, quantity, value } of samples) {
        if (target.deviceId !== part.deviceId || !isSamePath(target.partPath, part.partPath)) continue
        if (target.portId?.toUpperCase() !== pin.toUpperCase()) continue
        if (quantity === 'pwm') return value
        level = signalToLevel(quantity, value)
      }
      return level
    }
    if (binding === 'sensor.power') {
      for (const sample of samples) {
        if (sample.target.deviceId !== part.deviceId) continue
        if (sample.quantity !== 'voltage' && sample.quantity !== 'current') continue
        if (sample.target.partPath.length > 0 && !isSamePath(sample.target.partPath, part.partPath)) {
          continue
        }
        return signalToLevel(sample.quantity, sample.value)
      }
      return null
    }
    if (binding === 'sensor.do' || binding === 'colorSensor.active') {
      for (const sample of samples) {
        if (sample.target.deviceId !== part.deviceId) continue
        if (sample.target.portId === undefined) continue
        const portId = sample.target.portId.toLowerCase()
        if (portId === 'do' || portId === 'int' || portId === 'out' || portId === 'signal') {
          return signalToLevel(sample.quantity, sample.value)
        }
      }
      for (const sample of samples) {
        if (sample.target.deviceId !== part.deviceId) continue
        if (isSamePath(sample.target.partPath, part.partPath)) {
          return signalToLevel(sample.quantity, sample.value)
        }
      }
      return null
    }
    if (binding === 'led.brightness') {
      for (const sample of samples) {
        if (sample.target.deviceId !== part.deviceId) continue
        if (sample.quantity === 'brightness') {
          if (sample.target.partPath.length === 0 || isSamePath(sample.target.partPath, part.partPath)) {
            return signalToLevel(sample.quantity, sample.value)
          }
        }
      }
      for (const sample of samples) {
        if (sample.target.deviceId !== part.deviceId) continue
        if (sample.target.partPath.length > 0 && !isSamePath(sample.target.partPath, part.partPath)) {
          continue
        }
        if (sample.quantity === 'current' || sample.quantity === 'voltage') {
          return signalToLevel(sample.quantity, sample.value)
        }
      }
      return null
    }
    for (const sample of samples) {
      if (sample.target.deviceId !== part.deviceId) continue
      if (sample.target.partPath.length === 0 || isSamePath(sample.target.partPath, part.partPath)) {
        return signalToLevel(sample.quantity, sample.value)
      }
    }
    return null
  }

  /* ---------------------------------- bounds --------------------------------- */

  computeTargetBounds(target: Target): THREE.Box3 | null {
    const device = this.devices.get(target.deviceId)
    if (device === undefined) return null
    const box = new THREE.Box3()
    const temp = new THREE.Box3()
    let found = false
    for (const part of device.parts) {
      if (!isPrefixPath(target.partPath, part.partPath)) continue
      if (!this.isVisible(part)) continue
      part.group.updateWorldMatrix(true, true)
      part.content.traverse((item) => {
        const mesh = item as THREE.Mesh
        if (!mesh.isMesh || !mesh.visible) return
        const geometry = mesh.geometry
        if (geometry.boundingBox === null) geometry.computeBoundingBox()
        if (geometry.boundingBox === null) return
        temp.copy(geometry.boundingBox).applyMatrix4(mesh.matrixWorld)
        box.union(temp)
        found = true
      })
    }
    return found ? box : null
  }

  visiblePartBoxes(): RouteBox[] {
    const boxes: RouteBox[] = []
    const temp = new THREE.Box3()
    for (const part of this.parts.values()) {
      if (!this.isVisible(part)) continue
      const box = new THREE.Box3()
      let found = false
      part.group.updateWorldMatrix(true, true)
      part.content.traverse((item) => {
        const mesh = item as THREE.Mesh
        if (!mesh.isMesh || !mesh.visible) return
        const geometry = mesh.geometry
        if (geometry.boundingBox === null) geometry.computeBoundingBox()
        if (geometry.boundingBox === null) return
        temp.copy(geometry.boundingBox).applyMatrix4(mesh.matrixWorld)
        // 桌腿和层板之间留出走线空间。
        if (part.definition.ref.assetId === 'industrial-workbench-1200') {
          boxes.push({ key: part.key, box: temp.clone() })
          return
        }
        box.union(temp)
        found = true
      })
      if (found) boxes.push({ key: part.key, box })
    }
    return boxes
  }

  computeDeviceBounds(deviceId: Id): THREE.Box3 | null {
    return this.computeTargetBounds({ deviceId, partPath: [] })
  }

  computeSceneBounds(): THREE.Box3 | null {
    const box = new THREE.Box3()
    let found = false
    for (const device of this.devices.values()) {
      const deviceBox = this.computeDeviceBounds(device.deviceId)
      if (deviceBox !== null) {
        box.union(deviceBox)
        found = true
      }
    }
    return found ? box : null
  }

  annotationForTarget(target: Target): string | null {
    const device = this.devices.get(target.deviceId)
    if (device === undefined) return null
    return annotationText(device.root.definition, target.partPath)
  }

  parseReading(channelId: Id, value: number): SignalSample | null {
    if (channelId.startsWith('signal:')) return { ...parseChannelId(channelId), value }
    const quantity = channelId.slice(0, channelId.indexOf(':'))
    if (quantity === 'brightness' || quantity === 'digital' || quantity === 'pwm') {
      return { target: targetForChannel(channelId), quantity, value }
    }
    return null
  }
}
