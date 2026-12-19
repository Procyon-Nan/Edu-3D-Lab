import type {
  Connection,
  DeviceDefinition,
  ExperimentDesign,
  Id,
  ParametersMap,
  PortSpec,
} from '@edu/contracts'
import {
  behaviorFamily,
  collectDeviceRecords,
  findPartPort,
  parameterNumber,
  parameterString,
  resolveDeviceTree,
  roleOfDefinition,
  type DefinitionCatalog,
  type DeviceRecord,
  type IndustrialRole,
  type ResolvedDeviceTree,
} from '../shared/devices'
import { clamp, degToRad, inverseTransformPoint, radToDeg } from '../shared/geometry'

export const INDUSTRIAL_PROCESS_KEY = 'industrial.process'
export const INDUSTRIAL_PROCESS_VERSION = 1
export const COLOR_SENSOR_GAINS: readonly number[] = [1, 4, 16, 60]
export const DEFAULT_FEED_INTERVAL_S = 1
export const DEFAULT_SENSOR_GAIN = 16
export const DEFAULT_SENSOR_INTEGRATION_MS = 50
export const DEFAULT_CONVEYOR_SPEED_FRACTION = 0.5
const LIMIT_TOLERANCE = 1e-6

export interface JointTargets {
  baseRad: number
  shoulderRad: number
  elbowRad: number
  gripperOpeningM: number
}

export interface ProcessBinAssignment {
  color: string
  deviceId: Id
}

export interface IndustrialProcessConfig {
  version: typeof INDUSTRIAL_PROCESS_VERSION
  conveyor: {
    deviceId: Id | null
    direction: 1 | -1
    speedMps: number
    detectionCenterM: number
    detectionWidthM: number
  }
  sensor: {
    deviceId: Id | null
    gain: number
    integrationTimeMs: number
  }
  arm: {
    deviceId: Id | null
    home: JointTargets
    pick: JointTargets
    place: Record<string, JointTargets>
  }
  bins: ProcessBinAssignment[]
  materials: {
    deviceIds: Id[]
    feedIntervalS: number
  }
}

export interface JointLimits {
  baseMinRad: number
  baseMaxRad: number
  shoulderMinRad: number
  shoulderMaxRad: number
  elbowMinRad: number
  elbowMaxRad: number
  gripperMinM: number
  gripperMaxM: number
}

export interface ValidationIssue {
  severity: 'error' | 'warning'
  path: string
  message: string
  deviceId: Id | null
  step: string | null
}

export interface ProcessValidation {
  issues: ValidationIssue[]
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
  complete: boolean
}

function recordAt(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${path} 必须是对象`)
  }
  return value as Record<string, unknown>
}

function finiteAt(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${path} 必须是有限数值`)
  }
  return value
}

function stringAt(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    throw new Error(`${path} 必须是字符串`)
  }
  return value
}

function stringOrNullAt(value: unknown, path: string): string | null {
  if (value === null) return null
  return stringAt(value, path)
}

function parseJointTargets(value: unknown, path: string): JointTargets {
  const object = recordAt(value, path)
  return {
    baseRad: finiteAt(object.baseRad, `${path}.baseRad`),
    shoulderRad: finiteAt(object.shoulderRad, `${path}.shoulderRad`),
    elbowRad: finiteAt(object.elbowRad, `${path}.elbowRad`),
    gripperOpeningM: finiteAt(object.gripperOpeningM, `${path}.gripperOpeningM`),
  }
}

function parseJointTargetsMap(value: unknown, path: string): Record<string, JointTargets> {
  const object = recordAt(value, path)
  const result: Record<string, JointTargets> = {}
  for (const key of Object.keys(object)) {
    result[key] = parseJointTargets(object[key], `${path}.${key}`)
  }
  return result
}

export function parseProcessConfig(value: unknown): IndustrialProcessConfig {
  const object = recordAt(value, '工业工艺配置')
  if (object.version !== INDUSTRIAL_PROCESS_VERSION) {
    throw new Error(`工业工艺配置版本必须为 ${INDUSTRIAL_PROCESS_VERSION}`)
  }
  const conveyor = recordAt(object.conveyor, 'conveyor')
  const direction = finiteAt(conveyor.direction, 'conveyor.direction')
  if (direction !== 1 && direction !== -1) {
    throw new Error('conveyor.direction 必须为 1 或 -1')
  }
  const sensor = recordAt(object.sensor, 'sensor')
  const arm = recordAt(object.arm, 'arm')
  const materials = recordAt(object.materials, 'materials')
  if (!Array.isArray(object.bins)) {
    throw new Error('bins 必须是数组')
  }
  const bins = object.bins.map((item, index) => {
    const entry = recordAt(item, `bins[${index}]`)
    return {
      color: stringAt(entry.color, `bins[${index}].color`),
      deviceId: stringAt(entry.deviceId, `bins[${index}].deviceId`),
    }
  })
  if (!Array.isArray(materials.deviceIds)) {
    throw new Error('materials.deviceIds 必须是数组')
  }
  const deviceIds = materials.deviceIds.map((item, index) =>
    stringAt(item, `materials.deviceIds[${index}]`),
  )
  return {
    version: INDUSTRIAL_PROCESS_VERSION,
    conveyor: {
      deviceId: stringOrNullAt(conveyor.deviceId, 'conveyor.deviceId'),
      direction: direction as 1 | -1,
      speedMps: finiteAt(conveyor.speedMps, 'conveyor.speedMps'),
      detectionCenterM: finiteAt(conveyor.detectionCenterM, 'conveyor.detectionCenterM'),
      detectionWidthM: finiteAt(conveyor.detectionWidthM, 'conveyor.detectionWidthM'),
    },
    sensor: {
      deviceId: stringOrNullAt(sensor.deviceId, 'sensor.deviceId'),
      gain: finiteAt(sensor.gain, 'sensor.gain'),
      integrationTimeMs: finiteAt(sensor.integrationTimeMs, 'sensor.integrationTimeMs'),
    },
    arm: {
      deviceId: stringOrNullAt(arm.deviceId, 'arm.deviceId'),
      home: parseJointTargets(arm.home, 'arm.home'),
      pick: parseJointTargets(arm.pick, 'arm.pick'),
      place: parseJointTargetsMap(arm.place, 'arm.place'),
    },
    bins,
    materials: {
      deviceIds,
      feedIntervalS: finiteAt(materials.feedIntervalS, 'materials.feedIntervalS'),
    },
  }
}

