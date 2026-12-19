import type { ParametersMap, Pose } from '@edu/contracts'
import type { SignalQuantity } from '../signals'

export type EnvironmentReadings = ParametersMap
export type PortReadings = Record<string, number | boolean>

export interface BehaviorInput {
  time: number
  local: Pose
  environment: EnvironmentReadings
  ports: PortReadings
  parameters: ParametersMap
}

export interface SensorMeasurement {
  quantity: SignalQuantity
  value: number
}

export interface ActuatorCommand {
  quantity: SignalQuantity
  value: number
}

export interface DcMotorParameters {
  torqueConstant: number
  backEmfConstant: number
  polarity: 1 | -1
}

export interface SensorBehavior {
  readonly assetId: string
  readonly kind: 'sensor'
  measure(input: BehaviorInput): SensorMeasurement
}

export interface ActuatorBehavior {
  readonly assetId: string
  readonly kind: 'actuator'
  actuate(input: BehaviorInput): ActuatorCommand
}

export interface MotorBehavior {
  readonly assetId: string
  readonly kind: 'motor'
  toTorque(parameters: DcMotorParameters, current: number): number
  toBackEmf(parameters: DcMotorParameters, shaftSpeed: number): number
}

export type PlatformBehavior = SensorBehavior | ActuatorBehavior | MotorBehavior
