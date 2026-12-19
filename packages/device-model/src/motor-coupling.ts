import type { Endpoint, Id, ParametersMap, PortSpec, Sample, Target } from '@edu/contracts'
import { findBehavior } from './behaviors/registry'
import {
  dcMotorBackEmf,
  dcMotorTorque,
  parseDcMotorParameters,
  type BehaviorContext,
} from './behaviors/motor'
import { requireDepthModel } from './definition'
import { DeviceModelError, locationLabel } from './errors'
import { isSamePath } from './path'
import { rotateVec3 } from './pose'
import { makeChannelId } from './signals'
import type { ResolvedDevice, ResolvedPart } from './resolve'

export interface Drive {
  target: Target
  time: number
  value: number
  /** PWM 引脚的独立频率。value 为占空比。 */
  pwmHz?: number
}

export interface MotorCoupling {
  currentChannelId: Id
  shaftSpeedChannelId: Id
  toTorque(current: Extract<Sample, { valid: true }>): Drive
  toBackEmf(shaftSpeed: Extract<Sample, { valid: true }>): Drive
}

export function bindMotorCouplings(devices: ResolvedDevice[]): MotorCoupling[] {
  const couplings: MotorCoupling[] = []

  for (const device of devices) {
    for (const part of device.parts) {
      const model = requireDepthModel(
        part.definition,
        device.depth,
        device.instance.id,
        part.path,
      )
      if (device.depth !== 'advanced') continue
      if (model.behavior === undefined) continue

      const behavior = findBehavior(model.behavior)
      if (behavior === undefined || behavior.kind !== 'motor') continue

      const context: BehaviorContext = { deviceId: device.instance.id, partPath: part.path }
      if (model.electrical === undefined) {
        throw missingModelReference(context, 'electrical')
      }
      if (model.mechanical === undefined) {
        throw missingModelReference(context, 'mechanical')
      }

      const electricalPorts = part.definition.ports.filter((port) => port.kind === 'electrical')
      if (electricalPorts.length === 0) {
        throw new DeviceModelError({
          code: 'MISSING_COUPLING_PORT',
          message: `${locationLabel(device.instance.id, part.path)} 缺少电气端口`,
          deviceId: device.instance.id,
          partPath: part.path,
        })
      }

      const shaftPort = selectShaftPort(part.definition.ports, part.parameters, context)
      const parameters = parseDcMotorParameters(part.parameters, context)
      const deviceId = device.instance.id
      const partPath = [...part.path]

      const electricalTarget: Target = { deviceId, partPath }
      const shaftTarget: Target = { deviceId, partPath: [...partPath], portId: shaftPort.id }

      const coupling: MotorCoupling = {
        currentChannelId: makeChannelId(electricalTarget, 'current'),
        shaftSpeedChannelId: makeChannelId(shaftTarget, 'shaftSpeed'),
        toTorque(current) {
          return {
            target: { deviceId, partPath: [...partPath], portId: shaftPort.id },
            time: current.time,
            value: dcMotorTorque(parameters, current.value),
          }
        },
        toBackEmf(shaftSpeed) {
          return {
            target: { deviceId, partPath: [...partPath] },
            time: shaftSpeed.time,
            value: dcMotorBackEmf(parameters, shaftSpeed.value),
          }
        },
      }
      couplings.push(coupling)
    }
  }

  return couplings
}

export interface MotorSpeedDrive {
  readonly motorTarget: Target
  readonly wheelTarget: Target
  readonly voltagePositiveEndpoint: Endpoint
  readonly voltageNegativeEndpoint: Endpoint
  /** 将 M+ 相对 M- 的端电压换算为设备根坐标系下车轮的目标角速度（rad/s）。 */
  toWheelSpeed(voltageV: number): number
}

/**
 * 基础和标准档用电机端电压开环驱动已装配到输出轴上的车轮。
 * 反电势常数与空载转速均对应减速箱输出轴，车轮与输出轴固定连接，不重复折算减速比。
 */
