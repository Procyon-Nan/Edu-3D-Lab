import type { Pose, Vec3 } from '@edu/contracts'

export type Quat = [number, number, number, number]

export const IDENTITY_ROTATION: Quat = [0, 0, 0, 1]

export function identityPose(): Pose {
  return { position: [0, 0, 0], rotation: [0, 0, 0, 1] }
}

export function clonePose(value: Pose): Pose {
  return {
    position: [value.position[0], value.position[1], value.position[2]],
    rotation: [
      value.rotation[0],
      value.rotation[1],
      value.rotation[2],
      value.rotation[3],
    ],
  }
}

export function addVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

export function subVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

export function scaleVec3(value: Vec3, factor: number): Vec3 {
  return [value[0] * factor, value[1] * factor, value[2] * factor]
}

export function lengthVec3(value: Vec3): number {
  return Math.hypot(value[0], value[1], value[2])
}

export function distanceVec3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

export function dotVec3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

export function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
}

export function normalizeVec3(value: Vec3): Vec3 {
  const len = lengthVec3(value)
  return [value[0] / len, value[1] / len, value[2] / len]
}

export function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ]
}

export function quatConjugate(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]]
}

export function quatNormalize(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3])
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len]
}

export function rotateVec(q: Quat, value: Vec3): Vec3 {
  const rotated = quatMul(quatMul(q, [value[0], value[1], value[2], 0]), quatConjugate(q))
  return [rotated[0], rotated[1], rotated[2]]
}

export function quatFromAxisAngle(axis: Vec3, angle: number): Quat {
  const normalized = normalizeVec3(axis)
  const half = angle / 2
  const sin = Math.sin(half)
  return [normalized[0] * sin, normalized[1] * sin, normalized[2] * sin, Math.cos(half)]
}

export function rotationX(angle: number): Quat {
  return quatFromAxisAngle([1, 0, 0], angle)
}

export function rotationY(angle: number): Quat {
  return quatFromAxisAngle([0, 1, 0], angle)
}

export function rotationZ(angle: number): Quat {
  return quatFromAxisAngle([0, 0, 1], angle)
}

export function composePose(parent: Pose, child: Pose): Pose {
  const rotated = rotateVec(parent.rotation as Quat, child.position)
  return {
    position: addVec3(parent.position, rotated),
    rotation: quatMul(parent.rotation as Quat, child.rotation as Quat),
  }
}

export function invertPose(value: Pose): Pose {
  const inverseRotation = quatConjugate(value.rotation as Quat)
  const inversePosition = rotateVec(inverseRotation, scaleVec3(value.position, -1))
  return { position: inversePosition, rotation: inverseRotation }
}

export function transformPoint(pose: Pose, point: Vec3): Vec3 {
  return addVec3(pose.position, rotateVec(pose.rotation as Quat, point))
}

export function inverseTransformPoint(pose: Pose, point: Vec3): Vec3 {
  return rotateVec(quatConjugate(pose.rotation as Quat), subVec3(point, pose.position))
}

export type AxisName = 'x' | 'y' | 'z'

/** 将关节局部 +Z 轴旋转到指定轴所需的正交旋转。 */
export function axisFrameRotation(axis: AxisName): Quat {
  if (axis === 'x') return rotationY(Math.PI / 2)
  if (axis === 'y') return rotationX(-Math.PI / 2)
  return [...IDENTITY_ROTATION]
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI
}
