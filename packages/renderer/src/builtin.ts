import * as THREE from 'three/webgpu'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { DeviceDefinition, Vec3 } from '@edu/contracts'
import {
  DETAIL_TIERS,
  ESP32_PINS,
  annotationText,
  firstNumericParameter,
  numericParameter,
  portDisplayLabel,
  visibleAtDetail,
} from './palette'
import type { DetailLevel } from './types'
import type { ResourceScope, TextureFactoryContext } from './resources'
import { createPowerSupplyDisplay, type PowerSupplyDisplay } from './power-supply-display'

type Quat = [number, number, number, number]

const TOP_ROTATION: Quat = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]
const SIDE_VIEW_ROTATION: Quat = [0, 0, 0, 1]

export interface BuiltinControl {
  input: 'position' | 'closed'
  handle: THREE.Group
}

export interface BuiltinIndicatorBinding {
  id: string
  binding: string
  color: string
  mesh: THREE.Mesh
  material: THREE.MeshPhysicalMaterial
}

export interface BuiltinVisualResult {
  control: BuiltinControl | null
  group: THREE.Group
  indicators: BuiltinIndicatorBinding[]
  ownedMaterials: THREE.Material[]
  display: PowerSupplyDisplay | null
}

interface TextMetrics {
  width: number
  height: number
  aspect: number
}

let scratchCanvas: HTMLCanvasElement | null = null
const metricsCache = new Map<string, TextMetrics>()

function metricsFor(text: string, fontWeight: string, fontFamily: string, fontSize: number): TextMetrics {
  const key = `${text}|${fontWeight}|${fontFamily}|${fontSize}`
  const cached = metricsCache.get(key)
  if (cached !== undefined) return cached
  if (scratchCanvas === null) scratchCanvas = document.createElement('canvas')
  const context = scratchCanvas.getContext('2d')
  if (context === null) throw new Error('无法创建 2D 画布上下文')
  context.font = `${fontWeight} ${fontSize}px ${fontFamily}`
  const measured = context.measureText(text).width
  const padding = Math.ceil(fontSize * 0.16)
  const width = Math.max(8, Math.ceil(measured) + padding * 2)
  const height = Math.ceil(fontSize * 1.28) + padding * 2
  const metrics = { width, height, aspect: width / height }
  metricsCache.set(key, metrics)
  return metrics
}

function textTexture(
  text: string,
  color: string,
  context: TextureFactoryContext,
  options: { fontFamily?: string; fontWeight?: string; fontSize?: number } = {},
): { texture: THREE.CanvasTexture; metrics: TextMetrics } {
  const fontFamily = options.fontFamily ?? 'Arial, sans-serif'
  const fontWeight = options.fontWeight ?? '700'
  const fontSize = options.fontSize ?? 72
  const metrics = metricsFor(text, fontWeight, fontFamily, fontSize)
  const canvas = document.createElement('canvas')
  canvas.width = metrics.width
  canvas.height = metrics.height
  const pen = canvas.getContext('2d')
  if (pen === null) throw new Error('无法创建 2D 画布上下文')
  pen.clearRect(0, 0, canvas.width, canvas.height)
  pen.font = `${fontWeight} ${fontSize}px ${fontFamily}`
  pen.fillStyle = color
  pen.textAlign = 'center'
  pen.textBaseline = 'middle'
  pen.fillText(text, canvas.width / 2, canvas.height / 2 + fontSize * 0.04)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = Math.min(context.maxAnisotropy, 8)
  return { texture, metrics }
}

function canvasTexture(
  width: number,
  height: number,
  context: TextureFactoryContext,
  draw: (pen: CanvasRenderingContext2D, width: number, height: number) => void,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const pen = canvas.getContext('2d')
  if (pen === null) throw new Error('无法创建 2D 画布上下文')
  draw(pen, width, height)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = Math.min(context.maxAnisotropy, 8)
  return texture
}

function axisQuaternion(axis: 'x' | 'y' | 'z'): THREE.Quaternion {
  const quaternion = new THREE.Quaternion()
  if (axis === 'x') quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2)
  if (axis === 'z') quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2)
  return quaternion
}

class Assembler {
  control: BuiltinControl | null = null
  display: PowerSupplyDisplay | null = null
  readonly group = new THREE.Group()
  readonly indicators: BuiltinIndicatorBinding[] = []
  readonly ownedMaterials: THREE.Material[] = []

  constructor(
    readonly scope: ResourceScope,
    readonly detail: DetailLevel,
    readonly definition: DeviceDefinition,
  ) {}

  private included(minDetail: DetailLevel | undefined): boolean {
    return visibleAtDetail(this.detail, minDetail)
  }

  private addMesh(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    position: Vec3,
    rotation?: Quat,
    options: {
      name?: string
      castShadow?: boolean
      receiveShadow?: boolean
      parent?: THREE.Object3D
    } = {},
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(position[0], position[1], position[2])
    if (rotation !== undefined) {
      mesh.quaternion.set(rotation[0], rotation[1], rotation[2], rotation[3]).normalize()
    }
    mesh.castShadow = options.castShadow ?? true
    mesh.receiveShadow = options.receiveShadow ?? true
    if (options.name !== undefined) mesh.name = options.name
    const parent = options.parent ?? this.group
    parent.add(mesh)
    return mesh
  }

  box(
    materialId: string,
    size: Vec3,
    position: Vec3 = [0, 0, 0],
    options: {
      radius?: number
      rotation?: Quat
      minDetail?: DetailLevel
      name?: string
      parent?: THREE.Object3D
    } = {},
  ): void {
    if (!this.included(options.minDetail)) return
    const [w, h, d] = size
    const radius = options.radius ?? 0
    const geometry = this.scope.geometry(`box:${w}:${h}:${d}:${radius}`, () => {
      if (radius <= 0) return new THREE.BoxGeometry(w, h, d)
      const safeRadius = Math.min(radius, Math.min(w, h, d) / 2 - 1e-5)
      const segments = this.detail === 'high' ? 3 : 2
      return new RoundedBoxGeometry(w, h, d, segments, Math.max(safeRadius, 1e-5))
    })
    this.addMesh(geometry, this.scope.material(materialId), position, options.rotation, {
      ...(options.name === undefined ? {} : { name: options.name }),
      ...(options.parent === undefined ? {} : { parent: options.parent }),
    })
  }

  cylinder(
    materialId: string,
    radius: number,
    height: number,
    axis: 'x' | 'y' | 'z',
    position: Vec3 = [0, 0, 0],
    options: {
      rotation?: Quat
      minDetail?: DetailLevel
      radiusTop?: number
      segments?: number
      name?: string
      parent?: THREE.Object3D
    } = {},
  ): void {
    if (!this.included(options.minDetail)) return
    const top = options.radiusTop ?? radius
    const segments = Math.min(
      options.segments ?? DETAIL_TIERS[this.detail].radialSegments,
      DETAIL_TIERS[this.detail].radialSegments,
    )
    const geometry = this.scope.geometry(`cyl:${top}:${radius}:${height}:${axis}:${segments}`, () =>
      new THREE.CylinderGeometry(top, radius, height, segments),
    )
    const quaternion = axisQuaternion(axis)
    if (options.rotation !== undefined) {
      const extra = new THREE.Quaternion(
        options.rotation[0],
        options.rotation[1],
        options.rotation[2],
        options.rotation[3],
      )
      quaternion.multiply(extra)
    }
    const mesh = new THREE.Mesh(geometry, this.scope.material(materialId))
    mesh.position.set(position[0], position[1], position[2])
    mesh.quaternion.copy(quaternion)
    mesh.castShadow = true
    mesh.receiveShadow = true
    if (options.name !== undefined) mesh.name = options.name
    const parent = options.parent ?? this.group
    parent.add(mesh)
  }

  sphere(
    materialId: string,
    radius: number,
    position: Vec3 = [0, 0, 0],
    options: { minDetail?: DetailLevel; name?: string; parent?: THREE.Object3D } = {},
  ): void {
    if (!this.included(options.minDetail)) return
    const widthSegments = Math.max(8, Math.round(DETAIL_TIERS[this.detail].radialSegments * 0.75))
    const geometry = this.scope.geometry(`sphere:${radius}:${widthSegments}`, () =>
      new THREE.SphereGeometry(radius, widthSegments, Math.max(6, widthSegments - 6)),
    )
    this.addMesh(geometry, this.scope.material(materialId), position, undefined, {
      ...(options.name === undefined ? {} : { name: options.name }),
      ...(options.parent === undefined ? {} : { parent: options.parent }),
    })
  }

  ring(
    materialId: string,
    innerRadius: number,
    outerRadius: number,
    startAngle: number,
    endAngle: number,
    position: Vec3,
    options: { minDetail?: DetailLevel; height?: number } = {},
  ): void {
    if (!this.included(options.minDetail)) return
    const thetaSegments = Math.max(24, Math.round(48 * (DETAIL_TIERS[this.detail].radialSegments / 32)))
    const geometry = this.scope.geometry(
      `ring:${innerRadius}:${outerRadius}:${startAngle}:${endAngle}:${thetaSegments}`,
      () => new THREE.RingGeometry(innerRadius, outerRadius, thetaSegments, 1, startAngle, endAngle - startAngle),
    )
    const material = this.scope.material(materialId)
    const rotation: Quat = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]
    this.addMesh(geometry, material, position, rotation, { castShadow: false, receiveShadow: true })
  }

  torus(
    materialId: string,
    radius: number,
    tube: number,
    position: Vec3,
    options: { rotation?: Quat; minDetail?: DetailLevel } = {},
  ): void {
    if (!this.included(options.minDetail)) return
    const radial = Math.max(6, Math.round(DETAIL_TIERS[this.detail].radialSegments * 0.5))
    const tubular = Math.max(24, Math.round(48 * (DETAIL_TIERS[this.detail].radialSegments / 32)))
    const geometry = this.scope.geometry(`torus:${radius}:${tube}:${radial}:${tubular}`, () =>
      new THREE.TorusGeometry(radius, tube, radial, tubular),
    )
    this.addMesh(geometry, this.scope.material(materialId), position, options.rotation)
  }

  label(
    text: string,
    color: string,
    position: Vec3,
    heightM: number,
    rotation: Quat = TOP_ROTATION,
    options: { minDetail?: DetailLevel; fontWeight?: string; name?: string } = {},
  ): void {
    if (!this.included(options.minDetail)) return
    const fontWeight = options.fontWeight ?? '700'
    const metrics = metricsFor(text, fontWeight, 'Arial, sans-serif', 72)
    const texture = this.scope.texture(`label:${text}:${color}:${fontWeight}`, (context) => {
      return textTexture(text, color, context, { fontWeight }).texture
    })
    const width = heightM * metrics.aspect
    const geometry = this.scope.geometry(`label-plane:${width}:${heightM}`, () =>
      new THREE.PlaneGeometry(width, heightM),
    )
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })
    this.ownedMaterials.push(material)
    const mesh = this.addMesh(geometry, material, position, rotation, {
      castShadow: false,
      receiveShadow: false,
      ...(options.name === undefined ? {} : { name: options.name }),
    })
    mesh.renderOrder = 2
  }

  decalTexture(
    texture: THREE.Texture,
    width: number,
    height: number,
    position: Vec3,
    rotation: Quat = TOP_ROTATION,
  ): THREE.Mesh {
    const geometry = this.scope.geometry(`decal-plane:${width}:${height}`, () =>
      new THREE.PlaneGeometry(width, height),
    )
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })
    this.ownedMaterials.push(material)
    const mesh = this.addMesh(geometry, material, position, rotation, {
      castShadow: false,
      receiveShadow: false,
    })
    mesh.renderOrder = 2
    return mesh
  }

  indicator(
    id: string,
    binding: string,
    color: string,
    position: Vec3,
    size: Vec3,
    shape: 'box' | 'sphere' = 'box',
    minDetail: DetailLevel = 'low',
  ): void {
    if (!this.included(minDetail)) return
    if (shape === 'sphere') {
      const radius = Math.max(size[0], size[1], size[2]) * 0.5
      const geometry = this.scope.geometry(`indicator-sphere:${radius}`, () =>
        new THREE.SphereGeometry(radius, 14, 10),
      )
      const material = this.indicatorMaterial(color)
      const mesh = this.addMesh(geometry, material, position, undefined, {
        castShadow: false,
        receiveShadow: false,
        name: `indicator:${id}`,
      })
      this.indicators.push({ id, binding, color, mesh, material })
      return
    }
    const [w, h, d] = size
    const geometry = this.scope.geometry(`indicator-box:${w}:${h}:${d}`, () =>
      new THREE.BoxGeometry(w, h, d),
    )
    const material = this.indicatorMaterial(color)
    const mesh = this.addMesh(geometry, material, position, undefined, {
      castShadow: false,
      receiveShadow: false,
      name: `indicator:${id}`,
    })
    this.indicators.push({ id, binding, color, mesh, material })
  }

  private indicatorMaterial(color: string): THREE.MeshPhysicalMaterial {
    const material = new THREE.MeshPhysicalMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.18,
      roughness: 0.3,
      metalness: 0,
      clearcoat: 0.6,
      clearcoatRoughness: 0.2,
    })
    this.ownedMaterials.push(material)
    return material
  }
}

