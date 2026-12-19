import type {
  DeviceDefinition,
  DeviceInstance,
  ExperimentDesign,
  Id,
} from '@edu/contracts'
import {
  parameterNumber,
  parameterString,
  resolveDeviceTree,
  type DefinitionCatalog,
  type ResolvedDeviceTree,
} from '../shared/devices'
import {
  deriveJointLimits,
  type IndustrialProcessConfig,
  type JointLimits,
  type JointTargets,
} from './config'

export interface ResolvedConveyor {
  device: DeviceInstance
  definition: DeviceDefinition
  lengthM: number
  widthM: number
  beltTopLocalY: number
  maxSpeedMps: number
  direction: 1 | -1
  speedMps: number
  detectionCenterM: number
  detectionWidthM: number
}

export interface ResolvedSensor {
  device: DeviceInstance
  definition: DeviceDefinition
  gain: number
  integrationTimeMs: number
  detectionDistanceM: number
  fieldOfViewDeg: number
}

export interface ResolvedArm {
  device: DeviceInstance
  definition: DeviceDefinition
  limits: JointLimits
  gripperPath: string[] | null
  gripperLengthM: number
  gripperGripZoneM: number
  gripperMaxOpeningM: number
}

export interface ResolvedBin {
  color: string
  device: DeviceInstance
  definition: DeviceDefinition
  acceptedColor: string
  interiorLengthM: number
  interiorWidthM: number
  wallHeightM: number
  capacity: number
}

export interface ResolvedMaterial {
  device: DeviceInstance
  definition: DeviceDefinition
  color: string
  sizeM: number
}

export interface ResolvedProcessPlan {
  config: IndustrialProcessConfig
  depth: ExperimentDesign['depth']
  conveyor: ResolvedConveyor | null
  sensor: ResolvedSensor | null
  arm: ResolvedArm | null
  bins: ResolvedBin[]
  materials: ResolvedMaterial[]
  colors: string[]
  armHome: JointTargets
  armPick: JointTargets
  armPlace: Record<string, JointTargets>
}

function findGripperPart(tree: ResolvedDeviceTree): {
  path: string[]
  lengthM: number
  gripZoneM: number
  maxOpeningM: number
} | null {
  let best: {
    path: string[]
    lengthM: number
    gripZoneM: number
    maxOpeningM: number
  } | null = null
  for (const part of tree.parts) {
    if (part.path.length === 0) continue
    const maxOpening = part.parameters.openingMaxM
    const length = part.parameters.lengthM
    if (typeof maxOpening !== 'number' || typeof length !== 'number') continue
    const gripZone = part.parameters.gripZoneLengthM
    best = {
      path: [...part.path],
      lengthM: length,
      gripZoneM: typeof gripZone === 'number' ? gripZone : length,
      maxOpeningM: maxOpening,
    }
  }
  return best
}