export function bindMotorSpeedDrives(devices: ResolvedDevice[]): MotorSpeedDrive[] {
  const drives: MotorSpeedDrive[] = []

  for (const device of devices) {
    if (device.depth === 'advanced') continue
    for (const part of device.parts) {
      const model = requireDepthModel(
        part.definition,
        device.depth,
        device.instance.id,
        part.path,
      )
      if (model.behavior === undefined) continue

      const behavior = findBehavior(model.behavior)
      if (behavior === undefined || behavior.kind !== 'motor') continue

      const wheel = findMotorWheel(device, part)
      if (wheel === undefined) continue

      const context: BehaviorContext = { deviceId: device.instance.id, partPath: part.path }
      const parameters = parseDcMotorParameters(part.parameters, context)
      const noLoadCurrentA = readNonNegativeMotorParameter(
        part.parameters,
        'noLoadCurrentA',
        context,
      )
      const windingResistanceOhm = readPositiveMotorParameter(
        part.parameters,
        'windingResistanceOhm',
        context,
      )
      const positivePort = selectMotorTerminal(part, 'M+', context)
      const negativePort = selectMotorTerminal(part, 'M-', context)

      const rootPart = device.parts.find((candidate) => candidate.path.length === 0)
      const rootRotation =
        rootPart === undefined ? device.instance.transform.rotation : rootPart.world.rotation
      const motorAxisWorld = rotateVec3(part.world.rotation, [0, 0, 1])
      const rootForwardAxisWorld = rotateVec3(rootRotation, [1, 0, 0])
      const motorAxisToRootX =
        motorAxisWorld[0] * rootForwardAxisWorld[0] +
        motorAxisWorld[1] * rootForwardAxisWorld[1] +
        motorAxisWorld[2] * rootForwardAxisWorld[2]
      const speedDropV = noLoadCurrentA * windingResistanceOhm
      const deviceId = device.instance.id
      const motorPath = [...part.path]
      const wheelPath = [...wheel.path]

      drives.push({
        motorTarget: { deviceId, partPath: [...motorPath] },
        wheelTarget: { deviceId, partPath: wheelPath },
        voltagePositiveEndpoint: { deviceId, partPath: [...motorPath], portId: positivePort.id },
        voltageNegativeEndpoint: { deviceId, partPath: [...motorPath], portId: negativePort.id },
        toWheelSpeed(voltageV) {
          const magnitude = Math.abs(voltageV)
          if (magnitude <= speedDropV) return 0
          const shaftSpeed =
            (parameters.polarity * Math.sign(voltageV) * (magnitude - speedDropV)) /
            parameters.backEmfConstant
          return shaftSpeed * motorAxisToRootX
        },
      })
    }
  }

  return drives
}

const BEHAVIOR_ASSET_PATTERN = /^behavior-(.+)-(?:basic|standard|advanced)$/

function findMotorWheel(device: ResolvedDevice, motor: ResolvedPart): ResolvedPart | undefined {
  const parentPath = motor.path.slice(0, -1)
  const wheels: ResolvedPart[] = []
  for (const part of device.parts) {
    if (
      part === motor ||
      part.path.length === 0 ||
      part.path.length !== motor.path.length ||
      !isSamePath(part.path.slice(0, -1), parentPath)
    ) {
      continue
    }
    const model = requireDepthModel(
      part.definition,
      device.depth,
      device.instance.id,
      part.path,
    )
    if (model.behavior === undefined) continue
    if (BEHAVIOR_ASSET_PATTERN.exec(model.behavior.assetId)?.[1] === 'wheel') {
      wheels.push(part)
    }
  }
  if (wheels.length > 1) {
    throw new DeviceModelError({
      code: 'INVALID_PARAMETER',
      message: `${locationLabel(device.instance.id, motor.path)} 所在驱动模块存在多个车轮，无法确定速度驱动目标`,
      deviceId: device.instance.id,
      partPath: motor.path,
    })
  }
  return wheels[0]
}

