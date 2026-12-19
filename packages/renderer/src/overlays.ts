import * as THREE from 'three/webgpu'
import type { ColliderSpec, Pose, Target } from '@edu/contracts'
import {
  composePose,
  rotateVec3,
} from '@edu/device-model'
import type { AssemblyPreview, ViewportOptions } from './types'
import type { SceneBindings } from './binding'
import { worldToScreen, applyPoseToObject, clamp } from './math'

interface TooltipState {
  target: Target
  primary: string
  secondary: string | null
}

interface PreviewState {
  ghost: THREE.Group
  materials: THREE.Material[]
  outline: THREE.Box3Helper
  gizmo: THREE.Group
  gizmoGeometries: THREE.BufferGeometry[]
  gizmoMaterials: THREE.Material[]
}

const SELECTION_COLOR = 0x2f6fff
const HIGHLIGHT_COLOR = 0xff9a1f
const STEP_COLOR = 0x16b4c8
const HOVER_COLOR = 0xffb020

function styleTooltip(element: HTMLDivElement): void {
  Object.assign(element.style, {
    position: 'fixed',
    zIndex: '40',
    display: 'none',
    pointerEvents: 'none',
    maxWidth: '260px',
    padding: '6px 9px',
    borderRadius: '6px',
    background: 'var(--edu-surface, #ffffff)',
    color: 'var(--edu-text, #1b2430)',
    border: '1px solid var(--edu-border, #d5dde8)',
    boxShadow: '0 4px 14px rgba(15, 32, 54, 0.18)',
    font: '12px/1.45 "Segoe UI", "Microsoft YaHei", system-ui, sans-serif',
    whiteSpace: 'normal',
  })
}

function styleAnnotation(element: HTMLDivElement): void {
  Object.assign(element.style, {
    position: 'fixed',
    zIndex: '39',
    display: 'none',
    pointerEvents: 'none',
    maxWidth: '280px',
    padding: '8px 11px',
    borderRadius: '8px',
    background: 'var(--edu-surface, #ffffff)',
    color: 'var(--edu-text, #1b2430)',
    borderLeft: '3px solid var(--edu-accent, #16b4c8)',
    boxShadow: '0 6px 18px rgba(15, 32, 54, 0.2)',
    font: '12px/1.55 "Segoe UI", "Microsoft YaHei", system-ui, sans-serif',
    whiteSpace: 'normal',
  })
}

function colliderEdges(shape: ColliderSpec['shape']): THREE.EdgesGeometry {
  let solid: THREE.BufferGeometry
  if (shape.kind === 'box') {
    solid = new THREE.BoxGeometry(...shape.size)
  } else if (shape.kind === 'sphere') {
    solid = new THREE.SphereGeometry(shape.radius, 16, 10)
  } else {
    solid = new THREE.CylinderGeometry(shape.radius, shape.radius, shape.height, 24)
    if (shape.axis === 'x') solid.rotateZ(Math.PI / 2)
    if (shape.axis === 'z') solid.rotateX(Math.PI / 2)
  }
  const edges = new THREE.EdgesGeometry(solid)
  solid.dispose()
  return edges
}

export class StageOverlays {
  private readonly colliderEdges: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>[] = []
  private readonly selectionBox: THREE.Box3Helper
  private readonly highlightBox: THREE.Box3Helper
  private readonly stepBox: THREE.Box3Helper
  private readonly selectionPort: THREE.Mesh
  private readonly highlightPort: THREE.Mesh
  private readonly stepPort: THREE.Mesh
  private readonly hoverRing: THREE.Mesh
  private readonly tooltip: HTMLDivElement
  private readonly annotation: HTMLDivElement
  private readonly showTooltipEnabled: boolean

  private selectionTarget: Target | null = null
  private highlightTarget: Target | null = null
  private stepTarget: Target | null = null
  private stepText: string | null = null
  private hoverState: TooltipState | null = null
  private preview: PreviewState | null = null

