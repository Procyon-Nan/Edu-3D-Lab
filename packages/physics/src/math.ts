import type { Pose, Vec3 } from '@edu/contracts'
import { quatFromAxisAngle } from '@edu/device-model'

export interface RapierVector {
  x: number
  y: number
  z: number
}

export interface RapierRotation {
  x: number
  y: number
  z: number
  w: number
}

/** 将 Rapier 关节自由轴 X 对齐到运行锚点 +Z 的局部旋转。 */
export const JOINT_FRAME_ALIGNMENT = quatFromAxisAngle([0, 1, 0], -Math.PI / 2)

export function addVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

export function subVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

export function scaleVec3(v: Vec3, scale: number): Vec3 {
  return [v[0] * scale, v[1] * scale, v[2] * scale]
}

export function dotVec3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

export function distanceVec3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

export function toRapierVector(v: Vec3): RapierVector {
  return { x: v[0], y: v[1], z: v[2] }
}

export function toRapierRotation(rotation: Pose['rotation']): RapierRotation {
  return { x: rotation[0], y: rotation[1], z: rotation[2], w: rotation[3] }
}

export function fromRapierRotation(rotation: RapierRotation): Pose['rotation'] {
  return [rotation.x, rotation.y, rotation.z, rotation.w]
}

export function readNumber(value: unknown, key: string): number | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined
  }
  const record = value as Record<string, unknown>
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    return undefined
  }
  const item = record[key]
  return typeof item === 'number' && Number.isFinite(item) ? item : undefined
}

export function readString(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined
  }
  const record = value as Record<string, unknown>
  const item = record[key]
  return typeof item === 'string' ? item : undefined
}

export function readVec3(value: unknown, key: string): Vec3 | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined
  }
  const record = value as Record<string, unknown>
  const item = record[key]
  if (!Array.isArray(item) || item.length !== 3) {
    return undefined
  }
  const [x, y, z] = item
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof z !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(z)
  ) {
    return undefined
  }
  return [x, y, z]
}