function portPosition(definition: DeviceDefinition, portId: string): Vec3 | null {
  const port = definition.ports.find((entry) => entry.id === portId)
  if (port === undefined) return null
  return port.local.position
}

/* ---------------------------------- ESP32 ---------------------------------- */

function buildEsp32(a: Assembler): void {
  a.box('fr4-green', [0.028, 0.0016, 0.0544], [0, -0.0008, 0], { radius: 0.0008, name: 'pcb' })

  const maxSize = DETAIL_TIERS[a.detail].maxTextureSize
  const scale = maxSize / 0.0544
  const width = Math.max(64, Math.round(0.028 * scale))
  const height = maxSize
  const texture = a.scope.texture('esp32-top-silkscreen', (context) =>
    canvasTexture(width, height, context, (pen, w, h) => {
      const px = (x: number): number => ((x + 0.014) / 0.028) * w
      const py = (z: number): number => ((z + 0.0272) / 0.0544) * h
      const scalePx = h / 0.0544
      const high = visibleAtDetail(a.detail, 'high')
      const outline = (x0: number, z0: number, x1: number, z1: number): void => {
        pen.strokeRect(px(x0), py(z0), px(x1) - px(x0), py(z1) - py(z0))
      }

      pen.fillStyle = 'rgba(200, 232, 190, 0.06)'
      pen.fillRect(px(-0.0132), py(-0.0262), px(0.0132) - px(-0.0132), py(0.0262) - py(-0.0262))

      pen.strokeStyle = 'rgba(236, 244, 232, 0.75)'
      pen.lineWidth = Math.max(1, scalePx * 0.00012)
      outline(-0.0135, -0.0266, 0.0135, 0.0266)

      pen.strokeStyle = 'rgba(186, 214, 186, 0.32)'
      pen.lineWidth = Math.max(1, scalePx * 0.00013)
      for (let i = 0; i < 9; i += 1) {
        const zStart = -0.018 + i * 0.00254
        pen.beginPath()
        pen.moveTo(px(-0.0095), py(zStart))
        pen.lineTo(px(-0.0065), py(zStart))
        pen.lineTo(px(-0.0052), py(zStart + 0.0022))
        pen.lineTo(px(0.0042), py(zStart + 0.0022))
        pen.stroke()
      }

      if (high) {
        pen.strokeStyle = 'rgba(206, 236, 192, 0.30)'
        pen.lineWidth = Math.max(1, scalePx * 0.00010)
        const traces: Array<Array<[number, number]>> = [
          [[-0.0065, 0.0135], [-0.0065, 0.0108], [-0.0012, 0.0108], [-0.0012, 0.0068]],
          [[-0.0015, 0.0195], [-0.0015, 0.0228], [0.0022, 0.0228], [0.0022, 0.0245]],
          [[0.0080, 0.0128], [0.0092, 0.0140], [0.0092, 0.0185]],
          [[0.0078, 0.0092], [0.0098, 0.0092], [0.0098, 0.0065]],
          [[-0.0096, 0.0060], [-0.0096, 0.0044], [-0.0058, 0.0044]],
          [[0.0042, 0.0074], [0.0042, 0.0090], [0.0064, 0.0090]],
        ]
        for (const points of traces) {
          pen.beginPath()
          pen.moveTo(px(points[0][0]), py(points[0][1]))
          for (let index = 1; index < points.length; index += 1) {
            pen.lineTo(px(points[index][0]), py(points[index][1]))
          }
          pen.stroke()
        }
        const vias: Array<[number, number]> = [
          [-0.0012, 0.0068],
          [0.0042, 0.0074],
          [-0.0096, 0.0060],
          [0.0098, 0.0065],
          [-0.0110, 0.0258],
          [0.0110, 0.0258],
        ]
        for (const [x, z] of vias) {
          pen.fillStyle = '#c8a645'
          pen.beginPath()
          pen.arc(px(x), py(z), Math.max(1.5, scalePx * 0.00042), 0, Math.PI * 2)
          pen.fill()
          pen.fillStyle = '#14311f'
          pen.beginPath()
          pen.arc(px(x), py(z), Math.max(0.8, scalePx * 0.00018), 0, Math.PI * 2)
          pen.fill()
        }

        pen.strokeStyle = 'rgba(234, 244, 228, 0.74)'
        pen.lineWidth = Math.max(1, scalePx * 0.00009)
        outline(-0.0074, 0.0136, -0.0006, 0.0204)
        outline(0.0003, 0.0088, 0.0087, 0.0142)
        outline(-0.0097, 0.0174, -0.0039, 0.0236)
        outline(0.0039, 0.0174, 0.0097, 0.0236)

        pen.fillStyle = '#eef5ea'
        pen.textAlign = 'center'
        pen.textBaseline = 'middle'
        pen.font = `700 ${Math.round(scalePx * 0.00112)}px Arial, sans-serif`
        pen.fillText('ESP32-DevKitC V4', px(0), py(0.0026), w * 0.48)
        pen.font = `700 ${Math.round(scalePx * 0.00095)}px Arial, sans-serif`
        pen.fillText('EN', px(-0.0068), py(0.0248), w * 0.09)
        pen.fillText('BOOT', px(0.0068), py(0.0248), w * 0.14)
        pen.font = `700 ${Math.round(scalePx * 0.0008)}px Arial, sans-serif`
        pen.fillText('PWR', px(0.0048), py(0.0041), w * 0.06)
        pen.fillText('IO2', px(-0.0048), py(0.0041), w * 0.06)
        pen.beginPath()
        pen.moveTo(px(-0.00992), py(0.0257))
        pen.lineTo(px(-0.0107), py(0.0244))
        pen.lineTo(px(-0.00914), py(0.0244))
        pen.closePath()
        pen.fill()
        for (const [x, z] of [[-0.0106, -0.0263], [0.0106, -0.0263]] as Array<[number, number]>) {
          pen.fillStyle = '#d9b23c'
          pen.beginPath()
          pen.arc(px(x), py(z), Math.max(1.2, scalePx * 0.00038), 0, Math.PI * 2)
          pen.fill()
          pen.fillStyle = '#14311f'
          pen.beginPath()
          pen.arc(px(x), py(z), Math.max(0.6, scalePx * 0.00016), 0, Math.PI * 2)
          pen.fill()
        }
      }

      pen.fillStyle = '#f8fbf5'
      pen.textAlign = 'center'
      pen.textBaseline = 'middle'
      const fontSize = Math.round(scalePx * 0.00128)
      pen.font = `800 ${fontSize}px Arial, sans-serif`
      for (const pin of ESP32_PINS) {
        if (!visibleAtDetail(a.detail, pin.minDetail)) continue
        const pos = portPosition(a.definition, pin.id)
        const x = pin.side === 'left' ? -0.00992 : 0.00992
        const z = pos?.[2] ?? -0.02286 + pin.index * 0.00254
        pen.save()
        pen.translate(px(x), py(z))
        pen.rotate(-Math.PI / 2)
        pen.fillText(pin.printed, 0, 0, 0.00218 * scalePx)
        pen.restore()
      }
    }),
  )
  a.decalTexture(texture, 0.028, 0.0544, [0, 0.00008, 0])

  for (const pin of ESP32_PINS) {
    const pos = portPosition(a.definition, pin.id)
    if (pos === null) continue
    a.box('pad-gold', [0.00125, 0.0026, 0.00125], [pos[0], 0.0093, pos[2]], {
      name: `pin:${pin.id}`,
    })
  }
  if (visibleAtDetail(a.detail, 'medium')) {
    for (const pin of ESP32_PINS) {
      const pos = portPosition(a.definition, pin.id)
      if (pos === null) continue
      a.box('plastic-black', [0.00254, 0.008, 0.00238], [pos[0], 0.004, pos[2]], {
        radius: 0.0002,
      })
    }
  } else {
    a.box('plastic-black', [0.00254, 0.008, 0.04826], [-0.0127, 0.004, 0])
    a.box('plastic-black', [0.00254, 0.008, 0.04826], [0.0127, 0.004, 0])
  }

  a.box('fr4-dark', [0.0168, 0.0008, 0.0252], [0, 0.0004, -0.0124], { radius: 0.0004 })
  a.box('aluminum-brushed', [0.0132, 0.002, 0.017], [0, 0.0018, -0.009], {
    radius: 0.0005,
    name: 'wroom-shield',
  })
  a.box('pad-gold', [0.0105, 0.0002, 0.00045], [0, 0.0009, -0.0243], { minDetail: 'medium' })
  a.box('pad-gold', [0.0105, 0.0002, 0.00045], [0, 0.0009, -0.0234], { minDetail: 'medium' })
  a.box('pad-gold', [0.0105, 0.0002, 0.00045], [0, 0.0009, -0.0225], { minDetail: 'medium' })
  a.box('pad-gold', [0.00045, 0.0002, 0.0018], [0.005, 0.0009, -0.0234], { minDetail: 'medium' })
  a.box('pad-gold', [0.00045, 0.0002, 0.0018], [-0.005, 0.0009, -0.0234], { minDetail: 'medium' })
  a.label('ESP32', '#202b34', [0, 0.00284, -0.0118], 0.0022, TOP_ROTATION, {
    minDetail: 'medium',
    name: 'shield-mark',
  })
  a.label('WROOM-32', '#2a3540', [0, 0.00284, -0.0072], 0.0014, TOP_ROTATION, {
    minDetail: 'high',
  })

  a.box('steel-zinc', [0.008, 0.0032, 0.006], [0, 0.0016, 0.0272], {
    radius: 0.0007,
    name: 'usb-micro-b',
  })
  a.box('steel-dark', [0.0068, 0.0002, 0.0046], [0, 0.00325, 0.027], { minDetail: 'high' })
  a.box('plastic-black', [0.0066, 0.0017, 0.0003], [0, 0.00165, 0.03025], { minDetail: 'medium' })
  a.box('plastic-grey', [0.0048, 0.00045, 0.0003], [0, 0.00125, 0.03042], { minDetail: 'medium' })
  if (visibleAtDetail(a.detail, 'high')) {
    for (const x of [-0.0043, 0.0043]) {
      a.box('solder-silver', [0.0008, 0.0012, 0.0018], [x, 0.0011, 0.0259], { minDetail: 'high' })
    }
    for (const x of [-0.0024, -0.0008, 0.0008, 0.0024]) {
      a.box('pad-gold', [0.0005, 0.0003, 0.0012], [x, 0.00035, 0.0237], { minDetail: 'high' })
    }
  }

  a.box('epoxy-black', [0.005, 0.001, 0.005], [-0.004, 0.0005, 0.017], {
    radius: 0.0003,
    minDetail: 'medium',
    name: 'cp2102',
  })
  a.box('epoxy-black', [0.0065, 0.0017, 0.0035], [0.0045, 0.00085, 0.0115], {
    radius: 0.0003,
    minDetail: 'medium',
    name: 'ams1117',
  })
  if (visibleAtDetail(a.detail, 'high')) {
    for (const side of [-1, 1]) {
      for (const offset of [-0.0018, -0.0006, 0.0006, 0.0018]) {
        a.box('solder-silver', [0.0007, 0.00028, 0.00032], [
          -0.004 + side * 0.00285,
          0.00022,
          0.017 + offset,
        ], { minDetail: 'high' })
        a.box('solder-silver', [0.00032, 0.00028, 0.0007], [
          -0.004 + offset,
          0.00022,
          0.017 + side * 0.00285,
        ], { minDetail: 'high' })
      }
    }
    a.label('CP2102N', '#c8d0d8', [-0.004, 0.00103, 0.017], 0.0010, TOP_ROTATION, {
      minDetail: 'high',
      fontWeight: '600',
    })
    a.box('solder-silver', [0.0026, 0.0009, 0.0016], [0.0014, 0.00045, 0.0212], {
      radius: 0.0003,
      minDetail: 'high',
    })
    for (const x of [0.0029, 0.0045, 0.0061]) {
      a.box('solder-silver', [0.00066, 0.00034, 0.0012], [x, 0.0004, 0.0091], { minDetail: 'high' })
    }
    a.box('solder-silver', [0.0042, 0.00042, 0.0012], [0.0045, 0.00045, 0.0139], { minDetail: 'high' })
    a.label('1117', '#c8d0d8', [0.0045, 0.00174, 0.0115], 0.0010, TOP_ROTATION, {
      minDetail: 'high',
      fontWeight: '600',
    })
  }

  for (const x of [-0.0068, 0.0068]) {
    a.box('plastic-black', [0.0046, 0.0011, 0.0052], [x, 0.00055, 0.0205], {
      radius: 0.0004,
      minDetail: 'medium',
    })
    a.box('solder-silver', [0.0036, 0.0003, 0.0044], [x, 0.00125, 0.0205], { minDetail: 'high' })
    a.cylinder('plastic-grey', 0.00105, 0.001, 'y', [x, 0.00175, 0.0205], {
      segments: 12,
      minDetail: 'medium',
    })
  }

  a.box('ceramic-tan', [0.0018, 0.0008, 0.0011], [0.0065, 0.0004, 0.0164], { minDetail: 'high' })
  a.box('ceramic-tan', [0.0018, 0.0008, 0.0011], [-0.0078, 0.0004, 0.013], { minDetail: 'high' })
  a.box('epoxy-black', [0.0014, 0.0007, 0.0018], [0.001, 0.00035, 0.0165], { minDetail: 'high' })
  a.box('epoxy-black', [0.0016, 0.0007, 0.0012], [-0.0002, 0.00035, 0.0146], { minDetail: 'high' })
  a.box('solder-silver', [0.0022, 0.0006, 0.001], [-0.0079, 0.0003, 0.0148], { minDetail: 'high' })
  a.box('solder-silver', [0.0022, 0.0006, 0.001], [-0.0079, 0.0003, 0.0167], { minDetail: 'high' })
  a.box('solder-silver', [0.0022, 0.0006, 0.001], [0.0032, 0.0003, 0.0152], { minDetail: 'high' })
  if (visibleAtDetail(a.detail, 'high')) {
    a.box('ceramic-tan', [0.0012, 0.0005, 0.0008], [0.0074, 0.0003, 0.0148], { minDetail: 'high' })
    a.box('solder-silver', [0.0003, 0.00052, 0.00086], [0.0067, 0.0003, 0.0148], { minDetail: 'high' })
    a.box('solder-silver', [0.0003, 0.00052, 0.00086], [0.0081, 0.0003, 0.0148], { minDetail: 'high' })
  }

  a.indicator('power', 'board.power', '#ff2a1a', [0.0048, 0.0005, 0.006], [0.0018, 0.0009, 0.0012])
  a.indicator('io2', 'gpio.IO2', '#1c5fff', [-0.0048, 0.0005, 0.006], [0.0018, 0.0009, 0.0012])
}

