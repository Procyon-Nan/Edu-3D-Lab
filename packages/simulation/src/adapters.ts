import {
  digitalSignalPortIds,
  isDigitalChipKind,
  parseSignalGeneratorSettings,
  supportsBranchCurrent,
  type SignalGeneratorSettings,
} from '@edu/contracts'
import type {
  BoardProgram,
  Connection,
  Depth,
  DeviceDefinition,
  Endpoint,
  ExperimentDesign,
  Id,
  Network,
  ParametersMap,
  Pose,
  Target,
  Vec3,
} from '@edu/contracts'
import type {
  Drive,
  MotorCoupling,
  ResolvedDevice,
  ResolvedDeviceDetails,
  ResolvedPartDetails,
  SensorBehavior,
} from '@edu/device-model'
import {
  bindMotorCouplings,
  findBehavior,
  registeredBehavior,
  parseChannelId,
  inverseTransformPoint,
  resolveDevice,
} from '@edu/device-model'
import {
  adcChannel,
  adcRatioChannel,
  branchCurrentChannel,
  buildNetwork,
  digitalChannel,
  endpointKey as circuitEndpointKey,
  ledBrightnessChannel,
  nodeVoltageChannel,
  partTargetKey,
  pwmChannel,
} from '@edu/circuit-solver'
import {
  clamp01,
  locationKey,
  partLocationKey,
  parseHexOrNumber,
} from './conventions'
import {
  bindMotorSpeedDriveTargets,
  type BoundMotorSpeedDrive,
} from './motor-drive'

export type JointConnection = Extract<Connection, { kind: 'joint' }>

const ELECTRICAL_ASSET_PATTERN = /^electrical-(.+)-(?:basic|standard|advanced)$/

const PHYSICS_NEED_FAMILIES = new Set<string>([
  'dc-motor',
  'tracking-robot',
  'drive-module',
  'wheel',
  'tcrt5000',
  'line-track',
  'conveyor',
  'color-sensor',
  'robot-arm',
  'servo-sg90',
  'workpiece',
  'sorting-bin',
])

export function behaviorFamilyOf(part: ResolvedPartDetails, depth: Depth): string | undefined {
  return registeredBehavior(part.definition, depth)
}

export function electricalFamilyOf(part: ResolvedPartDetails, depth: Depth): string | undefined {
  const ref = part.definition.models[depth]?.electrical
  if (ref === undefined) return undefined
  const match = ELECTRICAL_ASSET_PATTERN.exec(ref.assetId)
  return match !== null ? match[1] : ref.assetId
}

function makeTarget(deviceId: Id, partPath: readonly string[], portId?: string): Target {
  const target: Target = { deviceId, partPath: [...partPath] }
  if (portId !== undefined) target.portId = portId
  return target
}

function makeEndpoint(deviceId: Id, partPath: readonly string[], portId: string): Endpoint {
  return { deviceId, partPath: [...partPath], portId }
}

