import { DeviceModelError, locationLabel } from '../errors'
import type { Id, ParametersMap } from '@edu/contracts'
import type { DcMotorParameters, MotorBehavior } from './types'

export const DC_MOTOR_BEHAVIOR_FAMILY = 'dc-motor'

export const DC_MOTOR_PARAMETER_KEYS = {
  torqueConstant: 'torqueConstantNmPerA',
  backEmfConstant: 'backEmfConstantVsPerRad',
  polarity: 'polarity',
} as const

export interface BehaviorContext {
  deviceId: Id
  partPath: readonly string[]
}

export function parseDcMotorParameters(
  parameters: ParametersMap,
  context?: BehaviorContext,
): DcMotorParameters {
  const prefix =
    context === undefined ? '' : `${locationLabel(context.deviceId, context.partPath)} `

  const invalid = (key: string, detail: string): DeviceModelError =>
    new DeviceModelError({
      code: 'INVALID_MOTOR_PARAMETER',
      message: `${prefix}参数 "${key}" ${detail}`,
      deviceId: context?.deviceId,
      partPath: context?.partPath,
    })

  const torqueConstant = parameters[DC_MOTOR_PARAMETER_KEYS.torqueConstant]
  if (
    typeof torqueConstant !== 'number' ||
    !Number.isFinite(torqueConstant) ||
    torqueConstant <= 0
  ) {
    throw invalid(DC_MOTOR_PARAMETER_KEYS.torqueConstant, '必须是大于 0 的有限数值')
  }

  const backEmfConstant = parameters[DC_MOTOR_PARAMETER_KEYS.backEmfConstant]
  if (
    typeof backEmfConstant !== 'number' ||
    !Number.isFinite(backEmfConstant) ||
    backEmfConstant <= 0
  ) {
    throw invalid(DC_MOTOR_PARAMETER_KEYS.backEmfConstant, '必须是大于 0 的有限数值')
  }

  let polarity: 1 | -1 = 1
  const rawPolarity = parameters[DC_MOTOR_PARAMETER_KEYS.polarity]
  if (rawPolarity !== undefined) {
    if (rawPolarity !== 1 && rawPolarity !== -1) {
      throw invalid(DC_MOTOR_PARAMETER_KEYS.polarity, '必须为 1 或 -1')
    }
    polarity = rawPolarity
  }

  return { torqueConstant, backEmfConstant, polarity }
}

export function dcMotorTorque(parameters: DcMotorParameters, current: number): number {
  return parameters.polarity * parameters.torqueConstant * current
}

export function dcMotorBackEmf(parameters: DcMotorParameters, shaftSpeed: number): number {
  return parameters.polarity * parameters.backEmfConstant * shaftSpeed
}

export const dcMotorBehavior: MotorBehavior = {
  assetId: DC_MOTOR_BEHAVIOR_FAMILY,
  kind: 'motor',
  toTorque: dcMotorTorque,
  toBackEmf: dcMotorBackEmf,
}