/* -------------------------------- Breadboard ------------------------------- */

function buildBreadboard(a: Assembler): void {
  a.box('plastic-breadboard', [0.165, 0.0085, 0.055], [0, -0.00425, 0], { radius: 0.0018 })
  a.box('plastic-grey', [0.158, 0.0004, 0.0032], [0, 0.00015, 0])
  a.box('plastic-red', [0.132, 0.00035, 0.0012], [0, 0.00018, -0.0191])
  a.box('plastic-blue', [0.132, 0.00035, 0.0012], [0, 0.00018, -0.0242])
  a.box('plastic-red', [0.132, 0.00035, 0.0012], [0, 0.00018, 0.0191])
  a.box('plastic-blue', [0.132, 0.00035, 0.0012], [0, 0.00018, 0.0242])
  a.box('plastic-grey', [0.002, 0.0005, 0.052], [-0.081, 0.0002, 0])
  a.box('plastic-grey', [0.002, 0.0005, 0.052], [0.081, 0.0002, 0])

  const width = 2048
  const height = Math.round((0.055 / 0.165) * width)
  const texture = a.scope.texture('breadboard-holes', (context) =>
    canvasTexture(width, height, context, (pen, w, h) => {
      const px = (x: number): number => ((x + 0.0825) / 0.165) * w
      const pz = (z: number): number => ((z + 0.0275) / 0.055) * h
      pen.fillStyle = 'rgba(48, 54, 62, 0.78)'
      const holeR = Math.max(1.2, (0.00065 / 0.165) * w)
      for (let col = 1; col <= 63; col += 1) {
        const x = (col - 32) * 0.00254
        for (let row = 0; row < 10; row += 1) {
          const z = row < 5 ? -0.01524 + row * 0.00254 : 0.00508 + (row - 5) * 0.00254
          pen.beginPath()
          pen.roundRect(px(x) - holeR, pz(z) - holeR * 0.72, holeR * 2, holeR * 1.44, holeR * 0.25)
          pen.fill()
        }
      }
      const railZ = [-0.02032, -0.02286, 0.02032, 0.02286]
      for (const z of railZ) {
        for (let index = 1; index <= 50; index += 1) {
          const x = (index - 25.5) * 0.00254
          pen.beginPath()
          pen.roundRect(px(x) - holeR * 0.75, pz(z) - holeR * 0.55, holeR * 1.5, holeR * 1.1, holeR * 0.2)
          pen.fill()
        }
      }
      if (visibleAtDetail(a.detail, 'high')) {
        pen.fillStyle = '#30363e'
        pen.font = `700 ${Math.round(h * 0.028)}px Arial, sans-serif`
        pen.textAlign = 'center'
        pen.textBaseline = 'middle'
        for (const col of [1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]) {
          const x = (col - 32) * 0.00254
          pen.fillText(String(col), px(x), pz(-0.0256))
        }
      }
    }),
  )
  a.decalTexture(texture, 0.165, 0.055, [0, 0.00042, 0])
}

/* --------------------------------- Small parts ----------------------------- */

function buildResistor(bands: string[]): (a: Assembler) => void {
  return (a) => {
    a.cylinder('ceramic-tan', 0.00115, 0.0063, 'x')
    a.cylinder('solder-silver', 0.00032, 0.00193, 'x', [-0.004115, 0, 0])
    a.cylinder('solder-silver', 0.00032, 0.00193, 'x', [0.004115, 0, 0])
    const bandX = [-0.0019, -0.001, -0.0001, 0.0008, 0.0017]
    bands.forEach((materialId, index) => {
      a.cylinder(materialId, 0.00118, 0.00042, 'x', [bandX[index] ?? 0, 0, 0])
    })
  }
}

function buildCapacitor(a: Assembler): void {
  // 蓝色薄膜盒式电容：轴向双引脚，顶部与侧面丝印由 label 纹理生成。
  a.box('plastic-blue', [0.008, 0.0048, 0.0056], [0, 0, 0], {
    radius: 0.00045,
    name: 'capacitor-body',
  })
  a.box('plastic-blue', [0.0008, 0.0042, 0.005], [-0.0036, 0, 0], {
    radius: 0.0003,
    minDetail: 'medium',
  })
  a.box('plastic-blue', [0.0008, 0.0042, 0.005], [0.0036, 0, 0], {
    radius: 0.0003,
    minDetail: 'medium',
  })
  a.cylinder('solder-silver', 0.00032, 0.00108, 'x', [-0.00454, 0, 0], { name: 'lead-node1' })
  a.cylinder('solder-silver', 0.00032, 0.00108, 'x', [0.00454, 0, 0], { name: 'lead-node2' })
  a.label('100 µF', '#f4f6f2', [0, 0.00248, -0.0008], 0.00135, TOP_ROTATION, {
    minDetail: 'low',
    name: 'capacitor-top-value',
  })
  a.label('63 V', '#f4f6f2', [0, 0.00248, 0.0014], 0.00085, TOP_ROTATION, {
    minDetail: 'medium',
    name: 'capacitor-top-voltage',
  })
  a.label('100 µF', '#f4f6f2', [0, 0.0007, 0.00288], 0.00135, SIDE_VIEW_ROTATION, {
    minDetail: 'low',
    name: 'capacitor-side-value',
  })
  a.label('CBB 63 V', '#f4f6f2', [0, -0.0012, 0.00288], 0.00075, SIDE_VIEW_ROTATION, {
    minDetail: 'medium',
    name: 'capacitor-side-rating',
  })
}

function buildInductor(a: Assembler): void {
  // 铜漆包线绕制在铁氧体磁芯上，按显示细节增减可见匝数。
  a.cylinder('epoxy-black', 0.00155, 0.0066, 'x', [0, 0, 0], { name: 'inductor-core' })
  a.cylinder('solder-silver', 0.00032, 0.00178, 'x', [-0.00419, 0, 0], { name: 'lead-node1' })
  a.cylinder('solder-silver', 0.00032, 0.00178, 'x', [0.00419, 0, 0], { name: 'lead-node2' })
  const turns = { low: 7, medium: 11, high: 15 }[a.detail]
  for (let index = 0; index < turns; index += 1) {
    const x = -0.0029 + (index / (turns - 1)) * 0.0058
    a.torus('copper-bare', 0.00185, 0.00022, [x, 0, 0], {
      rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
    })
  }
  a.label('10 mH', '#f4f6f2', [0, 0.00216, 0], 0.0009, TOP_ROTATION, {
    minDetail: 'medium',
    name: 'inductor-value-mark',
  })
}

function buildToggleSwitch(a: Assembler): void {
  // 手柄绕局部 Z 轴在 ON/OFF 间转动。
  a.box('plastic-black', [0.008, 0.0044, 0.0056], [0, 0, 0], {
    radius: 0.0005,
    name: 'toggle-switch-body',
  })
  a.cylinder('solder-silver', 0.00032, 0.00108, 'x', [-0.00454, 0, 0], { name: 'lead-node1' })
  a.cylinder('solder-silver', 0.00032, 0.00108, 'x', [0.00454, 0, 0], { name: 'lead-node2' })
  a.box('steel-zinc', [0.0068, 0.001, 0.0046], [0, 0.0027, 0], {
    radius: 0.0003,
    name: 'toggle-switch-top-cap',
  })
  a.cylinder('steel-dark', 0.00155, 0.001, 'y', [0, 0.0034, 0], {
    segments: 18,
    minDetail: 'medium',
    name: 'toggle-switch-bushing',
  })
  const handle = new THREE.Group()
  handle.name = 'toggle-switch-handle'
  handle.position.set(0, 0.0038, 0)
  a.control = { input: 'closed', handle }
  a.group.add(handle)
  a.cylinder('steel-zinc', 0.00105, 0.0052, 'y', [0, 0.0024, 0], {
    radiusTop: 0.00075,
    segments: 16,
    name: 'toggle-switch-lever',
    parent: handle,
  })
  a.sphere('steel-zinc', 0.00105, [0, 0.005, 0], {
    name: 'toggle-switch-tip',
    parent: handle,
  })
  a.label('OFF', '#f4f6f2', [-0.0022, 0, 0.00288], 0.0011, SIDE_VIEW_ROTATION, {
    minDetail: 'medium',
    name: 'toggle-switch-off-front',
  })
  a.label('ON', '#f4f6f2', [0.0022, 0, 0.00288], 0.0011, SIDE_VIEW_ROTATION, {
    minDetail: 'medium',
    name: 'toggle-switch-on-front',
  })
  a.label('OFF', '#1b1e22', [-0.00245, 0.00326, 0], 0.00065, TOP_ROTATION, {
    minDetail: 'high',
    name: 'toggle-switch-off-top',
  })
  a.label('ON', '#1b1e22', [0.00245, 0.00326, 0], 0.00065, TOP_ROTATION, {
    minDetail: 'high',
    name: 'toggle-switch-on-top',
  })
}

function buildPotentiometer(a: Assembler): void {
  a.box('plastic-blue', [0.0095, 0.012, 0.006], [0, 0, -0.003], { radius: 0.0006 })
  a.cylinder('steel-zinc', 0.0035, 0.003, 'z', [0, 0, 0.0015])
  const handle = new THREE.Group()
  handle.name = 'potentiometer-knob'
  a.control = { input: 'position', handle }
  a.group.add(handle)
  a.cylinder('plastic-black', 0.01, 0.01, 'z', [0, 0, 0.008], { parent: handle })
  a.box('silkscreen-white', [0.0014, 0.005, 0.0005], [0, 0.004, 0.0132], { parent: handle })
  a.cylinder('pad-gold', 0.00035, 0.003, 'y', [-0.0025, -0.0075, -0.003])
  a.cylinder('pad-gold', 0.00035, 0.003, 'y', [0, -0.0075, -0.003])
  a.cylinder('pad-gold', 0.00035, 0.003, 'y', [0.0025, -0.0075, -0.003])
  a.label('B10K', '#f4f6f2', [0, 0.0061, -0.003], 0.001, TOP_ROTATION, { minDetail: 'high' })
}

function buildLed(a: Assembler): void {
  a.cylinder('led-red', 0.0028, 0.0006, 'y', [0, 0.0007, 0])
  a.cylinder('led-red', 0.0025, 0.0058, 'y', [0, 0.0033, 0])
  a.sphere('led-red', 0.0025, [0, 0.0062, 0])
  a.cylinder('solder-silver', 0.0003, 0.01, 'y', [-0.00127, -0.005, 0], { segments: 10 })
  a.cylinder('solder-silver', 0.0003, 0.01, 'y', [0.00127, -0.005, 0], { segments: 10 })
  a.box('plastic-grey', [0.0018, 0.0006, 0.0004], [0.00265, 0.0015, 0], { minDetail: 'high' })
  a.indicator('emitter', 'led.brightness', '#ff2a1a', [0, 0.0066, 0], [0.0036, 0.0036, 0.0036], 'sphere')
}

