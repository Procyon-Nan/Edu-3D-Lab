import { DeviceModelError } from '../errors'

type NumericSource = Record<string, string | number | boolean>

export function readNumber(source: NumericSource, key: string, label: string): number {
  const value = source[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new DeviceModelError({
      code: 'INVALID_BEHAVIOR_INPUT',
      message: `行为输入 ${label} 缺少数值字段 "${key}"`,
    })
  }
  return value
}

export function readOptionalNumber(source: NumericSource, key: string, fallback: number): number {
  const value = source[key]
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new DeviceModelError({
      code: 'INVALID_PARAMETER',
      message: `行为参数 "${key}" 必须是有限数值`,
    })
  }
  return value
}
