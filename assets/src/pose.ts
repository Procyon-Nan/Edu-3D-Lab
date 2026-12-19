import type { Pose, Vec3 } from '@edu/contracts'

export type Quat = [number, number, number, number]

export const IDENTITY_ROTATION: Quat = [0, 0, 0, 1]
export const IDENTITY_POSE: Pose = { position: [0, 0, 0], rotation: [0, 0, 0, 1] }

export function pose(position: Vec3, rotation: Quat = IDENTITY_ROTATION): Pose {
  return { position: [...position] as Vec3, rotation: [...rotation] as Quat }
}

export function addVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

export function subVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

export function scaleVec3(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s]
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

export function lengthVec3(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2])
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = lengthVec3(v)
  return [v[0] / len, v[1] / len, v[2] / len]
}

export function quatFromAxisAngle(axis: Vec3, angle: number): Quat {
  const n = normalizeVec3(axis)
  const half = angle / 2
  const s = Math.sin(half)
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(half)]
}

export function quatMul(a: Quat, b: Quat): Quat {
  const ax = a[0]
  const ay = a[1]
  const az = a[2]
  const aw = a[3]
  const bx = b[0]
  const by = b[1]
  const bz = b[2]
  const bw = b[3]
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

export function quatConjugate(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]]
}

export function quatNormalize(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3])
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len]
}

export function rotateVec(q: Quat, v: Vec3): Vec3 {
  const qv: Quat = [v[0], v[1], v[2], 0]
  const r = quatMul(quatMul(q, qv), quatConjugate(q))
  return [r[0], r[1], r[2]]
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

export function lookAtPose(eye: Vec3, target: Vec3, up: Vec3 = [0, 1, 0]): Pose {
  const forward = normalizeVec3(subVec3(target, eye))
  const right = normalizeVec3(crossVec3(forward, up))
  const correctedUp = crossVec3(right, forward)
  const back = scaleVec3(forward, -1)

  const m00 = right[0]
  const m01 = correctedUp[0]
  const m02 = back[0]
  const m10 = right[1]
  const m11 = correctedUp[1]
  const m12 = back[1]
  const m20 = right[2]
  const m21 = correctedUp[2]
  const m22 = back[2]

  const trace = m00 + m11 + m22
  let q: Quat
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4]
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2
    q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2
    q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s]
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2
    q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s]
  }

  return { position: [...eye] as Vec3, rotation: quatNormalize(q) }
}

export const ROT_X_NEG_90 = rotationX(-Math.PI / 2)
export const ROT_Y_POS_90 = rotationY(Math.PI / 2)
export const ROT_Y_NEG_90 = rotationY(-Math.PI / 2)
export const ROT_Z_POS_90 = rotationZ(Math.PI / 2)
export const ROT_180_Y = rotationY(Math.PI)