function buildBenchSupply(a: Assembler): void {
  a.box('plastic-grey', [0.22, 0.14, 0.30], [0, 0.078, 0], { radius: 0.008 })
  a.box('rubber-grey', [0.21, 0.13, 0.004], [0, 0.078, 0.1505])
  a.box('plastic-blue', [0.21, 0.0035, 0.0006], [0, 0.141, 0.1527])
  a.box('lcd-dark', [0.095, 0.038, 0.002], [-0.04, 0.112, 0.1522])
  a.box('plastic-black', [0.099, 0.042, 0.001], [-0.04, 0.112, 0.1524])
  a.cylinder('plastic-black', 0.012, 0.012, 'z', [0.06, 0.112, 0.157])
  a.box('silkscreen-white', [0.0015, 0.008, 0.0005], [0.06, 0.116, 0.1632])
  a.cylinder('plastic-black', 0.012, 0.012, 'z', [0.06, 0.076, 0.157])
  a.box('silkscreen-white', [0.0015, 0.008, 0.0005], [0.06, 0.08, 0.1632])
  a.box('power-red', [0.014, 0.008, 0.006], [0.075, 0.036, 0.153])
  const display = createPowerSupplyDisplay(a.detail)
  a.display = display
  a.decalTexture(display.texture, 0.090, 0.0288, [-0.04, 0.112, 0.15345], SIDE_VIEW_ROTATION)
  for (const knobY of [0.112, 0.076]) {
    for (let index = 0; index <= 8; index += 1) {
      const angle = ((-120 + index * 30) * Math.PI) / 180
      const rotation: Quat = [0, 0, Math.sin(-angle / 2), Math.cos(-angle / 2)]
      a.box(
        'silkscreen-white',
        [0.0008, 0.0022, 0.0004],
        [0.06 + 0.0172 * Math.sin(angle), knobY + 0.0172 * Math.cos(angle), 0.1529],
        { rotation, minDetail: 'medium' },
      )
    }
  }
  a.label('V', '#e9efef', [0.083, 0.112, 0.1533], 0.005, SIDE_VIEW_ROTATION, { minDetail: 'medium' })
  a.label('A', '#e9efef', [0.083, 0.076, 0.1533], 0.005, SIDE_VIEW_ROTATION, { minDetail: 'medium' })
  for (const [x, materialId] of [
    [-0.078, 'power-red'],
    [-0.046, 'power-black'],
    [-0.014, 'power-green'],
  ] as Array<[number, string]>) {
    // The terminal post front face sits exactly on the registered port plane z = 0.158.
    a.cylinder('plastic-black', 0.0078, 0.0024, 'z', [x, 0.042, 0.1537], { segments: 20 })
    a.cylinder(materialId, 0.0058, 0.003, 'z', [x, 0.042, 0.1555], { segments: 20 })
    a.cylinder('brass-gold', 0.0036, 0.005, 'z', [x, 0.042, 0.1555], { segments: 16 })
  }
  for (const [x, z] of [
    [-0.09, 0.12],
    [0.09, 0.12],
    [-0.09, -0.12],
    [0.09, -0.12],
  ] as Array<[number, number]>) {
    a.cylinder('rubber-black', 0.01, 0.008, 'y', [x, 0.004, z], { minDetail: 'medium' })
  }
  a.label('DC POWER SUPPLY    30 V / 3 A', '#e9efef', [-0.04, 0.080, 0.1529], 0.0055, [0, 0, 0, 1], {
    minDetail: 'medium',
  })
  a.label('+', '#e9efef', [-0.078, 0.058, 0.1533], 0.006, [0, 0, 0, 1], { minDetail: 'medium' })
  a.label('-', '#e9efef', [-0.046, 0.058, 0.1533], 0.006, [0, 0, 0, 1], { minDetail: 'medium' })
  a.label('GND', '#e9efef', [-0.014, 0.058, 0.1533], 0.0045, [0, 0, 0, 1], { minDetail: 'medium' })
  a.label('OUTPUT', '#e9efef', [0.075, 0.046, 0.1533], 0.0048, SIDE_VIEW_ROTATION, { minDetail: 'medium' })
  a.indicator('output-on', 'supply.outputEnabled', '#19d15a', [0.075, 0.036, 0.1566], [0.01, 0.004, 0.002])
}

function buildSignalGenerator(a: Assembler): void {
  a.box('aluminum-brushed', [0.16, 0.084, 0.19], [0, 0.048, 0], { radius: 0.005, name: 'enclosure' })
  a.box('plastic-black', [0.144, 0.0008, 0.152], [0, 0.0904, -0.004], { radius: 0.0004, name: 'top-plate' })
  a.box('plastic-blue', [0.144, 0.0004, 0.008], [0, 0.091, 0.062], { name: 'top-accent' })
  for (const z of [-0.062, -0.052, -0.042, -0.032, -0.022]) {
    a.box('plastic-grey', [0.08, 0.0005, 0.0022], [0, 0.09105, z], { minDetail: 'medium' })
  }
  for (const x of [-0.062, 0.062]) {
    for (const z of [-0.07, 0.045]) {
      a.cylinder('steel-zinc', 0.0018, 0.0004, 'y', [x, 0.091, z], {
        segments: 12,
        minDetail: 'medium',
      })
    }
  }
  for (const [x, z] of [
    [-0.064, -0.074],
    [0.064, -0.074],
    [-0.064, 0.074],
    [0.064, 0.074],
  ] as Array<[number, number]>) {
    a.cylinder('rubber-black', 0.009, 0.006, 'y', [x, 0.003, z])
  }
  a.box('plastic-black', [0.152, 0.074, 0.003], [0, 0.048, 0.0965], { name: 'front-panel' })
  a.box('steel-dark', [0.076, 0.046, 0.002], [-0.034, 0.057, 0.0985], { radius: 0.002 })
  a.box('lcd-dark', [0.066, 0.036, 0.0008], [-0.034, 0.057, 0.1])
  const screenTexture = a.scope.texture('signal-generator-screen', (context) =>
    canvasTexture(512, 288, context, (pen, width, height) => {
      pen.clearRect(0, 0, width, height)
      pen.strokeStyle = 'rgba(154, 178, 184, 0.38)'
      pen.lineWidth = 1.5
      for (const ratio of [0.136, 0.318, 0.5, 0.682, 0.864]) {
        const x = width * ratio
        pen.beginPath()
        pen.moveTo(x, 10)
        pen.lineTo(x, height - 10)
        pen.stroke()
      }
      for (const ratio of [0.22, 0.5, 0.78]) {
        const y = height * ratio
        pen.beginPath()
        pen.moveTo(10, y)
        pen.lineTo(width - 10, y)
        pen.stroke()
      }
      pen.strokeStyle = '#7de0d0'
      pen.lineWidth = 6
      pen.lineJoin = 'round'
      pen.lineCap = 'round'
      pen.beginPath()
      // 面板印刷三种可选波形，当前输出由下方指示灯标示。
      for (let index = 0; index <= 64; index += 1) {
        const ratio = index / 64
        const x = width * (0.1 + 0.8 * ratio)
        const y = height * (0.22 - 0.1 * Math.sin(4 * Math.PI * ratio))
        if (index === 0) pen.moveTo(x, y)
        else pen.lineTo(x, y)
      }
      for (let i = 0; i < 4; i++) {
        const y = height * (i % 2 ? 0.6 : 0.4)
        const x = width * (0.1 + i * 0.2)
        if (i === 0) pen.moveTo(x, y)
        else pen.lineTo(x, y)
        pen.lineTo(x + 0.2 * width, y)
      }
      pen.moveTo(0.1 * width, 0.88 * height)
      for (let i = 1; i <= 4; i++) {
        pen.lineTo(width * (0.1 + i * 0.2), height * (i % 2 ? 0.68 : 0.88))
      }
      pen.stroke()
    }),
  )
  a.decalTexture(screenTexture, 0.066, 0.036, [-0.034, 0.057, 0.10065], [0, 0, 0, 1])
  a.cylinder('steel-dark', 0.0155, 0.0024, 'z', [0.03, 0.061, 0.0992], { segments: 28 })
  a.cylinder('plastic-black', 0.0125, 0.012, 'z', [0.03, 0.061, 0.1044], { segments: 28 })
  a.cylinder('aluminum-brushed', 0.009, 0.0008, 'z', [0.03, 0.061, 0.1108], { segments: 24 })
  a.box('silkscreen-white', [0.0014, 0.0075, 0.0004], [0.03, 0.065, 0.1114])
  for (let index = 0; index <= 8; index += 1) {
    const angle = ((-120 + index * 30) * Math.PI) / 180
    const rotation: Quat = [0, 0, Math.sin(-angle / 2), Math.cos(-angle / 2)]
    a.box(
      'silkscreen-white',
      [0.0008, 0.0022, 0.0004],
      [0.03 + 0.0175 * Math.sin(angle), 0.061 + 0.0175 * Math.cos(angle), 0.0983],
      { rotation, minDetail: 'medium' },
    )
  }
  a.cylinder('steel-dark', 0.009, 0.002, 'z', [0.06, 0.061, 0.099], { segments: 24 })
  a.cylinder('plastic-black', 0.0068, 0.01, 'z', [0.06, 0.061, 0.103], { segments: 24 })
  a.cylinder('aluminum-brushed', 0.0045, 0.0006, 'z', [0.06, 0.061, 0.1083], { segments: 20 })
  a.box('silkscreen-white', [0.001, 0.0038, 0.0004], [0.06, 0.0632, 0.1088])
  for (const [x, materialId] of [
    [0.028, 'power-red'],
    [0.052, 'power-black'],
  ] as Array<[number, string]>) {
    // The terminal post outer face sits exactly on the registered port plane z = 0.1035.
    a.cylinder('plastic-black', 0.0072, 0.0024, 'z', [x, 0.024, 0.0992], { segments: 24 })
    a.cylinder(materialId, 0.0054, 0.003, 'z', [x, 0.024, 0.101], { segments: 24 })
    a.cylinder('brass-gold', 0.0034, 0.005, 'z', [x, 0.024, 0.101], { segments: 18 })
  }
  a.label('SIGNAL GEN', '#f4f6f2', [0, 0.0912, 0.02], 0.009, TOP_ROTATION, { minDetail: 'medium' })
  a.label('FREQ', '#f4f6f2', [0.03, 0.0815, 0.0983], 0.0028, [0, 0, 0, 1], { minDetail: 'medium' })
  a.label('AMP', '#f4f6f2', [0.06, 0.075, 0.0983], 0.0026, [0, 0, 0, 1], { minDetail: 'medium' })
  a.label('OUT', '#f4f6f2', [0.028, 0.0368, 0.0984], 0.0036, [0, 0, 0, 1], { minDetail: 'low' })
  a.label('GND', '#f4f6f2', [0.052, 0.0368, 0.0984], 0.0036, [0, 0, 0, 1], { minDetail: 'low' })
  a.indicator('output-on', 'supply.outputEnabled', '#19d15a', [0.066, 0.0368, 0.0988], [0.0038, 0.0018, 0.0012])
}

function buildBatteryPack(a: Assembler): void {
  a.box('plastic-black', [0.06, 0.032, 0.054], [0, 0.016, 0], { radius: 0.002 })
  a.box('plastic-grey', [0.058, 0.002, 0.052], [0, 0.032, 0], { minDetail: 'medium' })
  const cells: Vec3[] = [
    [-0.015, 0.007, 0],
    [0.015, 0.007, 0],
    [-0.015, 0.023, 0],
    [0.015, 0.023, 0],
  ]
  cells.forEach((position, index) => {
    a.cylinder('plastic-green', 0.0068, 0.048, 'z', position, { segments: 18, name: `cell-${index + 1}` })
    a.cylinder('pad-gold', 0.0026, 0.0015, 'z', [position[0], position[1], 0.0245], { segments: 12, minDetail: 'medium' })
  })
  a.box('power-red', [0.006, 0.006, 0.002], [0.018, 0.016, 0.0325])
  a.box('power-black', [0.006, 0.006, 0.002], [-0.018, 0.016, 0.0325])
}

function buildTtMotor(a: Assembler): void {
  a.box('plastic-yellow', [0.046, 0.036, 0.022], [0, 0, 0], { radius: 0.003 })
  a.box('plastic-yellow', [0.044, 0.034, 0.001], [0, 0, 0.0112], { radius: 0.002, minDetail: 'medium' })
  a.cylinder('steel-zinc', 0.012, 0.032, 'z', [0, 0, -0.038])
  a.cylinder('plastic-black', 0.0122, 0.003, 'z', [0, 0, -0.0555])
  a.cylinder('steel-zinc', 0.00275, 0.014, 'z', [0, 0, 0.007])
  a.box('steel-dark', [0.0035, 0.001, 0.014], [0.001, 0, 0.007], { minDetail: 'medium' })
  a.box('solder-silver', [0.0025, 0.0015, 0.002], [0.004, 0.008, -0.055])
  a.box('solder-silver', [0.0025, 0.0015, 0.002], [-0.004, 0.008, -0.055])
  a.box('steel-zinc', [0.004, 0.02, 0.026], [0.0235, 0, 0], { minDetail: 'medium' })
  a.label('TT 1:48', '#33270c', [0, 0.0182, 0.0108], 0.0036, TOP_ROTATION, { minDetail: 'high' })
}

function buildN20Motor(a: Assembler): void {
  a.box('steel-zinc', [0.012, 0.01, 0.018], [0, 0, -0.009], { radius: 0.001 })
  a.cylinder('aluminum-brushed', 0.005, 0.015, 'z', [0, 0, -0.0255])
  a.cylinder('plastic-black', 0.0045, 0.002, 'z', [0, 0, -0.034])
  a.cylinder('steel-zinc', 0.0015, 0.012, 'z', [0, 0, 0.006])
  a.box('solder-silver', [0.0015, 0.001, 0.0015], [0.0025, 0.002, -0.035])
  a.box('solder-silver', [0.0015, 0.001, 0.0015], [-0.0025, 0.002, -0.035])
}