  constructor(
    private readonly scene: THREE.Scene,
    private readonly canvas: HTMLCanvasElement,
    options: ViewportOptions,
  ) {
    this.showTooltipEnabled = options.showTooltip !== false
    this.selectionBox = this.createBoxHelper(SELECTION_COLOR)
    this.highlightBox = this.createBoxHelper(HIGHLIGHT_COLOR)
    this.stepBox = this.createBoxHelper(STEP_COLOR)
    this.selectionPort = this.createPortRing(SELECTION_COLOR)
    this.highlightPort = this.createPortRing(HIGHLIGHT_COLOR)
    this.stepPort = this.createPortRing(STEP_COLOR)
    this.hoverRing = this.createPortRing(HOVER_COLOR)

    this.tooltip = document.createElement('div')
    this.tooltip.className = 'edu-viewport-tooltip'
    this.tooltip.dataset.role = 'tooltip'
    styleTooltip(this.tooltip)
    document.body.append(this.tooltip)

    this.annotation = document.createElement('div')
    this.annotation.className = 'edu-viewport-annotation'
    this.annotation.dataset.role = 'annotation'
    styleAnnotation(this.annotation)
    document.body.append(this.annotation)
  }

  private createBoxHelper(color: number): THREE.Box3Helper {
    const helper = new THREE.Box3Helper(new THREE.Box3(), color)
    helper.visible = false
    const material = helper.material as THREE.LineBasicMaterial
    material.depthTest = false
    material.transparent = true
    material.opacity = 0.95
    material.toneMapped = false
    helper.renderOrder = 1000
    this.scene.add(helper)
    return helper
  }