function readNumber(source: ParametersMap, key: string, fallback: number): number {
  const value = source[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function readBoolean(source: ParametersMap, key: string, fallback: boolean): boolean {
  const value = source[key]
  return typeof value === 'boolean' ? value : fallback
}

function identityPose(): Pose {
  return { position: [0, 0, 0], rotation: [0, 0, 0, 1] }
}

function readDeviceState(
  design: ExperimentDesign,
  deviceId: Id,
): ParametersMap {
  const state = design.initial.deviceState[deviceId]
  return state ?? {}
}

export interface TcrtSensorBinding {
  readonly key: string
  readonly target: Target
  readonly deviceId: Id
  readonly partPath: string[]
  readonly part: ResolvedPartDetails
  readonly behavior: SensorBehavior
  readonly parameters: ParametersMap
  readonly sensingDistanceM: number
  readonly maxDistanceM: number
}

export interface TrackBinding {
  readonly key: string
  readonly target: Target
  readonly part: ResolvedPartDetails
  readonly world: Pose
  readonly parameters: ParametersMap
  readonly surfaceReflectance: number
  readonly lineReflectance: number
  readonly lineWidthM: number
  readonly straightLengthM: number
  readonly arcRadiusM: number
}

export interface SensorPinLink {
  readonly sensorKey: string
  readonly output: 'ao' | 'do'
}

export interface ColorSensorBinding {
  readonly key: string
  readonly target: Target
  readonly deviceId: Id
  readonly partPath: string[]
  readonly part: ResolvedPartDetails
  readonly i2cAddress: number
  readonly detectionDistanceM: number
  readonly gain: number
  readonly integrationTimeMs: number
  readonly conveyor: ConveyorBinding | null
  readonly sensorConveyorLocal: Vec3 | null
  sdaNodeId: Id | null
  sclNodeId: Id | null
}

export interface ConveyorBinding {
  readonly key: string
  readonly target: Target
  readonly deviceId: Id
  readonly partPath: string[]
  readonly part: ResolvedPartDetails
  readonly worldPose: Pose
  readonly parameters: ParametersMap
  readonly beltLengthM: number
  readonly beltWidthM: number
  readonly beltTopLocalY: number
  readonly drumRadiusM: number
  readonly maxSpeedMps: number
  readonly detectionZoneWidthM: number
  readonly motorTarget: Target | null
  readonly motorPart: ResolvedPartDetails | null
  readonly motorRatedVoltageV: number
  readonly motorNoLoadSpeedRpm: number
  readonly mPlusNodeId: Id | null
  readonly mMinusNodeId: Id | null
  readonly initialBeltPositionM: number
}

export interface ArmBinding {
  readonly key: string
  readonly target: Target
  readonly deviceId: Id
  readonly partPath: string[]
  readonly part: ResolvedPartDetails
  readonly pwmFrequencyHz: number
}

export interface ArmLink {
  readonly boardPinKey: string
  readonly boardId: Id
  readonly portId: string
  readonly armTarget: Target
  readonly armPortId: string
  readonly frequencyHz: number
  readonly isGripper: boolean
}

export interface KinematicPieceBinding {
  readonly key: string
  readonly target: Target
  readonly initialPose: Pose
  readonly opticalColor: string
  readonly halfSizeM: number
}

export interface LogicInputBinding {
  readonly nodeId: Id
  readonly boardPinKey?: string
}

export interface DriverBinding {
  readonly vmNodeId: Id
  readonly vccNodeId: Id
  readonly stby: LogicInputBinding
  readonly channels: {
    syntheticSourceTarget: Target
    pwm: LogicInputBinding
    in1: LogicInputBinding
    in2: LogicInputBinding
  }[]
}

interface BoardBinding {
  readonly pins: NonNullable<Network['branches'][number]['boardPins']>
  readonly deviceId: Id
  readonly partPath: string[]
  readonly part: ResolvedPartDetails
  readonly adcReferenceV: number
  readonly supplyVoltageV: number
  readonly nodeIdByPortId: Map<string, Id>
  readonly sensorOutputByPortId: Map<string, SensorPinLink>
}

export interface PreparedBoardBinding extends BoardBinding {
  readonly boardId: Id
  readonly program: BoardProgram
  colorSensor: ColorSensorBinding | null
}

export interface VoltageSourceBinding {
  readonly key: string
  readonly target: Target
  readonly part: ResolvedPartDetails
  readonly deviceState: ParametersMap
  readonly initialVoltage: number
  readonly initialCurrentLimit: number | undefined
  readonly initialEnabled: boolean
  readonly maxVoltageV: number | undefined
  readonly maxCurrentA: number | undefined
}

export interface PotentiometerBinding {
  readonly key: string
  readonly target: Target
  readonly part: ResolvedPartDetails
  readonly initialPosition: number
}

export interface SwitchBinding {
  readonly key: string
  readonly target: Target
  readonly part: ResolvedPartDetails
  readonly initialClosed: boolean
}

export interface BoundMotorCoupling {
  readonly coupling: MotorCoupling
  readonly target: Target
  readonly key: string
}

export interface MeasurementProbePlan {
  readonly waveformChannelIds: readonly Id[]
  readonly sensorPins: readonly {
    link: SensorPinLink
    target: Target
    board: BoardBinding
  }[]
  readonly supplies: readonly {
    target: Target
    positive: Id
    negative: Id
    current: Id
  }[]
}

export interface PreparedSimulation {
  readonly design: ExperimentDesign
  readonly definitions: DeviceDefinition[]
  readonly depth: Depth
  readonly resolved: ResolvedDeviceDetails[]
  readonly partIndex: Map<string, { device: ResolvedDeviceDetails; part: ResolvedPartDetails }>
  readonly joints: JointConnection[]
  readonly baseNetwork: Network
  readonly runtimeNetwork: Network
  readonly needsCircuit: boolean
  readonly needsPhysics: boolean
  readonly physicsDevices: ResolvedDevice[]
  readonly boards: PreparedBoardBinding[]
  readonly sensors: TcrtSensorBinding[]
  readonly tracks: TrackBinding[]
  readonly trackByKey: Map<string, TrackBinding>
  readonly conveyors: ConveyorBinding[]
  readonly conveyorByKey: Map<string, ConveyorBinding>
  readonly colorSensors: ColorSensorBinding[]
  readonly colorSensorByKey: Map<string, ColorSensorBinding>
  readonly armBindings: ArmBinding[]
  readonly armLinksByPinKey: Map<string, ArmLink[]>
  readonly kinematicPieces: KinematicPieceBinding[]
  readonly drivers: DriverBinding[]
  readonly generators: Map<string, { target: Target; settings: SignalGeneratorSettings }>
  readonly voltageSources: VoltageSourceBinding[]
  readonly voltageSourceByKey: Map<string, VoltageSourceBinding>
  readonly potentiometers: PotentiometerBinding[]
  readonly potentiometerByKey: Map<string, PotentiometerBinding>
  readonly switches: SwitchBinding[]
  readonly switchByKey: Map<string, SwitchBinding>
  readonly couplings: BoundMotorCoupling[]
  readonly motorSpeedDrives: BoundMotorSpeedDrive[]
  readonly probePlan: MeasurementProbePlan
}

const DRIVER_CHANNELS = ['A', 'B'] as const

// TB6612FNG 内部电路只参与求解。学生看到的节点和原理图始终取自外部接线。
function connectDriverBranch(
  depth: Depth,
  driver: Target,
  id: string,
  family: 'voltage-source' | 'resistor',
  positive: string,
  negative: string,
  devices: ResolvedDevice[],
  wires: Connection[],
): Target {
  const deviceId = `~sim~tb6612~${id}~${partTargetKey(driver)}`
  const ref = { assetId: `sim-tb6612-${deviceId}`, version: '1.0.0' }
  const key = family === 'resistor' ? 'resistanceOhm' : 'voltage'
  const value = family === 'resistor' ? 200_000 : 0
  const definition: DeviceDefinition = {
    ref,
    ports: ['p', 'n'].map(id => ({
      id, local: identityPose(), direction: 'passive', unit: 'V', kind: 'electrical',
    })),
    parts: [],
    visuals: [],
    parameters: { [key]: { value, unit: family === 'resistor' ? 'Ω' : 'V' } },
    models: {
      [depth]: {
        electrical: { assetId: `electrical-${family}-${depth}`, version: '1.0.0' },
        libraries: [],
      },
    },
    annotations: [],
  }
  devices.push({
    instance: { id: deviceId, definition: ref, transform: identityPose(), parameters: {} },
    depth,
    parts: [{ path: [], definition, world: identityPose(), parameters: { [key]: value } }],
  })
  for (const [pin, portId] of [['p', positive], ['n', negative]] as const) {
    wires.push({
      kind: 'wire',
      id: `sim:wire:${deviceId}:${pin}`,
      a: makeEndpoint(deviceId, [], pin),
      b: makeEndpoint(driver.deviceId, driver.partPath, portId),
      parameters: {},
    })
  }
  return makeTarget(deviceId, [])
}

function buildEndpointNodeMap(network: Network): Map<string, Id> {
  const map = new Map<string, Id>()
  for (const node of network.nodes) {
    for (const endpoint of node.endpoints) {
      map.set(circuitEndpointKey(endpoint), node.id)
    }
  }
  return map
}

function distanceToStadiumOutline(
  x: number,
  z: number,
  halfStraight: number,
  radius: number,
): number {
  const dxStraight = Math.max(Math.abs(x) - halfStraight, 0)
  const topSegment = Math.hypot(dxStraight, z - radius)
  const bottomSegment = Math.hypot(dxStraight, z + radius)

  const distanceToArc = (centerX: number, outwardSign: 1 | -1): number => {
    const vx = x - centerX
    const vz = z
    if (outwardSign * vx >= 0) {
      return Math.abs(Math.hypot(vx, vz) - radius)
    }
    return Math.min(
      Math.hypot(vx, z - radius),
      Math.hypot(vx, z + radius),
    )
  }

  const rightArc = distanceToArc(halfStraight, 1)
  const leftArc = distanceToArc(-halfStraight, -1)
  return Math.min(topSegment, bottomSegment, rightArc, leftArc)
}

export function reflectanceAtTrackPoint(binding: TrackBinding, worldPoint: Vec3): number {
  const local = inverseTransformPoint(binding.world, worldPoint)
  const distance = distanceToStadiumOutline(
    local[0],
    local[2],
    binding.straightLengthM / 2,
    binding.arcRadiusM,
  )
  if (distance <= binding.lineWidthM / 2) {
    return binding.lineReflectance
  }
  return binding.surfaceReflectance
}

function collectPartIndex(
  resolved: ResolvedDeviceDetails[],
): Map<string, { device: ResolvedDeviceDetails; part: ResolvedPartDetails }> {
  const index = new Map<string, { device: ResolvedDeviceDetails; part: ResolvedPartDetails }>()
  for (const device of resolved) {
    for (const part of device.parts) {
      index.set(partLocationKey({ deviceId: device.instance.id, partPath: part.path }), {
        device,
        part,
      })
    }
  }
  return index
}

export function prepareSimulationDesign(
  design: ExperimentDesign,
  definitions: DeviceDefinition[],
): PreparedSimulation {
  const depth = design.depth
  const resolved = design.devices.map((device) =>
    resolveDevice(device, definitions, depth),
  )
  const partIndex = collectPartIndex(resolved)
  const joints = design.connections.filter(
    (connection): connection is JointConnection => connection.kind === 'joint',
  )

  const baseNetwork = buildNetwork(resolved, design.connections)
  const baseEndpointToNode = buildEndpointNodeMap(baseNetwork)

  const needsPhysics = resolved.some((device) =>
    device.parts.some((part) => {
      const family = behaviorFamilyOf(part, depth)
      return family !== undefined && PHYSICS_NEED_FAMILIES.has(family)
    }),
  )

  const driverSources: { target: Target; outputs: Target[] }[] = []
  const syntheticDevices: ResolvedDevice[] = []
  const syntheticWires: Connection[] = []
  for (const device of resolved) {
    for (const part of device.parts) {
      if (behaviorFamilyOf(part, depth) !== 'tb6612') continue
      const target = makeTarget(device.instance.id, part.path)
      const outputs = DRIVER_CHANNELS.map(channel => connectDriverBranch(
        depth, target, channel, 'voltage-source', `${channel}O1`, `${channel}O2`,
        syntheticDevices, syntheticWires,
      ))
      for (const pin of ['STBY', 'AIN1', 'AIN2', 'PWMA', 'BIN1', 'BIN2', 'PWMB']) {
        connectDriverBranch(depth, target, pin, 'resistor', pin, 'GND-1', syntheticDevices, syntheticWires)
      }
      driverSources.push({ target, outputs })
    }
  }

  const runtimeNetwork: Network =
    syntheticDevices.length === 0
      ? baseNetwork
      : buildNetwork(
          [...resolved, ...syntheticDevices] as ResolvedDevice[],
          [...design.connections, ...syntheticWires],
        )
  const runtimeEndpointToNode =
    runtimeNetwork === baseNetwork
      ? baseEndpointToNode
      : buildEndpointNodeMap(runtimeNetwork)

  const needsCircuit = runtimeNetwork.branches.length > 0

  /* --------------------------- TCRT sensors --------------------------- */
  const sensors: TcrtSensorBinding[] = []
  for (const device of resolved) {
    for (const part of device.parts) {
      if (behaviorFamilyOf(part, depth) !== 'tcrt5000') continue
      const behaviorRef = part.definition.models[depth]?.behavior
      const behavior = behaviorRef === undefined ? undefined : findBehavior(behaviorRef)
      if (behavior === undefined || behavior.kind !== 'sensor') {
        throw new Error(
          `设备 "${device.instance.id}" 部件 ${JSON.stringify(part.path)} 的反射传感器行为未注册`,
        )
      }
      const target = makeTarget(device.instance.id, part.path)
      const sensingDistanceM = readNumber(part.parameters, 'sensingDistanceM', 0.008)
      sensors.push({
        key: partLocationKey(target),
        target,
        deviceId: device.instance.id,
        partPath: [...part.path],
        part,
        behavior,
        parameters: part.parameters,
        sensingDistanceM,
        maxDistanceM: Math.max(sensingDistanceM + 0.001, 0.001),
      })
    }
  }

  /* ------------------------------ Tracks ------------------------------ */
  const tracks: TrackBinding[] = []
  const environment = design.initial.environment
  for (const device of resolved) {
    for (const part of device.parts) {
      if (behaviorFamilyOf(part, depth) !== 'line-track') continue
      const target = makeTarget(device.instance.id, part.path)
      const deviceState = readDeviceState(design, device.instance.id)
      const surfaceReflectance = readNumber(
        deviceState,
        'surfaceReflectance',
        readNumber(
          environment,
          'surfaceReflectance',
          readNumber(part.parameters, 'surfaceReflectance', 0.85),
        ),
      )
      const lineReflectance = readNumber(
        deviceState,
        'lineReflectance',
        readNumber(
          environment,
          'lineReflectance',
          readNumber(part.parameters, 'lineReflectance', 0.08),
        ),
      )
      tracks.push({
        key: partLocationKey(target),
        target,
        part,
        world: part.world,
        parameters: part.parameters,
        surfaceReflectance,
        lineReflectance,
        lineWidthM: readNumber(part.parameters, 'lineWidthM', 0.018),
        straightLengthM: readNumber(part.parameters, 'straightLengthM', 0.8),
        arcRadiusM: readNumber(part.parameters, 'arcRadiusM', 0.28),
      })
    }
  }
  const trackByKey = new Map(tracks.map((track) => [track.key, track]))

  /* --------------------------- Conveyors ------------------------------ */
  const conveyors: ConveyorBinding[] = []
  const conveyorByKey = new Map<string, ConveyorBinding>()
  for (const device of resolved) {
    for (const part of device.parts) {
      if (behaviorFamilyOf(part, depth) !== 'conveyor') continue
      const target = makeTarget(device.instance.id, part.path)
      const key = partLocationKey(target)
      const motorEntry = device.parts.find(
        (candidate) =>
          candidate.path.length > 0 && behaviorFamilyOf(candidate, depth) === 'dc-motor',
      )
      let motorTarget: Target | null = null
      let motorPart: ResolvedPartDetails | null = null
      let motorRatedVoltageV = 6
      let motorNoLoadSpeedRpm = 200
      let mPlusNodeId: Id | null = null
      let mMinusNodeId: Id | null = null
      if (motorEntry !== undefined) {
        motorPart = motorEntry
        motorTarget = makeTarget(device.instance.id, motorEntry.path)
        motorRatedVoltageV = readNumber(motorEntry.parameters, 'ratedVoltageV', 6)
        motorNoLoadSpeedRpm = readNumber(motorEntry.parameters, 'noLoadSpeedRpm', 200)
        const plusKey = circuitEndpointKey(
          makeEndpoint(device.instance.id, motorEntry.path, 'M+'),
        )
        const minusKey = circuitEndpointKey(
          makeEndpoint(device.instance.id, motorEntry.path, 'M-'),
        )
        mPlusNodeId = baseEndpointToNode.get(plusKey) ?? null
        mMinusNodeId = baseEndpointToNode.get(minusKey) ?? null
      }
      const deviceState = readDeviceState(design, device.instance.id)
      const binding: ConveyorBinding = {
        key,
        target,
        deviceId: device.instance.id,
        partPath: [...part.path],
        part,
        worldPose: part.world,
        parameters: part.parameters,
        beltLengthM: readNumber(part.parameters, 'beltLengthM', 1),
        beltWidthM: readNumber(part.parameters, 'beltWidthM', 0.3),
        beltTopLocalY: readNumber(part.parameters, 'beltTopLocalY', 0.12),
        drumRadiusM: readNumber(part.parameters, 'drumRadiusM', 0.02),
        maxSpeedMps: readNumber(part.parameters, 'maxSpeedMps', 0.3),
        detectionZoneWidthM: readNumber(part.parameters, 'detectionZoneWidthM', 0.12),
        motorTarget,
        motorPart,
        motorRatedVoltageV,
        motorNoLoadSpeedRpm,
        mPlusNodeId,
        mMinusNodeId,
        initialBeltPositionM: readNumber(deviceState, 'beltPositionM', 0),
      }
      conveyors.push(binding)
      conveyorByKey.set(key, binding)
    }
  }

  /* -------------------------- Color sensors --------------------------- */
  const colorSensors: ColorSensorBinding[] = []
  const colorSensorByKey = new Map<string, ColorSensorBinding>()
  for (const device of resolved) {
    for (const part of device.parts) {
      if (behaviorFamilyOf(part, depth) !== 'color-sensor') continue
      const target = makeTarget(device.instance.id, part.path)
      const key = partLocationKey(target)
      const conveyor = conveyors[0] ?? null
      const sensorConveyorLocal =
        conveyor === null ? null : inverseTransformPoint(conveyor.worldPose, part.world.position)
      const deviceState = readDeviceState(design, device.instance.id)
      const sdaKey = circuitEndpointKey(
        makeEndpoint(device.instance.id, part.path, 'sda'),
      )
      const sclKey = circuitEndpointKey(
        makeEndpoint(device.instance.id, part.path, 'scl'),
      )
      const binding: ColorSensorBinding = {
        key,
        target,
        deviceId: device.instance.id,
        partPath: [...part.path],
        part,
        i2cAddress: parseHexOrNumber(part.parameters.i2cAddress, 0x29),
        detectionDistanceM: readNumber(part.parameters, 'detectionDistanceM', 0.012),
        gain: readNumber(deviceState, 'gain', 16),
        integrationTimeMs: readNumber(deviceState, 'integrationTimeMs', 50),
        conveyor,
        sensorConveyorLocal,
        sdaNodeId: baseEndpointToNode.get(sdaKey) ?? null,
        sclNodeId: baseEndpointToNode.get(sclKey) ?? null,
      }
      colorSensors.push(binding)
      colorSensorByKey.set(key, binding)
    }
  }

  /* ------------------------------ Arm --------------------------------- */
  const armBindings: ArmBinding[] = []
  for (const device of resolved) {
    for (const part of device.parts) {
      if (behaviorFamilyOf(part, depth) !== 'robot-arm') continue
      const target = makeTarget(device.instance.id, part.path)
      armBindings.push({
        key: partLocationKey(target),
        target,
        deviceId: device.instance.id,
        partPath: [...part.path],
        part,
        pwmFrequencyHz: readNumber(part.parameters, 'pwmFrequencyHz', 50),
      })
    }
  }

  /* --------------------------- Workpieces ----------------------------- */
  const kinematicPieces: KinematicPieceBinding[] = []
  // 只有分拣场景接管工件运动。其余场景中的物块由刚体世界处理碰撞。
  const sortingActive = conveyors.length > 0 || colorSensors.length > 0 || resolved.some(
    (device) => device.parts.some((part) => behaviorFamilyOf(part, depth) === 'robot-arm'),
  )
  for (const device of sortingActive ? resolved : []) {
    for (const part of device.parts) {
      if (part.path.length || behaviorFamilyOf(part, depth) !== 'workpiece') continue
      const target = makeTarget(device.instance.id, part.path)
      const rawSize = part.parameters.sizeM
      const sizeM = typeof rawSize === 'number' && Number.isFinite(rawSize) ? rawSize : 0.04
      const opticalColorRaw = part.parameters.opticalColor
      kinematicPieces.push({
        key: partLocationKey(target),
        target,
        initialPose: part.world,
        opticalColor: typeof opticalColorRaw === 'string' ? opticalColorRaw : 'none',
        halfSizeM: sizeM / 2,
      })
    }
  }

  const workpieceDeviceIds = new Set(
    kinematicPieces.map((piece) => piece.target.deviceId),
  )
  const physicsDevices: ResolvedDevice[] = resolved.filter(
    (device) => !workpieceDeviceIds.has(device.instance.id),
  )

  /* --------------------------- Board bindings -------------------------- */
  // 板卡接入电路即提供测量通道。只有配置了程序的板卡才创建语言运行时。
  const sensorByNode = new Map<Id, SensorPinLink>()
  for (const sensor of sensors) {
    for (const output of ['ao', 'do'] as const) {
      const endpoint = makeEndpoint(sensor.deviceId, sensor.partPath, output)
      const nodeId = baseEndpointToNode.get(circuitEndpointKey(endpoint))!
      sensorByNode.set(nodeId, { sensorKey: sensor.key, output })
    }
  }
  const boardParts: BoardBinding[] = []
  for (const branch of baseNetwork.branches) {
    if (!branch.boardPins) continue
    const { deviceId, partPath } = branch.device
    const { part } = partIndex.get(partLocationKey(branch.device))!
    const nodeIdByPortId = new Map<string, Id>()
    const sensorOutputByPortId = new Map<string, SensorPinLink>()
    for (const portId of branch.boardPins.digital) {
      const endpoint = makeEndpoint(deviceId, partPath, portId)
      const nodeId = baseEndpointToNode.get(circuitEndpointKey(endpoint))!
      nodeIdByPortId.set(portId, nodeId)
      const sensor = sensorByNode.get(nodeId)
      if (sensor) sensorOutputByPortId.set(portId, sensor)
    }
    const supplyVoltageV = readNumber(part.parameters, 'ioVoltageV', 3.3)
    boardParts.push({
      deviceId,
      partPath,
      part,
      pins: branch.boardPins,
      adcReferenceV: readNumber(part.parameters, 'adcReferenceV', supplyVoltageV),
      supplyVoltageV,
      nodeIdByPortId,
      sensorOutputByPortId,
    })
  }

  const boards: PreparedBoardBinding[] = []
  for (const program of design.programs) {
    const { boardId } = program
    if (boards.some(board => board.boardId === boardId)) {
      throw new Error(`板 "${boardId}" 配置了重复程序`)
    }
    const parts = boardParts.filter(board => board.deviceId === boardId)
    const board = parts.find(candidate => candidate.partPath.length === 0) ?? parts[0]
    if (!board) throw new Error(`设备 "${boardId}" 缺少 ESP32 开发板模型，无法执行程序`)
    boards.push({ ...board, boardId, program, colorSensor: null })
  }

  const boardPinByEndpointKey = new Map<
    string,
    { board: PreparedBoardBinding; portId: string; target: Target }
  >()
  for (const board of boards) {
    for (const portId of board.pins.digital) {
      const target = makeTarget(board.deviceId, board.partPath, portId)
      boardPinByEndpointKey.set(
        circuitEndpointKey(makeEndpoint(board.deviceId, board.partPath, portId)),
        { board, portId, target },
      )
    }
  }

  // Associate color sensors with the board whose pin nodes include sda and scl.
  for (const board of boards) {
    const boardNodeIds = new Set(board.nodeIdByPortId.values())
    const matched = colorSensors.find(
      (sensor) =>
        sensor.sdaNodeId !== null &&
        sensor.sclNodeId !== null &&
        boardNodeIds.has(sensor.sdaNodeId) &&
        boardNodeIds.has(sensor.sclNodeId),
    )
    if (matched !== undefined) {
      board.colorSensor = matched
    }
  }

  /* ----------------------------- Arm links ----------------------------- */
  const armLinksByPinKey = new Map<string, ArmLink[]>()
  for (const arm of armBindings) {
    for (const port of arm.part.definition.ports) {
      if (port.kind !== 'electrical' || !port.id.startsWith('pwm-')) continue
      const portEndpointKey = circuitEndpointKey(
        makeEndpoint(arm.deviceId, arm.partPath, port.id),
      )
      const nodeId = baseEndpointToNode.get(portEndpointKey)
      if (nodeId === undefined) continue
      const node = baseNetwork.nodes.find((candidate) => candidate.id === nodeId)
      if (node === undefined) continue
      for (const endpoint of node.endpoints) {
        const pin = boardPinByEndpointKey.get(circuitEndpointKey(endpoint))
        if (pin === undefined) continue
        const boardPinKey = locationKey(pin.target)
        const link: ArmLink = {
          boardPinKey,
          boardId: pin.board.boardId,
          portId: pin.portId,
          armTarget: arm.target,
          armPortId: port.id,
          frequencyHz: arm.pwmFrequencyHz,
          isGripper: port.id === 'pwm-gripper',
        }
        const list = armLinksByPinKey.get(boardPinKey) ?? []
        list.push(link)
        armLinksByPinKey.set(boardPinKey, list)
      }
    }
  }

  /* --------------------------- Driver bindings ------------------------- */
  const driverNodes = new Map(baseNetwork.nodes.map(node => [node.id, node]))
  const drivers: DriverBinding[] = driverSources.map(({ target, outputs }) => {
    function nodeIdFor(portId: string): Id {
      const endpoint = makeEndpoint(target.deviceId, target.partPath, portId)
      const nodeId = baseEndpointToNode.get(circuitEndpointKey(endpoint))
      if (nodeId === undefined) throw new Error(`电机驱动 ${partTargetKey(target)} 缺少 ${portId} 节点`)
      return nodeId
    }

    function logicBinding(portId: string): LogicInputBinding {
      const nodeId = nodeIdFor(portId)
      for (const endpoint of driverNodes.get(nodeId)!.endpoints) {
        const pin = boardPinByEndpointKey.get(circuitEndpointKey(endpoint))
        if (pin) return { nodeId, boardPinKey: locationKey(pin.target) }
      }
      return { nodeId }
    }

    return {
      vmNodeId: nodeIdFor('VM'),
      vccNodeId: nodeIdFor('VCC'),
      stby: logicBinding('STBY'),
      channels: DRIVER_CHANNELS.map((channel, index) => ({
        syntheticSourceTarget: outputs[index]!,
        pwm: logicBinding(`PWM${channel}`),
        in1: logicBinding(`${channel}IN1`),
        in2: logicBinding(`${channel}IN2`),
      })),
    }
  })

  /* ------------------- Sources, potentiometers, switches ---------------- */
  const branchPartKeys = new Set(
    baseNetwork.branches
      .map((branch) => {
        const device = branch.device.deviceId
        const partPath = branch.device.partPath
        return partLocationKey({ deviceId: device, partPath })
      })
      .filter((key, index, all) => all.indexOf(key) === index),
  )
  const generators: PreparedSimulation['generators'] = new Map()
  const voltageSources: VoltageSourceBinding[] = []
  const voltageSourceByKey = new Map<string, VoltageSourceBinding>()
  const potentiometers: PotentiometerBinding[] = []
  const potentiometerByKey = new Map<string, PotentiometerBinding>()
  const switches: SwitchBinding[] = []
  const switchByKey = new Map<string, SwitchBinding>()

  for (const [key, entry] of partIndex) {
    const { device, part } = entry
    const behaviorFamily = behaviorFamilyOf(part, depth)
    const electricalFamily = electricalFamilyOf(part, depth)
    if (!branchPartKeys.has(key)) continue
    const target = makeTarget(device.instance.id, part.path)
    const deviceState = readDeviceState(design, device.instance.id)

    if (behaviorFamily === 'signal-generator') {
      generators.set(key, { target, settings: parseSignalGeneratorSettings(part.parameters) })
    }

    if (behaviorFamily === 'bench-supply' || behaviorFamily === 'battery-pack') {
      let initialVoltage: number
      if (behaviorFamily === 'bench-supply') {
        initialVoltage = readNumber(
          deviceState,
          'setVoltageV',
          readNumber(part.parameters, 'setVoltageV', 0),
        )
      } else {
        initialVoltage = readNumber(
          deviceState,
          'setVoltageV',
          readNumber(part.parameters, 'nominalVoltageV', 0),
        )
      }
      const initialEnabled = readBoolean(
        deviceState,
        'outputEnabled',
        behaviorFamily !== 'bench-supply',
      )
      const initialCurrentLimit =
        behaviorFamily === 'bench-supply'
          ? readNumber(
              deviceState,
              'setCurrentLimitA',
              readNumber(part.parameters, 'setCurrentLimitA', 0),
            )
          : undefined
      const binding: VoltageSourceBinding = {
        key,
        target,
        part,
        deviceState,
        initialVoltage,
        initialCurrentLimit,
        initialEnabled,
        maxVoltageV:
          typeof part.parameters.maxVoltageV === 'number'
            ? part.parameters.maxVoltageV
            : undefined,
        maxCurrentA:
          typeof part.parameters.maxCurrentA === 'number'
            ? part.parameters.maxCurrentA
            : undefined,
      }
      voltageSources.push(binding)
      voltageSourceByKey.set(key, binding)
      continue
    }

    if (electricalFamily === 'potentiometer' || behaviorFamily === 'potentiometer') {
      const initialPosition = clamp01(
        readNumber(
          deviceState,
          'position',
          readNumber(part.parameters, 'position', 0.5),
        ),
      )
      const binding: PotentiometerBinding = {
        key,
        target,
        part,
        initialPosition,
      }
      potentiometers.push(binding)
      potentiometerByKey.set(key, binding)
      continue
    }

    if (electricalFamily === 'switch' || behaviorFamily === 'switch' || behaviorFamily === 'button') {
      const initialClosed = readBoolean(
        deviceState,
        'closed',
        readBoolean(part.parameters, 'closed', readBoolean(part.parameters, 'initialClosed', false)),
      )
      const binding: SwitchBinding = {
        key,
        target,
        part,
        initialClosed,
      }
      switches.push(binding)
      switchByKey.set(key, binding)
    }
  }

  /* --------------------------- Motor couplings ------------------------- */
  const couplings: BoundMotorCoupling[] = []
  if (needsCircuit && needsPhysics) {
    for (const coupling of bindMotorCouplings(resolved)) {
      const { target } = parseChannelId(coupling.currentChannelId)
      const key = partLocationKey(target)
      couplings.push({
        coupling,
        target,
        key,
      })
    }
  }

  const motorSpeedDrives: BoundMotorSpeedDrive[] = []
  if (needsCircuit && needsPhysics) {
    motorSpeedDrives.push(...bindMotorSpeedDriveTargets(resolved, runtimeEndpointToNode))
  }

  /* ----------------------------- Probe plan ---------------------------- */
  const waveformChannelIds = baseNetwork.nodes.map(node => nodeVoltageChannel(node.id))
  const sensorPins: Array<MeasurementProbePlan['sensorPins'][number]> = []
  const supplies: Array<MeasurementProbePlan['supplies'][number]> = []
  for (const branch of baseNetwork.branches) {
    const { part } = partIndex.get(partLocationKey(branch.device))!
    const family = electricalFamilyOf(part, depth)!
    if (supportsBranchCurrent(family)) waveformChannelIds.push(branchCurrentChannel(branch.id))
    if (family === 'bench-supply') {
      supplies.push({
        target: branch.device,
        positive: nodeVoltageChannel(branch.nodes[0]!),
        negative: nodeVoltageChannel(branch.nodes[1]!),
        current: branchCurrentChannel(branch.id),
      })
    }
    if (family === 'led') waveformChannelIds.push(ledBrightnessChannel(branch.device))
    if (isDigitalChipKind(family)) {
      const ports = part.definition.ports.filter(port => port.kind === 'electrical')
      const signals = digitalSignalPortIds(family, ports.map(port => port.id), part.parameters)
      for (const portId of signals) {
        waveformChannelIds.push(digitalChannel({ ...branch.device, portId }))
      }
    }
  }
  for (const board of boardParts) {
    for (const portId of board.pins.digital) {
      const target = makeTarget(board.deviceId, board.partPath, portId)
      const link = board.sensorOutputByPortId.get(portId)
      if (link) sensorPins.push({ link, target, board })
      else waveformChannelIds.push(digitalChannel(target))
      if (board.pins.pwm.includes(portId)) waveformChannelIds.push(pwmChannel(target))
      if (board.pins.adc.includes(portId) && !link) {
        waveformChannelIds.push(adcChannel(target), adcRatioChannel(target))
      }
    }
  }
  for (const { coupling } of couplings) waveformChannelIds.push(coupling.currentChannelId)
  const probePlan: MeasurementProbePlan = { waveformChannelIds, sensorPins, supplies }
  return {
    design,
    definitions,
    depth,
    resolved,
    partIndex,
    joints,
    baseNetwork,
    runtimeNetwork,
    needsCircuit,
    needsPhysics,
    physicsDevices,
    boards,
    sensors,
    tracks,
    trackByKey,
    conveyors,
    conveyorByKey,
    colorSensors,
    colorSensorByKey,
    armBindings,
    armLinksByPinKey,
    kinematicPieces,
    drivers,
    generators,
    voltageSources,
    voltageSourceByKey,
    potentiometers,
    potentiometerByKey,
    switches,
    switchByKey,
    couplings,
    motorSpeedDrives,
    probePlan,
  }
}

export function driveEvent(
  target: Target,
  time: number,
  value: number,
): Drive {
  return { target, time, value }
}