function buildWheel(a: Assembler, definition: DeviceDefinition): void {
  const diameter = numericParameter(definition.parameters, 'diameterM', 0.065)
  const width = numericParameter(definition.parameters, 'widthM', 0.026)
  const radius = diameter / 2
  const hubRadius = radius * 0.49
  a.cylinder('rubber-black', radius, width, 'x', [0, 0, 0], { name: 'tire' })
  a.torus('rubber-black', radius * 0.89, radius * 0.125, [width * 0.34, 0, 0], {
    rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
    minDetail: 'medium',
  })
  a.torus('rubber-black', radius * 0.89, radius * 0.125, [-width * 0.34, 0, 0], {
    rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
    minDetail: 'medium',
  })
  a.cylinder('plastic-yellow', hubRadius, width * 1.08, 'x', [0, 0, 0], { name: 'hub' })
  a.cylinder('steel-dark', hubRadius * 0.36, width * 1.14, 'x', [0, 0, 0])
  a.cylinder('steel-zinc', hubRadius * 0.22, width * 1.18, 'x', [0, 0, 0], { minDetail: 'medium' })
  const holeCount = 5
  for (let index = 0; index < holeCount; index += 1) {
    const angle = (index / holeCount) * Math.PI * 2
    const y = Math.sin(angle) * hubRadius * 0.55
    const z = Math.cos(angle) * hubRadius * 0.55
    a.cylinder('plastic-black', hubRadius * 0.2, width * 1.1, 'x', [0, y, z], {
      minDetail: 'high',
      segments: 12,
    })
  }
  const treadCount = { low: 0, medium: 14, high: 20 }[a.detail]
  for (let index = 0; index < treadCount; index += 1) {
    const angle = (index / treadCount) * Math.PI * 2
    const quaternion = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), angle)
    const y = Math.cos(angle) * (radius - 0.0005)
    const z = Math.sin(angle) * (radius - 0.0005)
    a.box('rubber-grey', [width * 0.94, 0.0016, radius * 0.2], [0, y, z], {
      rotation: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
      minDetail: 'medium',
      name: 'tread',
    })
  }
  a.box('rubber-grey', [width * 0.92, 0.0018, radius * 0.2], [0, radius * 0.98, 0], {
    minDetail: 'medium',
  })
}

function buildDriveModule(a: Assembler): void {
  a.box('aluminum-brushed', [0.032, 0.003, 0.042], [-0.018, 0.021, 0], { radius: 0.001 })
  a.box('aluminum-brushed', [0.003, 0.022, 0.03], [-0.033, 0.01, -0.012], { minDetail: 'medium' })
  a.box('aluminum-brushed', [0.003, 0.022, 0.03], [-0.033, 0.01, 0.012], { minDetail: 'medium' })
  a.cylinder('steel-zinc', 0.002, 0.014, 'y', [-0.006, 0.026, 0.012], { minDetail: 'high' })
  a.cylinder('steel-zinc', 0.002, 0.014, 'y', [-0.006, 0.026, -0.012], { minDetail: 'high' })
  a.box('chassis-blue', [0.024, 0.0012, 0.036], [-0.018, 0.0228, 0], { minDetail: 'medium' })
}

function buildTcrt5000(a: Assembler): void {
  a.box('pcb-blue', [0.0102, 0.0016, 0.032], [0, -0.0008, 0], { radius: 0.0006, name: 'pcb' })
  a.box('plastic-black', [0.0108, 0.0085, 0.00254], [0, 0.00425, -0.013])
  const pinPositions = a.definition.ports.filter((port) => port.kind === 'electrical')
  for (const port of pinPositions) {
    a.box('pad-gold', [0.0012, 0.0012, 0.0012], [port.local.position[0], 0.009, port.local.position[2]])
  }
  a.box('epoxy-black', [0.006, 0.004, 0.008], [0, -0.0036, 0.008], { radius: 0.0006 })
  a.cylinder('emissive-red', 0.0014, 0.0012, 'y', [-0.0017, -0.006, 0.008], { name: 'ir-emitter' })
  a.cylinder('epoxy-black', 0.0014, 0.0012, 'y', [0.0017, -0.006, 0.008], { name: 'phototransistor' })
  if (visibleAtDetail(a.detail, 'medium')) {
    a.box('epoxy-black', [0.004, 0.0015, 0.004], [0, 0.00075, 0.0])
  }
  if (visibleAtDetail(a.detail, 'medium')) {
    a.box('plastic-blue', [0.0045, 0.0035, 0.0045], [0, 0.0018, -0.0045])
    a.cylinder('pad-gold', 0.0012, 0.0008, 'y', [0, 0.0037, -0.0045], { minDetail: 'high', segments: 12 })
  }
  a.box('emissive-red', [0.0016, 0.001, 0.002], [0.0031, 0.0006, -0.009])
  a.box('emissive-green', [0.0016, 0.001, 0.002], [-0.0031, 0.0006, -0.009])

  const labels = ['VCC', 'GND', 'DO', 'AO']
  labels.forEach((text, index) => {
    a.label(text, '#f4f7f0', [-0.00381 + index * 0.00254, 0.00012, -0.0104], 0.00078, TOP_ROTATION, {
      minDetail: 'high',
    })
  })
  a.indicator('power', 'sensor.power', '#ff2a1a', [0.0031, 0.0011, -0.009], [0.0016, 0.001, 0.002])
  a.indicator('output', 'sensor.do', '#19d15a', [-0.0031, 0.0011, -0.009], [0.0016, 0.001, 0.002])
}

function buildTb6612(a: Assembler): void {
  a.box('pcb-driver-blue', [0.02032, 0.0016, 0.02032], [0, -0.0008, 0], {
    radius: 0.0007,
    name: 'pcb',
  })
  a.box('plastic-black', [0.00254, 0.0085, 0.02032], [0.00889, 0.00425, 0])
  a.box('plastic-black', [0.00254, 0.0085, 0.02032], [-0.00889, 0.00425, 0])
  for (const port of a.definition.ports) {
    if (port.kind !== 'electrical') continue
    a.box('pad-gold', [0.0012, 0.0012, 0.0012], [port.local.position[0], 0.009, port.local.position[2]])
  }
  a.box('epoxy-black', [0.0062, 0.0014, 0.0062], [-0.0015, 0.0007, 0.001], {
    radius: 0.0003,
    name: 'driver-ic',
  })
  a.cylinder('ceramic-tan', 0.0015, 0.003, 'y', [0.0045, 0.0015, 0.004], { segments: 14 })
  a.cylinder('ceramic-tan', 0.0015, 0.003, 'y', [-0.004, 0.0015, -0.004], { segments: 14 })
  a.box('pad-gold', [0.0018, 0.0002, 0.0018], [-0.00889, 0.0001, 0], { minDetail: 'high' })
  a.box('ceramic-tan', [0.0016, 0.0008, 0.001], [0.0028, 0.0004, -0.0064], { minDetail: 'high' })
  a.box('silkscreen-white', [0.0014, 0.0003, 0.0014], [0.0062, 0.0002, 0.0062], { minDetail: 'medium' })

  const rightPins = ['VM', 'VCC', 'GND', 'AO1', 'AO2', 'BO2', 'BO1', 'GND']
  const leftPins = ['PWMA', 'AIN2', 'AIN1', 'STBY', 'BIN1', 'BIN2', 'PWMB', 'GND']
  const width = 1024
  const height = 1024
  const texture = a.scope.texture('tb6612-top', (context) =>
    canvasTexture(width, height, context, (pen, w, h) => {
      const px = (x: number): number => ((x + 0.01016) / 0.02032) * w
      const pz = (z: number): number => ((z + 0.01016) / 0.02032) * h
      pen.fillStyle = '#eef4ff'
      pen.font = `700 ${Math.round(h * 0.036)}px Arial, sans-serif`
      pen.textBaseline = 'middle'
      for (let index = 0; index < 8; index += 1) {
        const z = (index - 3.5) * 0.00254
        if (visibleAtDetail(a.detail, 'high')) {
          pen.textAlign = 'right'
          pen.fillText(leftPins[index] ?? '', px(-0.0042), pz(z), w * 0.26)
          pen.textAlign = 'left'
          pen.fillText(rightPins[index] ?? '', px(0.0042), pz(z), w * 0.26)
        }
      }
      if (visibleAtDetail(a.detail, 'medium')) {
        pen.textAlign = 'center'
        pen.font = `700 ${Math.round(h * 0.04)}px Arial, sans-serif`
        pen.fillText('TB6612FNG', px(0), pz(-0.0082), w * 0.6)
      }
    }),
  )
  a.decalTexture(texture, 0.02032, 0.02032, [0, 0.00008, 0])
}

function buildRobotChassis(a: Assembler): void {
  a.box('chassis-yellow', [0.086, 0.004, 0.15], [0, 0.052, 0], { radius: 0.004, name: 'chassis-plate' })
  a.box('chassis-blue', [0.074, 0.005, 0.122], [0, 0.044, -0.006], { radius: 0.003, name: 'chassis-underplate' })
  a.box('plastic-black', [0.076, 0.012, 0.003], [0, 0.04, 0.074], { radius: 0.001 })
  a.box('chassis-yellow', [0.082, 0.0025, 0.007], [0, 0.0545, 0.0705], { radius: 0.001 })
  a.sphere('steel-zinc', 0.012, [0, 0.012, -0.058])
  a.box('aluminum-brushed', [0.018, 0.01, 0.014], [0, 0.024, -0.058], { radius: 0.001, minDetail: 'medium' })
  a.box('plastic-black', [0.012, 0.004, 0.018], [-0.025, 0.024, 0.064], { radius: 0.001 })
  a.box('plastic-black', [0.012, 0.004, 0.018], [0.025, 0.024, 0.064], { radius: 0.001 })
  for (const x of [-0.034, 0.034]) {
    for (const z of [-0.06, 0.06]) {
      a.cylinder('steel-dark', 0.0025, 0.02, 'y', [x, 0.044, z], { minDetail: 'medium', segments: 12 })
      a.cylinder('solder-silver', 0.0032, 0.0012, 'y', [x, 0.0548, z], { minDetail: 'high', segments: 12 })
    }
  }
  a.cylinder('steel-zinc', 0.0032, 0.004, 'y', [0, 0.0545, 0.066], { minDetail: 'high' })
  a.label('TRACKER-2WD', '#1d2c44', [0, 0.0542, -0.055], 0.0046, TOP_ROTATION, {
    minDetail: 'medium',
    name: 'chassis-mark',
  })
}

function buildTrack(a: Assembler): void {
  a.box('rubber-track-light', [2.0, 0.002, 1.2], [0, -0.001, 0], { name: 'mat', radius: 0.001 })
  a.box('rubber-black', [0.8, 0.0005, 0.018], [0, 0.00025, 0.28])
  a.box('rubber-black', [0.8, 0.0005, 0.018], [0, 0.00025, -0.28])
  a.ring('rubber-black', 0.271, 0.289, -Math.PI / 2, Math.PI / 2, [0.4, 0.00025, 0])
  a.ring('rubber-black', 0.271, 0.289, Math.PI / 2, (3 * Math.PI) / 2, [-0.4, 0.00025, 0])
  a.box('silkscreen-white', [0.018, 0.0006, 0.05], [-0.4, 0.0003, 0.28], { minDetail: 'high' })
  a.label('START', '#1d232b', [-0.4, 0.0008, 0.32], 0.028, TOP_ROTATION, { minDetail: 'medium' })
  a.label('EDU TRACK', '#47505b', [0.0, 0.0006, 0.545], 0.024, TOP_ROTATION, { minDetail: 'high' })
}

function buildConveyor(a: Assembler): void {
  a.box('rubber-black', [1.0, 0.012, 0.3], [0, 0.114, 0])
  a.box('aluminum-brushed', [1.0, 0.04, 0.02], [0, 0.115, 0.16])
  a.box('aluminum-brushed', [1.0, 0.04, 0.02], [0, 0.115, -0.16])
  a.cylinder('steel-zinc', 0.03, 0.3, 'z', [-0.45, 0.09, 0], { minDetail: 'medium' })
  a.cylinder('steel-zinc', 0.03, 0.3, 'z', [0.45, 0.09, 0], { minDetail: 'medium' })
  for (const x of [-0.45, 0.45]) {
    for (const z of [-0.14, 0.14]) {
      a.box('aluminum-brushed', [0.04, 0.12, 0.04], [x, 0.06, z])
      a.box('steel-dark', [0.06, 0.004, 0.06], [x, 0.002, z], { minDetail: 'medium' })
    }
  }
  a.box('aluminum-brushed', [0.012, 0.195, 0.012], [0.28, 0.0975, 0.175])
  a.box('aluminum-brushed', [0.018, 0.012, 0.18], [0.28, 0.185, 0.085])
  a.box('plastic-black', [0.06, 0.004, 0.03], [0.28, 0.174, 0])
  a.box('plastic-grey', [1.0, 0.015, 0.008], [0, 0.135, 0.142], { minDetail: 'high' })
  a.box('plastic-grey', [1.0, 0.015, 0.008], [0, 0.135, -0.142], { minDetail: 'high' })
  a.label('→ +X', '#f2f4f0', [0.32, 0.1204, 0], 0.012, TOP_ROTATION, { minDetail: 'high' })
}