export function parseStoredProcessConfig(environment: ParametersMap): {
  config: IndustrialProcessConfig | null
  error: string | null
} {
  const raw = environment[INDUSTRIAL_PROCESS_KEY]
  if (raw === undefined) return { config: null, error: null }
  if (typeof raw !== 'string') {
    return {
      config: null,
      error: `${INDUSTRIAL_PROCESS_KEY} 初始值必须是 JSON 字符串`,
    }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    return { config: null, error: `${INDUSTRIAL_PROCESS_KEY} 不是有效的 JSON` }
  }
  try {
    return { config: parseProcessConfig(parsed), error: null }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { config: null, error: `${INDUSTRIAL_PROCESS_KEY} 无效：${message}` }
  }
}

export function serializeProcessConfig(config: IndustrialProcessConfig): string {
  return JSON.stringify(config)
}

export function cloneJointTargets(targets: JointTargets): JointTargets {
  return { ...targets }
}

export function cloneProcessConfig(config: IndustrialProcessConfig): IndustrialProcessConfig {
  const place: Record<string, JointTargets> = {}
  for (const color of Object.keys(config.arm.place)) {
    const targets = config.arm.place[color]
    if (targets !== undefined) place[color] = cloneJointTargets(targets)
  }
  return {
    version: INDUSTRIAL_PROCESS_VERSION,
    conveyor: { ...config.conveyor },
    sensor: { ...config.sensor },
    arm: {
      deviceId: config.arm.deviceId,
      home: cloneJointTargets(config.arm.home),
      pick: cloneJointTargets(config.arm.pick),
      place,
    },
    bins: config.bins.map((entry) => ({ ...entry })),
    materials: {
      deviceIds: [...config.materials.deviceIds],
      feedIntervalS: config.materials.feedIntervalS,
    },
  }
}

function definitionNumber(definition: DeviceDefinition, key: string): number | null {
  const meta = definition.parameters[key]
  if (meta === undefined) return null
  return typeof meta.value === 'number' && Number.isFinite(meta.value) ? meta.value : null
}

export function missingArmLimitKeys(definition: DeviceDefinition): string[] {
  const keys = [
    'baseYawMinDeg',
    'baseYawMaxDeg',
    'shoulderMinDeg',
    'shoulderMaxDeg',
    'elbowMinDeg',
    'elbowMaxDeg',
    'gripperStrokeM',
  ]
  return keys.filter((key) => definitionNumber(definition, key) === null)
}

export function deriveJointLimits(definition: DeviceDefinition): JointLimits | null {
  const baseMin = definitionNumber(definition, 'baseYawMinDeg')
  const baseMax = definitionNumber(definition, 'baseYawMaxDeg')
  const shoulderMin = definitionNumber(definition, 'shoulderMinDeg')
  const shoulderMax = definitionNumber(definition, 'shoulderMaxDeg')
  const elbowMin = definitionNumber(definition, 'elbowMinDeg')
  const elbowMax = definitionNumber(definition, 'elbowMaxDeg')
  const gripper = definition.parameters.gripperStrokeM
  if (
    baseMin === null ||
    baseMax === null ||
    shoulderMin === null ||
    shoulderMax === null ||
    elbowMin === null ||
    elbowMax === null ||
    gripper === undefined ||
    typeof gripper.value !== 'number'
  ) {
    return null
  }
  const gripperMin = typeof gripper.min === 'number' ? gripper.min : 0
  const gripperMax = typeof gripper.max === 'number' ? gripper.max : gripper.value
  return {
    baseMinRad: degToRad(baseMin),
    baseMaxRad: degToRad(baseMax),
    shoulderMinRad: degToRad(shoulderMin),
    shoulderMaxRad: degToRad(shoulderMax),
    elbowMinRad: degToRad(elbowMin),
    elbowMaxRad: degToRad(elbowMax),
    gripperMinM: gripperMin,
    gripperMaxM: gripperMax,
  }
}

