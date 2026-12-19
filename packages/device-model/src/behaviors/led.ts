import { DeviceModelError } from '../errors'
import type { ActuatorBehavior, ActuatorCommand, BehaviorInput } from './types'
import { readNumber, readOptionalNumber } from './readers'

export const LED_BEHAVIOR_FAMILY = 'led'

function readForwardCurrent(input: BehaviorInput): number {
  return readNumber(input.ports, 'forwardCurrentA', '端口量')
}

/**
 * 标准/进阶档 LED 亮度：按最大正向电流归一化到 0..1。
 */
export function driveLed(input: BehaviorInput): ActuatorCommand {
  const current = readForwardCurrent(input)
  const maxForwardCurrentA = readOptionalNumber(input.parameters, 'maxForwardCurrentA', 0.02)
  if (maxForwardCurrentA <= 0) {
    throw new DeviceModelError({
      code: 'INVALID_PARAMETER',
      message: '行为参数 "maxForwardCurrentA" 必须大于 0',
    })
  }
  const brightness = Math.min(1, Math.max(0, current / maxForwardCurrentA))
  return { quantity: 'brightness', value: brightness }
}

/**
 * 基础档 LED 亮灭：正向电流达到阈值后输出满亮度。
 */
export function driveLedBasic(input: BehaviorInput): ActuatorCommand {
  const current = readForwardCurrent(input)
  const thresholdCurrentA = readOptionalNumber(input.parameters, 'thresholdCurrentA', 0.002)
  return { quantity: 'brightness', value: current >= thresholdCurrentA ? 1 : 0 }
}

export const ledBehavior: ActuatorBehavior = {
  assetId: LED_BEHAVIOR_FAMILY,
  kind: 'actuator',
  actuate: driveLed,
}

export const ledBasicBehavior: ActuatorBehavior = {
  assetId: LED_BEHAVIOR_FAMILY,
  kind: 'actuator',
  actuate: driveLedBasic,
}