function buildColorSensor(a: Assembler): void {
  a.box('pcb-blue', [0.02032, 0.0016, 0.02032], [0, -0.0008, 0], { radius: 0.0006 })
  a.box('plastic-black', [0.018, 0.0085, 0.00254], [0, 0.00425, -0.009])
  a.box('epoxy-black', [0.005, 0.0014, 0.005], [0, -0.0019, 0.002], { radius: 0.0003 })
  a.cylinder('acrylic-clear', 0.0016, 0.001, 'y', [0, -0.0029, 0.002], { segments: 16 })
  a.box('plastic-white', [0.0022, 0.001, 0.0028], [0, -0.0021, 0.0065], { minDetail: 'medium' })
  a.box('ceramic-tan', [0.0016, 0.0008, 0.001], [0.0062, 0.0004, -0.004], { minDetail: 'high' })
  const pinIds = ['VIN', 'GND', 'SDA', 'SCL', 'INT', 'LED']
  pinIds.forEach((id, index) => {
    a.label(id, '#f4f7f0', [-0.00635 + index * 0.00254, 0.00012, -0.0064], 0.00072, TOP_ROTATION, {
      minDetail: 'high',
    })
  })
  a.indicator('active', 'colorSensor.active', '#19d15a', [0.0068, 0.0001, 0.0068], [0.0016, 0.0008, 0.0016])
}

function buildServo(a: Assembler): void {
  a.box('plastic-blue', [0.0228, 0.0225, 0.0122], [0, 0.01125, 0], { radius: 0.0016 })
  a.box('plastic-blue', [0.004, 0.0025, 0.0122], [-0.0134, 0.015, 0])
  a.box('plastic-blue', [0.004, 0.0025, 0.0122], [0.0134, 0.015, 0])
  a.cylinder('plastic-black', 0.0035, 0.004, 'y', [0, 0.0245, 0])
  a.cylinder('plastic-white', 0.0024, 0.004, 'y', [0, 0.0285, 0])
  a.box('plastic-white', [0.018, 0.002, 0.004], [0, 0.031, 0])
  a.box('plastic-black', [0.003, 0.003, 0.012], [-0.012, 0.006, -0.006])
  a.label('SG90', '#f4f6f2', [0, 0.0226, 0.0061], 0.0022, TOP_ROTATION, { minDetail: 'high' })
}

function buildArmBase(a: Assembler): void {
  a.cylinder('plastic-blue', 0.085, 0.012, 'y', [0, 0.006, 0], { name: 'arm-base-plate' })
  a.cylinder('anodized-blue', 0.062, 0.0024, 'y', [0, 0.012, 0], { minDetail: 'medium' })
  a.cylinder('plastic-blue', 0.045, 0.023, 'y', [0, 0.0255, 0])
  a.cylinder('steel-dark', 0.048, 0.0022, 'y', [0, 0.013, 0], { minDetail: 'medium' })
  a.cylinder('steel-zinc', 0.04, 0.004, 'y', [0, 0.038, 0], { minDetail: 'medium' })
  if (visibleAtDetail(a.detail, 'medium')) {
    a.box('anodized-blue', [0.016, 0.018, 0.007], [0, 0.021, 0.0435], { minDetail: 'medium' })
    a.box('anodized-blue', [0.007, 0.018, 0.016], [-0.0435, 0.021, 0], { minDetail: 'medium' })
    a.box('anodized-blue', [0.007, 0.018, 0.016], [0.0435, 0.021, 0], { minDetail: 'medium' })
  }

  // Rear control header aligned to the six registered PWM / power ports.
  const controlPorts = ['pwm-base', 'pwm-shoulder', 'pwm-elbow', 'pwm-gripper', '5v', 'gnd']
    .map((id) => portPosition(a.definition, id))
    .filter((pos): pos is Vec3 => pos !== null)
  if (controlPorts.length > 0) {
    const portXs = controlPorts.map((pos) => pos[0])
    const minX = Math.min(...portXs)
    const maxX = Math.max(...portXs)
    const minZ = Math.min(...controlPorts.map((pos) => pos[2]))
    const centerX = (minX + maxX) / 2
    const width = maxX - minX + 0.014
    const y = controlPorts[0][1]
    a.box('anodized-blue', [width, 0.018, 0.006], [centerX, y, minZ + 0.0085], { radius: 0.0015 })
    a.box('plastic-black', [width - 0.004, 0.014, 0.008], [centerX, y, minZ + 0.0065], {
      radius: 0.0014,
    })
    for (const pos of controlPorts) {
      a.box('plastic-black', [0.006, 0.006, 0.003], [pos[0], pos[1], pos[2] + 0.0035])
      a.box('pad-gold', [0.0028, 0.0028, 0.004], [pos[0], pos[1], pos[2] + 0.002])
    }
  }

  for (const x of [-0.053, 0.053]) {
    for (const z of [-0.053, 0.053]) {
      a.cylinder('steel-dark', 0.0068, 0.0014, 'y', [x, 0.0124, z], { segments: 18, minDetail: 'medium' })
      a.cylinder('steel-zinc', 0.0038, 0.0034, 'y', [x, 0.0138, z], { segments: 6, minDetail: 'medium' })
    }
  }
  if (visibleAtDetail(a.detail, 'high')) {
    for (const x of [-0.036, 0.036]) {
      for (const z of [-0.036, 0.036]) {
        a.cylinder('steel-zinc', 0.0028, 0.0014, 'y', [x, 0.0137, z], { segments: 6, minDetail: 'high' })
      }
    }
  }
  a.label('EDU ARM 4-DOF', '#eef2f7', [0, 0.01225, 0.069], 0.0062, TOP_ROTATION, { minDetail: 'medium' })
}

function buildArmTurntable(a: Assembler): void {
  a.cylinder('steel-dark', 0.046, 0.0025, 'y', [0, 0.00125, 0], { segments: 32 })
  a.cylinder('plastic-blue', 0.045, 0.009, 'y', [0, 0.0065, 0], { segments: 32 })
  for (const x of [-0.0255, 0.0255]) {
    for (const z of [-0.0255, 0.0255]) {
      a.cylinder('steel-dark', 0.0042, 0.0012, 'y', [x, 0.0112, z], { segments: 16, minDetail: 'medium' })
      a.cylinder('steel-zinc', 0.0024, 0.0022, 'y', [x, 0.0121, z], { segments: 6, minDetail: 'medium' })
    }
  }
  a.box('anodized-blue', [0.036, 0.005, 0.026], [0, 0.0135, 0], { radius: 0.001 })
  a.box('plastic-blue', [0.03, 0.034, 0.023], [0, 0.031, 0], { radius: 0.002 })
  a.box('epoxy-black', [0.016, 0.01, 0.0016], [0, 0.033, 0.0118], { radius: 0.0005, minDetail: 'medium' })
  a.label('SG90', '#eef2f7', [0, 0.0435, 0.01165], 0.0028, [0, 0, 0, 1], { minDetail: 'high' })
  a.box('anodized-blue', [0.044, 0.004, 0.03], [0, 0.05, 0], { radius: 0.0015 })
  for (const side of [-1, 1]) {
    a.box('aluminum-brushed', [0.0035, 0.041, 0.03], [side * 0.02065, 0.0695, 0], { radius: 0.002 })
    a.cylinder('steel-zinc', 0.0105, 0.0035, 'x', [side * 0.0234, 0.07, 0], { segments: 24 })
    a.cylinder('steel-dark', 0.0032, 0.0014, 'x', [side * 0.0256, 0.07, 0], { segments: 6, minDetail: 'medium' })
    if (visibleAtDetail(a.detail, 'high')) {
      for (const [dy, dz] of [
        [0.0044, 0.0044],
        [0.0044, -0.0044],
        [-0.0044, 0.0044],
        [-0.0044, -0.0044],
      ] as Array<[number, number]>) {
        a.cylinder('steel-dark', 0.0011, 0.001, 'x', [side * 0.02535, 0.07 + dy, dz], {
          segments: 8,
          minDetail: 'high',
        })
      }
    }
  }
}

function buildArmUpper(a: Assembler): void {
  a.cylinder('steel-zinc', 0.0174, 0.0364, 'x', [0, 0, 0], { segments: 28, name: 'shoulder-hub' })
  a.torus('anodized-blue', 0.0175, 0.0006, [0, 0, 0], {
    rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
    minDetail: 'high',
  })
  for (const side of [-1, 1]) {
    a.cylinder('steel-dark', 0.0045, 0.0006, 'x', [side * 0.01835, 0, 0], {
      segments: 6,
      minDetail: 'medium',
    })
  }
  a.box('aluminum-brushed', [0.02, 0.013, 0.128], [0, 0, 0.078], { radius: 0.0018 })
  if (visibleAtDetail(a.detail, 'medium')) {
    for (const side of [-1, 1]) {
      a.box('steel-dark', [0.0008, 0.0034, 0.096], [side * 0.0101, 0, 0.077], { minDetail: 'medium' })
    }
    a.box('steel-dark', [0.0055, 0.0007, 0.096], [0, 0.00665, 0.077], { minDetail: 'medium' })
  }
  a.box('anodized-blue', [0.0235, 0.0158, 0.015], [0, 0, 0.03], { radius: 0.0015, minDetail: 'medium' })
  if (visibleAtDetail(a.detail, 'high')) {
    for (const side of [-1, 1]) {
      a.cylinder('steel-zinc', 0.0022, 0.0014, 'x', [side * 0.0122, 0, 0.03], {
        segments: 8,
        minDetail: 'high',
      })
    }
  }
  a.box('anodized-blue', [0.031, 0.017, 0.018], [0, 0, 0.135], { radius: 0.0016 })
  for (const side of [-1, 1]) {
    a.box('anodized-blue', [0.004, 0.018, 0.026], [side * 0.015, 0, 0.149], {
      radius: 0.001,
      minDetail: 'medium',
    })
    a.cylinder('anodized-blue', 0.0165, 0.005, 'x', [side * 0.015, 0, 0.16], { segments: 28 })
    a.cylinder('steel-zinc', 0.0095, 0.0028, 'x', [side * 0.0178, 0, 0.16], { segments: 22 })
    a.cylinder('steel-dark', 0.003, 0.0014, 'x', [side * 0.0194, 0, 0.16], {
      segments: 6,
      minDetail: 'medium',
    })
    if (visibleAtDetail(a.detail, 'high')) {
      for (const [dy, dz] of [
        [0.0041, 0.0041],
        [0.0041, -0.0041],
        [-0.0041, 0.0041],
        [-0.0041, -0.0041],
      ] as Array<[number, number]>) {
        a.cylinder('steel-dark', 0.001, 0.001, 'x', [side * 0.0192, dy, 0.16 + dz], {
          segments: 8,
          minDetail: 'high',
        })
      }
    }
  }
}

function buildArmForearm(a: Assembler): void {
  a.cylinder('steel-zinc', 0.013, 0.024, 'x', [0, 0, 0], { segments: 26, name: 'elbow-hub' })
  for (const side of [-1, 1]) {
    a.cylinder('steel-dark', 0.0042, 0.0005, 'x', [side * 0.01205, 0, 0], {
      segments: 6,
      minDetail: 'medium',
    })
  }
  a.box('aluminum-brushed', [0.017, 0.011, 0.11], [0, 0, 0.068], { radius: 0.0016 })
  a.box('anodized-blue', [0.0195, 0.0132, 0.017], [0, 0, 0.0185], { radius: 0.0014 })
  if (visibleAtDetail(a.detail, 'high')) {
    a.cylinder('steel-zinc', 0.002, 0.0012, 'y', [0, 0.0074, 0.0185], { segments: 8, minDetail: 'high' })
  }
  if (visibleAtDetail(a.detail, 'medium')) {
    for (const side of [-1, 1]) {
      a.box('steel-dark', [0.0007, 0.003, 0.036], [side * 0.00855, 0, 0.045], { minDetail: 'medium' })
      a.box('steel-dark', [0.0007, 0.003, 0.034], [side * 0.00855, 0, 0.097], { minDetail: 'medium' })
    }
    a.box('steel-dark', [0.0045, 0.0006, 0.036], [0, 0.0056, 0.045], { minDetail: 'medium' })
    a.box('steel-dark', [0.0045, 0.0006, 0.034], [0, 0.0056, 0.097], { minDetail: 'medium' })
  }
  a.box('anodized-blue', [0.0185, 0.0122, 0.01], [0, 0, 0.072], { radius: 0.0012, minDetail: 'medium' })
  if (visibleAtDetail(a.detail, 'high')) {
    a.cylinder('steel-zinc', 0.002, 0.0012, 'y', [0, 0.0067, 0.072], { segments: 8, minDetail: 'high' })
  }
  a.box('anodized-blue', [0.0195, 0.0125, 0.014], [0, 0, 0.121], { radius: 0.0014 })
  if (visibleAtDetail(a.detail, 'high')) {
    a.cylinder('steel-zinc', 0.002, 0.0012, 'y', [0, 0.0068, 0.121], { segments: 8, minDetail: 'high' })
  }
  a.cylinder('anodized-blue', 0.0145, 0.026, 'x', [0, 0, 0.14], { segments: 28, name: 'wrist-hub' })
  if (visibleAtDetail(a.detail, 'high')) {
    a.cylinder('steel-zinc', 0.0022, 0.0014, 'y', [0, 0.0147, 0.14], { segments: 8, minDetail: 'high' })
  }
}