function emptyLimits(): JointLimits {
  return {
    baseMinRad: 0,
    baseMaxRad: 0,
    shoulderMinRad: 0,
    shoulderMaxRad: 0,
    elbowMinRad: 0,
    elbowMaxRad: 0,
    gripperMinM: 0,
    gripperMaxM: 0,
  }
}

export type JointTargetKind = 'home' | 'pick' | 'place'

function defaultJointTargetsFor(limits: JointLimits, kind: JointTargetKind): JointTargets {
  const baseMid = (limits.baseMinRad + limits.baseMaxRad) / 2
  const shoulderRange = limits.shoulderMaxRad - limits.shoulderMinRad
  const elbowRange = limits.elbowMaxRad - limits.elbowMinRad
  if (kind === 'home') {
    return {
      baseRad: baseMid,
      shoulderRad: limits.shoulderMinRad + shoulderRange * 0.5,
      elbowRad: limits.elbowMinRad + elbowRange * 0.5,
      gripperOpeningM: (limits.gripperMinM + limits.gripperMaxM) / 2,
    }
  }
  if (kind === 'pick') {
    return {
      baseRad: baseMid,
      shoulderRad: limits.shoulderMinRad + shoulderRange * 0.45,
      elbowRad: limits.elbowMinRad + elbowRange * 0.35,
      gripperOpeningM: limits.gripperMaxM,
    }
  }
  return {
    baseRad: baseMid,
    shoulderRad: limits.shoulderMinRad + shoulderRange * 0.65,
    elbowRad: limits.elbowMinRad + elbowRange * 0.55,
    gripperOpeningM: limits.gripperMaxM,
  }
}

export function defaultJointTargets(limits: JointLimits, kind: JointTargetKind): JointTargets {
  return defaultJointTargetsFor(limits, kind)
}

function clampTarget(target: JointTargets, limits: JointLimits): JointTargets {
  return {
    baseRad: clamp(target.baseRad, limits.baseMinRad, limits.baseMaxRad),
    shoulderRad: clamp(target.shoulderRad, limits.shoulderMinRad, limits.shoulderMaxRad),
    elbowRad: clamp(target.elbowRad, limits.elbowMinRad, limits.elbowMaxRad),
    gripperOpeningM: clamp(target.gripperOpeningM, limits.gripperMinM, limits.gripperMaxM),
  }
}

function connectedJointPort(
  connections: readonly Connection[],
  deviceId: Id,
  otherId: Id,
  portId: string,
  otherPortId: string,
): boolean {
  return connections.some((connection) => {
    if (connection.kind !== 'joint') return false
    const forward =
      connection.a.deviceId === deviceId &&
      connection.a.portId === portId &&
      connection.b.deviceId === otherId &&
      connection.b.portId === otherPortId
    const reverse =
      connection.b.deviceId === deviceId &&
      connection.b.portId === portId &&
      connection.a.deviceId === otherId &&
      connection.a.portId === otherPortId
    return forward || reverse
  })
}

function uniqueColors(colors: readonly (string | null)[]): string[] {
  const result: string[] = []
  for (const color of colors) {
    if (color === null || color.length === 0) continue
    if (!result.includes(color)) result.push(color)
  }
  return result
}

export function materialColorsOfDesign(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
): string[] {
  const records = collectDeviceRecords(design, catalog)
  const colors: string[] = []
  for (const device of design.devices) {
    const record = records.get(device.id)
    if (record?.role !== 'workpiece') continue
    const color = parameterString(device, record.definition, 'opticalColor')
    if (color !== null && !colors.includes(color)) colors.push(color)
  }
  return colors
}

