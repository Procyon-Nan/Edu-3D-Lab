import * as THREE from 'three/webgpu'
import type { Pose, Vec3 } from '@edu/contracts'

export const IDENTITY_POSE: Pose = {
  position: [0, 0, 0],
  rotation: [0, 0, 0, 1],
}

export function vec3(values: Vec3): THREE.Vector3 {
  return new THREE.Vector3(values[0], values[1], values[2])
}

export function toVec3(vector: THREE.Vector3): Vec3 {
  return [vector.x, vector.y, vector.z]
}

export function applyPoseToObject(object: THREE.Object3D, pose: Pose): void {
  object.position.set(pose.position[0], pose.position[1], pose.position[2])
  const [x, y, z, w] = pose.rotation
  object.quaternion.set(x, y, z, w).normalize()
  object.updateMatrix()
}

export function matrixFromPose(pose: Pose, target = new THREE.Matrix4()): THREE.Matrix4 {
  const [x, y, z, w] = pose.rotation
  const rotation = new THREE.Quaternion(x, y, z, w).normalize()
  const position = new THREE.Vector3(pose.position[0], pose.position[1], pose.position[2])
  return target.compose(position, rotation, new THREE.Vector3(1, 1, 1))
}

export function quaternionFromPose(pose: Pose): THREE.Quaternion {
  const [x, y, z, w] = pose.rotation
  return new THREE.Quaternion(x, y, z, w).normalize()
}

export function worldToScreen(
  camera: THREE.Camera,
  width: number,
  height: number,
  point: THREE.Vector3,
): { x: number, y: number, visible: boolean } {
  const projected = point.clone().project(camera)
  return {
    x: (projected.x * 0.5 + 0.5) * width,
    y: (-projected.y * 0.5 + 0.5) * height,
    visible: projected.z >= -1 && projected.z <= 1,
  }
}

export function canvasLocalPoint(
  canvas: HTMLCanvasElement,
  event: { clientX: number, clientY: number },
): { x: number, y: number } {
  const rect = canvas.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function darkenColor(color: string, factor: number): THREE.Color {
  const result = new THREE.Color(color)
  result.multiplyScalar(factor)
  return result
}

export function disposeObjectResources(
  root: THREE.Object3D,
  disposeMaterials: boolean,
): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  root.traverse((item) => {
    const mesh = item as THREE.Mesh
    if (mesh.geometry !== undefined && mesh.geometry !== null) {
      geometries.add(mesh.geometry)
    }
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(material)) {
      material.forEach((entry) => materials.add(entry))
    } else if (material !== undefined) {
      materials.add(material)
    }
  })
  geometries.forEach((geometry) => geometry.dispose())
  if (disposeMaterials) {
    materials.forEach((material) => material.dispose())
  }
}