function buildArmGripper(a: Assembler): void {
  for (const side of [-1, 1]) {
    a.box('plastic-black', [0.003, 0.018, 0.022], [side * 0.0175, 0, 0.01], { radius: 0.001 })
    a.cylinder('steel-zinc', 0.0115, 0.0035, 'x', [side * 0.0182, 0, 0], { segments: 24 })
    a.cylinder('steel-dark', 0.0032, 0.0014, 'x', [side * 0.0203, 0, 0], {
      segments: 6,
      minDetail: 'medium',
    })
    if (visibleAtDetail(a.detail, 'high')) {
      for (const [dy, dz] of [
        [0.00495, 0.00495],
        [0.00495, -0.00495],
        [-0.00495, 0.00495],
        [-0.00495, -0.00495],
      ] as Array<[number, number]>) {
        a.cylinder('steel-dark', 0.001, 0.001, 'x', [side * 0.02005, dy, dz], {
          segments: 8,
          minDetail: 'high',
        })
      }
    }
  }
  a.box('plastic-black', [0.034, 0.018, 0.029], [0, 0, 0.0295], { radius: 0.002 })
  a.box('plastic-blue', [0.023, 0.014, 0.02], [0, 0.015, 0.028], { radius: 0.0012 })
  if (visibleAtDetail(a.detail, 'medium')) {
    for (const side of [-1, 1]) {
      a.box('plastic-blue', [0.0045, 0.0024, 0.02], [side * 0.0135, 0.0105, 0.028], {
        radius: 0.0008,
        minDetail: 'medium',
      })
    }
  }
  a.cylinder('plastic-white', 0.0032, 0.0022, 'y', [0, 0.0231, 0.028], {
    segments: 16,
    minDetail: 'medium',
  })
  a.box('plastic-white', [0.018, 0.0018, 0.0036], [0, 0.0232, 0.028], {
    radius: 0.0008,
    minDetail: 'medium',
  })
  a.cylinder('steel-dark', 0.001, 0.0008, 'y', [0, 0.0244, 0.028], { segments: 10, minDetail: 'high' })
  a.box('steel-dark', [0.022, 0.012, 0.004], [0, 0, 0.045], { radius: 0.001 })
  a.box('steel-zinc', [0.045, 0.0045, 0.0045], [0, 0.001, 0.0485], { radius: 0.0008 })
  for (const side of [-1, 1]) {
    a.box('anodized-blue', [0.011, 0.016, 0.013], [side * 0.0185, 0, 0.053], {
      radius: 0.0012,
      minDetail: 'medium',
    })
    a.box('aluminum-brushed', [0.004, 0.018, 0.0195], [side * 0.014, 0, 0.05425], { radius: 0.001 })
    a.box('rubber-black', [0.002, 0.014, 0.0145], [side * 0.011, 0, 0.05475], { radius: 0.0006 })
    if (visibleAtDetail(a.detail, 'high')) {
      a.cylinder('steel-zinc', 0.0022, 0.0012, 'y', [side * 0.0185, 0.0087, 0.052], {
        segments: 8,
        minDetail: 'high',
      })
    }
  }
}

function buildWorkpiece(materialId: string, isRed: boolean): (a: Assembler) => void {
  return (a) => {
    a.box(materialId, [0.04, 0.04, 0.04], [0, 0.02, 0], { radius: 0.002 })
    a.box('plastic-white', [0.012, 0.0006, 0.012], [0, 0.0403, 0], { minDetail: 'high' })
    if (visibleAtDetail(a.detail, 'high')) {
      a.label(isRed ? 'R' : 'B', '#f4f6f2', [0, 0.0412, 0], 0.008, TOP_ROTATION, {
        minDetail: 'high',
      })
    }
  }
}

function buildSortingBin(materialId: string, isRed: boolean): (a: Assembler) => void {
  return (a) => {
    a.box(materialId, [0.18, 0.004, 0.12], [0, 0.002, 0])
    a.box(materialId, [0.18, 0.05, 0.003], [0, 0.027, 0.0585])
    a.box(materialId, [0.18, 0.05, 0.003], [0, 0.027, -0.0585])
    a.box(materialId, [0.003, 0.05, 0.114], [-0.0885, 0.027, 0])
    a.box(materialId, [0.003, 0.05, 0.114], [0.0885, 0.027, 0])
    a.label(isRed ? 'RED' : 'BLUE', '#f4f6f2', [0, 0.053, 0.0602], 0.012, [0, 0, 0, 1], {
      minDetail: 'medium',
    })
  }
}

function buildWorkbench(a: Assembler): void {
  a.box('table-laminate', [1.2, 0.03, 0.6], [0, 0.735, 0], { radius: 0.004 })
  for (const x of [-0.56, 0.56]) {
    for (const z of [-0.26, 0.26]) {
      a.box('aluminum-brushed', [0.04, 0.72, 0.04], [x, 0.36, z])
      a.box('rubber-black', [0.06, 0.008, 0.06], [x, 0.004, z], { minDetail: 'medium' })
    }
  }
  a.box('aluminum-brushed', [1.12, 0.03, 0.03], [0, 0.25, 0.26])
  a.box('aluminum-brushed', [1.12, 0.03, 0.03], [0, 0.25, -0.26])
  a.box('steel-zinc', [1.08, 0.01, 0.52], [0, 0.25, 0], { minDetail: 'medium' })
}

/* ---------------------- Teaching electronics (D40) ------------------------- */

const DIP_PITCH = 0.00254
const DIP_ROW_SPACING = 0.00762
const DIP_BODY_WIDTH = 0.00635
const DIP_BODY_HEIGHT = 0.0033
const DIP_BODY_STANDOFF = 0.0016
const DIP_NOTCH_WIDTH = 0.0016
const DIP_NOTCH_DEPTH = 0.0012
const DIP_PIN_SIZE = 0.0005
const DIP_PIN_HEIGHT = 0.003
const DIP_SHOULDER_HEIGHT = 0.00045
const DIP_SHOULDER_Y = 0.003

interface DipBuildConfig {
  pinCount: number
  mainLabel: string
  mainLabelX: number
  mainLabelZ: number
  mainLabelHeight: number
}

function dipBodyLength(pinCount: number): number {
  return pinCount === 8 ? 0.0094 : 0.0193
}

function dipPinPosition(pinCount: number, pin: number): { x: number; z: number } {
  const perSide = pinCount / 2
  if (pin <= perSide) {
    return { x: -DIP_ROW_SPACING / 2, z: (pin - 1 - (perSide - 1) / 2) * DIP_PITCH }
  }
  const index = pin - perSide - 1
  return { x: DIP_ROW_SPACING / 2, z: ((perSide - 1) / 2 - index) * DIP_PITCH }
}

function dipPinNumberFor(pinCount: number, x: number, z: number): number {
  for (let pin = 1; pin <= pinCount; pin += 1) {
    const position = dipPinPosition(pinCount, pin)
    if (Math.abs(position.x - x) < 1e-7 && Math.abs(position.z - z) < 1e-7) {
      return pin
    }
  }
  return 0
}

function buildDipChip(a: Assembler, config: DipBuildConfig): void {
  const bodyLength = dipBodyLength(config.pinCount)
  const halfLength = bodyLength / 2
  const centerY = DIP_BODY_STANDOFF + DIP_BODY_HEIGHT / 2
  const topY = DIP_BODY_STANDOFF + DIP_BODY_HEIGHT
  const sideWidth = (DIP_BODY_WIDTH - DIP_NOTCH_WIDTH) / 2
  const sideX = DIP_NOTCH_WIDTH / 2 + sideWidth / 2

  a.box('epoxy-black', [sideWidth, DIP_BODY_HEIGHT, bodyLength], [-sideX, centerY, 0], { name: 'dip-body-left' })
  a.box('epoxy-black', [sideWidth, DIP_BODY_HEIGHT, bodyLength], [sideX, centerY, 0], { name: 'dip-body-right' })
  a.box(
    'epoxy-black',
    [DIP_NOTCH_WIDTH, DIP_BODY_HEIGHT, bodyLength - DIP_NOTCH_DEPTH],
    [0, centerY, DIP_NOTCH_DEPTH / 2],
    { name: 'dip-body-center' },
  )
  a.cylinder(
    'silkscreen-white',
    0.00035,
    0.00012,
    'y',
    [-0.0022, topY + 0.00006, -halfLength + 0.0015],
    { segments: 12, minDetail: 'medium', name: 'pin1-dimple' },
  )

  const portByPin = new Map<number, { id: string; x: number; z: number }>()
  for (const port of a.definition.ports) {
    if (port.kind !== 'electrical') continue
    const [x, , z] = port.local.position
    const pin = dipPinNumberFor(config.pinCount, x, z)
    if (pin === 0) {
      throw new Error(`${a.definition.ref.assetId} 端口 ${port.id} 不在 DIP-${config.pinCount} 引脚网格上`)
    }
    portByPin.set(pin, { id: port.id, x, z })
  }

  for (let pin = 1; pin <= config.pinCount; pin += 1) {
    const grid = dipPinPosition(config.pinCount, pin)
    const active = portByPin.get(pin)
    const x = active?.x ?? grid.x
    const z = active?.z ?? grid.z
    const key = active?.id ?? `nc-${pin}`
    const side = x < 0 ? -1 : 1
    const shoulderLength = Math.abs(x) - DIP_BODY_WIDTH / 2
    a.box('solder-silver', [DIP_PIN_SIZE, DIP_PIN_HEIGHT, DIP_PIN_SIZE], [x, DIP_PIN_HEIGHT / 2, z], {
      name: `pin-${key}`,
    })
    a.box(
      'solder-silver',
      [shoulderLength, DIP_SHOULDER_HEIGHT, DIP_PIN_SIZE],
      [side * (DIP_BODY_WIDTH / 2 + shoulderLength / 2), DIP_SHOULDER_Y, z],
      { name: `lead-${key}` },
    )
    if (active !== undefined) {
      a.label(active.id, '#f4f6f2', [side * 0.00225, topY + 0.00006, z], 0.00056, TOP_ROTATION, {
        minDetail: 'high',
        name: `pin-label-${active.id}`,
      })
    }
  }

  a.label(
    config.mainLabel,
    '#f4f6f2',
    [config.mainLabelX, topY + 0.00006, config.mainLabelZ],
    config.mainLabelHeight,
    TOP_ROTATION,
    { minDetail: 'medium', name: 'dip-main-label' },
  )
}

function buildDiode(a: Assembler): void {
  a.cylinder('band-orange', 0.00125, 0.004, 'x', [0, 0, 0], { name: 'diode-body' })
  a.cylinder('plastic-black', 0.00129, 0.00055, 'x', [0.00135, 0, 0], { name: 'diode-cathode-band' })
  for (const port of a.definition.ports) {
    if (port.kind !== 'electrical') continue
    const [x, , z] = port.local.position
    const sign = x < 0 ? -1 : 1
    const bodyEnd = 0.002
    const length = Math.abs(x) - bodyEnd
    a.cylinder('solder-silver', 0.00028, length, 'x', [sign * (bodyEnd + length / 2), 0, z], {
      segments: 10,
      name: `lead-${port.id}`,
    })
  }
  a.label('二极管', '#f4f6f2', [0, 0.00134, 0], 0.0006, TOP_ROTATION, {
    minDetail: 'medium',
    name: 'diode-main-label',
  })
  a.label('A', '#f4f6f2', [-0.0033, 0.00085, 0], 0.00045, TOP_ROTATION, {
    minDetail: 'high',
    name: 'diode-anode-label',
  })
  a.label('K', '#f4f6f2', [0.0033, 0.00085, 0], 0.00045, TOP_ROTATION, {
    minDetail: 'high',
    name: 'diode-cathode-label',
  })
}

function buildNpn(a: Assembler): void {
  a.cylinder('epoxy-black', 0.0021, 0.0048, 'y', [0, 0.0046, -0.0011], { name: 'npn-body-round' })
  a.box('epoxy-black', [0.0032, 0.0048, 0.0014], [0, 0.0046, 0.0003], { name: 'npn-body-flat' })
  for (const port of a.definition.ports) {
    if (port.kind !== 'electrical') continue
    const [x, , z] = port.local.position
    a.cylinder('solder-silver', 0.00025, 0.0024, 'y', [x, 0.0012, z], {
      segments: 10,
      name: `lead-${port.id}`,
    })
    a.label(port.id, '#f4f6f2', [x * 0.45, 0.00345, 0.00102], 0.0005, SIDE_VIEW_ROTATION, {
      minDetail: 'high',
      name: `pin-label-${port.id}`,
    })
  }
  a.label('三极管', '#f4f6f2', [0, 0.00625, 0.00102], 0.00052, SIDE_VIEW_ROTATION, {
    minDetail: 'medium',
    name: 'npn-main-label',
  })
  a.label('NPN', '#f4f6f2', [0, 0.00545, 0.00102], 0.00066, SIDE_VIEW_ROTATION, {
    minDetail: 'medium',
    name: 'npn-mark',
  })
  a.label('BCE', '#f4f6f2', [0, 0.00462, 0.00102], 0.00062, SIDE_VIEW_ROTATION, {
    minDetail: 'medium',
    name: 'npn-pin-order',
  })
}