function selectMotorTerminal(
  part: ResolvedPart,
  portId: 'M+' | 'M-',
  context: BehaviorContext,
): PortSpec {
  const port = part.definition.ports.find(
    (candidate) => candidate.kind === 'electrical' && candidate.id === portId,
  )
  if (port === undefined) {
    throw new DeviceModelError({
      code: 'MISSING_COUPLING_PORT',
      message: `${locationLabel(context.deviceId, context.partPath)} 缺少电机端子 "${portId}"`,
      deviceId: context.deviceId,
      partPath: context.partPath,
      portId,
    })
  }
  return port
}

function readPositiveMotorParameter(
  parameters: ParametersMap,
  key: string,
  context: BehaviorContext,
): number {
  const value = parameters[key]
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new DeviceModelError({
      code: 'INVALID_MOTOR_PARAMETER',
      message: `${locationLabel(context.deviceId, context.partPath)} 参数 "${key}" 必须是大于 0 的有限数值`,
      deviceId: context.deviceId,
      partPath: context.partPath,
    })
  }
  return value
}

function readNonNegativeMotorParameter(
  parameters: ParametersMap,
  key: string,
  context: BehaviorContext,
): number {
  const value = parameters[key]
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new DeviceModelError({
      code: 'INVALID_MOTOR_PARAMETER',
      message: `${locationLabel(context.deviceId, context.partPath)} 参数 "${key}" 必须是非负有限数值`,
      deviceId: context.deviceId,
      partPath: context.partPath,
    })
  }
  return value
}

function missingModelReference(context: BehaviorContext, field: 'electrical' | 'mechanical'): DeviceModelError {
  return new DeviceModelError({
    code: 'MISSING_MODEL_REFERENCE',
    message: `${locationLabel(context.deviceId, context.partPath)} 的进阶电机行为需要 ${field} 模型引用`,
    deviceId: context.deviceId,
    partPath: context.partPath,
  })
}

function selectShaftPort(
  ports: readonly PortSpec[],
  parameters: ParametersMap,
  context: BehaviorContext,
): PortSpec {
  const location = locationLabel(context.deviceId, context.partPath)
  const mechanicalPorts = ports.filter((port) => port.kind === 'mechanical')
  if (mechanicalPorts.length === 0) {
    throw new DeviceModelError({
      code: 'MISSING_COUPLING_PORT',
      message: `${location} 缺少机械轴端口`,
      deviceId: context.deviceId,
      partPath: context.partPath,
    })
  }

  const configured = parameters.shaftPortId
  if (configured !== undefined) {
    if (typeof configured !== 'string') {
      throw new DeviceModelError({
        code: 'INVALID_MOTOR_PARAMETER',
        message: `${location} 参数 "shaftPortId" 必须是字符串`,
        deviceId: context.deviceId,
        partPath: context.partPath,
      })
    }
    const port = mechanicalPorts.find((candidate) => candidate.id === configured)
    if (port === undefined) {
      throw new DeviceModelError({
        code: 'MISSING_COUPLING_PORT',
        message: `${location} 未找到机械轴端口 "${configured}"`,
        deviceId: context.deviceId,
        partPath: context.partPath,
        portId: configured,
      })
    }
    return port
  }

  const namedShaft = mechanicalPorts.find((port) => port.id === 'shaft')
  if (namedShaft !== undefined) return namedShaft

  if (mechanicalPorts.length === 1) return mechanicalPorts[0]!

  const mountPorts = mechanicalPorts.filter((port) => port.mount !== undefined)
  if (mountPorts.length === 1) return mountPorts[0]!

  throw new DeviceModelError({
    code: 'MISSING_COUPLING_PORT',
    message: `${location} 无法确定机械轴端口，请在参数 "shaftPortId" 中指定；候选端口: ${mechanicalPorts.map((port) => port.id).join(', ')}`,
    deviceId: context.deviceId,
    partPath: context.partPath,
  })
}
