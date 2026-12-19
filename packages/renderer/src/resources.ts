import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { BUILTIN_MATERIALS, DETAIL_TIERS } from './palette'
import type { DetailLevel } from './types'

interface RefEntry<T> {
  value: T
  refs: number
}

interface GlbEntry {
  url: string
  refs: number
  scene: THREE.Group | null
  promise: Promise<THREE.Group>
}

export interface TextureFactoryContext {
  maxAnisotropy: number
  maxTextureSize: number
}

export class ResourceScope {
  private readonly materials = new Map<string, THREE.Material>()
  private readonly geometries = new Map<string, THREE.BufferGeometry>()
  private readonly textures = new Map<string, THREE.Texture>()
  private readonly glbUrls = new Set<string>()
  private released = false

  constructor(
    private readonly store: ResourceStore,
    private readonly version: string,
    private readonly detail: DetailLevel,
  ) {}

  material(id: string): THREE.Material {
    const existing = this.materials.get(id)
    if (existing !== undefined) return existing
    const spec = BUILTIN_MATERIALS[id]
    if (spec === undefined) {
      throw new Error(`材质 "${id}" 未在内置材质表中定义`)
    }
    const material = this.store.acquireMaterial(
      `${this.version}|${this.detail}|${id}`,
      () => buildMaterial(spec),
    )
    this.materials.set(id, material)
    return material
  }

  geometry(key: string, factory: () => THREE.BufferGeometry): THREE.BufferGeometry {
    const existing = this.geometries.get(key)
    if (existing !== undefined) return existing
    const geometry = this.store.acquireGeometry(
      `${this.version}|${this.detail}|${key}`,
      factory,
    )
    this.geometries.set(key, geometry)
    return geometry
  }

  texture(key: string, factory: (context: TextureFactoryContext) => THREE.Texture): THREE.Texture {
    const existing = this.textures.get(key)
    if (existing !== undefined) return existing
    const tier = DETAIL_TIERS[this.detail]
    const texture = this.store.acquireTexture(
      `${this.version}|${this.detail}|${key}`,
      () => factory({
        maxAnisotropy: this.store.maxAnisotropy,
        maxTextureSize: tier.maxTextureSize,
      }),
    )
    this.textures.set(key, texture)
    return texture
  }

  async glb(url: string): Promise<THREE.Group> {
    const scene = await this.store.acquireGlb(url)
    if (this.released) {
      this.store.releaseGlb(url)
      throw new Error(`资源作用域已释放，不能继续加载 "${url}"`)
    }
    this.glbUrls.add(url)
    return scene
  }

  release(): void {
    if (this.released) return
    this.released = true
    for (const id of this.materials.keys()) {
      this.store.releaseMaterial(`${this.version}|${this.detail}|${id}`)
    }
    for (const key of this.geometries.keys()) {
      this.store.releaseGeometry(`${this.version}|${this.detail}|${key}`)
    }
    for (const key of this.textures.keys()) {
      this.store.releaseTexture(`${this.version}|${this.detail}|${key}`)
    }
    for (const url of this.glbUrls) {
      this.store.releaseGlb(url)
    }
    this.materials.clear()
    this.geometries.clear()
    this.textures.clear()
    this.glbUrls.clear()
  }
}

function buildMaterial(spec: (typeof BUILTIN_MATERIALS)[string]): THREE.Material {
  const parameters: THREE.MeshPhysicalMaterialParameters = {
    color: spec.color,
    metalness: spec.metalness,
    roughness: spec.roughness,
  }
  if (spec.opacity !== undefined && spec.opacity < 1) {
    parameters.transparent = true
    parameters.opacity = spec.opacity
  }
  if (spec.clearcoat !== undefined) parameters.clearcoat = spec.clearcoat
  if (spec.clearcoatRoughness !== undefined) {
    parameters.clearcoatRoughness = spec.clearcoatRoughness
  }
  if (spec.emissive !== undefined) parameters.emissive = spec.emissive
  if (spec.emissiveIntensity !== undefined) {
    parameters.emissiveIntensity = spec.emissiveIntensity
  }
  return new THREE.MeshPhysicalMaterial(parameters)
}