function buildLogicGate(a: Assembler): void {
  buildDipChip(a, { pinCount: 14, mainLabel: '逻辑门', mainLabelX: 0.0009, mainLabelZ: 0.0025, mainLabelHeight: 0.00092 })
}

function buildDFlipFlop(a: Assembler): void {
  buildDipChip(a, { pinCount: 14, mainLabel: 'D 触发器', mainLabelX: 0.0007, mainLabelZ: 0.0025, mainLabelHeight: 0.00072 })
}

function buildCounter2Bit(a: Assembler): void {
  buildDipChip(a, { pinCount: 14, mainLabel: '计数器', mainLabelX: 0.0009, mainLabelZ: 0.003, mainLabelHeight: 0.00092 })
}

function buildDecoder2To4(a: Assembler): void {
  buildDipChip(a, { pinCount: 14, mainLabel: '译码器', mainLabelX: 0.0009, mainLabelZ: 0.0015, mainLabelHeight: 0.00092 })
}

function buildOpamp(a: Assembler): void {
  buildDipChip(a, { pinCount: 8, mainLabel: '运放', mainLabelX: 0.0004, mainLabelZ: 0, mainLabelHeight: 0.00095 })
}

type Builder = (a: Assembler) => void

const BUILDERS: Record<string, Builder> = {
  'visual-esp32-devkit-v1': buildEsp32,
  'esp32-devkit-v1': buildEsp32,
  'visual-breadboard-830': buildBreadboard,
  'breadboard-830': buildBreadboard,
  'visual-resistor-1k-1pct': buildResistor(['band-brown', 'plastic-black', 'plastic-black', 'band-brown', 'band-brown']),
  'visual-resistor-220-1pct': buildResistor(['plastic-red', 'plastic-red', 'plastic-black', 'plastic-black', 'band-brown']),
  'resistor-1k-1pct': buildResistor(['band-brown', 'plastic-black', 'plastic-black', 'band-brown', 'band-brown']),
  'resistor-220-1pct': buildResistor(['plastic-red', 'plastic-red', 'plastic-black', 'plastic-black', 'band-brown']),
  'visual-capacitor-100uf': buildCapacitor,
  'capacitor-100uf': buildCapacitor,
  'visual-inductor-10mh': buildInductor,
  'inductor-10mh': buildInductor,
  'visual-toggle-switch': buildToggleSwitch,
  'toggle-switch': buildToggleSwitch,
  'visual-potentiometer-10k': buildPotentiometer,
  'potentiometer-10k': buildPotentiometer,
  'visual-led-5mm-red': buildLed,
  'led-5mm-red': buildLed,
  'visual-bench-power-supply-30v-3a': buildBenchSupply,
  'bench-power-supply-30v-3a': buildBenchSupply,
  'visual-signal-generator': buildSignalGenerator,
  'signal-generator': buildSignalGenerator,
  'visual-battery-pack-4aa-6v': buildBatteryPack,
  'battery-pack-4aa-6v': buildBatteryPack,
  'visual-dc-motor-tt-6v': buildTtMotor,
  'dc-motor-tt-6v': buildTtMotor,
  'visual-dc-motor-n20-6v': buildN20Motor,
  'dc-motor-n20-6v': buildN20Motor,
  'visual-robot-wheel-65mm': (a) => buildWheel(a, a.definition),
  'robot-wheel-65mm': (a) => buildWheel(a, a.definition),
  'visual-robot-drive-module': buildDriveModule,
  'robot-drive-module': buildDriveModule,
  'visual-tracking-sensor-tcrt5000': buildTcrt5000,
  'tracking-sensor-tcrt5000': buildTcrt5000,
  'visual-motor-driver-tb6612fng': buildTb6612,
  'motor-driver-tb6612fng': buildTb6612,
  'visual-tracking-robot-2wd': buildRobotChassis,
  'tracking-robot-2wd': buildRobotChassis,
  'visual-line-track-mat': buildTrack,
  'line-track-mat': buildTrack,
  'visual-conveyor-belt-1000': buildConveyor,
  'conveyor-belt-1000': buildConveyor,
  'visual-color-sensor-tcs34725': buildColorSensor,
  'color-sensor-tcs34725': buildColorSensor,
  'visual-servo-sg90': buildServo,
  'servo-sg90': buildServo,
  'visual-robot-arm-4dof': buildArmBase,
  'robot-arm-4dof': buildArmBase,
  'visual-arm-turntable': buildArmTurntable,
  'arm-turntable': buildArmTurntable,
  'visual-arm-upper-link': buildArmUpper,
  'arm-upper-link': buildArmUpper,
  'visual-arm-forearm-link': buildArmForearm,
  'arm-forearm-link': buildArmForearm,
  'visual-arm-gripper': buildArmGripper,
  'arm-gripper': buildArmGripper,
  'visual-workpiece-red-40mm': buildWorkpiece('plastic-red', true),
  'workpiece-red-40mm': buildWorkpiece('plastic-red', true),
  'visual-workpiece-blue-40mm': buildWorkpiece('plastic-blue', false),
  'workpiece-blue-40mm': buildWorkpiece('plastic-blue', false),
  'visual-sorting-bin-red': buildSortingBin('plastic-red', true),
  'sorting-bin-red': buildSortingBin('plastic-red', true),
  'visual-sorting-bin-blue': buildSortingBin('plastic-blue', false),
  'sorting-bin-blue': buildSortingBin('plastic-blue', false),
  'visual-industrial-workbench-1200': buildWorkbench,
  'industrial-workbench-1200': buildWorkbench,
  'visual-diode': buildDiode,
  diode: buildDiode,
  'visual-npn': buildNpn,
  npn: buildNpn,
  'visual-opamp': buildOpamp,
  opamp: buildOpamp,
  'visual-logic-gate': buildLogicGate,
  'logic-gate': buildLogicGate,
  'visual-d-flip-flop': buildDFlipFlop,
  'd-flip-flop': buildDFlipFlop,
  'visual-counter-2bit': buildCounter2Bit,
  'counter-2bit': buildCounter2Bit,
  'visual-decoder-2to4': buildDecoder2To4,
  'decoder-2to4': buildDecoder2To4,
}

function resolveBuilder(definition: DeviceDefinition): Builder | null {
  for (const visual of definition.visuals) {
    const builder = BUILDERS[visual.assetId]
    if (builder !== undefined) return builder
  }
  return BUILDERS[definition.ref.assetId] ?? null
}

/* ------------------------------ Generic fallback --------------------------- */

function genericDimensions(definition: DeviceDefinition): { size: Vec3; center: Vec3 } {
  const parameters = definition.parameters
  const width = firstNumericParameter(parameters, ['widthM', 'width', 'sizeXM', 'boardWidthM'], NaN)
  const height = firstNumericParameter(parameters, ['heightM', 'height', 'thicknessM', 'boardHeightM'], NaN)
  const depth = firstNumericParameter(parameters, ['depthM', 'depth', 'lengthM', 'sizeZM'], NaN)
  if (Number.isFinite(width) && Number.isFinite(height) && Number.isFinite(depth)) {
    return { size: [width, height, depth], center: [0, height / 2, 0] }
  }
  const xs: number[] = []
  const ys: number[] = []
  const zs: number[] = []
  for (const port of definition.ports) {
    xs.push(port.local.position[0])
    ys.push(port.local.position[1])
    zs.push(port.local.position[2])
  }
  if (xs.length >= 2) {
    const minX = Math.min(...xs)
    const maxX = Math.max(...xs)
    const minY = Math.min(...ys)
    const maxY = Math.max(...ys)
    const minZ = Math.min(...zs)
    const maxZ = Math.max(...zs)
    const margin = 0.006
    const size: Vec3 = [
      Math.max(0.008, maxX - minX + margin * 2),
      Math.max(0.006, Math.max(maxY - minY, 0.004) + margin),
      Math.max(0.008, maxZ - minZ + margin * 2),
    ]
    const center: Vec3 = [(minX + maxX) / 2, (minY + maxY) / 2 + 0.001, (minZ + maxZ) / 2]
    return { size, center }
  }
  return { size: [0.035, 0.006, 0.06], center: [0, 0.003, 0] }
}

function paletteColorFor(key: string): string {
  let hash = 0
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0
  }
  const palette = ['pcb-blue', 'fr4-green', 'pcb-driver-blue', 'plastic-blue', 'fr4-dark']
  return palette[hash % palette.length] ?? 'pcb-blue'
}

function buildGeneric(definition: DeviceDefinition, a: Assembler): void {
  const assetId = definition.ref.assetId.toLowerCase()
  const parameters = definition.parameters
  if (assetId.includes('esp32') || assetId.includes('board')) {
    const { size, center } = genericDimensions(definition)
    const [w, h, d] = size
    a.box('fr4-green', [w, h, d], center, { radius: Math.min(0.002, h * 0.3) })
    const pins = definition.ports.filter((port) => port.kind === 'electrical')
    for (const port of pins) {
      const [x, y, z] = port.local.position
      a.box('pad-gold', [Math.min(0.004, w * 0.2), 0.0012, 0.0016], [x, y, z])
    }
    a.box('epoxy-black', [w * 0.38, h * 0.5, d * 0.35], [center[0], center[1] + h * 0.35, center[2] - d * 0.15], {
      minDetail: 'medium',
    })
    a.box('aluminum-brushed', [w * 0.3, h * 0.2, d * 0.26], [center[0], center[1] + h * 0.65, center[2] - d * 0.15], {
      minDetail: 'medium',
    })
    return
  }
  if (assetId.includes('wheel')) {
    const radius = numericParameter(parameters, 'radius', numericParameter(parameters, 'diameterM', 0.024) / 2)
    const width = numericParameter(parameters, 'width', numericParameter(parameters, 'widthM', radius * 0.8))
    a.cylinder('rubber-black', radius, width, 'x')
    a.cylinder('chassis-yellow', radius * 0.5, width * 1.05, 'x')
    return
  }
  if (assetId.includes('motor')) {
    const radius = numericParameter(parameters, 'radius', 0.012)
    const length = numericParameter(parameters, 'length', numericParameter(parameters, 'overallLengthM', 0.048))
    a.box('plastic-yellow', [radius * 2, radius * 2, length * 0.45], [0, 0, 0], { radius: 0.001 })
    a.cylinder('steel-zinc', radius * 0.85, length * 0.55, 'z', [0, 0, -length * 0.35])
    a.cylinder('steel-zinc', radius * 0.18, length * 0.25, 'z', [0, 0, length * 0.3])
    return
  }
  if (assetId.includes('sensor')) {
    const width = numericParameter(parameters, 'widthM', 0.0102)
    const depth = numericParameter(parameters, 'depthM', 0.032)
    a.box('pcb-blue', [width, 0.0016, depth], [0, -0.0008, 0], { radius: 0.0005 })
    for (const port of definition.ports) {
      if (port.kind !== 'electrical') continue
      a.box('pad-gold', [0.0012, 0.0012, 0.0012], [port.local.position[0], 0.009, port.local.position[2]])
    }
    a.box('epoxy-black', [width * 0.6, 0.004, depth * 0.25], [0, -0.0036, depth * 0.25], { minDetail: 'medium' })
    return
  }
  const { size, center } = genericDimensions(definition)
  const [w, h, d] = size
  const materialId = paletteColorFor(definition.ref.assetId)
  a.box(materialId, [w, h, d], center, { radius: Math.min(0.003, Math.min(w, h, d) * 0.25) })
  for (const port of definition.ports) {
    if (port.kind === 'electrical') {
      a.box('pad-gold', [0.0017, 0.0014, 0.0017], [
        port.local.position[0],
        port.local.position[1] + 0.0004,
        port.local.position[2],
      ])
    } else if (port.mount !== undefined) {
      a.box('pad-gold', [0.003, 0.001, 0.003], port.local.position)
    }
  }
  const annotation = annotationText(definition, [])
  if (annotation !== null && visibleAtDetail(a.detail, 'high')) {
    a.label(definition.ref.assetId.slice(0, 18), '#f4f6f2', [center[0], center[1] + h / 2 + 0.0004, center[2]], 0.003, TOP_ROTATION, {
      minDetail: 'high',
    })
  }
}

export function buildBuiltinVisual(
  definition: DeviceDefinition,
  detail: DetailLevel,
  scope: ResourceScope,
): BuiltinVisualResult {
  const assembler = new Assembler(scope, detail, definition)
  const builder = resolveBuilder(definition)
  if (builder !== null) {
    builder(assembler)
  } else {
    buildGeneric(definition, assembler)
  }
  return {
    group: assembler.group,
    control: assembler.control,
    indicators: assembler.indicators,
    ownedMaterials: assembler.ownedMaterials,
    display: assembler.display,
  }
}

export function hasBuiltinVisual(definition: DeviceDefinition): boolean {
  return resolveBuilder(definition) !== null
}

export function portLabel(definition: DeviceDefinition, portId: string): string {
  return portDisplayLabel(definition, portId)
}