export function deriveProcessConfig(
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
): IndustrialProcessConfig {
  const records = collectDeviceRecords(design, catalog)
  const deviceList = design.devices
  const findRole = (role: IndustrialRole): DeviceRecord | null => {
    for (const device of deviceList) {
      const record = records.get(device.id)
      if (record?.role === role) return record
    }
    return null
  }
  const conveyorRecord = findRole('conveyor')
  const sensorCandidates = deviceList
    .map((device) => records.get(device.id))
    .filter((record): record is DeviceRecord => record?.role === 'color-sensor')
  let sensorRecord = sensorCandidates[0] ?? null
  if (conveyorRecord !== null && sensorCandidates.length > 1) {
    const attached = sensorCandidates.find((candidate) =>
      connectedJointPort(
        design.connections,
        conveyorRecord.device.id,
        candidate.device.id,
        'sensor-mount',
        'mount',
      ),
    )
    if (attached !== undefined) sensorRecord = attached
  }
  const armRecord = findRole('robot-arm')

  const conveyorState =
    conveyorRecord === null ? undefined : design.initial.deviceState[conveyorRecord.device.id]
  const rawBeltSpeed = conveyorState?.beltSpeedMps
  const stateDirection = directionOfState(conveyorState)
  const direction: 1 | -1 =
    stateDirection ??
    (typeof rawBeltSpeed === 'number' && rawBeltSpeed < 0 ? -1 : 1)

  let conveyorConfig: IndustrialProcessConfig['conveyor'] = {
    deviceId: null,
    direction: 1,
    speedMps: 0,
    detectionCenterM: 0,
    detectionWidthM: 0,
  }
  if (conveyorRecord !== null) {
    const { device, definition } = conveyorRecord
    const maxSpeed = parameterNumber(device, definition, 'maxSpeedMps') ?? 0
    let speed = maxSpeed > 0 ? maxSpeed * DEFAULT_CONVEYOR_SPEED_FRACTION : 0
    if (typeof rawBeltSpeed === 'number' && Number.isFinite(rawBeltSpeed) && rawBeltSpeed !== 0) {
      speed = Math.min(maxSpeed, Math.abs(rawBeltSpeed))
    }
    conveyorConfig = {
      deviceId: device.id,
      direction,
      speedMps: speed,
      detectionCenterM: parameterNumber(device, definition, 'detectionZoneX') ?? 0,
      detectionWidthM: parameterNumber(device, definition, 'detectionZoneWidthM') ?? 0,
    }
  }

  let sensorConfig: IndustrialProcessConfig['sensor'] = {
    deviceId: null,
    gain: DEFAULT_SENSOR_GAIN,
    integrationTimeMs: DEFAULT_SENSOR_INTEGRATION_MS,
  }
  if (sensorRecord !== null) {
    const { device, definition } = sensorRecord
    const state = design.initial.deviceState[device.id]
    const min = parameterNumber(device, definition, 'integrationTimeMsMin')
    const max = parameterNumber(device, definition, 'integrationTimeMsMax')
    const stateGain = state?.gain
    const gain =
      typeof stateGain === 'number' && COLOR_SENSOR_GAINS.includes(stateGain)
        ? stateGain
        : DEFAULT_SENSOR_GAIN
    const stateIntegration = state?.integrationTimeMs
    let integrationTimeMs = DEFAULT_SENSOR_INTEGRATION_MS
    if (typeof stateIntegration === 'number' && Number.isFinite(stateIntegration)) {
      integrationTimeMs = stateIntegration
    }
    if (min !== null && max !== null) {
      integrationTimeMs = clamp(integrationTimeMs, min, max)
    }
    sensorConfig = {
      deviceId: device.id,
      gain,
      integrationTimeMs,
    }
  }

  const binRecords = deviceList
    .map((device) => records.get(device.id))
    .filter(
      (record): record is DeviceRecord =>
        record !== undefined && record.role === 'sorting-bin',
    )
  const binByColor = new Map<string, Id>()
  for (const record of binRecords) {
    const accepted = parameterString(record.device, record.definition, 'acceptedColor')
    if (accepted !== null && !binByColor.has(accepted)) {
      binByColor.set(accepted, record.device.id)
    }
  }

  const materialRecords = deviceList
    .map((device) => records.get(device.id))
    .filter(
      (record): record is DeviceRecord =>
        record !== undefined && record.role === 'workpiece',
    )
  let orderedMaterials = materialRecords
  if (conveyorRecord !== null) {
    const conveyorTransform = conveyorRecord.device.transform
    orderedMaterials = [...materialRecords].sort((left, right) => {
      const lx = inverseTransformPoint(conveyorTransform, left.device.transform.position)[0]
      const rx = inverseTransformPoint(conveyorTransform, right.device.transform.position)[0]
      return direction === 1 ? lx - rx : rx - lx
    })
  }
  const materialColors = uniqueColors(
    materialRecords.map((record) => parameterString(record.device, record.definition, 'opticalColor')),
  )
  const colors = uniqueColors([...materialColors, ...binByColor.keys()])

  let armConfig: IndustrialProcessConfig['arm'] = {
    deviceId: null,
    home: defaultJointTargetsFor(emptyLimits(), 'home'),
    pick: defaultJointTargetsFor(emptyLimits(), 'pick'),
    place: {},
  }
  if (armRecord !== null) {
    const { device, definition } = armRecord
    const limits = deriveJointLimits(definition) ?? emptyLimits()
    const state = design.initial.deviceState[device.id]
    const homeDefault = defaultJointTargetsFor(limits, 'home')
    const homeState = readJointState(state, limits)
    const place: Record<string, JointTargets> = {}
    for (const color of colors) {
      place[color] = defaultJointTargetsFor(limits, 'place')
    }
    armConfig = {
      deviceId: device.id,
      home: homeState ?? homeDefault,
      pick: defaultJointTargetsFor(limits, 'pick'),
      place,
    }
  }

  const bins: ProcessBinAssignment[] = []
  for (const color of colors) {
    const deviceId = binByColor.get(color)
    if (deviceId !== undefined) bins.push({ color, deviceId })
  }

  return {
    version: INDUSTRIAL_PROCESS_VERSION,
    conveyor: conveyorConfig,
    sensor: sensorConfig,
    arm: armConfig,
    bins,
    materials: {
      deviceIds: orderedMaterials.map((record) => record.device.id),
      feedIntervalS: DEFAULT_FEED_INTERVAL_S,
    },
  }
}

function directionOfState(state: ParametersMap | undefined): 1 | -1 | null {
  if (state === undefined) return null
  if (state.direction === -1) return -1
  if (state.direction === 1) return 1
  return null
}