export function resolveProcessPlan(
  config: IndustrialProcessConfig,
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
): ResolvedProcessPlan {
  const findDevice = (id: Id | null): { device: DeviceInstance; definition: DeviceDefinition } | null => {
    if (id === null) return null
    const device = design.devices.find((item) => item.id === id)
    if (device === undefined) return null
    const definition = catalog.get(device.definition)
    if (definition === undefined) return null
    return { device, definition }
  }

  let conveyor: ResolvedConveyor | null = null
  const conveyorEntry = findDevice(config.conveyor.deviceId)
  if (conveyorEntry !== null) {
    const { device, definition } = conveyorEntry
    const lengthM = parameterNumber(device, definition, 'beltLengthM')
    const widthM = parameterNumber(device, definition, 'beltWidthM')
    const beltTopLocalY = parameterNumber(device, definition, 'beltTopLocalY')
    const maxSpeedMps = parameterNumber(device, definition, 'maxSpeedMps')
    if (
      lengthM !== null &&
      widthM !== null &&
      beltTopLocalY !== null &&
      maxSpeedMps !== null
    ) {
      conveyor = {
        device,
        definition,
        lengthM,
        widthM,
        beltTopLocalY,
        maxSpeedMps,
        direction: config.conveyor.direction,
        speedMps: config.conveyor.speedMps,
        detectionCenterM: config.conveyor.detectionCenterM,
        detectionWidthM: config.conveyor.detectionWidthM,
      }
    }
  }

  let sensor: ResolvedSensor | null = null
  const sensorEntry = findDevice(config.sensor.deviceId)
  if (sensorEntry !== null) {
    const { device, definition } = sensorEntry
    sensor = {
      device,
      definition,
      gain: config.sensor.gain,
      integrationTimeMs: config.sensor.integrationTimeMs,
      detectionDistanceM: parameterNumber(device, definition, 'detectionDistanceM') ?? 0,
      fieldOfViewDeg: parameterNumber(device, definition, 'fieldOfViewDeg') ?? 0,
    }
  }

  let arm: ResolvedArm | null = null
  const armEntry = findDevice(config.arm.deviceId)
  if (armEntry !== null) {
    const { device, definition } = armEntry
    const limits = deriveJointLimits(definition)
    if (limits !== null) {
      let gripper: ReturnType<typeof findGripperPart> = null
      try {
        const tree = resolveDeviceTree(device, catalog)
        gripper = findGripperPart(tree)
        if (gripper === null) {
          const gripperNode = tree.parts.find(
            (part) => part.path.length > 0 && part.path.at(-1) === 'gripper',
          )
          if (gripperNode !== undefined) {
            const opening = gripperNode.parameters.openingMaxM
            const length = gripperNode.parameters.lengthM
            const zone = gripperNode.parameters.gripZoneLengthM
            if (
              typeof opening === 'number' &&
              typeof length === 'number' &&
              typeof zone === 'number'
            ) {
              gripper = {
                path: [...gripperNode.path],
                lengthM: length,
                gripZoneM: zone,
                maxOpeningM: opening,
              }
            }
          }
        }
      } catch {
        gripper = null
      }
      arm = {
        device,
        definition,
        limits,
        gripperPath: gripper === null ? null : gripper.path,
        gripperLengthM: gripper?.lengthM ?? 0,
        gripperGripZoneM: gripper?.gripZoneM ?? 0,
        gripperMaxOpeningM: gripper?.maxOpeningM ?? 0,
      }
    }
  }

  const bins: ResolvedBin[] = []
  for (const assignment of config.bins) {
    const entry = findDevice(assignment.deviceId)
    if (entry === null) continue
    const { device, definition } = entry
    const interiorLengthM = parameterNumber(device, definition, 'interiorLengthM')
    const interiorWidthM = parameterNumber(device, definition, 'interiorWidthM')
    const wallHeightM = parameterNumber(device, definition, 'wallHeightM')
    if (interiorLengthM === null || interiorWidthM === null || wallHeightM === null) {
      continue
    }
    bins.push({
      color: assignment.color,
      device,
      definition,
      acceptedColor: parameterString(device, definition, 'acceptedColor') ?? '',
      interiorLengthM,
      interiorWidthM,
      wallHeightM,
      capacity: parameterNumber(device, definition, 'capacity') ?? 0,
    })
  }

  const materials: ResolvedMaterial[] = []
  for (const id of config.materials.deviceIds) {
    const entry = findDevice(id)
    if (entry === null) continue
    const { device, definition } = entry
    const color = parameterString(device, definition, 'opticalColor')
    const sizeM = parameterNumber(device, definition, 'sizeM')
    if (color === null || sizeM === null) continue
    materials.push({ device, definition, color, sizeM })
  }

  const colors: string[] = []
  for (const material of materials) {
    if (!colors.includes(material.color)) colors.push(material.color)
  }

  return {
    config,
    depth: design.depth,
    conveyor,
    sensor,
    arm,
    bins,
    materials,
    colors,
    armHome: config.arm.home,
    armPick: config.arm.pick,
    armPlace: config.arm.place,
  }
}
