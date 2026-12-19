import type { EditCommand, ExperimentDesign, Id, ParametersMap } from '@edu/contracts'
import type { DefinitionCatalog } from '../shared/devices'
import {
  INDUSTRIAL_PROCESS_KEY,
  serializeProcessConfig,
  type IndustrialProcessConfig,
} from './config'

function existingState(
  design: ExperimentDesign,
  deviceId: Id,
): ParametersMap {
  const state = design.initial.deviceState[deviceId]
  return state === undefined ? {} : { ...state }
}

export function buildProcessCommands(
  design: ExperimentDesign,
  config: IndustrialProcessConfig,
  catalog: DefinitionCatalog,
): EditCommand[] {
  const environment: ParametersMap = { ...design.initial.environment }
  environment[INDUSTRIAL_PROCESS_KEY] = serializeProcessConfig(config)

  const deviceState: Record<Id, ParametersMap> = {}
  for (const [deviceId, state] of Object.entries(design.initial.deviceState)) {
    deviceState[deviceId] = { ...state }
  }
  const deviceIds = new Set(design.devices.map((device) => device.id))

  const { conveyor, sensor, arm } = config
  if (conveyor.deviceId !== null && deviceIds.has(conveyor.deviceId)) {
    const state = existingState(design, conveyor.deviceId)
    const beltPosition =
      typeof state.beltPositionM === 'number' && Number.isFinite(state.beltPositionM)
        ? state.beltPositionM
        : 0
    deviceState[conveyor.deviceId] = {
      ...state,
      beltPositionM: beltPosition,
      beltSpeedMps: conveyor.direction * conveyor.speedMps,
      direction: conveyor.direction,
    }
  }
  if (sensor.deviceId !== null && deviceIds.has(sensor.deviceId)) {
    deviceState[sensor.deviceId] = {
      ...existingState(design, sensor.deviceId),
      gain: sensor.gain,
      integrationTimeMs: sensor.integrationTimeMs,
    }
  }
  if (arm.deviceId !== null && deviceIds.has(arm.deviceId)) {
    deviceState[arm.deviceId] = {
      ...existingState(design, arm.deviceId),
      'joint-base': arm.home.baseRad,
      'joint-shoulder': arm.home.shoulderRad,
      'joint-elbow': arm.home.elbowRad,
      gripperOpeningM: arm.home.gripperOpeningM,
    }
  }

  const commands: EditCommand[] = [
    {
      kind: 'initial.set',
      initial: { environment, deviceState },
    },
  ]

  if (conveyor.deviceId !== null && deviceIds.has(conveyor.deviceId)) {
    const device = design.devices.find((item) => item.id === conveyor.deviceId)
    if (device !== undefined) {
      const definition = catalog.get(device.definition)
      if (definition === undefined) {
        throw new Error(
          `设备 ${device.id} 缺少定义 ${device.definition.assetId}@${device.definition.version}`,
        )
      }
      const hasDetectionParams =
        Object.hasOwn(definition.parameters, 'detectionZoneX') &&
        Object.hasOwn(definition.parameters, 'detectionZoneWidthM')
      if (!hasDetectionParams) {
        throw new Error(
          `设备 ${device.id} 定义缺少分拣区参数 detectionZoneX/detectionZoneWidthM`,
        )
      }
      commands.push({
        kind: 'device.parameters',
        deviceId: device.id,
        values: {
          detectionZoneX: conveyor.detectionCenterM,
          detectionZoneWidthM: conveyor.detectionWidthM,
        },
      })
    }
  }

  return commands
}
