import { DeviceModelError } from '../errors'
import type { BehaviorInput, SensorBehavior, SensorMeasurement } from './types'
import { readNumber, readOptionalNumber } from './readers'

export const REFLECTANCE_SENSOR_BEHAVIOR_FAMILY = 'tcrt5000'

const DEFAULTS = {
  darkReflectance: 0.08,
  lightReflectance: 0.85,
  darkOutputV: 0.35,
  lightOutputV: 2.95,
  minOutputV: 0.05,
  maxOutputV: 3.1,
  thresholdReflectance: 0.45,
} as const

function readSurfaceReflectance(input: BehaviorInput): number {
  return readNumber(input.environment, 'surfaceReflectance', '环境读数')
}

function readCalibration(input: BehaviorInput, key: keyof typeof DEFAULTS): number {
  return readOptionalNumber(input.parameters, key, DEFAULTS[key])
}

/**
 * 标准/进阶档 TCRT5000 模拟输出：按反射率线性标定并限幅到 0.05–3.1 V。
 */
export function readReflectanceVoltage(input: BehaviorInput): number {
  const reflectance = readSurfaceReflectance(input)
  const darkReflectance = readCalibration(input, 'darkReflectance')
  const lightReflectance = readCalibration(input, 'lightReflectance')
  const darkOutputV = readCalibration(input, 'darkOutputV')
  const lightOutputV = readCalibration(input, 'lightOutputV')
  const minOutputV = readCalibration(input, 'minOutputV')
  const maxOutputV = readCalibration(input, 'maxOutputV')

  if (lightReflectance <= darkReflectance) {
    throw new DeviceModelError({
      code: 'INVALID_PARAMETER',
      message: '行为参数 "lightReflectance" 必须大于 "darkReflectance"',
    })
  }
  if (maxOutputV < minOutputV) {
    throw new DeviceModelError({
      code: 'INVALID_PARAMETER',
      message: '行为参数 "maxOutputV" 不得小于 "minOutputV"',
    })
  }

  const ratio = (reflectance - darkReflectance) / (lightReflectance - darkReflectance)
  const voltage = darkOutputV + ratio * (lightOutputV - darkOutputV)
  return Math.min(maxOutputV, Math.max(minOutputV, voltage))
}

/**
 * TCRT5000 数字输出：反射率不高于阈值（黑线）时比较器输出高电平。
 */
export function readReflectanceDigital(input: BehaviorInput): boolean {
  const reflectance = readSurfaceReflectance(input)
  const threshold = readCalibration(input, 'thresholdReflectance')
  return reflectance <= threshold
}

export function measureReflectance(input: BehaviorInput): SensorMeasurement {
  return { quantity: 'voltage', value: readReflectanceVoltage(input) }
}

export function measureReflectanceBasic(input: BehaviorInput): SensorMeasurement {
  const line = readReflectanceDigital(input)
  return { quantity: 'voltage', value: line ? 0.05 : 3.1 }
}

export const reflectanceSensorBehavior: SensorBehavior = {
  assetId: REFLECTANCE_SENSOR_BEHAVIOR_FAMILY,
  kind: 'sensor',
  measure: measureReflectance,
}

export const reflectanceSensorBasicBehavior: SensorBehavior = {
  assetId: REFLECTANCE_SENSOR_BEHAVIOR_FAMILY,
  kind: 'sensor',
  measure: measureReflectanceBasic,
}