  private createPortRing(color: number): THREE.Mesh {
    const geometry = new THREE.TorusGeometry(1, 0.18, 8, 30)
    const material = new THREE.MeshBasicMaterial({
      color,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
      toneMapped: false,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.visible = false
    mesh.renderOrder = 1001
    mesh.scale.setScalar(0.0018)
    this.scene.add(mesh)
    return mesh
  }

  setSelection(target: Target | null): void {
    this.selectionTarget = target
  }

  setHighlight(target: Target | null): void {
    this.highlightTarget = target
  }

  setStepTarget(target: Target | null, text: string | null): void {
    this.stepTarget = target
    this.stepText = text
    this.annotation.textContent = text?.split(/[：。]/u)[0] ?? ''
    this.annotation.style.display = 'none'
  }

  clearStep(): void {
    this.stepTarget = null
    this.stepText = null
    this.annotation.style.display = 'none'
  }

  setHover(state: TooltipState | null): void {
    this.hoverState = state
    if (state === null) {
      this.hoverRing.visible = false
      this.tooltip.style.display = 'none'
    }
  }

  getHoverTarget(): Target | null {
    return this.hoverState?.target ?? null
  }

  refresh(bindings: SceneBindings, camera: THREE.PerspectiveCamera): void {
    this.refreshTargetOutline(bindings, camera, this.selectionTarget, this.selectionBox, this.selectionPort)
    this.refreshTargetOutline(bindings, camera, this.highlightTarget, this.highlightBox, this.highlightPort)
    this.refreshTargetOutline(bindings, camera, this.stepTarget, this.stepBox, this.stepPort)
    this.refreshHover(bindings, camera)
    this.refreshAnnotation(bindings, camera)
  }

  private refreshTargetOutline(
    bindings: SceneBindings,
    camera: THREE.PerspectiveCamera,
    target: Target | null,
    boxHelper: THREE.Box3Helper,
    portRing: THREE.Mesh,
  ): void {
    if (target === null) {
      boxHelper.visible = false
      portRing.visible = false
      return
    }
    const bounds = bindings.computeTargetBounds(target)
    if (bounds === null) {
      boxHelper.visible = false
      portRing.visible = false
      return
    }
    boxHelper.box.copy(bounds.expandByScalar(0.0015))
    boxHelper.visible = true
    boxHelper.updateMatrixWorld(true)
    if (target.portId !== undefined) {
      const world = bindings.getPortWorldPose(target.deviceId, target.partPath, target.portId)
      if (world !== null) {
        portRing.position.set(world.position[0], world.position[1], world.position[2])
        portRing.quaternion.copy(camera.quaternion)
        portRing.visible = true
      } else {
        portRing.visible = false
      }
    } else {
      portRing.visible = false
    }
  }

  private obstacleList(bindings: SceneBindings, hover: TooltipState, camera: THREE.PerspectiveCamera): Array<{ x: number, y: number, radius: number }> {
    const obstacles: Array<{ x: number, y: number, radius: number }> = []
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (width <= 0 || height <= 0) return obstacles
    const part = bindings.findPart(hover.target.deviceId, hover.target.partPath)
    if (part === undefined) return obstacles
    for (const port of part.ports.values()) {
      if (port.portId === hover.target.portId) continue
      const screen = worldToScreen(camera, width, height, new THREE.Vector3(
        port.world.position[0],
        port.world.position[1],
        port.world.position[2],
      ))
      if (screen.visible) obstacles.push({ x: screen.x, y: screen.y, radius: 7 })
    }
    return obstacles
  }

  private refreshHover(bindings: SceneBindings, camera: THREE.PerspectiveCamera): void {
    const hover = this.hoverState
    if (hover === null) {
      this.hoverRing.visible = false
      this.tooltip.style.display = 'none'
      return
    }
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (width <= 0 || height <= 0) return
    let anchor: { x: number, y: number } | null = null
    if (hover.target.portId !== undefined) {
      const world = bindings.getPortWorldPose(
        hover.target.deviceId,
        hover.target.partPath,
        hover.target.portId,
      )
      if (world === null) {
        this.hoverRing.visible = false
        this.tooltip.style.display = 'none'
        return
      }
      applyPoseToObject(this.hoverRing, world)
      this.hoverRing.quaternion.copy(camera.quaternion)
      this.hoverRing.visible = true
      const screen = worldToScreen(
        camera,
        width,
        height,
        new THREE.Vector3(world.position[0], world.position[1], world.position[2]),
      )
      if (screen.visible) anchor = { x: screen.x, y: screen.y }
    } else {
      this.hoverRing.visible = false
      const bounds = bindings.computeTargetBounds(hover.target)
      if (bounds !== null) {
        const center = bounds.getCenter(new THREE.Vector3())
        const screen = worldToScreen(camera, width, height, center)
        if (screen.visible) anchor = { x: screen.x, y: screen.y }
      }
    }
    if (anchor === null || !this.showTooltipEnabled) {
      this.tooltip.style.display = 'none'
      return
    }
    this.tooltip.textContent = ''
    const primary = document.createElement('div')
    primary.style.fontWeight = '600'
    primary.textContent = hover.primary
    this.tooltip.append(primary)
    if (hover.secondary !== null) {
      const secondary = document.createElement('div')
      secondary.style.opacity = '0.72'
      secondary.style.marginTop = '2px'
      secondary.textContent = hover.secondary
      this.tooltip.append(secondary)
    }
    this.tooltip.style.display = 'block'
    this.placeTooltip(anchor, this.obstacleList(bindings, hover, camera))
  }

  private placeTooltip(
    anchor: { x: number, y: number },
    obstacles: Array<{ x: number, y: number, radius: number }>,
  ): void {
    const rect = this.canvas.getBoundingClientRect()
    const canvasWidth = rect.width > 0 ? rect.width : this.canvas.clientWidth
    const canvasHeight = rect.height > 0 ? rect.height : this.canvas.clientHeight
    const boxWidth = this.tooltip.offsetWidth
    const boxHeight = this.tooltip.offsetHeight
    const gap = 16
    const candidates: Array<{ x: number, y: number }> = [
      { x: anchor.x + gap, y: anchor.y - boxHeight / 2 },
      { x: anchor.x - gap - boxWidth, y: anchor.y - boxHeight / 2 },
      { x: anchor.x - boxWidth / 2, y: anchor.y - gap - boxHeight },
      { x: anchor.x - boxWidth / 2, y: anchor.y + gap },
      { x: anchor.x + gap, y: anchor.y - gap - boxHeight },
      { x: anchor.x - gap - boxWidth, y: anchor.y - gap - boxHeight },
      { x: anchor.x + gap, y: anchor.y + gap },
      { x: anchor.x - gap - boxWidth, y: anchor.y + gap },
    ]
    const anchorBox = { x: anchor.x - 10, y: anchor.y - 10, width: 20, height: 20 }
    let chosen: { x: number, y: number } | null = null
    for (const candidate of candidates) {
      const clamped = {
        x: clamp(candidate.x, 8, Math.max(8, canvasWidth - boxWidth - 8)),
        y: clamp(candidate.y, 8, Math.max(8, canvasHeight - boxHeight - 8)),
      }
      if (this.overlapsRect(clamped, boxWidth, boxHeight, anchorBox)) continue
      let blocked = false
      for (const obstacle of obstacles) {
        if (this.overlapsCircle(clamped, boxWidth, boxHeight, obstacle)) {
          blocked = true
          break
        }
      }
      if (!blocked) {
        chosen = clamped
        break
      }
      if (chosen === null) chosen = clamped
    }
    if (chosen === null) {
      chosen = {
        x: clamp(anchor.x + gap, 8, Math.max(8, canvasWidth - boxWidth - 8)),
        y: clamp(anchor.y - boxHeight / 2, 8, Math.max(8, canvasHeight - boxHeight - 8)),
      }
    }
    this.tooltip.style.left = `${Math.round(rect.left + chosen.x)}px`
    this.tooltip.style.top = `${Math.round(rect.top + chosen.y)}px`
  }

  private overlapsRect(
    box: { x: number, y: number },
    width: number,
    height: number,
    other: { x: number, y: number, width: number, height: number },
  ): boolean {
    return !(
      box.x + width <= other.x ||
      other.x + other.width <= box.x ||
      box.y + height <= other.y ||
      other.y + other.height <= box.y
    )
  }

  private overlapsCircle(
    box: { x: number, y: number },
    width: number,
    height: number,
    circle: { x: number, y: number, radius: number },
  ): boolean {
    const nearestX = clamp(circle.x, box.x, box.x + width)
    const nearestY = clamp(circle.y, box.y, box.y + height)
    const dx = circle.x - nearestX
    const dy = circle.y - nearestY
    return dx * dx + dy * dy < circle.radius * circle.radius
  }

  private refreshAnnotation(bindings: SceneBindings, camera: THREE.PerspectiveCamera): void {
    if (this.stepText === null) {
      this.annotation.style.display = 'none'
      return
    }
    const rect = this.canvas.getBoundingClientRect()
    const width = rect.width > 0 ? rect.width : this.canvas.clientWidth
    const height = rect.height > 0 ? rect.height : this.canvas.clientHeight
    if (width <= 0 || height <= 0) return
    let anchorWorld: THREE.Vector3 | null = null
    if (this.stepTarget !== null) {
      const bounds = bindings.computeTargetBounds(this.stepTarget)
      if (bounds !== null) {
        anchorWorld = bounds.getCenter(new THREE.Vector3())
        anchorWorld.y = bounds.max.y
      }
    }
    let screen: { x: number, y: number, visible: boolean }
    if (anchorWorld === null) {
      screen = { x: width * 0.62, y: height * 0.28, visible: true }
    } else {
      screen = worldToScreen(camera, width, height, anchorWorld)
    }
    if (!screen.visible) {
      this.annotation.style.display = 'none'
      return
    }
    this.annotation.style.display = 'block'
    const boxWidth = this.annotation.offsetWidth
    const boxHeight = this.annotation.offsetHeight
    const rightSpace = width - screen.x
    const leftSpace = screen.x
    let localX: number
    const localY = clamp(screen.y - boxHeight - 12, 8, Math.max(8, height - boxHeight - 8))
    if (rightSpace >= boxWidth + 24 || rightSpace >= leftSpace) {
      localX = clamp(screen.x + 16, 8, Math.max(8, width - boxWidth - 8))
    } else {
      localX = clamp(screen.x - boxWidth - 16, 8, Math.max(8, width - boxWidth - 8))
    }
    this.annotation.style.left = `${Math.round(rect.left + localX)}px`
    this.annotation.style.top = `${Math.round(rect.top + localY)}px`
  }

  /* ------------------------------ assembly preview --------------------------- */

  setPreview(preview: AssemblyPreview | null, bindings: SceneBindings): void {
    this.clearPreview()
    if (preview === null) return
    const device = bindings.findDevice(preview.deviceId)
    if (device === undefined) {
      throw new Error(`装配预览引用的设备 "${preview.deviceId}" 不存在`)
    }
    const ghost = device.root.group.clone(true)
    const stripped: THREE.Object3D[] = []
    ghost.traverse((item) => {
      if (
        item.userData.helper === true ||
        item.userData.contactShadow === true ||
        item.userData.wire === true
      ) {
        stripped.push(item)
      }
    })
    for (const item of stripped) item.removeFromParent()
    const materialMap = new Map<THREE.Material, THREE.Material>()
    const clonedMaterials: THREE.Material[] = []
    ghost.traverse((item) => {
      const mesh = item as THREE.Mesh
      if (!mesh.isMesh) return
      const source = mesh.material as THREE.Material | THREE.Material[]
      const replace = (material: THREE.Material): THREE.Material => {
        const cached = materialMap.get(material)
        if (cached !== undefined) return cached
        const clone = material.clone()
        clone.transparent = true
        clone.opacity = Math.min(0.82, (material as THREE.MeshPhysicalMaterial).opacity ?? 1) * 0.85
        clone.depthWrite = true
        ;(clone as THREE.MeshPhysicalMaterial).emissiveIntensity =
          ((material as THREE.MeshPhysicalMaterial).emissiveIntensity ?? 0) + 0.12
        materialMap.set(material, clone)
        clonedMaterials.push(clone)
        return clone
      }
      mesh.material = Array.isArray(source) ? source.map(replace) : replace(source)
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.userData.pickable = false
    })
    ghost.name = `preview:${preview.deviceId}`
    applyPoseToObject(ghost, preview.pose)
    this.scene.add(ghost)

    const outline = new THREE.Box3Helper(new THREE.Box3(), 0xff9a1f)
    const outlineMaterial = outline.material as THREE.LineBasicMaterial
    outlineMaterial.depthTest = false
    outlineMaterial.transparent = true
    outlineMaterial.opacity = 0.95
    outlineMaterial.toneMapped = false
    outline.renderOrder = 1002
    this.scene.add(outline)
    ghost.updateWorldMatrix(true, true)
    outline.box.setFromObject(ghost)
    outline.visible = true
    outline.updateMatrixWorld(true)

    const gizmo = new THREE.Group()
    gizmo.name = 'preview:joint-gizmo'
    const gizmoGeometries: THREE.BufferGeometry[] = []
    const gizmoMaterials: THREE.Material[] = []
    this.buildJointGizmo(preview, bindings, gizmo, gizmoGeometries, gizmoMaterials)
    this.scene.add(gizmo)

    this.preview = {
      ghost,
      materials: clonedMaterials,
      outline,
      gizmo,
      gizmoGeometries,
      gizmoMaterials,
    }
  }

  private anchorWorldPose(
    bindings: SceneBindings,
    preview: AssemblyPreview,
    anchor: { deviceId: string, partPath: string[], local: Pose },
  ): Pose | null {
    if (anchor.deviceId === preview.deviceId) {
      const relative = bindings.getRelativePose(preview.deviceId, anchor.partPath)
      if (relative === null) return null
      return composePose(composePose(preview.pose, relative), anchor.local)
    }
    const part = bindings.findPart(anchor.deviceId, anchor.partPath)
    if (part === undefined) return null
    return composePose(part.currentWorld, anchor.local)
  }

  private buildJointGizmo(
    preview: AssemblyPreview,
    bindings: SceneBindings,
    group: THREE.Group,
    geometries: THREE.BufferGeometry[],
    materials: THREE.Material[],
  ): void {
    const connection = preview.connection
    const anchorA = this.anchorWorldPose(bindings, preview, connection.a)
    const anchorB = this.anchorWorldPose(bindings, preview, connection.b)
    const anchor = anchorA ?? anchorB
    if (anchor === null) return
    const origin = new THREE.Vector3(anchor.position[0], anchor.position[1], anchor.position[2])
    const axisArray = rotateVec3(anchor.rotation, [0, 0, 1])
    const axis = new THREE.Vector3(axisArray[0], axisArray[1], axisArray[2]).normalize()
    if (anchorB !== null && anchorA !== null) {
      const originB = new THREE.Vector3(anchorB.position[0], anchorB.position[1], anchorB.position[2])
      group.add(this.makeLine([origin, originB], 0x16b4c8, true, geometries, materials))
    }
    const axisLength = 0.05
    const axisPoints = [
      origin.clone().addScaledVector(axis, -axisLength),
      origin.clone().addScaledVector(axis, axisLength),
    ]
    group.add(this.makeLine(axisPoints, 0xff7a1a, false, geometries, materials))

    if (connection.joint.kind === 'revolute') {
      const ref = Math.abs(axis.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)
      const u = new THREE.Vector3().crossVectors(axis, ref).normalize()
      const v = new THREE.Vector3().crossVectors(axis, u).normalize()
      const limits = connection.joint.limits
      const start = limits?.min ?? 0
      const end = limits?.max ?? Math.PI * 2
      const radius = 0.03
      const segments = 48
      const points: THREE.Vector3[] = []
      for (let index = 0; index <= segments; index += 1) {
        const angle = start + ((end - start) * index) / segments
        points.push(
          origin
            .clone()
            .addScaledVector(u, Math.cos(angle) * radius)
            .addScaledVector(v, Math.sin(angle) * radius),
        )
      }
      group.add(this.makeLine(points, 0xffb020, false, geometries, materials))
      const tickStart = origin
        .clone()
        .addScaledVector(u, Math.cos(start) * radius * 0.82)
        .addScaledVector(v, Math.sin(start) * radius * 0.82)
      const tickStartOuter = origin
        .clone()
        .addScaledVector(u, Math.cos(start) * radius * 1.12)
        .addScaledVector(v, Math.sin(start) * radius * 1.12)
      const tickEnd = origin
        .clone()
        .addScaledVector(u, Math.cos(end) * radius * 0.82)
        .addScaledVector(v, Math.sin(end) * radius * 0.82)
      const tickEndOuter = origin
        .clone()
        .addScaledVector(u, Math.cos(end) * radius * 1.12)
        .addScaledVector(v, Math.sin(end) * radius * 1.12)
      group.add(
        this.makeLine(
          [tickStart, tickStartOuter, tickEnd, tickEndOuter],
          0xffb020,
          false,
          geometries,
          materials,
          true,
        ),
      )
    } else if (connection.joint.kind === 'prismatic') {
      const limits = connection.joint.limits
      const min = limits?.min ?? -0.05
      const max = limits?.max ?? 0.05
      const rangePoints = [
        origin.clone().addScaledVector(axis, min),
        origin.clone().addScaledVector(axis, max),
      ]
      group.add(this.makeLine(rangePoints, 0x19b85c, false, geometries, materials))
    } else {
      for (const direction of [
        new THREE.Vector3(1, 0, 0),
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0, 1),
      ]) {
        group.add(
          this.makeLine(
            [origin.clone().addScaledVector(direction, -0.016), origin.clone().addScaledVector(direction, 0.016)],
            0x19b85c,
            false,
            geometries,
            materials,
          ),
        )
      }
    }
  }

  private makeLine(
    points: THREE.Vector3[],
    color: number,
    dashed: boolean,
    geometries: THREE.BufferGeometry[],
    materials: THREE.Material[],
    pairwise = false,
  ): THREE.Line {
    const pairs: THREE.Vector3[] = []
    if (pairwise) {
      for (let index = 0; index + 1 < points.length; index += 2) {
        pairs.push(points[index]!, points[index + 1]!)
      }
    } else {
      for (let index = 0; index + 1 < points.length; index += 1) {
        pairs.push(points[index]!, points[index + 1]!)
      }
    }
    const geometry = new THREE.BufferGeometry().setFromPoints(pairs)
    const material = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: dashed ? 0.7 : 0.95,
      depthTest: false,
      toneMapped: false,
    })
    geometries.push(geometry)
    materials.push(material)
    const line = new THREE.LineSegments(geometry, material)
    line.renderOrder = 1003
    return line
  }

  previewColliders(parent: THREE.Group, colliders: readonly ColliderSpec[]): void {
    this.clearColliders()
    for (const { shape, local, sensor } of colliders) {
      const material = new THREE.LineBasicMaterial({
        color: sensor ? HIGHLIGHT_COLOR : STEP_COLOR,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.9,
      })
      const edges = new THREE.LineSegments(colliderEdges(shape), material)
      applyPoseToObject(edges, local)
      edges.renderOrder = 1003
      parent.add(edges)
      this.colliderEdges.push(edges)
    }
  }

  clearColliders(): void {
    for (const edges of this.colliderEdges) {
      edges.removeFromParent()
      edges.geometry.dispose()
      edges.material.dispose()
    }
    this.colliderEdges.length = 0
  }

  clearPreview(): void {
    const preview = this.preview
    if (preview === null) return
    preview.ghost.removeFromParent()
    for (const material of preview.materials) material.dispose()
    preview.outline.removeFromParent()
    preview.outline.geometry.dispose()
    ;(preview.outline.material as THREE.Material).dispose()
    preview.gizmo.removeFromParent()
    for (const geometry of preview.gizmoGeometries) geometry.dispose()
    for (const material of preview.gizmoMaterials) material.dispose()
    this.preview = null
  }

  dispose(): void {
    this.clearColliders()
    this.clearPreview()
    for (const helper of [this.selectionBox, this.highlightBox, this.stepBox]) {
      helper.removeFromParent()
      helper.geometry.dispose()
      ;(helper.material as THREE.Material).dispose()
    }
    for (const ring of [
      this.selectionPort,
      this.highlightPort,
      this.stepPort,
      this.hoverRing,
    ]) {
      ring.removeFromParent()
      ring.geometry.dispose()
      ;(ring.material as THREE.Material).dispose()
    }
    this.tooltip.remove()
    this.annotation.remove()
  }
}
