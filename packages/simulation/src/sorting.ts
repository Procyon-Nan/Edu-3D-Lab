import { mechanicals } from '@edu/assets/models'
import type {
  BodyPose,
  Contact,
  Depth,
  Id,
  ParametersMap,
  Pose,
  Reading,
  Target,
  Vec3,
} from '@edu/contracts'
import type { ResolvedPartDetails } from '@edu/device-model'
import {
  clonePose,
  composePose,
  inverseTransformPoint,
  invertPose,
  makeChannelId,
  rotateVec3,
  transformPoint,
} from '@edu/device-model'
import type {
  ColorSensorBinding,
  ConveyorBinding,
  PreparedSimulation,
} from './adapters'

const BEHAVIOR_ASSET_PATTERN = /^behavior-(.+)-(?:basic|standard|advanced)$/
const IDENTITY_ROTATION: Pose['rotation'] = [0, 0, 0, 1]
const FALLBACK_GRAVITY = 9.81
const BIN_BOTTOM_LOCAL_Y = 0.004
const SUPPORT_SNAP_TOLERANCE_M = 0.01
const GRIP_OPEN_FRACTION = 0.9
const GRIP_CLOSE_FRACTION = 0.8
const GRASP_TOLERANCE_M = 0.004

const MECHANICAL_MODELS = new Map(
  mechanicals.map((model) => [model.assetId, model.payload]),
)

export const TCS34725_REGISTERS = {
  enable: 0x00,
  atime: 0x01,
  control: 0x0f,
  id: 0x12,
  status: 0x13,
  cdata: 0x14,
  rdata: 0x16,
  gdata: 0x18,
  bdata: 0x1a,
} as const

export const TCS34725_GAINS = [1, 4, 16, 60] as const

export const SORTING_HELD_CHANNEL_PREFIX = 'industrial-sorting:held:'
export const SORTING_SENSOR_CHANNEL_PREFIX = 'industrial-sorting:sensor:'

export interface Tcs34725Rgbc {
  clear: number
  red: number
  green: number
  blue: number
}

export function tcs34725IntegrationTimeMs(atime: number): number {
  return (256 - (atime & 0xff)) * 2.4
}

export function decodeTcs34725Rgbc(raw: readonly number[]): Tcs34725Rgbc {
  if (raw.length < 8) {
    throw new RangeError(`TCS34725 RGBC 数据块需要 8 字节，收到 ${raw.length} 字节`)
  }
  const word = (lowIndex: number, highIndex: number): number =>
    (((raw[highIndex]! & 0xff) << 8) | (raw[lowIndex]! & 0xff)) & 0xffff
  return {
    clear: word(0, 1),
    red: word(2, 3),
    green: word(4, 5),
    blue: word(6, 7),
  }
}

export function encodeTcs34725Rgbc(counts: Tcs34725Rgbc): number[] {
  const word = (value: number): [number, number] => [
    value & 0xff,
    (value >> 8) & 0xff,
  ]
  return [
    ...word(counts.clear),
    ...word(counts.red),
    ...word(counts.green),
    ...word(counts.blue),
  ]
}

function behaviorFamilyOf(part: ResolvedPartDetails, depth: Depth): string | null {
  const ref = part.definition.models[depth]?.behavior
  if (ref === undefined) return null
  const match = BEHAVIOR_ASSET_PATTERN.exec(ref.assetId)
  return match === null ? null : (match[1] ?? null)
}

function mechanicalData(
  part: ResolvedPartDetails,
  depth: Depth,
): Record<string, unknown> | null {
  const ref = part.definition.models[depth]?.mechanical
  if (ref === undefined) return null
  return MECHANICAL_MODELS.get(ref.assetId)?.data ?? null
}

function readVec3(value: unknown, fallback: Vec3): Vec3 {
  if (!Array.isArray(value) || value.length < 3) return [...fallback] as Vec3
  const [x, y, z] = value
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof z !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(z)
  ) {
    return [...fallback] as Vec3
  }
  return [x, y, z]
}

