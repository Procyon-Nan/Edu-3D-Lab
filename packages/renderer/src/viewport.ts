import * as THREE from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type {
  ChangeSet,
  CourseStep,
  DeviceDefinition,
  ExperimentDesign,
  Id,
  Pose,
  RunFrame,
  Target,
  Vec3,
} from '@edu/contracts'
import {
  clonePose,
  cloneTarget,
  inverseTransformPoint,
  quatConjugate,
  rotateVec3,
  sameTarget,
} from '@edu/device-model'
import { partKey, SceneBindings, type BindingsOptions, type DeviceBinding, type SignalSample } from './binding'
import { WireLayer } from './wires'
import { StageOverlays } from './overlays'
import { pickAt } from './picking'
import { ResourceStore } from './resources'
import { DETAIL_TIERS, portDisplayLabel } from './palette'
import {
  canvasLocalPoint,
  clamp,
} from './math'
import type {
  AssemblyPreview,
  DetailLevel,
  PickHit,
  ScreenshotOptions,
  ViewDirection,
  Viewport,
  ViewportBackend,
  ViewportOptions,
} from './types'

interface HoverInfo {
  target: Target
  primary: string
  secondary: string | null
}

interface StepBaseline {
  position: THREE.Vector3
  quaternion: THREE.Quaternion
  target: THREE.Vector3
}

interface StepState {
  token: number
  baseline: StepBaseline
}

interface CameraFollowState {
  deviceId: Id
  anchor: THREE.Vector3
  appliedOffset: THREE.Vector3
}

const VIEW_DIRECTIONS: Record<ViewDirection, Vec3> = {
  iso: [0.55, 0.58, 0.62],
  top: [0, 1, 0.0005],
  front: [0, 0.22, 1],
  side: [1, 0.22, 0],
}

const BREADBOARD_VIEW_DIRECTION: Vec3 = [0.22, 0.78, 0.68]

function normalizeVec(vector: Vec3): THREE.Vector3 {
  return new THREE.Vector3(vector[0], vector[1], vector[2]).normalize()
}

function createFloorTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 1024
  const pen = canvas.getContext('2d')
  if (pen === null) throw new Error('无法创建 2D 画布上下文')
  pen.fillStyle = '#eef2f6'
  pen.fillRect(0, 0, 1024, 1024)
  const cell = 1024 / 8
  pen.strokeStyle = '#d6dde7'
  pen.lineWidth = 2
  for (let index = 0; index <= 8; index += 1) {
    const position = index * cell
    pen.beginPath()
    pen.moveTo(position, 0)
    pen.lineTo(position, 1024)
    pen.stroke()
    pen.beginPath()
    pen.moveTo(0, position)
    pen.lineTo(1024, position)
    pen.stroke()
  }
  pen.strokeStyle = '#c5cfdb'
  pen.lineWidth = 3
  for (let index = 0; index <= 2; index += 1) {
    const position = index * 512
    pen.beginPath()
    pen.moveTo(position, 0)
    pen.lineTo(position, 1024)
    pen.stroke()
    pen.beginPath()
    pen.moveTo(0, position)
    pen.lineTo(1024, position)
    pen.stroke()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.anisotropy = Math.min(8, maxAnisotropy)
  return texture
}

function createEnvironmentTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const pen = canvas.getContext('2d')
  if (pen === null) throw new Error('无法创建 2D 画布上下文')
  const gradient = pen.createLinearGradient(0, 0, 0, 512)
  gradient.addColorStop(0, '#f7fbff')
  gradient.addColorStop(0.46, '#e6eef9')
  gradient.addColorStop(0.54, '#d9e2ee')
  gradient.addColorStop(1, '#b9c4d2')
  pen.fillStyle = gradient
  pen.fillRect(0, 0, 1024, 512)
  const lights: Array<[number, number, number, number, string]> = [
    [150, 120, 230, 130, 'rgba(255, 252, 244, 0.95)'],
    [520, 90, 280, 110, 'rgba(244, 250, 255, 0.85)'],
    [840, 150, 180, 150, 'rgba(255, 246, 232, 0.8)'],
    [330, 300, 200, 120, 'rgba(236, 244, 255, 0.4)'],
  ]
  for (const [x, y, rx, ry, color] of lights) {
    pen.save()
    pen.translate(x, y)
    pen.scale(rx / 100, ry / 100)
    const glow = pen.createRadialGradient(0, 0, 0, 0, 0, 100)
    glow.addColorStop(0, color)
    glow.addColorStop(1, 'rgba(255, 255, 255, 0)')
    pen.fillStyle = glow
    pen.fillRect(-100, -100, 200, 200)
    pen.restore()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.mapping = THREE.EquirectangularReflectionMapping
  return texture
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const pen = canvas.getContext('2d')
  if (pen === null) throw new Error('无法创建 2D 画布上下文')
  const gradient = pen.createRadialGradient(128, 128, 4, 128, 128, 128)
  gradient.addColorStop(0, 'rgba(16, 28, 48, 0.86)')
  gradient.addColorStop(0.52, 'rgba(20, 34, 56, 0.4)')
  gradient.addColorStop(1, 'rgba(30, 48, 76, 0)')
  pen.fillStyle = gradient
  pen.fillRect(0, 0, 256, 256)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export function createViewport(
  canvas: HTMLCanvasElement,
  options: ViewportOptions = {},
): Viewport {
  let disposed = false
  let session = 0
  let detail: DetailLevel = options.detail ?? 'high'
  let backend: ViewportBackend | null = null

  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: true,
    alpha: false,
    forceWebGL: options.forceWebGL === true,
  })
  const scene = new THREE.Scene()
  const background = new THREE.Color(options.background ?? '#e7edf4')
  scene.background = background
  const environmentTexture = createEnvironmentTexture()
  scene.environment = environmentTexture
  scene.environmentIntensity = 0.48
  const fog = new THREE.Fog(background, 6, 32)
  scene.fog = fog

  const baseFov = options.fov ?? 32
  const camera = new THREE.PerspectiveCamera(baseFov, 1, 0.005, 200)
  const raycaster = new THREE.Raycaster()

  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = false
  controls.zoomSpeed = 0.85
  controls.rotateSpeed = 0.8
  controls.minDistance = 0.05
  controls.maxDistance = 30
  controls.maxPolarAngle = 1.52
  controls.target.set(0, 0.05, 0)

  const resources = new ResourceStore()
  const bindingsOptions: BindingsOptions = {
    onVisualUpgraded: () => {
      rebuildContactShadows()
      wires.refreshPositions()
      overlays.refresh(bindings, camera)
      requestRender()
    },
  }
  if (options.resolveVisual !== undefined) bindingsOptions.resolveVisual = options.resolveVisual
  if (options.glbUrls !== undefined) bindingsOptions.glbUrls = options.glbUrls
  const bindings = new SceneBindings(scene, resources, bindingsOptions)
  const overlays = new StageOverlays(scene, canvas, options)
  const wires = new WireLayer(scene, bindings, resources, detail)

  const hemisphere = new THREE.HemisphereLight(0xf7fbff, 0xdfe7f3, 0.95)
  scene.add(hemisphere)
  const sun = new THREE.DirectionalLight(0xfff3dc, 1.95)
  sun.position.set(4, 8, 3)
  scene.add(sun)
  scene.add(sun.target)
  const rim = new THREE.DirectionalLight(0xe7f3ff, 0.55)
  rim.position.set(-4, 3, 5)
  scene.add(rim)

  const contactTexture = createContactShadowTexture()
  const contactMaterial = new THREE.MeshBasicMaterial({
    map: contactTexture,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    toneMapped: false,
  })
  const contactGeometry = new THREE.PlaneGeometry(1, 1)
  const contactShadows = new Map<Id, THREE.Mesh>()

  let floorTexture: THREE.CanvasTexture | null = null
  const floorMaterial = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.94,
    metalness: 0,
  })
  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), floorMaterial)
  floorMesh.rotation.x = -Math.PI / 2
  floorMesh.receiveShadow = true
  floorMesh.name = 'floor'
  scene.add(floorMesh)
  let floorY = -0.003
  let sceneFocus = new THREE.Vector3(0, 0.05, 0)

  let selectionTarget: Target | null = null
  let highlightTarget: Target | null = null
  let hoverInfo: HoverInfo | null = null
  let hoverKey = ''
  let activeStep: StepState | null = null
  let stepToken = 0
  let lastRunId: Id | null = null
  let lastFrameTime: number | null = null
  let lastSignals: SignalSample[] = []
  const poseOverrides = new Map<string, Pose>()
  let cameraFollow: CameraFollowState | null = null

  let frameHandle = 0
  let dirty = true
  let pointerStart: { x: number, y: number } | null = null
  let resizeObserver: ResizeObserver | null = null

  let resolveReady: (value: ViewportBackend) => void = () => {}
  let rejectReady: (reason: unknown) => void = () => {}
  const readyPromise = new Promise<ViewportBackend>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  readyPromise.catch(() => {})

  function currentTier() {
    return DETAIL_TIERS[detail]
  }

  function applyRendererSettings(): void {
    const tier = currentTier()
    const shadowsEnabled = options.shadows ?? tier.shadows
    renderer.shadowMap.enabled = shadowsEnabled
    renderer.shadowMap.type = THREE.PCFShadowMap
    renderer.toneMapping = THREE.NeutralToneMapping
    renderer.toneMappingExposure = 1.0
    renderer.setClearColor(background, 1)
    const dpr = Math.max(
      1,
      Math.min(
        window.devicePixelRatio || 1,
        tier.pixelRatioCap,
        options.maxPixelRatio ?? tier.pixelRatioCap,
      ),
    )
    renderer.setPixelRatio(dpr)
    sun.castShadow = shadowsEnabled
    sun.shadow.mapSize.set(tier.shadowMapSize, tier.shadowMapSize)
    sun.shadow.bias = -0.0003
    sun.shadow.normalBias = 0.012
    sun.shadow.radius = 3
    contactMaterial.opacity = shadowsEnabled ? 0.34 : 0.2
    for (const mesh of contactShadows.values()) mesh.visible = true
  }

  function resize(): void {
    if (disposed) return
    const width = Math.max(1, canvas.clientWidth || canvas.width || 1)
    const height = Math.max(1, canvas.clientHeight || canvas.height || 1)
    const aspect = width / height
    camera.aspect = aspect
    camera.fov = Math.min(76, baseFov * Math.max(1, 1.2 / aspect))
    camera.updateProjectionMatrix()
    if (backend !== null) {
      renderer.setSize(width, height, false)
    }
    requestRender()
  }

  function ensureFloorTexture(): void {
    if (floorTexture !== null) return
    floorTexture = createFloorTexture(resources.maxAnisotropy)
    floorMaterial.map = floorTexture
    floorMaterial.needsUpdate = true
  }

  function computeFramingBounds(): THREE.Box3 | null {
    const boxes: Array<{ assetId: string, box: THREE.Box3 }> = []
    let breadboard: THREE.Box3 | null = null
    for (const device of bindings.listDevices()) {
      const assetId = device.instance.definition.assetId
      if (assetId === 'line-track-mat' || assetId === 'industrial-workbench-1200') continue
      const deviceBox = bindings.computeDeviceBounds(device.deviceId)
      if (deviceBox === null) continue
      boxes.push({ assetId, box: deviceBox })
      if (assetId === 'breadboard-830' && breadboard === null) {
        breadboard = deviceBox.clone()
      }
    }
    if (boxes.length === 0) return bindings.computeSceneBounds()
    if (breadboard !== null) {
      const focus = breadboard.clone()
      for (const entry of boxes) {
        if (entry.assetId !== 'breadboard-830' && entry.box.max.y - entry.box.min.y > 0.09) {
          continue
        }
        focus.union(entry.box)
      }
      return focus
    }
    const box = new THREE.Box3()
    const line = boxes.find(({ assetId }) => assetId === 'conveyor-belt-1000')
    for (const entry of boxes) {
      if (line && entry.box.max.y < line.box.min.y) continue
      box.union(entry.box)
    }
    return box
  }

  function updateEnvironment(updateCameraFocus: boolean): void {
    const allBounds = bindings.computeSceneBounds()
    if (allBounds === null) return
    const framing = computeFramingBounds() ?? allBounds
    const allCenter = allBounds.getCenter(new THREE.Vector3())
    const allSize = allBounds.getSize(new THREE.Vector3())
    const allRadius = Math.max(0.035, allSize.length() / 2)
    const focusCenter = framing.getCenter(new THREE.Vector3())
    sceneFocus = focusCenter
    floorY = Math.min(allBounds.min.y, 0) - 0.003
    fog.color.copy(background)
    fog.near = Math.max(6, allRadius * 7)
    fog.far = Math.max(32, allRadius * 28)
    ensureFloorTexture()
    const floorSpan = Math.max(60, allRadius * 40)
    floorMesh.scale.set(floorSpan, floorSpan, 1)
    floorMesh.position.set(allCenter.x, floorY, allCenter.z)
    if (floorTexture !== null) {
      const repeat = floorSpan
      floorTexture.repeat.set(repeat, repeat)
    }
    const lightOffset = normalizeVec([0.5, 0.92, 0.38]).multiplyScalar(allRadius * 4.5)
    sun.target.position.copy(allCenter)
    sun.position.copy(allCenter).add(lightOffset)
    rim.position.copy(allCenter).add(new THREE.Vector3(-0.8, 0.6, 1).normalize().multiplyScalar(allRadius * 4))
    const shadowExtent = allRadius * 1.35
    const shadowCamera = sun.shadow.camera
    shadowCamera.left = -shadowExtent
    shadowCamera.right = shadowExtent
    shadowCamera.top = shadowExtent
    shadowCamera.bottom = -shadowExtent
    shadowCamera.near = Math.max(0.02, allRadius * 0.4)
    shadowCamera.far = allRadius * 12
    shadowCamera.updateProjectionMatrix()
    if (updateCameraFocus) {
      sceneFocus = focusCenter
    }
    rebuildContactShadows()
  }

  function rebuildContactShadows(): void {
    for (const [deviceId, mesh] of contactShadows) {
      mesh.removeFromParent()
      contactShadows.delete(deviceId)
    }
    const bounds = bindings.computeSceneBounds()
    if (bounds === null) return
    for (const device of bindings.listDevices()) {
      const deviceBounds = bindings.computeDeviceBounds(device.deviceId)
      if (deviceBounds === null) continue
      const center = deviceBounds.getCenter(new THREE.Vector3())
      const size = deviceBounds.getSize(new THREE.Vector3())
      if (device.instance.definition.assetId === 'line-track-mat') continue
      if (size.y < 0.012) continue
      const localCenter = inverseTransformPoint(device.root.currentWorld, [
        center.x,
        floorY + 0.0008,
        center.z,
      ])
      const mesh = new THREE.Mesh(contactGeometry, contactMaterial)
      mesh.rotation.x = -Math.PI / 2
      mesh.position.set(localCenter[0], localCenter[1], localCenter[2])
      mesh.scale.set(Math.max(0.02, size.x * 1.18), Math.max(0.02, size.z * 1.18), 1)
      mesh.userData.contactShadow = true
      mesh.userData.pickable = false
      mesh.renderOrder = 1
      mesh.castShadow = false
      mesh.receiveShadow = false
      device.root.group.add(mesh)
      contactShadows.set(device.deviceId, mesh)
    }
  }

  function computeFitDistance(
    bounds: THREE.Box3,
    direction: THREE.Vector3,
    aspect: number,
  ): number {
    const half = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5)
    const forward = direction.clone().negate()
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0))
    if (right.lengthSq() < 1e-10) {
      right.set(1, 0, 0)
    } else {
      right.normalize()
    }
    const upAxis = new THREE.Vector3().crossVectors(right, forward).normalize()
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)
    const tanH = tanV * aspect
    let distance = 0
    const corner = new THREE.Vector3()
    for (const x of [-half.x, half.x]) {
      for (const y of [-half.y, half.y]) {
        for (const z of [-half.z, half.z]) {
          corner.set(x, y, z)
          const fitX = Math.abs(corner.dot(right)) / tanH
          const fitY = Math.abs(corner.dot(upAxis)) / tanV
          distance = Math.max(distance, Math.max(fitX, fitY) - corner.dot(forward))
        }
      }
    }
    return distance
  }

  function resolveViewDirection(direction: ViewDirection): THREE.Vector3 {
    if (direction === 'iso') {
      if (bindings.listDevices().some((device) => device.instance.definition.assetId === 'conveyor-belt-1000')) {
        return normalizeVec([0.38, 0.92, 1.15])
      }
      const hasBreadboard = bindings
        .listDevices()
        .some((device) => device.instance.definition.assetId === 'breadboard-830')
      if (hasBreadboard) return normalizeVec(BREADBOARD_VIEW_DIRECTION)
    }
    return normalizeVec(VIEW_DIRECTIONS[direction])
  }

  function fitView(direction: ViewDirection): void {
    // 默认视角聚焦操作区，切换三视图时把外围设备和底板一起框入画面。
    const bounds = direction === 'iso' ? computeFramingBounds() : bindings.computeSceneBounds()
    if (bounds === null) return
    const center = bounds.getCenter(new THREE.Vector3())
    const size = bounds.getSize(new THREE.Vector3())
    const radius = Math.max(0.035, size.length() / 2)
    sceneFocus = center.clone()
    const dir = resolveViewDirection(direction)
    const aspect = Math.max(0.2, camera.aspect || 1)
    const distance = Math.max(0.03, computeFitDistance(bounds, dir, aspect) * 1.14)
    camera.position.copy(center).addScaledVector(dir, distance)
    camera.near = Math.max(0.002, radius * 0.008)
    camera.far = Math.max(60, radius * 120)
    camera.updateProjectionMatrix()
    controls.minDistance = Math.max(0.012, radius * 0.18)
    controls.maxDistance = Math.max(1.5, radius * 16)
    controls.target.copy(center)
    camera.lookAt(center)
    controls.update()
    camera.lookAt(center)
    requestRender()
  }

  function setCameraPose(pose: Pose): void {
    camera.position.set(pose.position[0], pose.position[1], pose.position[2])
    const [qx, qy, qz, qw] = pose.rotation
    camera.quaternion.set(qx, qy, qz, qw).normalize()
    camera.updateMatrixWorld(true)
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize()
    const toFocus = sceneFocus.clone().sub(camera.position)
    let distance = toFocus.dot(forward)
    if (!Number.isFinite(distance) || distance < controls.minDistance) {
      distance = Math.max(controls.minDistance, camera.position.distanceTo(controls.target))
    }
    const target = camera.position.clone().addScaledVector(forward, distance)
    controls.target.copy(target)
    controls.update()
    camera.position.set(pose.position[0], pose.position[1], pose.position[2])
    camera.quaternion.set(qx, qy, qz, qw).normalize()
    camera.updateMatrixWorld(true)
    requestRender()
  }

  function draw(): void {
    if (disposed || backend === null) return
    camera.updateMatrixWorld(true)
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert()
    scene.updateMatrixWorld(true)
    overlays.refresh(bindings, camera)
    renderer.render(scene, camera)
  }

  function tick(): void {
    frameHandle = 0
    if (disposed || backend === null) return
    const changed = controls.update()
    if (dirty) {
      dirty = false
      draw()
    }
    if (changed) requestRender()
  }

  function requestRender(): void {
    if (disposed) return
    dirty = true
    if (frameHandle === 0) frameHandle = requestAnimationFrame(tick)
  }

  controls.addEventListener('change', requestRender)

  function clearHover(): void {
    if (hoverInfo === null) return
    hoverInfo = null
    hoverKey = ''
    overlays.setHover(null)
    options.onHover?.(null)
    requestRender()
  }

  function resolveHoverInfo(target: Target): HoverInfo | null {
    const part = bindings.findPart(target.deviceId, target.partPath)
    if (part === undefined) return null
    if (target.portId !== undefined) {
      const primary = portDisplayLabel(part.definition, target.portId)
      const location = target.partPath.length > 0
        ? `${target.deviceId}/${target.partPath.join('/')}`
        : target.deviceId
      return {
        target: cloneTarget(target),
        primary,
        secondary: `端口 ${target.portId} · ${location}`,
      }
    }
    const annotation = bindings.annotationForTarget(target)
    const partName = target.partPath.length > 0
      ? target.partPath[target.partPath.length - 1] ?? target.deviceId
      : part.definition.ref.assetId
    return {
      target: cloneTarget(target),
      primary: `${partName} · ${part.definition.ref.assetId}`,
      secondary: annotation ?? `设备 ${target.deviceId}`,
    }
  }

  function updateHoverFromHit(hit: PickHit | null): void {
    if (hit === null) {
      clearHover()
      return
    }
    const target: Target = hit.portId === undefined
      ? { deviceId: hit.deviceId, partPath: [...hit.partPath] }
      : { deviceId: hit.deviceId, partPath: [...hit.partPath], portId: hit.portId }
    const key = `${hit.deviceId}|${JSON.stringify(hit.partPath)}|${hit.portId ?? ''}`
    const info = resolveHoverInfo(target)
    if (info === null) {
      clearHover()
      return
    }
    hoverInfo = info
    overlays.setHover(info)
    if (key !== hoverKey) {
      hoverKey = key
      options.onHover?.(hit)
    }
    requestRender()
  }

  function updateHoverFromPointer(point: { x: number, y: number }): void {
    if (!bindings.isReady()) return
    const hit = pickAt({ canvas, camera, bindings }, point, undefined, raycaster)
    updateHoverFromHit(hit)
  }

  function handlePointerDown(event: PointerEvent): void {
    pointerStart = { x: event.clientX, y: event.clientY }
    clearHover()
  }

  function handlePointerMove(event: PointerEvent): void {
    if (event.buttons !== 0) {
      clearHover()
      return
    }
    if (!bindings.isReady()) return
    const local = canvasLocalPoint(canvas, event)
    updateHoverFromPointer(local)
  }

  function handlePointerUp(event: PointerEvent): void {
    const start = pointerStart
    pointerStart = null
    if (start === null || event.button !== 0) return
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return
    const local = canvasLocalPoint(canvas, event)
    const hit = bindings.isReady()
      ? pickAt({ canvas, camera, bindings }, local, undefined, raycaster)
      : null
    if (hit === null) {
      select(null)
      return
    }
    const target: Target = hit.portId === undefined
      ? { deviceId: hit.deviceId, partPath: [...hit.partPath] }
      : { deviceId: hit.deviceId, partPath: [...hit.partPath], portId: hit.portId }
    select(target)
  }

  function handlePointerLeave(): void {
    clearHover()
  }

  canvas.addEventListener('pointerdown', handlePointerDown)
  canvas.addEventListener('pointermove', handlePointerMove)
  canvas.addEventListener('pointerup', handlePointerUp)
  canvas.addEventListener('pointercancel', handlePointerLeave)
  canvas.addEventListener('pointerleave', handlePointerLeave)

  function select(target: Target | null): void {
    if (target === null) {
      if (selectionTarget === null) return
      selectionTarget = null
      overlays.setSelection(null)
      options.onSelectionChange?.(null)
      requestRender()
      return
    }
    if (selectionTarget !== null && sameTarget(selectionTarget, target)) return
    selectionTarget = cloneTarget(target)
    overlays.setSelection(selectionTarget)
    options.onSelectionChange?.(cloneTarget(target))
    requestRender()
  }

  function highlight(target: Target | null): void {
    highlightTarget = target === null ? null : cloneTarget(target)
    overlays.setHighlight(highlightTarget)
    requestRender()
  }

  function findActiveMobileDevice(): DeviceBinding | null {
    let best: DeviceBinding | null = null
    let bestDistance = 0.0005
    for (const device of bindings.listDevices()) {
      if (!device.parts.some((part) => part.isWheel)) continue
      const root = device.root
      const dx = root.currentWorld.position[0] - root.baselineLocal.position[0]
      const dy = root.currentWorld.position[1] - root.baselineLocal.position[1]
      const dz = root.currentWorld.position[2] - root.baselineLocal.position[2]
      const distance = Math.hypot(dx, dy, dz)
      if (distance > bestDistance) {
        bestDistance = distance
        best = device
      }
    }
    return best
  }

  function restoreFollowCamera(): void {
    if (cameraFollow === null) return
    const offset = cameraFollow.appliedOffset
    if (offset.lengthSq() > 0) {
      camera.position.sub(offset)
      controls.target.sub(offset)
      controls.update()
      camera.updateMatrixWorld(true)
    }
    cameraFollow = null
  }

  function updateCameraFollow(): void {
    if (cameraFollow === null) {
      const moved = findActiveMobileDevice()
      if (moved === null) return
      cameraFollow = {
        deviceId: moved.deviceId,
        anchor: new THREE.Vector3().fromArray(moved.root.baselineLocal.position),
        appliedOffset: new THREE.Vector3(),
      }
    }
    const device = bindings.findDevice(cameraFollow.deviceId)
    if (device === undefined) {
      restoreFollowCamera()
      return
    }
    const position = device.root.currentWorld.position
    const desired = new THREE.Vector3(position[0], position[1], position[2]).sub(cameraFollow.anchor)
    const delta = desired.clone().sub(cameraFollow.appliedOffset)
    if (delta.lengthSq() <= 1e-18) return
    camera.position.add(delta)
    controls.target.add(delta)
    cameraFollow.appliedOffset.copy(desired)
  }

  function resetRunState(): void {
    restoreFollowCamera()
    poseOverrides.clear()
    bindings.setPoseOverrides(poseOverrides)
    bindings.resetJoints()
    bindings.resetWheelAngles()
    bindings.applyKinematics()
    lastSignals = []
    bindings.applyIndicatorSignals(lastSignals)
    lastRunId = null
    lastFrameTime = null
    wires.refreshPositions()
  }

  function clearStepEffects(restoreCamera: boolean, baseline: StepBaseline | null): void {
    bindings.setViewOffsets(new Map())
    bindings.applyKinematics()
    wires.refreshPositions()
    overlays.clearStep()
    if (restoreCamera && baseline !== null) {
      camera.position.copy(baseline.position)
      camera.quaternion.copy(baseline.quaternion)
      controls.target.copy(baseline.target)
      controls.update()
      camera.position.copy(baseline.position)
      camera.quaternion.copy(baseline.quaternion)
      camera.updateMatrixWorld(true)
    }
  }

  function presentStep(step: CourseStep): () => void {
    if (!bindings.isReady()) {
      throw new Error('视口尚未加载场景')
    }
    let baseline: StepBaseline
    if (activeStep === null) {
      baseline = {
        position: camera.position.clone(),
        quaternion: camera.quaternion.clone(),
        target: controls.target.clone(),
      }
    } else {
      baseline = activeStep.baseline
      clearStepEffects(true, baseline)
    }
    const token = ++stepToken
    activeStep = { token, baseline }
    if (step.offsets !== undefined) {
      const offsets = new Map<string, Vec3>()
      for (const entry of step.offsets) {
        const part = bindings.findPart(entry.deviceId, entry.partPath)
        if (part === undefined) {
          throw new Error(
            `教材拆解偏移引用的部件不存在：${entry.deviceId}/${entry.partPath.join('/')}`,
          )
        }
        const parentWorld = part.parentKey === null
          ? null
          : bindings.getPartByKey(part.parentKey)?.currentWorld ?? null
        const localOffset = parentWorld === null
          ? ([entry.offset[0], entry.offset[1], entry.offset[2]] as Vec3)
          : rotateVec3(quatConjugate(parentWorld.rotation), entry.offset)
        offsets.set(part.key, localOffset)
      }
      bindings.setViewOffsets(offsets)
      bindings.applyKinematics()
      wires.refreshPositions()
    }
    overlays.setStepTarget(
      step.target === undefined ? null : cloneTarget(step.target),
      step.text,
    )
    if (step.camera !== undefined) {
      setCameraPose(step.camera)
    }
    requestRender()
    return () => {
      if (disposed) return
      if (activeStep === null || activeStep.token !== token) return
      clearStepEffects(true, baseline)
      activeStep = null
      requestRender()
    }
  }

  function present(frame: RunFrame): void {
    if (!bindings.isReady()) {
      throw new Error('视口尚未加载场景')
    }
    if (lastRunId !== frame.runId) {
      resetRunState()
      lastRunId = frame.runId
      lastFrameTime = frame.time
    }
    let deltaTime = 0
    if (lastFrameTime !== null) {
      if (frame.time < lastFrameTime) {
        bindings.resetJoints()
        bindings.resetWheelAngles()
        deltaTime = 0
      } else {
        deltaTime = frame.time - lastFrameTime
      }
    }
    lastFrameTime = frame.time

    const signals: SignalSample[] = []
    for (const reading of frame.signals) {
      if (!reading.sample.valid) continue
      const sample = bindings.parseReading(reading.channelId, reading.sample.value)
      if (!sample) continue
      const { target, quantity } = sample
      signals.push(sample)
      if (quantity === 'angle' || quantity === 'displacement') {
        const joint = bindings.findJointByTarget(target, quantity)
        if (joint !== undefined) {
          bindings.setJointValue(joint.connectionId, reading.sample.value)
        } else if (quantity === 'angle') {
          const wheelKey = bindings.wheelKeyForTarget(target)
          if (wheelKey !== null) bindings.setWheelAngle(wheelKey, reading.sample.value)
        }
      } else if (quantity === 'shaftSpeed') {
        const wheelKey = bindings.wheelKeyForTarget(target)
        if (wheelKey !== null) bindings.addWheelAngle(wheelKey, reading.sample.value * deltaTime)
      }
    }
    const nextOverrides = new Map<string, Pose>()
    const poses = [...frame.poses].sort(
      (a, b) => a.target.partPath.length - b.target.partPath.length,
    )
    for (const bodyPose of poses) {
      const existing = bindings.findPart(bodyPose.target.deviceId, bodyPose.target.partPath)
      if (existing === undefined) continue
      nextOverrides.set(partKey(bodyPose.target.deviceId, bodyPose.target.partPath), clonePose(bodyPose.pose))
    }
    poseOverrides.clear()
    for (const [key, pose] of nextOverrides) poseOverrides.set(key, pose)
    bindings.setPoseOverrides(poseOverrides)
    bindings.applyKinematics()
    updateCameraFollow()
    bindings.applyIndicatorSignals(signals)
    lastSignals = signals
    wires.refreshPositions()
    requestRender()
  }

  async function loadScene(
    design: ExperimentDesign,
    definitions: DeviceDefinition[],
  ): Promise<void> {
    await readyPromise
    if (disposed) return
    session += 1
    const currentSession = session
    overlays.clearPreview()
    overlays.clearColliders()
    overlays.setSelection(null)
    overlays.setHighlight(null)
    overlays.clearStep()
    overlays.setHover(null)
    selectionTarget = null
    highlightTarget = null
    hoverInfo = null
    hoverKey = ''
    activeStep = null
    stepToken += 1
    lastRunId = null
    lastFrameTime = null
    cameraFollow = null
    poseOverrides.clear()
    lastSignals = []
    bindings.hiddenParts.clear()
    const upgrades = bindings.loadScene(design, definitions, detail, currentSession)
    wires.setDetail(detail)
    wires.clear()
    wires.sync(design)
    updateEnvironment(true)
    fitView('iso')
    overlays.refresh(bindings, camera)
    await Promise.all(upgrades)
    if (disposed || session !== currentSession) return
    updateEnvironment(false)
    overlays.refresh(bindings, camera)
    requestRender()
  }

  function applyChanges(changes: ChangeSet, design: ExperimentDesign): void {
    if (!bindings.isReady()) {
      throw new Error('视口尚未加载场景')
    }
    if (cameraFollow !== null && changes.deviceIds.includes(cameraFollow.deviceId)) {
      restoreFollowCamera()
    }
    const added = changes.deviceIds.some((id) => !bindings.findDevice(id))
    wires.removeForDevices(changes.deviceIds)
    bindings.applyChanges(design, changes.deviceIds)
    for (const deviceId of changes.deviceIds) {
      for (const key of [...poseOverrides.keys()]) {
        if (key.startsWith(`${deviceId}\u0000`)) poseOverrides.delete(key)
      }
    }
    const knownPartKeys = new Set(bindings.listParts().map((part) => part.key))
    for (const key of bindings.hiddenParts) {
      if (!knownPartKeys.has(key)) bindings.hiddenParts.delete(key)
    }
    lastSignals = lastSignals.filter((sample) => {
      const deviceExists = bindings.findDevice(sample.target.deviceId) !== undefined
      if (!deviceExists) return false
      const key = partKey(sample.target.deviceId, sample.target.partPath)
      return knownPartKeys.has(key)
    })
    bindings.setPoseOverrides(poseOverrides)
    bindings.applyKinematics()
    bindings.applyIndicatorSignals(lastSignals)
    wires.sync(design)
    if (selectionTarget !== null && bindings.findPart(selectionTarget.deviceId, selectionTarget.partPath) === undefined) {
      selectionTarget = null
      overlays.setSelection(null)
      options.onSelectionChange?.(null)
    }
    if (highlightTarget !== null && bindings.findPart(highlightTarget.deviceId, highlightTarget.partPath) === undefined) {
      highlightTarget = null
      overlays.setHighlight(null)
    }
    updateEnvironment(false)
    if (added) fitView('iso')
    overlays.refresh(bindings, camera)
    requestRender()
  }

  function clearRun(): void {
    if (!bindings.isReady()) return
    resetRunState()
    requestRender()
  }

  function setDetail(nextDetail: DetailLevel): void {
    if (nextDetail === detail) return
    detail = nextDetail
    const preservedHover = hoverInfo
    overlays.setHover(null)
    hoverInfo = null
    hoverKey = ''
    const upgrades = bindings.isReady()
      ? bindings.rebuildForDetail(detail, session)
      : []
    wires.setDetail(detail)
    const design = bindings.currentDesign
    if (design !== null) wires.sync(design)
    applyRendererSettings()
    resize()
    updateEnvironment(false)
    if (bindings.isReady()) {
      bindings.setPoseOverrides(poseOverrides)
      bindings.applyKinematics()
      bindings.applyIndicatorSignals(lastSignals)
      wires.refreshPositions()
    }
    if (preservedHover !== null) {
      const resolved = resolveHoverInfo(preservedHover.target)
      if (resolved !== null) {
        hoverInfo = resolved
        overlays.setHover(resolved)
      }
    }
    overlays.refresh(bindings, camera)
    if (upgrades.length > 0) {
      void Promise.all(upgrades).then(() => {
        if (disposed) return
        overlays.refresh(bindings, camera)
        requestRender()
      }).catch((error: unknown) => {
        console.error('切换显示细节后 GLB 视觉加载失败', error)
      })
    }
    requestRender()
  }

  async function captureImage(
    screenshotOptions: ScreenshotOptions | undefined,
    asDataUrl: boolean,
  ): Promise<Blob | string> {
    await readyPromise
    if (disposed) throw new Error('视口已释放')
    const type = screenshotOptions?.type ?? 'image/png'
    const quality = screenshotOptions?.quality
    const requestedWidth = screenshotOptions?.width
    const requestedHeight = screenshotOptions?.height
    if (
      (requestedWidth !== undefined && (!Number.isFinite(requestedWidth) || requestedWidth <= 0)) ||
      (requestedHeight !== undefined && (!Number.isFinite(requestedHeight) || requestedHeight <= 0))
    ) {
      throw new RangeError('截图宽高必须是正数')
    }
    const customSize = requestedWidth !== undefined && requestedHeight !== undefined
    const originalPixelRatio = renderer.getPixelRatio()
    const originalSize = renderer.getSize(new THREE.Vector2())
    const originalAspect = camera.aspect
    const originalFov = camera.fov
    if (customSize) {
      renderer.setPixelRatio(1)
      renderer.setSize(Math.round(requestedWidth), Math.round(requestedHeight), false)
      camera.aspect = requestedWidth / requestedHeight
      camera.fov = Math.min(76, baseFov * Math.max(1, 1.2 / camera.aspect))
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld(true)
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert()
    scene.updateMatrixWorld(true)
    overlays.refresh(bindings, camera)
    renderer.render(scene, camera)
    const output = document.createElement('canvas')
    output.width = canvas.width
    output.height = canvas.height
    const pen = output.getContext('2d')
    if (pen === null) throw new Error('无法创建截图画布')
    pen.drawImage(canvas, 0, 0)
    if (customSize) {
      renderer.setPixelRatio(originalPixelRatio)
      renderer.setSize(originalSize.x, originalSize.y, false)
      camera.aspect = originalAspect
      camera.fov = originalFov
      camera.updateProjectionMatrix()
      requestRender()
    }
    if (asDataUrl) {
      return quality === undefined ? output.toDataURL(type) : output.toDataURL(type, quality)
    }
    return new Promise<Blob>((resolve, reject) => {
      output.toBlob(
        (blob) => {
          if (blob === null) {
            reject(new Error('截图编码失败'))
            return
          }
          resolve(blob)
        },
        type,
        quality,
      )
    })
  }

  renderer.init().then(() => {
    if (disposed) {
      rejectReady(new Error('视口已释放'))
      return
    }
    const rawBackend = renderer.backend as unknown as {
      isWebGPUBackend?: boolean
      getMaxAnisotropy?: () => number
    }
    backend = rawBackend.isWebGPUBackend === true ? 'webgpu' : 'webgl2'
    if (typeof rawBackend.getMaxAnisotropy === 'function') {
      resources.maxAnisotropy = Math.max(1, rawBackend.getMaxAnisotropy())
    }
    applyRendererSettings()
    resize()
    resolveReady(backend)
    options.onReady?.(backend)
    requestRender()
  }).catch((error: unknown) => {
    rejectReady(error)
  })

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => resize())
    resizeObserver.observe(canvas)
  }

  const viewport: Viewport = {
    loadScene,
    applyChanges,
    present,
    pick(point, mode) {
      if (!bindings.isReady()) return null
      return pickAt({ canvas, camera, bindings }, point, mode, raycaster)
    },
    previewColliders(deviceId, colliders) {
      const device = bindings.findDevice(deviceId)
      if (!device) throw new Error(`视口中没有设备 ${deviceId}`)
      overlays.previewColliders(device.root.group, colliders)
      requestRender()
    },
    previewAssembly(preview: AssemblyPreview | null) {
      if (!bindings.isReady() && preview !== null) {
        throw new Error('视口尚未加载场景')
      }
      overlays.setPreview(preview, bindings)
      requestRender()
    },
    highlight,
    select,
    getSelection() {
      return selectionTarget === null ? null : cloneTarget(selectionTarget)
    },
    getViewPose(): Pose {
      const { position, quaternion } = camera
      return {
        position: [position.x, position.y, position.z],
        rotation: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
      }
    },
    setViewPose(pose: Pose) {
      setCameraPose(pose)
    },
    setVisible(target, visible) {
      bindings.setVisible(target, visible)
      wires.refreshPositions()
      clearHover()
      requestRender()
    },
    setCameraMode(mode) {
      controls.mouseButtons.LEFT = mode === 'pan' ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE
    },
    resetView(direction: ViewDirection = 'iso') {
      if (!bindings.isReady()) return
      updateEnvironment(false)
      fitView(direction)
    },
    setViewPreset(preset) {
      if (!bindings.isReady()) return
      updateEnvironment(false)
      fitView(preset === 'reset' ? 'iso' : preset)
    },
    zoom(factor: number) {
      if (!Number.isFinite(factor) || factor <= 0) {
        throw new RangeError('缩放倍率必须是正数')
      }
      const direction = camera.position.clone().sub(controls.target)
      const distance = clamp(
        direction.length() * factor,
        controls.minDistance,
        controls.maxDistance,
      )
      if (direction.lengthSq() === 0) return
      camera.position.copy(controls.target).addScaledVector(direction.normalize(), distance)
      controls.update()
      requestRender()
    },
    presentStep,
    clearRun,
    setDetail,
    screenshot(screenshotOptions) {
      return captureImage(screenshotOptions, false) as Promise<Blob>
    },
    screenshotDataUrl(screenshotOptions) {
      return captureImage(screenshotOptions, true) as Promise<string>
    },
    getBackend() {
      return backend
    },
    ready() {
      return readyPromise
    },
    dispose() {
      if (disposed) return
      disposed = true
      session += 1
      cameraFollow = null
      if (frameHandle !== 0) cancelAnimationFrame(frameHandle)
      frameHandle = 0
      resizeObserver?.disconnect()
      resizeObserver = null
      controls.removeEventListener('change', requestRender)
      controls.dispose()
      canvas.removeEventListener('pointerdown', handlePointerDown)
      canvas.removeEventListener('pointermove', handlePointerMove)
      canvas.removeEventListener('pointerup', handlePointerUp)
      canvas.removeEventListener('pointercancel', handlePointerLeave)
      canvas.removeEventListener('pointerleave', handlePointerLeave)
      overlays.dispose()
      wires.dispose()
      bindings.dispose()
      for (const mesh of contactShadows.values()) mesh.removeFromParent()
      contactShadows.clear()
      contactGeometry.dispose()
      contactMaterial.dispose()
      contactTexture.dispose()
      environmentTexture.dispose()
      floorMesh.removeFromParent()
      floorMesh.geometry.dispose()
      floorMaterial.dispose()
      floorTexture?.dispose()
      if (typeof sun.shadow.dispose === 'function') sun.shadow.dispose()
      resources.dispose()
      scene.remove(hemisphere)
      scene.remove(sun)
      scene.remove(sun.target)
      scene.remove(rim)
      void renderer.dispose()
      scene.clear()
    },
  }
  return viewport
}
