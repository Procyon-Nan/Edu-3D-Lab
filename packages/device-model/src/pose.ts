import type { Pose, Vec3 } from '@edu/contracts'

export type Quaternion = Pose['rotation']

const IDENTITY_QUATERNION_VALUES: Quaternion = Object.freeze([0, 0, 0, 1]) as unknown as Quaternion

export const IDENTITY_QUATERNION: Quaternion = IDENTITY_QUATERNION_VALUES
export const IDENTITY_POSE: Pose = Object.freeze({
  position: Object.freeze([0, 0, 0]) as unknown as Vec3,
  rotation: IDENTITY_QUATERNION_VALUES,
})

export function cloneVec3(vector: Vec3): Vec3 {
  return [vector[0], vector[1], vector[2]]
}

export function clonePose(pose: Pose): Pose {
  const rotation = pose.rotation
  return {
    position: cloneVec3(pose.position),
    rotation: [rotation[0], rotation[1], rotation[2], rotation[3]],
  }
}

export function normalizeVec3(vector: Vec3): Vec3 {
  const length = Math.hypot(vector[0], vector[1], vector[2])
  if (length === 0) throw new RangeError('向量长度为零，无法归一化')
  return [vector[0] / length, vector[1] / length, vector[2] / length]
}

export function quatNormalize(quaternion: Quaternion): Quaternion {
  const [x, y, z, w] = quaternion
  const length = Math.hypot(x, y, z, w)
  if (length === 0) throw new RangeError('四元数长度为零，无法归一化')
  return [x / length, y / length, z / length, w / length]
}

export function quatMultiply(a: Quaternion, b: Quaternion): Quaternion {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}

export function quatConjugate(quaternion: Quaternion): Quaternion {
  const [x, y, z, w] = quaternion
  return [-x, -y, -z, w]
}

export function quatInvert(quaternion: Quaternion): Quaternion {
  const [x, y, z, w] = quaternion
  const lengthSquared = x * x + y * y + z * z + w * w
  if (lengthSquared === 0) throw new RangeError('四元数长度为零，无法求逆')
  return [-x / lengthSquared, -y / lengthSquared, -z / lengthSquared, w / lengthSquared]
}

export function quatFromAxisAngle(axis: Vec3, angle: number): Quaternion {
  const unitAxis = normalizeVec3(axis)
  const half = angle / 2
  const sine = Math.sin(half)
  return [unitAxis[0] * sine, unitAxis[1] * sine, unitAxis[2] * sine, Math.cos(half)]
}

/**
 * 求将局部 +Z 轴对齐到给定方向的四元数，用于手动装配的关节轴。
 */
export function quatFromZAxis(axis: Vec3): Quaternion {
  const unitAxis = normalizeVec3(axis)
  if (1 + unitAxis[2] <= 1e-12) {
    return [1, 0, 0, 0]
  }
  return quatNormalize([-unitAxis[1], unitAxis[0], 0, 1 + unitAxis[2]])
}

export function rotateVec3(quaternion: Quaternion, vector: Vec3): Vec3 {
  const [x, y, z, w] = quatNormalize(quaternion)
  const tx = 2 * (y * vector[2] - z * vector[1])
  const ty = 2 * (z * vector[0] - x * vector[2])
  const tz = 2 * (x * vector[1] - y * vector[0])
  return [
    vector[0] + w * tx + (y * tz - z * ty),
    vector[1] + w * ty + (z * tx - x * tz),
    vector[2] + w * tz + (x * ty - y * tx),
  ]
}

export function composePose(parent: Pose, local: Pose): Pose {
  const rotatedPosition = rotateVec3(parent.rotation, local.position)
  return {
    position: [
      parent.position[0] + rotatedPosition[0],
      parent.position[1] + rotatedPosition[1],
      parent.position[2] + rotatedPosition[2],
    ],
    rotation: quatNormalize(quatMultiply(parent.rotation, local.rotation)),
  }
}

export function invertPose(pose: Pose): Pose {
  const rotation = quatNormalize(quatConjugate(pose.rotation))
  const position = rotateVec3(rotation, [-pose.position[0], -pose.position[1], -pose.position[2]])
  return { position, rotation }
}

export function transformPoint(pose: Pose, point: Vec3): Vec3 {
  const rotated = rotateVec3(pose.rotation, point)
  return [
    pose.position[0] + rotated[0],
    pose.position[1] + rotated[1],
    pose.position[2] + rotated[2],
  ]
}

export function inverseTransformPoint(pose: Pose, worldPoint: Vec3): Vec3 {
  const offset: Vec3 = [
    worldPoint[0] - pose.position[0],
    worldPoint[1] - pose.position[1],
    worldPoint[2] - pose.position[2],
  ]
  return rotateVec3(quatConjugate(pose.rotation), offset)
}

export function transformDirection(pose: Pose, direction: Vec3): Vec3 {
  return rotateVec3(pose.rotation, direction)
}

/**
 * 依据两个部件局部锚点求子部件世界位姿，使子部件锚点坐标系与父部件锚点坐标系重合。
 */
export function solveAlignedPartPose(
  parentPartWorld: Pose,
  parentAnchorLocal: Pose,
  childAnchorLocal: Pose,
): Pose {
  return composePose(composePose(parentPartWorld, parentAnchorLocal), invertPose(childAnchorLocal))
}

/**
 * 以给定位置和关节轴方向构造部件局部锚点，局部 +Z 对齐到 axis。
 */
export function poseFromPointAndAxis(position: Vec3, axis: Vec3): Pose {
  return {
    position: cloneVec3(position),
    rotation: quatFromZAxis(axis),
  }
}
