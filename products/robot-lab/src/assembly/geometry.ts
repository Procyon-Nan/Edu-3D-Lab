import type { Pose, Vec3 } from '@edu/contracts'

export type Quat = [number, number, number, number]

export const IDENTITY_QUATERNION: Quat = [0, 0, 0, 1]
export const IDENTITY_POSE: Pose = { position: [0, 0, 0], rotation: [0, 0, 0, 1] }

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

export function createPose(position: Vec3, rotation: Quat = IDENTITY_QUATERNION): Pose {
  return {
    position: [position[0], position[1], position[2]],
    rotation: [rotation[0], rotation[1], rotation[2], rotation[3]],
  }
}

export function normalizeVec3(vector: Vec3): Vec3 {
  const length = Math.hypot(vector[0], vector[1], vector[2])
  if (length === 0) {
    throw new RangeError('向量长度为零，无法归一化')
  }
  return [vector[0] / length, vector[1] / length, vector[2] / length]
}

export function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
}

export function quatNormalize(quaternion: Quat): Quat {
  const [x, y, z, w] = quaternion
  const length = Math.hypot(x, y, z, w)
  if (length === 0) {
    throw new RangeError('四元数长度为零，无法归一化')
  }
  return [x / length, y / length, z / length, w / length]
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

export function quatConjugate(quaternion: Quat): Quat {
  return [-quaternion[0], -quaternion[1], -quaternion[2], quaternion[3]]
}

export function rotateVec3(quaternion: Quat, vector: Vec3): Vec3 {
  const [x, y, z, w] = quaternion
  const tx = 2 * (y * vector[2] - z * vector[1])
  const ty = 2 * (z * vector[0] - x * vector[2])
  const tz = 2 * (x * vector[1] - y * vector[0])
  return [
    vector[0] + w * tx + (y * tz - z * ty),
    vector[1] + w * ty + (z * tx - x * tz),
    vector[2] + w * tz + (x * ty - y * tx),
  ]
}

export function quatFromAxisAngle(axis: Vec3, angle: number): Quat {
  const normalized = normalizeVec3(axis)
  const half = angle / 2
  const sin = Math.sin(half)
  return [
    normalized[0] * sin,
    normalized[1] * sin,
    normalized[2] * sin,
    Math.cos(half),
  ]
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
  const rotated = rotateVec3(parent.rotation, child.position)
  return {
    position: [
      parent.position[0] + rotated[0],
      parent.position[1] + rotated[1],
      parent.position[2] + rotated[2],
    ],
    rotation: quatNormalize(quatMultiply(parent.rotation, child.rotation)),
  }
}

export function invertPose(value: Pose): Pose {
  const inverseRotation = quatNormalize(quatConjugate(value.rotation))
  const rotated = rotateVec3(inverseRotation, [
    -value.position[0],
    -value.position[1],
    -value.position[2],
  ])
  return { position: rotated, rotation: inverseRotation }
}

export function transformPoint(pose: Pose, point: Vec3): Vec3 {
  const rotated = rotateVec3(pose.rotation, point)
  return [
    pose.position[0] + rotated[0],
    pose.position[1] + rotated[1],
    pose.position[2] + rotated[2],
  ]
}

/**
 * 依据两个部件局部锚点求子部件世界位姿，使子部件锚点坐标系与父部件锚点坐标系重合。
 */
export function solveAlignedPose(
  parentWorld: Pose,
  parentAnchorLocal: Pose,
  childAnchorLocal: Pose,
): Pose {
  return composePose(
    composePose(parentWorld, parentAnchorLocal),
    invertPose(childAnchorLocal),
  )
}

function quatFromZAxis(axis: Vec3): Quat {
  const z = normalizeVec3(axis)
  const reference: Vec3 = Math.abs(z[1]) < 0.999 ? [0, 1, 0] : [1, 0, 0]
  const x = normalizeVec3(crossVec3(reference, z))
  const y = crossVec3(z, x)
  return quatFromMatrix(
    x[0], y[0], z[0],
    x[1], y[1], z[1],
    x[2], y[2], z[2],
  )
}

/**
 * 以给定位置和关节轴方向构造部件局部锚点，锚点局部 +Z 对齐到 axis。
 */
export function poseFromPointAndAxis(position: Vec3, axis: Vec3): Pose {
  return {
    position: [position[0], position[1], position[2]],
    rotation: quatFromZAxis(axis),
  }
}

function quatFromMatrix(
  m00: number, m01: number, m02: number,
  m10: number, m11: number, m12: number,
  m20: number, m21: number, m22: number,
): Quat {
  const trace = m00 + m11 + m22
  let x: number
  let y: number
  let z: number
  let w: number
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2
    w = 0.25 * s
    x = (m21 - m12) / s
    y = (m02 - m20) / s
    z = (m10 - m01) / s
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2
    w = (m21 - m12) / s
    x = 0.25 * s
    y = (m01 + m10) / s
    z = (m02 + m20) / s
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2
    w = (m02 - m20) / s
    x = (m01 + m10) / s
    y = 0.25 * s
    z = (m12 + m21) / s
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2
    w = (m10 - m01) / s
    x = (m02 + m20) / s
    y = (m12 + m21) / s
    z = 0.25 * s
  }
  return quatNormalize([x, y, z, w])
}

function matrixFromQuat(quaternion: Quat): number[] {
  const [x, y, z, w] = quatNormalize(quaternion)
  const xx = x * x
  const yy = y * y
  const zz = z * z
  const xy = x * y
  const xz = x * z
  const yz = y * z
  const wx = w * x
  const wy = w * y
  const wz = w * z
  return [
    1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy),
    2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx),
    2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy),
  ]
}

/**
 * 按 R = Rz(z) · Ry(y) · Rx(x) 提取欧拉角，单位弧度。
 */
export function quatToEulerXYZ(rotation: Quat): Vec3 {
  const m = matrixFromQuat(rotation)
  const m01 = m[1]
  const m02 = m[2]
  const m10 = m[3]
  const m20 = m[6]
  const m21 = m[7]
  const m22 = m[8]
  const clamped = Math.min(1, Math.max(-1, -m20))
  const y = Math.asin(clamped)
  const cosY = Math.cos(y)
  if (Math.abs(cosY) > 1e-6) {
    return [Math.atan2(m21, m22), y, Math.atan2(m10, m[0])]
  }
  if (m20 < 0) {
    return [0, y, Math.atan2(-m01, m02)]
  }
  return [0, y, Math.atan2(-m01, -m02)]
}

export function eulerXYZToQuat(euler: Vec3): Quat {
  const qx = rotationX(euler[0])
  const qy = rotationY(euler[1])
  const qz = rotationZ(euler[2])
  return quatNormalize(quatMultiply(qz, quatMultiply(qy, qx)))
}

export function yawFromQuat(rotation: Quat): number {
  const [x, y, z, w] = quatNormalize(rotation)
  return Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z))
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180
}