function readNumberParameter(
  source: ParametersMap,
  key: string,
  fallback: number,
): number {
  const value = source[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((segment, index) => segment === b[index])
}

function pathEndsWith(path: readonly string[], suffix: string): boolean {
  return path.length > 0 && path[path.length - 1] === suffix
}

function relativeAbsExtents(rotation: Pose['rotation'], halfSize: number): Vec3 {
  const [x, y, z, w] = rotation
  const m00 = 1 - 2 * (y * y + z * z)
  const m01 = 2 * (x * y - z * w)
  const m02 = 2 * (x * z + y * w)
  const m10 = 2 * (x * y + z * w)
  const m11 = 1 - 2 * (x * x + z * z)
  const m12 = 2 * (y * z - x * w)
  const m20 = 2 * (x * z - y * w)
  const m21 = 2 * (y * z + x * w)
  const m22 = 1 - 2 * (x * x + y * y)
  return [
    halfSize * (Math.abs(m00) + Math.abs(m01) + Math.abs(m02)),
    halfSize * (Math.abs(m10) + Math.abs(m11) + Math.abs(m12)),
    halfSize * (Math.abs(m20) + Math.abs(m21) + Math.abs(m22)),
  ]
}

interface GripZoneSpec {
  readonly center: Vec3
  readonly halfExtents: Vec3
}

interface TableSurface {
  readonly pose: Pose
  readonly halfX: number
  readonly halfZ: number
  readonly topLocalY: number
}

interface BinSurface {
  readonly deviceId: Id
  readonly pose: Pose
  readonly interiorHalfX: number
  readonly interiorHalfZ: number
  readonly outerHalfX: number
  readonly outerHalfZ: number
  readonly wallTopLocalY: number
  readonly bottomLocalY: number
}

type WorkpieceSupport =
  | { readonly kind: 'conveyor'; readonly conveyor: ConveyorBinding }
  | { readonly kind: 'table' }
  | { readonly kind: 'bin'; readonly bin: BinSurface }
  | { readonly kind: 'floor' }
  | null

interface WorkpieceState {
  readonly binding: PreparedSimulation['kinematicPieces'][number]
  readonly key: string
  readonly deviceId: Id
  readonly color: string
  readonly halfSizeM: number
  pose: Pose
  velocity: Vec3
  support: WorkpieceSupport
  attachedArm: GripperState | null
  attachmentLocal: Pose | null
}

interface GripperState {
  readonly deviceId: Id
  readonly gripperPath: string[] | null
  readonly openingMinM: number
  readonly openingMaxM: number
  readonly gripZone: GripZoneSpec
  openingM: number
  graspArmed: boolean
  holding: WorkpieceState | null
  pose: Pose | null
}

interface SensorRegisterState {
  readonly registers: Uint8Array
  readonly counts: Tcs34725Rgbc
  pointer: number
  autoIncrement: boolean
  valid: boolean
  conversionStart: number | null
}

interface SensorState {
  readonly binding: ColorSensorBinding
  detected: WorkpieceState | null
  readonly emitterLocal: Vec3
  readonly axisLocal: Vec3
  readonly registers: SensorRegisterState
}

interface SurfaceCandidate {
  readonly height: number
  readonly support: Exclude<WorkpieceSupport, null>
}

export interface SortingUpdateInput {
  readonly time: number
  readonly dt: number
  readonly conveyorSpeeds: ReadonlyMap<string, { readonly speedMps: number }>
  readonly poses: readonly BodyPose[]
}

export class IndustrialSortingSimulation {
  private readonly depth: Depth
  private readonly gravity: number
  private readonly conveyors: ConveyorBinding[]
  private readonly workpieces: WorkpieceState[] = []
  private readonly workpieceByKey = new Map<string, WorkpieceState>()
  private readonly grippers: GripperState[] = []
  private readonly gripperByDeviceId = new Map<Id, GripperState>()
  private readonly sensors: SensorState[] = []
  private readonly sensorByKey = new Map<string, SensorState>()
  private readonly tables: TableSurface[] = []
  private readonly bins: BinSurface[] = []

  constructor(prepared: PreparedSimulation) {
    this.depth = prepared.depth
    this.conveyors = [...prepared.conveyors]
    const rawGravity = prepared.design.initial.environment.gravity
    this.gravity =
      typeof rawGravity === 'number' && Number.isFinite(rawGravity) && rawGravity >= 0
        ? rawGravity
        : FALLBACK_GRAVITY
    this.collectScenery(prepared)
    this.collectGrippers(prepared)
    this.collectSensors(prepared)
    this.collectWorkpieces(prepared)
  }

  private collectScenery(prepared: PreparedSimulation): void {
    for (const device of prepared.resolved) {
      for (const part of device.parts) {
        const family = behaviorFamilyOf(part, this.depth)
        if (family === 'table') {
          this.tables.push({
            pose: clonePose(part.world),
            halfX: readNumberParameter(part.parameters, 'lengthM', 1.2) / 2,
            halfZ: readNumberParameter(part.parameters, 'widthM', 0.6) / 2,
            topLocalY: readNumberParameter(part.parameters, 'heightM', 0.75),
          })
        } else if (family === 'sorting-bin') {
          this.bins.push({
            deviceId: device.instance.id,
            pose: clonePose(part.world),
            interiorHalfX: readNumberParameter(part.parameters, 'interiorLengthM', 0.174) / 2,
            interiorHalfZ: readNumberParameter(part.parameters, 'interiorWidthM', 0.114) / 2,
            outerHalfX: readNumberParameter(part.parameters, 'outerLengthM', 0.18) / 2,
            outerHalfZ: readNumberParameter(part.parameters, 'outerWidthM', 0.12) / 2,
            wallTopLocalY: readNumberParameter(part.parameters, 'wallHeightM', 0.055),
            bottomLocalY: BIN_BOTTOM_LOCAL_Y,
          })
        }
      }
    }
  }

  private collectGrippers(prepared: PreparedSimulation): void {
    for (const arm of prepared.armBindings) {
      const device = prepared.resolved.find(
        (candidate) => candidate.instance.id === arm.deviceId,
      )
      const gripperPart = device?.parts.find((part) => pathEndsWith(part.path, 'gripper'))
      if (gripperPart === undefined) continue
      const data = mechanicalData(gripperPart, this.depth)
      const rawZone = data?.gripZoneLocal
      let center: Vec3 = [0, 0, 0.052]
      let halfExtents: Vec3 = [0.011, 0.008, 0.02]
      if (typeof rawZone === 'object' && rawZone !== null) {
        const candidate = rawZone as {
          readonly center?: unknown
          readonly halfExtents?: unknown
        }
        center = readVec3(candidate.center, center)
        halfExtents = readVec3(candidate.halfExtents, halfExtents)
      }
      const openingMinM = readNumberParameter(gripperPart.parameters, 'openingMinM', 0)
      const openingMaxM = readNumberParameter(gripperPart.parameters, 'openingMaxM', 0.04)
      const state = prepared.design.initial.deviceState[arm.deviceId]
      const initialOpening = state?.gripperOpeningM
      const openingM =
        typeof initialOpening === 'number' && Number.isFinite(initialOpening)
          ? clamp(initialOpening, openingMinM, openingMaxM)
          : openingMaxM
      const gripper: GripperState = {
        deviceId: arm.deviceId,
        gripperPath: [...gripperPart.path],
        openingMinM,
        openingMaxM,
        gripZone: { center, halfExtents },
        openingM,
        graspArmed: openingM >= this.openThreshold(openingMinM, openingMaxM),
        holding: null,
        pose: null,
      }
      this.grippers.push(gripper)
      this.gripperByDeviceId.set(arm.deviceId, gripper)
    }
  }

  private collectSensors(prepared: PreparedSimulation): void {
    for (const sensor of prepared.colorSensors) {
      const data = mechanicalData(sensor.part, this.depth)
      const emitterLocal = readVec3(data?.emitterLocal, [0, -0.0021, 0.0065])
      const axisLocal = readVec3(data?.sensingAxisLocal, [0, -1, 0])
      const state: SensorState = {
        binding: sensor,
        detected: null,
        emitterLocal,
        axisLocal,
        registers: {
          registers: new Uint8Array(32),
          counts: { clear: 0, red: 0, green: 0, blue: 0 },
          pointer: TCS34725_REGISTERS.id,
          autoIncrement: false,
          valid: false,
          conversionStart: null,
        },
      }
      this.sensors.push(state)
      this.sensorByKey.set(sensor.key, state)
    }
  }

  private collectWorkpieces(prepared: PreparedSimulation): void {
    for (const binding of prepared.kinematicPieces) {
      const pose = clonePose(binding.initialPose)
      const piece: WorkpieceState = {
        binding,
        key: binding.key,
        deviceId: binding.target.deviceId,
        color: binding.opticalColor,
        halfSizeM: binding.halfSizeM,
        pose,
        velocity: [0, 0, 0],
        support: null,
        attachedArm: null,
        attachmentLocal: null,
      }
      const surface = this.findSupportAt(
        pose.position[0],
        pose.position[2],
        pose.position[1],
      )
      if (Math.abs(surface.height - pose.position[1]) <= SUPPORT_SNAP_TOLERANCE_M) {
        piece.support = surface.support
        piece.pose.position[1] = surface.height
      }
      this.workpieces.push(piece)
      this.workpieceByKey.set(piece.key, piece)
    }
  }

  private openThreshold(min: number, max: number): number {
    return min + (max - min) * GRIP_OPEN_FRACTION
  }

  private closeThreshold(min: number, max: number): number {
    return min + (max - min) * GRIP_CLOSE_FRACTION
  }

  setGripperAngle(deviceId: Id, angleDeg: number): void {
    const gripper = this.gripperByDeviceId.get(deviceId)
    if (gripper === undefined) return
    const fraction = clamp((angleDeg + 90) / 180, 0, 1)
    gripper.openingM =
      gripper.openingMinM + fraction * (gripper.openingMaxM - gripper.openingMinM)
  }

  setWorkpiecePosition(key: string, position: Vec3): void {
    const piece = this.workpieceByKey.get(key)
    if (piece === undefined) return
    if (piece.attachedArm !== null) {
      if (piece.attachedArm.holding === piece) {
        piece.attachedArm.holding = null
      }
      piece.attachedArm = null
      piece.attachmentLocal = null
    }
    piece.pose = {
      position: [position[0], position[1], position[2]],
      rotation: [...IDENTITY_ROTATION],
    }
    piece.velocity = [0, 0, 0]
    piece.support = null
    const surface = this.findSupportAt(position[0], position[2], position[1])
    if (Math.abs(surface.height - position[1]) <= SUPPORT_SNAP_TOLERANCE_M) {
      piece.pose.position[1] = surface.height
      piece.support = surface.support
    }
  }

  update(input: SortingUpdateInput): Contact[] {
    for (const gripper of this.grippers) {
      gripper.pose = this.findGripperPose(input.poses, gripper)
    }
    for (const piece of this.workpieces) {
      if (piece.attachedArm !== null) continue
      this.advanceFreeWorkpiece(piece, input.dt, input.conveyorSpeeds)
    }
    for (const gripper of this.grippers) {
      this.updateGripper(gripper)
    }
    const contacts: Contact[] = []
    for (const sensor of this.sensors) {
      const next = this.pieceUnderSensor(sensor)
      const previous = sensor.detected
      if (previous !== next) {
        const a = sensor.binding.target
        if (previous) contacts.push({ a, b: previous.binding.target, phase: 'leave', time: input.time })
        if (next) contacts.push({ a, b: next.binding.target, phase: 'enter', time: input.time })
        sensor.detected = next
      }
      this.refreshSensor(sensor, input.time)
    }
    return contacts
  }

  private updateGripper(gripper: GripperState): void {
    const openThreshold = this.openThreshold(gripper.openingMinM, gripper.openingMaxM)
    const closeThreshold = this.closeThreshold(gripper.openingMinM, gripper.openingMaxM)
    const openNow = gripper.openingM >= openThreshold
    const closedNow = gripper.openingM <= closeThreshold
    const holding = gripper.holding
    if (holding !== null) {
      if (gripper.pose !== null && holding.attachmentLocal !== null) {
        holding.pose = composePose(gripper.pose, holding.attachmentLocal)
      }
      if (openNow) {
        holding.attachedArm = null
        holding.attachmentLocal = null
        holding.pose.rotation = [...IDENTITY_ROTATION]
        holding.velocity = [0, 0, 0]
        holding.support = null
        gripper.holding = null
        gripper.graspArmed = true
      } else {
        gripper.graspArmed = false
      }
      return
    }
    if (openNow) {
      gripper.graspArmed = true
      return
    }
    if (!gripper.graspArmed || !closedNow || gripper.pose === null) return
    gripper.graspArmed = false
    const target = this.findGraspTarget(gripper)
    if (target === null) return
    target.attachedArm = gripper
    target.attachmentLocal = composePose(invertPose(gripper.pose), target.pose)
    target.velocity = [0, 0, 0]
    target.support = null
    gripper.holding = target
  }

  private findGraspTarget(gripper: GripperState): WorkpieceState | null {
    const gripperPose = gripper.pose
    if (gripperPose === null) return null
    const center = gripper.gripZone.center
    const half = gripper.gripZone.halfExtents
    let best: WorkpieceState | null = null
    let bestDistance = Number.POSITIVE_INFINITY
    for (const piece of this.workpieces) {
      if (piece.attachedArm !== null) continue
      const cubeCenter = transformPoint(piece.pose, [0, piece.halfSizeM, 0])
      const local = inverseTransformPoint(gripperPose, cubeCenter)
      const dx = local[0] - center[0]
      const dy = local[1] - center[1]
      const dz = local[2] - center[2]
      if (
        Math.abs(dx) > half[0] + GRASP_TOLERANCE_M ||
        Math.abs(dy) > half[1] + GRASP_TOLERANCE_M ||
        Math.abs(dz) > half[2] + GRASP_TOLERANCE_M
      ) {
        continue
      }
      const distance = dx * dx + dy * dy + dz * dz
      if (
        distance < bestDistance ||
        (distance === bestDistance &&
          best !== null &&
          piece.deviceId.localeCompare(best.deviceId) < 0)
      ) {
        best = piece
        bestDistance = distance
      }
    }
    return best
  }

  private findGripperPose(
    poses: readonly BodyPose[],
    gripper: GripperState,
  ): Pose | null {
    const path = gripper.gripperPath
    for (const body of poses) {
      if (body.target.deviceId !== gripper.deviceId) continue
      const matches =
        path !== null
          ? samePath(body.target.partPath, path)
          : pathEndsWith(body.target.partPath, 'gripper')
      if (matches) return clonePose(body.pose)
    }
    return null
  }

  private advanceFreeWorkpiece(
    piece: WorkpieceState,
    dt: number,
    conveyorSpeeds: ReadonlyMap<string, { readonly speedMps: number }>,
  ): void {
    if (dt <= 0) return
    if (piece.support?.kind === 'conveyor') {
      const conveyor = piece.support.conveyor
      const speed = conveyorSpeeds.get(conveyor.key)?.speedMps ?? 0
      if (speed !== 0) {
        const delta = rotateVec3(conveyor.worldPose.rotation, [speed * dt, 0, 0])
        piece.pose.position = [
          piece.pose.position[0] + delta[0],
          piece.pose.position[1] + delta[1],
          piece.pose.position[2] + delta[2],
        ]
      }
      const local = inverseTransformPoint(conveyor.worldPose, piece.pose.position)
      if (
        Math.abs(local[0]) > conveyor.beltLengthM / 2 ||
        Math.abs(local[2]) > conveyor.beltWidthM / 2
      ) {
        piece.support = null
        piece.velocity = [0, 0, 0]
        return
      }
      piece.pose.position = transformPoint(conveyor.worldPose, [
        local[0],
        conveyor.beltTopLocalY,
        local[2],
      ])
      return
    }
    if (piece.support !== null) return
    const previousY = piece.pose.position[1]
    piece.velocity[1] -= this.gravity * dt
    const nextY = previousY + piece.velocity[1] * dt
    if (piece.velocity[1] <= 0) {
      const surface = this.findSupportAt(
        piece.pose.position[0],
        piece.pose.position[2],
        previousY,
      )
      if (
        surface.height <= previousY + SUPPORT_SNAP_TOLERANCE_M &&
        nextY <= surface.height
      ) {
        piece.pose.position[1] = surface.height
        piece.pose.rotation = [...IDENTITY_ROTATION]
        piece.velocity = [0, 0, 0]
        piece.support = surface.support
        return
      }
    }
    piece.pose.position[1] = nextY
  }

  private findSupportAt(x: number, z: number, fromY: number): SurfaceCandidate {
    const candidates: SurfaceCandidate[] = []
    const limit = fromY + SUPPORT_SNAP_TOLERANCE_M
    for (const conveyor of this.conveyors) {
      const local = inverseTransformPoint(conveyor.worldPose, [x, fromY, z])
      if (
        Math.abs(local[0]) > conveyor.beltLengthM / 2 ||
        Math.abs(local[2]) > conveyor.beltWidthM / 2
      ) {
        continue
      }
      const height = transformPoint(conveyor.worldPose, [
        local[0],
        conveyor.beltTopLocalY,
        local[2],
      ])[1]
      if (height <= limit) {
        candidates.push({ height, support: { kind: 'conveyor', conveyor } })
      }
    }
    for (const bin of this.bins) {
      const local = inverseTransformPoint(bin.pose, [x, fromY, z])
      if (
        Math.abs(local[0]) <= bin.interiorHalfX &&
        Math.abs(local[2]) <= bin.interiorHalfZ
      ) {
        const height = transformPoint(bin.pose, [
          local[0],
          bin.bottomLocalY,
          local[2],
        ])[1]
        if (height <= limit) {
          candidates.push({ height, support: { kind: 'bin', bin } })
        }
      } else if (
        Math.abs(local[0]) <= bin.outerHalfX &&
        Math.abs(local[2]) <= bin.outerHalfZ
      ) {
        const height = transformPoint(bin.pose, [
          local[0],
          bin.wallTopLocalY,
          local[2],
        ])[1]
        if (height <= limit) {
          candidates.push({ height, support: { kind: 'bin', bin } })
        }
      }
    }
    for (const table of this.tables) {
      const local = inverseTransformPoint(table.pose, [x, fromY, z])
      if (
        Math.abs(local[0]) <= table.halfX &&
        Math.abs(local[2]) <= table.halfZ
      ) {
        const height = transformPoint(table.pose, [
          local[0],
          table.topLocalY,
          local[2],
        ])[1]
        if (height <= limit) {
          candidates.push({ height, support: { kind: 'table' } })
        }
      }
    }
    candidates.push({ height: 0, support: { kind: 'floor' } })
    let selected = candidates[0]!
    for (const candidate of candidates) {
      if (candidate.height > selected.height) selected = candidate
    }
    return selected
  }

  poses(): BodyPose[] {
    return this.workpieces.map((piece) => ({
      target: {
        deviceId: piece.binding.target.deviceId,
        partPath: [...piece.binding.target.partPath],
      },
      pose: clonePose(piece.pose),
    }))
  }

  signals(time: number): Reading[] {
    const readings: Reading[] = []
    const push = (channelId: Id, value: number): void => {
      readings.push({
        channelId,
        sample: { time, valid: true, value },
      })
    }
    for (const gripper of this.grippers) {
      if (gripper.gripperPath === null) continue
      const target: Target = {
        deviceId: gripper.deviceId,
        partPath: [...gripper.gripperPath],
      }
      push(makeChannelId(target, 'displacement'), gripper.openingM)
    }
    for (const piece of this.workpieces) {
      push(
        `${SORTING_HELD_CHANNEL_PREFIX}${piece.deviceId}`,
        piece.attachedArm !== null ? 1 : 0,
      )
    }
    for (const sensor of this.sensors) {
      this.refreshSensor(sensor, time)
      const counts = sensor.registers.counts
      const base = `${SORTING_SENSOR_CHANNEL_PREFIX}${sensor.binding.deviceId}:`
      push(`${base}clear`, counts.clear)
      push(`${base}red`, counts.red)
      push(`${base}green`, counts.green)
      push(`${base}blue`, counts.blue)
    }
    return readings
  }

  handleI2cTransfer(
    sensor: ColorSensorBinding,
    bytes: readonly number[],
    time: number,
  ): number[] {
    const state = this.sensorByKey.get(sensor.key)
    if (state === undefined || bytes.length === 0) return []
    const addressByte = bytes[0]! & 0xff
    if ((addressByte >> 1) !== sensor.i2cAddress) return []
    if ((addressByte & 1) === 0) {
      this.handleSensorWrite(state, bytes, time)
      return []
    }
    this.refreshSensor(state, time)
    const registers = state.registers
    const output: number[] = []
    let register = registers.pointer & 0x1f
    for (let index = 0; index < 8; index += 1) {
      output.push(this.readSensorRegister(registers, register))
      if (registers.autoIncrement) register = (register + 1) & 0x1f
    }
    return output
  }

  private handleSensorWrite(
    state: SensorState,
    bytes: readonly number[],
    time: number,
  ): void {
    if (bytes.length < 2) return
    const command = bytes[1]! & 0xff
    if ((command & 0x80) === 0) return
    const type = (command >> 5) & 0x03
    if (type !== 0 && type !== 1) return
    const registers = state.registers
    registers.pointer = command & 0x1f
    registers.autoIncrement = type === 1
    let register = registers.pointer
    for (let index = 2; index < bytes.length; index += 1) {
      this.writeSensorRegister(registers, register, bytes[index]! & 0xff, time)
      if (registers.autoIncrement) register = (register + 1) & 0x1f
    }
  }

  private writeSensorRegister(
    registers: SensorRegisterState,
    register: number,
    value: number,
    time: number,
  ): void {
    const slot = register & 0x1f
    if (slot === 0x12 || slot === 0x13 || (slot >= 0x14 && slot <= 0x1b)) return
    const wasEnabled =
      (registers.registers[TCS34725_REGISTERS.enable]! & 0x03) === 0x03
    if (slot === 0x0f) {
      registers.registers[slot] = value & 0x03
    } else {
      registers.registers[slot] = value
    }
    const enabled =
      (registers.registers[TCS34725_REGISTERS.enable]! & 0x03) === 0x03
    if (!enabled) {
      registers.valid = false
      registers.conversionStart = null
      registers.counts.clear = 0
      registers.counts.red = 0
      registers.counts.green = 0
      registers.counts.blue = 0
      return
    }
    if (
      !wasEnabled ||
      slot === TCS34725_REGISTERS.atime ||
      slot === TCS34725_REGISTERS.control
    ) {
      registers.valid = false
      registers.conversionStart = time
    }
  }

  private readSensorRegister(
    registers: SensorRegisterState,
    register: number,
  ): number {
    const slot = register & 0x1f
    if (slot === TCS34725_REGISTERS.id) return 0x44
    if (slot === TCS34725_REGISTERS.status) {
      return registers.valid ? 0x01 : 0x00
    }
    if (slot >= TCS34725_REGISTERS.cdata && slot <= 0x1b) {
      return encodeTcs34725Rgbc(registers.counts)[
        slot - TCS34725_REGISTERS.cdata
      ]!
    }
    return registers.registers[slot] ?? 0
  }

  private refreshSensor(state: SensorState, time: number): void {
    const registers = state.registers
    const enabled =
      (registers.registers[TCS34725_REGISTERS.enable]! & 0x03) === 0x03
    if (!enabled) return
    const integrationMs = tcs34725IntegrationTimeMs(
      registers.registers[TCS34725_REGISTERS.atime]!,
    )
    const integrationSeconds = integrationMs / 1000
    if (registers.conversionStart === null) registers.conversionStart = time
    const elapsed = time - registers.conversionStart
    if (elapsed + 1e-9 < integrationSeconds) return
    const color = state.detected?.color ?? null
    const gainIndex = registers.registers[TCS34725_REGISTERS.control]! & 0x03
    const gain = TCS34725_GAINS[gainIndex] ?? 1
    const counts = rawRgbcForColor(color, gain, integrationMs)
    registers.counts.clear = counts.clear
    registers.counts.red = counts.red
    registers.counts.green = counts.green
    registers.counts.blue = counts.blue
    registers.valid = true
    const periods = Math.max(1, Math.floor((elapsed + 1e-9) / integrationSeconds))
    registers.conversionStart += periods * integrationSeconds
  }

  private pieceUnderSensor(sensor: SensorState): WorkpieceState | null {
    const binding = sensor.binding
    const sensorPose = binding.part.world
    const sensorInverse = invertPose(sensorPose)
    const detectionDistanceM = readNumberParameter(
      binding.part.parameters,
      'detectionDistanceM',
      0.012,
    )
    const fovDeg = readNumberParameter(binding.part.parameters, 'fieldOfViewDeg', 40)
    const tanHalfFov = Math.tan((fovDeg * Math.PI) / 360)
    const axis = sensor.axisLocal
    let selected: { piece: WorkpieceState; distance: number } | null = null
    for (const piece of this.workpieces) {
      const centerWorld = transformPoint(piece.pose, [0, piece.halfSizeM, 0])
      const relative = composePose(sensorInverse, piece.pose)
      const extents = relativeAbsExtents(relative.rotation, piece.halfSizeM)
      const center = inverseTransformPoint(sensorPose, centerWorld)
      const rel: Vec3 = [
        center[0] - sensor.emitterLocal[0],
        center[1] - sensor.emitterLocal[1],
        center[2] - sensor.emitterLocal[2],
      ]
      const along = rel[0] * axis[0] + rel[1] * axis[1] + rel[2] * axis[2]
      const centerExtent =
        Math.abs(axis[0]) * extents[0] +
        Math.abs(axis[1]) * extents[1] +
        Math.abs(axis[2]) * extents[2]
      const surfaceDistance = along - centerExtent
      if (
        surfaceDistance < -0.002 ||
        surfaceDistance > detectionDistanceM + 0.0005
      ) {
        continue
      }
      const lateralX = rel[0] - along * axis[0]
      const lateralZ = rel[2] - along * axis[2]
      const offX = Math.max(Math.abs(lateralX) - extents[0], 0)
      const offZ = Math.max(Math.abs(lateralZ) - extents[2], 0)
      const radius = Math.max(surfaceDistance, 0) * tanHalfFov
      if (Math.hypot(offX, offZ) > radius + 1e-6) continue
      const centerDistance = Math.hypot(rel[0], rel[1], rel[2])
      if (
        selected === null ||
        centerDistance < selected.distance ||
        (centerDistance === selected.distance && piece.key < selected.piece.key)
      ) {
        selected = { piece, distance: centerDistance }
      }
    }
    return selected?.piece ?? null
  }
}

function rawRgbcForColor(
  color: string | null,
  gain: number,
  integrationMs: number,
): Tcs34725Rgbc {
  const scale = (gain / 16) * (integrationMs / 50)
  let base = { red: 40, green: 45, blue: 40 }
  if (color === 'red') base = { red: 2800, green: 600, blue: 500 }
  if (color === 'blue') base = { red: 500, green: 600, blue: 2800 }
  const red = Math.min(65535, Math.round(base.red * scale))
  const green = Math.min(65535, Math.round(base.green * scale))
  const blue = Math.min(65535, Math.round(base.blue * scale))
  const clear = Math.min(65535, red + green + blue)
  return { clear, red, green, blue }
}
