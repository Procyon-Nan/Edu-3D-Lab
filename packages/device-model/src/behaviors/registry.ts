import type { AssetRef, Depth } from '@edu/contracts'
import { DeviceModelError } from '../errors'
import { DC_MOTOR_BEHAVIOR_FAMILY, dcMotorBehavior } from './motor'
import {
  REFLECTANCE_SENSOR_BEHAVIOR_FAMILY,
  reflectanceSensorBasicBehavior,
  reflectanceSensorBehavior,
} from './reflectance'
import { LED_BEHAVIOR_FAMILY, ledBasicBehavior, ledBehavior } from './led'
import type { PlatformBehavior } from './types'

export const BEHAVIOR_ASSET_IDS = {
  dcMotor: DC_MOTOR_BEHAVIOR_FAMILY,
  reflectanceSensor: REFLECTANCE_SENSOR_BEHAVIOR_FAMILY,
  led: LED_BEHAVIOR_FAMILY,
} as const

const BUILTIN_BEHAVIORS: readonly PlatformBehavior[] = [
  dcMotorBehavior,
  reflectanceSensorBehavior,
  ledBehavior,
]

interface ParsedBehaviorId {
  family: string
  depth: Depth | null
}

function parseBehaviorId(assetId: string): ParsedBehaviorId | null {
  if (assetId === DC_MOTOR_BEHAVIOR_FAMILY) {
    return { family: DC_MOTOR_BEHAVIOR_FAMILY, depth: null }
  }
  if (assetId === REFLECTANCE_SENSOR_BEHAVIOR_FAMILY || assetId === 'reflectance-sensor') {
    return { family: REFLECTANCE_SENSOR_BEHAVIOR_FAMILY, depth: null }
  }
  if (assetId === LED_BEHAVIOR_FAMILY) {
    return { family: LED_BEHAVIOR_FAMILY, depth: null }
  }
  const match = /^behavior-(.+)-(basic|standard|advanced)$/.exec(assetId)
  if (match === null) return null
  return { family: match[1]!, depth: match[2] as Depth }
}

export function listBehaviors(): readonly PlatformBehavior[] {
  return BUILTIN_BEHAVIORS
}

export function findBehavior(ref: AssetRef): PlatformBehavior | undefined {
  const parsed = parseBehaviorId(ref.assetId)
  if (parsed === null) return undefined
  switch (parsed.family) {
    case DC_MOTOR_BEHAVIOR_FAMILY:
      return dcMotorBehavior
    case REFLECTANCE_SENSOR_BEHAVIOR_FAMILY:
      return parsed.depth === 'basic' ? reflectanceSensorBasicBehavior : reflectanceSensorBehavior
    case LED_BEHAVIOR_FAMILY:
      return parsed.depth === 'basic' ? ledBasicBehavior : ledBehavior
    default:
      return undefined
  }
}

export function resolveBehavior(ref: AssetRef): PlatformBehavior {
  const behavior = findBehavior(ref)
  if (behavior === undefined) {
    throw new DeviceModelError({
      code: 'UNKNOWN_BEHAVIOR',
      message: `未登记的行为资产 "${ref.assetId}@${ref.version}"`,
      assetRef: ref,
    })
  }
  return behavior
}
