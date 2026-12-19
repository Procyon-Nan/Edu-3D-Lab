import type { Pose, Vec3 } from '@edu/contracts'

const DEGREE = Math.PI / 180

export function identityPose(): Pose {
  return { position: [0, 0, 0], rotation: [0, 0, 0, 1] }
}

export function clonePose(pose: Pose): Pose {
  return {
    position: [...pose.position] as Vec3,
    rotation: [...pose.rotation] as [number, number, number, number],
  }
}

export function quaternionFromEulerDegrees(
  rx: number,
  ry: number,
  rz: number,
): [number, number, number, number] {
  const x = (rx * DEGREE) / 2
  const y = (ry * DEGREE) / 2
  const z = (rz * DEGREE) / 2
  const cx = Math.cos(x)
  const sx = Math.sin(x)
  const cy = Math.cos(y)
  const sy = Math.sin(y)
  const cz = Math.cos(z)
  const sz = Math.sin(z)
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ]
}

export function eulerDegreesFromQuaternion(
  quaternion: readonly [number, number, number, number],
): [number, number, number] {
  const length = Math.hypot(quaternion[0], quaternion[1], quaternion[2], quaternion[3])
  const x = length === 0 ? 0 : quaternion[0] / length
  const y = length === 0 ? 0 : quaternion[1] / length
  const z = length === 0 ? 0 : quaternion[2] / length
  const w = length === 0 ? 1 : quaternion[3] / length
  const m11 = 1 - 2 * (y * y + z * z)
  const m12 = 2 * (x * y - w * z)
  const m13 = 2 * (x * z + w * y)
  const m23 = 2 * (y * z - w * x)
  const m33 = 1 - 2 * (x * x + y * y)
  const clamped = Math.min(1, Math.max(-1, m13))
  const ry = Math.asin(clamped)
  if (Math.abs(m13) < 0.9999999) {
    const rx = Math.atan2(-m23, m33)
    const rz = Math.atan2(-m12, m11)
    return [rx / DEGREE, ry / DEGREE, rz / DEGREE]
  }
  const rx = Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + z * z))
  return [rx / DEGREE, ry / DEGREE, 0]
}