export class ResourceStore {
  private readonly materials = new Map<string, RefEntry<THREE.Material>>()
  private readonly geometries = new Map<string, RefEntry<THREE.BufferGeometry>>()
  private readonly textures = new Map<string, RefEntry<THREE.Texture>>()
  private readonly glbs = new Map<string, GlbEntry>()
  private readonly loader = new GLTFLoader()
  maxAnisotropy = 4

  createScope(version: string, detail: DetailLevel): ResourceScope {
    return new ResourceScope(this, version, detail)
  }

  acquireMaterial(key: string, factory: () => THREE.Material): THREE.Material {
    let entry = this.materials.get(key)
    if (entry === undefined) {
      entry = { value: factory(), refs: 0 }
      this.materials.set(key, entry)
    }
    entry.refs += 1
    return entry.value
  }

  releaseMaterial(key: string): void {
    const entry = this.materials.get(key)
    if (entry === undefined) return
    entry.refs -= 1
    if (entry.refs <= 0) {
      entry.value.dispose()
      this.materials.delete(key)
    }
  }

  acquireGeometry(key: string, factory: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let entry = this.geometries.get(key)
    if (entry === undefined) {
      entry = { value: factory(), refs: 0 }
      this.geometries.set(key, entry)
    }
    entry.refs += 1
    return entry.value
  }

  releaseGeometry(key: string): void {
    const entry = this.geometries.get(key)
    if (entry === undefined) return
    entry.refs -= 1
    if (entry.refs <= 0) {
      entry.value.dispose()
      this.geometries.delete(key)
    }
  }

  acquireTexture(key: string, factory: () => THREE.Texture): THREE.Texture {
    let entry = this.textures.get(key)
    if (entry === undefined) {
      entry = { value: factory(), refs: 0 }
      this.textures.set(key, entry)
    }
    entry.refs += 1
    return entry.value
  }

  releaseTexture(key: string): void {
    const entry = this.textures.get(key)
    if (entry === undefined) return
    entry.refs -= 1
    if (entry.refs <= 0) {
      entry.value.dispose()
      this.textures.delete(key)
    }
  }

  async acquireGlb(url: string): Promise<THREE.Group> {
    let entry = this.glbs.get(url)
    if (entry === undefined) {
      const created: GlbEntry = {
        url,
        refs: 0,
        scene: null,
        promise: undefined as unknown as Promise<THREE.Group>,
      }
      created.promise = this.loader
        .loadAsync(url)
        .then((gltf) => {
          created.scene = gltf.scene
          if (created.refs <= 0) {
            disposeGlbScene(gltf.scene)
            this.glbs.delete(url)
          }
          return gltf.scene
        })
        .catch((error: unknown) => {
          this.glbs.delete(url)
          throw error
        })
      this.glbs.set(url, created)
      entry = created
    }
    entry.refs += 1
    return entry.promise
  }

  releaseGlb(url: string): void {
    const entry = this.glbs.get(url)
    if (entry === undefined) return
    entry.refs -= 1
    if (entry.refs <= 0 && entry.scene !== null) {
      disposeGlbScene(entry.scene)
      this.glbs.delete(url)
    }
  }

  dispose(): void {
    for (const entry of this.materials.values()) entry.value.dispose()
    for (const entry of this.geometries.values()) entry.value.dispose()
    for (const entry of this.textures.values()) entry.value.dispose()
    for (const entry of this.glbs.values()) {
      if (entry.scene !== null) disposeGlbScene(entry.scene)
    }
    this.materials.clear()
    this.geometries.clear()
    this.textures.clear()
    this.glbs.clear()
  }
}

function disposeGlbScene(scene: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  scene.traverse((item) => {
    const renderable = item as THREE.Mesh
    if (renderable.geometry !== undefined && renderable.geometry !== null) {
      geometries.add(renderable.geometry)
    }
    const material = renderable.material as THREE.Material | THREE.Material[] | undefined
    if (material === undefined) return
    const list = Array.isArray(material) ? material : [material]
    for (const entry of list) {
      materials.add(entry)
      for (const value of Object.values(entry as unknown as Record<string, unknown>)) {
        if (value instanceof THREE.Texture) textures.add(value)
      }
    }
  })
  geometries.forEach((geometry) => geometry.dispose())
  textures.forEach((texture) => texture.dispose())
  materials.forEach((material) => material.dispose())
}