function readJointState(
  state: ParametersMap | undefined,
  limits: JointLimits,
): JointTargets | null {
  if (state === undefined) return null
  const base = state['joint-base']
  const shoulder = state['joint-shoulder']
  const elbow = state['joint-elbow']
  const gripper = state.gripperOpeningM
  if (
    typeof base !== 'number' ||
    typeof shoulder !== 'number' ||
    typeof elbow !== 'number' ||
    typeof gripper !== 'number'
  ) {
    return null
  }
  return clampTarget(
    {
      baseRad: base,
      shoulderRad: shoulder,
      elbowRad: elbow,
      gripperOpeningM: gripper,
    },
    limits,
  )
}

export function validateProcessConfig(
  config: IndustrialProcessConfig,
  design: ExperimentDesign,
  catalog: DefinitionCatalog,
): ProcessValidation {
  const issues: ValidationIssue[] = []
  const push = (
    severity: ValidationIssue['severity'],
    path: string,
    message: string,
    deviceId: Id | null = null,
    step: string | null = null,
  ): void => {
    issues.push({ severity, path, message, deviceId, step })
  }
  const error = (
    path: string,
    message: string,
    deviceId: Id | null = null,
    step: string | null = null,
  ): void => push('error', path, message, deviceId, step)
  const warn = (
    path: string,
    message: string,
    deviceId: Id | null = null,
    step: string | null = null,
  ): void => push('warning', path, message, deviceId, step)

  const configuredIds = new Set<Id>()
  const defineDevice = (
    id: Id | null,
    path: string,
    expectedRole: IndustrialRole,
    label: string,
    step: string,
  ): DeviceRecord | null => {
    if (id === null) {
      warn(path, `未指定${label}`, null, step)
      return null
    }
    configuredIds.add(id)
    const device = design.devices.find((item) => item.id === id)
    if (device === undefined) {
      error(path, `工艺引用的${label}设备 "${id}" 不存在`, id, step)
      return null
    }
    const definition = catalog.get(device.definition)
    if (definition === undefined) {
      error(
        path,
        `设备 ${id} 缺少定义 ${device.definition.assetId}@${device.definition.version}`,
        id,
        step,
      )
      return null
    }
    const family = behaviorFamily(definition, design.depth)
    const role = roleOfDefinition(definition, design.depth)
    if (role !== expectedRole) {
      error(
        path,
        `设备 ${id} 不具备${label}能力（${design.depth} 深度行为模型为 ${family ?? '空'}）`,
        id,
        step,
      )
      return null
    }
    return { device, definition, role, family }
  }
  const requirePort = (
    record: DeviceRecord,
    portId: string,
    kind: PortSpec['kind'],
    path: string,
    step: string,
  ): boolean => {
    const port = record.definition.ports.find((item) => item.id === portId)
    if (port === undefined || port.kind !== kind) {
      error(
        path,
        `设备 ${record.device.id} 缺少${kind === 'mechanical' ? '机械' : '电气'}端口 ${portId}`,
        record.device.id,
        step,
      )
      return false
    }
    return true
  }
  const requireParameter = (
    record: DeviceRecord,
    key: string,
    path: string,
    step: string,
  ): number | null => {
    const value = parameterNumber(record.device, record.definition, key)
    if (value === null) {
      error(
        path,
        `设备 ${record.device.id} 缺少能力参数 ${key}`,
        record.device.id,
        step,
      )
    }
    return value
  }

  // 输送段
  let conveyorRecord: DeviceRecord | null = null
  if (config.conveyor.deviceId === null) {
    warn('conveyor.deviceId', '未指定输送段', null, '输送段')
  } else {
    conveyorRecord = defineDevice(
      config.conveyor.deviceId,
      'conveyor.deviceId',
      'conveyor',
      '输送段',
      '输送段',
    )
    if (conveyorRecord !== null) {
      requirePort(conveyorRecord, 'base-mount', 'mechanical', 'conveyor.deviceId', '输送段')
      requirePort(conveyorRecord, 'sensor-mount', 'mechanical', 'conveyor.deviceId', '检测')
      const length = requireParameter(conveyorRecord, 'beltLengthM', 'conveyor.deviceId', '输送段')
      requireParameter(conveyorRecord, 'beltWidthM', 'conveyor.deviceId', '输送段')
      const maxSpeed = requireParameter(
        conveyorRecord,
        'maxSpeedMps',
        'conveyor.deviceId',
        '输送段',
      )
      requireParameter(conveyorRecord, 'beltTopLocalY', 'conveyor.deviceId', '输送段')
      requireParameter(conveyorRecord, 'detectionZoneX', 'conveyor.deviceId', '检测')
      requireParameter(conveyorRecord, 'detectionZoneWidthM', 'conveyor.deviceId', '检测')
      if (config.conveyor.direction !== 1 && config.conveyor.direction !== -1) {
        error('conveyor.direction', '输送方向必须为 1（+X）或 -1（-X）', conveyorRecord.device.id, '输送段')
      }
      if (!Number.isFinite(config.conveyor.speedMps) || config.conveyor.speedMps < 0) {
        error(
          'conveyor.speedMps',
          `输送带速度 ${config.conveyor.speedMps} 必须为非负有限数值`,
          conveyorRecord.device.id,
          '输送段',
        )
      } else if (maxSpeed !== null && config.conveyor.speedMps > maxSpeed + LIMIT_TOLERANCE) {
        error(
          'conveyor.speedMps',
          `输送带速度 ${config.conveyor.speedMps} m/s 超出上限 ${maxSpeed} m/s`,
          conveyorRecord.device.id,
          '输送段',
        )
      }
      if (!Number.isFinite(config.conveyor.detectionWidthM) || config.conveyor.detectionWidthM <= 0) {
        error(
          'conveyor.detectionWidthM',
          `分拣区宽度 ${config.conveyor.detectionWidthM} m 必须大于 0`,
          conveyorRecord.device.id,
          '检测',
        )
      } else if (length !== null) {
        if (config.conveyor.detectionWidthM > length + LIMIT_TOLERANCE) {
          error(
            'conveyor.detectionWidthM',
            `分拣区宽度 ${config.conveyor.detectionWidthM} m 超出输送带长度 ${length} m`,
            conveyorRecord.device.id,
            '检测',
          )
        }
        const start = config.conveyor.detectionCenterM - config.conveyor.detectionWidthM / 2
        const end = config.conveyor.detectionCenterM + config.conveyor.detectionWidthM / 2
        if (start < -length / 2 - LIMIT_TOLERANCE || end > length / 2 + LIMIT_TOLERANCE) {
          error(
            'conveyor.detectionCenterM',
            `分拣区范围 ${start.toFixed(3)}～${end.toFixed(3)} m 超出输送带长度范围 ${(-length / 2).toFixed(3)}～${(length / 2).toFixed(3)} m`,
            conveyorRecord.device.id,
            '检测',
          )
        }
      }
      const paramsKeys = ['detectionZoneX', 'detectionZoneWidthM']
      if (!paramsKeys.every((key) => Object.hasOwn(conveyorRecord!.definition.parameters, key))) {
        error(
          'conveyor.deviceId',
          `设备 ${conveyorRecord.device.id} 定义缺少分拣区参数 detectionZoneX/detectionZoneWidthM`,
          conveyorRecord.device.id,
          '检测',
        )
      }
    }
  }

  // 颜色传感器
  let sensorRecord: DeviceRecord | null = null
  if (config.sensor.deviceId === null) {
    warn('sensor.deviceId', '未指定颜色传感器', null, '检测')
  } else {
    sensorRecord = defineDevice(
      config.sensor.deviceId,
      'sensor.deviceId',
      'color-sensor',
      '颜色传感器',
      '检测',
    )
    if (sensorRecord !== null) {
      requirePort(sensorRecord, 'mount', 'mechanical', 'sensor.deviceId', '检测')
      const min = requireParameter(
        sensorRecord,
        'integrationTimeMsMin',
        'sensor.deviceId',
        '检测',
      )
      const max = requireParameter(
        sensorRecord,
        'integrationTimeMsMax',
        'sensor.deviceId',
        '检测',
      )
      if (
        min !== null &&
        max !== null &&
        (config.sensor.integrationTimeMs < min - LIMIT_TOLERANCE ||
          config.sensor.integrationTimeMs > max + LIMIT_TOLERANCE)
      ) {
        error(
          'sensor.integrationTimeMs',
          `颜色传感器积分时间 ${config.sensor.integrationTimeMs} ms 超出范围 ${min}～${max} ms`,
          sensorRecord.device.id,
          '检测',
        )
      }
      if (!COLOR_SENSOR_GAINS.includes(config.sensor.gain)) {
        error(
          'sensor.gain',
          `颜色传感器增益 ${config.sensor.gain} 不在支持范围 ${COLOR_SENSOR_GAINS.join('、')}`,
          sensorRecord.device.id,
          '检测',
        )
      }
      if (conveyorRecord !== null) {
        const attached = connectedJointPort(
          design.connections,
          conveyorRecord.device.id,
          sensorRecord.device.id,
          'sensor-mount',
          'mount',
        )
        if (!attached) {
          error(
            'sensor.deviceId',
            `颜色传感器 ${sensorRecord.device.id} 未安装在输送段 ${conveyorRecord.device.id} 的 sensor-mount 安装位`,
            sensorRecord.device.id,
            '检测',
          )
        }
      }
    }
  }

  // 机械臂与关节目标
  let armRecord: DeviceRecord | null = null
  let armLimits: JointLimits | null = null
  if (config.arm.deviceId === null) {
    warn('arm.deviceId', '未指定机械臂', null, '抓取')
  } else {
    armRecord = defineDevice(
      config.arm.deviceId,
      'arm.deviceId',
      'robot-arm',
      '机械臂',
      '抓取',
    )
    if (armRecord !== null) {
      for (const portId of [
        'base-mount',
        'pwm-base',
        'pwm-shoulder',
        'pwm-elbow',
        'pwm-gripper',
      ]) {
        requirePort(
          armRecord,
          portId,
          portId === 'base-mount' ? 'mechanical' : 'electrical',
          'arm.deviceId',
          '抓取',
        )
      }
      armLimits = deriveJointLimits(armRecord.definition)
      if (armLimits === null) {
        const missing = missingArmLimitKeys(armRecord.definition)
        error(
          'arm.deviceId',
          `机械臂 ${armRecord.device.id} 定义缺少关节范围参数 ${missing.join('、')}`,
          armRecord.device.id,
          '抓取',
        )
      }
    }
  }

  const materialRecords: DeviceRecord[] = []
  const seenMaterials = new Set<Id>()
  for (const id of config.materials.deviceIds) {
    if (seenMaterials.has(id)) {
      error('materials.deviceIds', `物料源 ${id} 重复`, id, '上料')
      continue
    }
    seenMaterials.add(id)
    const record = defineDevice(id, 'materials.deviceIds', 'workpiece', '物料', '上料')
    if (record !== null) {
      const color = parameterString(record.device, record.definition, 'opticalColor')
      if (color === null || color.length === 0) {
        error(
          'materials.deviceIds',
          `物料 ${id} 缺少光学颜色参数 opticalColor`,
          id,
          '上料',
        )
      }
      const size = parameterNumber(record.device, record.definition, 'sizeM')
      if (size === null || size <= 0) {
        error('materials.deviceIds', `物料 ${id} 缺少有效尺寸参数 sizeM`, id, '上料')
      }
      materialRecords.push(record)
    }
  }
  if (config.materials.deviceIds.length === 0) {
    warn('materials.deviceIds', '未选择物料源', null, '上料')
  }
  if (!Number.isFinite(config.materials.feedIntervalS) || config.materials.feedIntervalS <= 0) {
    error(
      'materials.feedIntervalS',
      `连续进料间隔 ${config.materials.feedIntervalS} s 必须大于 0`,
      null,
      '上料',
    )
  }
  const materialColors = uniqueColors(
    materialRecords.map((record) =>
      parameterString(record.device, record.definition, 'opticalColor'),
    ),
  )

  // 料盒与放置区
  const binColorSeen = new Set<string>()
  const binDeviceSeen = new Set<Id>()
  for (const assignment of config.bins) {
    if (binColorSeen.has(assignment.color)) {
      error('bins', `颜色 ${assignment.color} 重复分配料盒`, assignment.deviceId, '分拣')
    }
    binColorSeen.add(assignment.color)
    if (binDeviceSeen.has(assignment.deviceId)) {
      error('bins', `料盒 ${assignment.deviceId} 被重复分配`, assignment.deviceId, '分拣')
    }
    binDeviceSeen.add(assignment.deviceId)
    const record = defineDevice(
      assignment.deviceId,
      'bins',
      'sorting-bin',
      '分拣料盒',
      '分拣',
    )
    if (record !== null) {
      requirePort(record, 'base-mount', 'mechanical', 'bins', '分拣')
      const accepted = parameterString(record.device, record.definition, 'acceptedColor')
      if (accepted !== assignment.color) {
        error(
          'bins',
          `料盒 ${record.device.id} 接受颜色为 ${accepted ?? '未设置'}，与分拣颜色 ${assignment.color} 不匹配`,
          record.device.id,
          '分拣',
        )
      }
      for (const key of ['interiorLengthM', 'interiorWidthM', 'wallHeightM']) {
        const value = parameterNumber(record.device, record.definition, key)
        if (value === null || value <= 0) {
          error('bins', `料盒 ${record.device.id} 缺少有效内部尺寸参数 ${key}`, record.device.id, '分拣')
        }
      }
    }
  }
  for (const color of materialColors) {
    if (!config.bins.some((entry) => entry.color === color)) {
      warn('bins', `物料颜色 ${color} 未分配料盒`, null, '分拣')
    }
  }

  // 关节目标范围与放置目标
  const validateTarget = (
    target: JointTargets,
    label: string,
    path: string,
    step: string,
    deviceId: Id,
  ): void => {
    if (armLimits === null) return
    const joints: Array<{
      key: keyof JointTargets
      id: string
      label: string
      value: number
      min: number
      max: number
      unit: '°' | 'mm'
      scale: number
    }> = [
      {
        key: 'baseRad',
        id: 'joint-base',
        label: '底座回转',
        value: target.baseRad,
        min: armLimits.baseMinRad,
        max: armLimits.baseMaxRad,
        unit: '°',
        scale: 1,
      },
      {
        key: 'shoulderRad',
        id: 'joint-shoulder',
        label: '肩部俯仰',
        value: target.shoulderRad,
        min: armLimits.shoulderMinRad,
        max: armLimits.shoulderMaxRad,
        unit: '°',
        scale: 1,
      },
      {
        key: 'elbowRad',
        id: 'joint-elbow',
        label: '肘部俯仰',
        value: target.elbowRad,
        min: armLimits.elbowMinRad,
        max: armLimits.elbowMaxRad,
        unit: '°',
        scale: 1,
      },
      {
        key: 'gripperOpeningM',
        id: 'gripperOpeningM',
        label: '夹爪开口',
        value: target.gripperOpeningM,
        min: armLimits.gripperMinM,
        max: armLimits.gripperMaxM,
        unit: 'mm',
        scale: 1000,
      },
    ]
    for (const joint of joints) {
      if (!Number.isFinite(joint.value)) {
        error(
          `${path}.${joint.key}`,
          `机械臂 ${deviceId} 的关节 ${joint.id}（${label}）目标不是有限数值`,
          deviceId,
          step,
        )
        continue
      }
      if (joint.value < joint.min - LIMIT_TOLERANCE || joint.value > joint.max + LIMIT_TOLERANCE) {
        const toUnit = (value: number): string => {
          if (joint.unit === '°') return `${radToDeg(value).toFixed(1)}°`
          return `${(value * joint.scale).toFixed(1)} mm`
        }
        error(
          `${path}.${joint.key}`,
          `机械臂 ${deviceId} 的关节 ${joint.id}（${label}）目标 ${toUnit(joint.value)} 超出允许范围 ${toUnit(joint.min)}～${toUnit(joint.max)}`,
          deviceId,
          step,
        )
      }
    }
  }
  if (armRecord !== null) {
    validateTarget(config.arm.home, '原点目标', 'arm.home', '复位', armRecord.device.id)
    validateTarget(config.arm.pick, '抓取目标', 'arm.pick', '抓取', armRecord.device.id)
  }
  const placeColors = new Set<string>([...Object.keys(config.arm.place), ...materialColors])
  for (const color of placeColors) {
    const targets = config.arm.place[color]
    if (targets === undefined) {
      warn('arm.place', `颜色 ${color} 未设置放置关节目标`, armRecord?.device.id ?? null, '放置')
      continue
    }
    if (armRecord !== null) {
      validateTarget(targets, `放置目标 ${color}`, `arm.place.${color}`, '放置', armRecord.device.id)
    }
  }

  // 已引用设备的连接端口校验
  const treeCache = new Map<Id, ResolvedDeviceTree | null>()
  const treeFor = (deviceId: Id): ResolvedDeviceTree | null => {
    if (treeCache.has(deviceId)) return treeCache.get(deviceId) ?? null
    const device = design.devices.find((item) => item.id === deviceId)
    if (device === undefined) {
      treeCache.set(deviceId, null)
      return null
    }
    try {
      const tree = resolveDeviceTree(device, catalog)
      treeCache.set(deviceId, tree)
      return tree
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught)
      error('devices', message, deviceId, null)
      treeCache.set(deviceId, null)
      return null
    }
  }
  for (const connection of design.connections) {
    const touchesConfigured =
      configuredIds.has(connection.a.deviceId) || configuredIds.has(connection.b.deviceId)
    if (!touchesConfigured) continue
    const sides: Array<{ side: 'a' | 'b'; endpoint: Connection['a'] }> = [
      { side: 'a', endpoint: connection.a },
      { side: 'b', endpoint: connection.b },
    ]
    for (const { side, endpoint } of sides) {
      if (endpoint.portId === undefined) continue
      const tree = treeFor(endpoint.deviceId)
      if (tree === null) continue
      const port = findPartPort(tree, endpoint.partPath, endpoint.portId)
      if (port === null) {
        error(
          'connections',
          `连接 ${connection.id} 的 ${side} 端引用了不存在的端口 ${endpoint.deviceId} 部件 [${endpoint.partPath.join('.')}] 端口 ${endpoint.portId}`,
          endpoint.deviceId,
          null,
        )
        continue
      }
      if (connection.kind === 'wire' && port.port.kind !== 'electrical') {
        error(
          'connections',
          `连接 ${connection.id} 为导线，但 ${endpoint.deviceId} 的端口 ${endpoint.portId} 不是电气端口`,
          endpoint.deviceId,
          null,
        )
      }
      if (connection.kind === 'joint' && port.port.kind !== 'mechanical') {
        error(
          'connections',
          `连接 ${connection.id} 为机械连接，但 ${endpoint.deviceId} 的端口 ${endpoint.portId} 不是机械端口`,
          endpoint.deviceId,
          null,
        )
      }
    }
  }

  // 物料起点提示
  if (conveyorRecord !== null) {
    const conveyorTransform = conveyorRecord.device.transform
    const length = parameterNumber(conveyorRecord.device, conveyorRecord.definition, 'beltLengthM')
    const width = parameterNumber(conveyorRecord.device, conveyorRecord.definition, 'beltWidthM')
    const beltTop = parameterNumber(
      conveyorRecord.device,
      conveyorRecord.definition,
      'beltTopLocalY',
    )
    if (length !== null && width !== null && beltTop !== null) {
      for (const record of materialRecords) {
        const local = inverseTransformPoint(conveyorTransform, record.device.transform.position)
        const inLength = local[0] >= -length / 2 && local[0] <= length / 2
        const inWidth = local[2] >= -width / 2 && local[2] <= width / 2
        const onBelt = Math.abs(local[1] - beltTop) <= 0.12
        if (!inLength || !inWidth || !onBelt) {
          warn(
            'materials.deviceIds',
            `物料 ${record.device.id} 的起点不在输送段 ${conveyorRecord.device.id} 输送面范围内`,
            record.device.id,
            '上料',
          )
        }
      }
    }
  }

  const errors = issues.filter((issue) => issue.severity === 'error')
  const warnings = issues.filter((issue) => issue.severity === 'warning')
  const complete =
    errors.length === 0 &&
    config.conveyor.deviceId !== null &&
    config.sensor.deviceId !== null &&
    config.arm.deviceId !== null &&
    materialRecords.length > 0 &&
    materialColors.every(
      (color) =>
        config.bins.some((entry) => entry.color === color) &&
        config.arm.place[color] !== undefined,
    )

  const ordered = [...errors, ...warnings]
  return { issues: ordered, errors, warnings, complete }
}
