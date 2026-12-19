import type { Id, Target } from '@edu/contracts'

/** 外层同步间隔：10 ms。 */
export const SIMULATION_SYNC_INTERVAL_NS = 10_000_000
export const SIMULATION_SYNC_INTERVAL_SECONDS = 0.01
/** 进阶电机双向交接间隔：1 ms，仅在存在 D94 绑定时细分。 */
export const SIMULATION_COUPLING_INTERVAL_NS = 1_000_000
export const SIMULATION_COUPLING_INTERVAL_SECONDS = 0.001
export { MEASUREMENT_BUFFER_CAPACITY } from '@edu/device-model'

export function clamp01(value: number): number {
  if (value <= 0) return 0
  if (value >= 1) return 1
  return value
}

export const SERVO_PULSE_MIN_US = 500
export const SERVO_PULSE_MAX_US = 2400
export const SERVO_ANGLE_MIN_DEG = -90
export const SERVO_ANGLE_MAX_DEG = 90

/** 将归一化占空比按 50 Hz（或指定频率）换算为舵机脉冲宽度。 */
export function servoPulseUsFromDuty(duty: number, frequencyHz = 50): number {
  const normalized = clamp01(duty)
  const pulse = (normalized / frequencyHz) * 1_000_000
  if (pulse < SERVO_PULSE_MIN_US) return SERVO_PULSE_MIN_US
  if (pulse > SERVO_PULSE_MAX_US) return SERVO_PULSE_MAX_US
  return pulse
}

/** 将 500–2400 µs 脉冲线性映射到 −90°–+90°（弧度）。 */
export function servoAngleRadFromPulse(pulseUs: number): number {
  const clamped = Math.min(SERVO_PULSE_MAX_US, Math.max(SERVO_PULSE_MIN_US, pulseUs))
  const fraction = (clamped - SERVO_PULSE_MIN_US) / (SERVO_PULSE_MAX_US - SERVO_PULSE_MIN_US)
  const degrees = SERVO_ANGLE_MIN_DEG + fraction * (SERVO_ANGLE_MAX_DEG - SERVO_ANGLE_MIN_DEG)
  return (degrees * Math.PI) / 180
}

/** 把调度器外部秒转换为内部整数纳秒；向上取整确保不小于外部时刻。 */
export function secondsToNsCeil(seconds: number): number {
  return Math.max(0, Math.ceil(seconds * 1_000_000_000 - 1e-6))
}

export function nsToSeconds(ns: number): number {
  return ns / 1_000_000_000
}

/** 目标（含可选端口）的稳定内部索引键。 */
export function locationKey(target: Pick<Target, 'deviceId' | 'partPath' | 'portId'>): string {
  return JSON.stringify([target.deviceId, [...target.partPath], target.portId ?? null])
}

/** 部件目标的稳定内部索引键（忽略端口）。 */
export function partLocationKey(target: Pick<Target, 'deviceId' | 'partPath'>): string {
  return JSON.stringify([target.deviceId, [...target.partPath]])
}

export function clampNumber(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

export function parseHexOrNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.length === 0) return fallback
    const parsed = /^0x/i.test(trimmed) ? Number.parseInt(trimmed, 16) : Number(trimmed)
    if (Number.isFinite(parsed)) return Math.trunc(parsed)
  }
  return fallback
}

export function boardRunIdKey(boardId: Id, runId: Id): string {
  return `${boardId}\u0000${runId}`
}
