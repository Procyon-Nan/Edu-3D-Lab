import type { JointSpec, MountSpec, Pose, Vec3 } from '@edu/contracts'
import { degToRad, quatToEulerXYZ, radToDeg } from './assembly'

export function formatNumber(value: number, digits = 3): string {
  if (!Number.isFinite(value)) return '—'
  const fixed = Number(value.toFixed(digits))
  return String(fixed)
}

export function formatVec3(vector: Vec3, digits = 3): string {
  return `(${formatNumber(vector[0], digits)}, ${formatNumber(vector[1], digits)}, ${formatNumber(vector[2], digits)})`
}

export function formatPosition(pose: Pose, digits = 3): string {
  return formatVec3(pose.position, digits)
}

export function formatEulerDegFromPose(pose: Pose): Vec3 {
  const euler = quatToEulerXYZ(pose.rotation)
  return [radToDeg(euler[0]), radToDeg(euler[1]), radToDeg(euler[2])]
}

export function eulerDegToRad(eulerDeg: Vec3): Vec3 {
  return [degToRad(eulerDeg[0]), degToRad(eulerDeg[1]), degToRad(eulerDeg[2])]
}

export function formatJoint(joint: JointSpec): string {
  if (joint.kind === 'fixed') return '固定关节'
  const kind = joint.kind === 'revolute' ? '旋转关节' : '滑动关节'
  if (joint.limits === undefined) return `${kind}（无限位）`
  const unit = joint.kind === 'revolute' ? 'rad' : 'm'
  return `${kind}（${formatNumber(joint.limits.min, 3)}–${formatNumber(joint.limits.max, 3)} ${unit}）`
}

export function formatMount(mount: MountSpec): string {
  const joint = formatJoint(mount.joint)
  if (mount.shape === 'point') return `点安装位 · ${joint}`
  return `安装面 ${formatNumber(mount.width * 1000, 1)} × ${formatNumber(mount.height * 1000, 1)} mm · ${joint}`
}

export function formatSampleValue(value: number | null, unit: string): string {
  if (value === null) return '—'
  return `${formatNumber(value, 3)}${unit.length > 0 ? ` ${unit}` : ''}`
}

export const RUN_STATE_LABELS: Record<string, string> = {
  idle: '待运行',
  preparing: '准备中',
  ready: '就绪',
  running: '运行中',
  paused: '已暂停',
  stopped: '已停止',
  failed: '运行失败',
  disposed: '已关闭',
}

export function runStateLabel(state: string): string {
  return RUN_STATE_LABELS[state] ?? state
}

export const LANGUAGE_LABELS: Record<string, string> = {
  blocks: 'MicroBlocks 积木',
  micropython: 'MicroPython',
  arduino: 'Arduino C++',
  free: '不限',
}

export function languageLabel(language: string): string {
  return LANGUAGE_LABELS[language] ?? language
}
