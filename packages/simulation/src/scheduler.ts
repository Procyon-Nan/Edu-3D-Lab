import type {
  BodyPose,
  BoardRequest,
  Diagnostic,
  Id,
  Interaction,
  ParametersMap,
  ProgramSlice,
  Reading,
  RunFrame,
  Sample,
  SliceResult,
  Target,
  Vec3,
} from '@edu/contracts'
import { parseSignalGeneratorSettings, type SignalGeneratorSettings } from '@edu/contracts'
import type { BehaviorInput, Drive } from '@edu/device-model'
import {
  clonePose,
  makeChannelId,
  readReflectanceDigital,
  targetForChannel,
} from '@edu/device-model'
import type { Circuit, CircuitCapture, CircuitDiagnostic } from '@edu/circuit-solver'
import {
  adcChannel,
  adcRatioChannel,
  createCircuit,
  digitalChannel,
  nodeVoltageChannel,
  readCircuitDiagnostics,
  setSignalGenerator,
  setVoltageSourceCurrentLimit,
  partTargetKey,
} from '@edu/circuit-solver'
import { createPhysics, type Physics } from '@edu/physics'
import {
  behaviorFamilyOf,
  reflectanceAtTrackPoint,
  type ArmLink,
  type LogicInputBinding,
  type PreparedBoardBinding,
  type PreparedSimulation,
} from './adapters'
import {
  MEASUREMENT_BUFFER_CAPACITY,
  SIMULATION_COUPLING_INTERVAL_NS,
  SIMULATION_SYNC_INTERVAL_NS,
  clamp01,
  clampNumber,
  locationKey,
  nsToSeconds,
  partLocationKey,
  secondsToNsCeil,
  servoAngleRadFromPulse,
  servoPulseUsFromDuty,
} from './conventions'
import { copyTarget, diagnosticFromUnknown } from './diagnostics'
import { motorSpeedDriveEvents } from './motor-drive'
import { LanguageHostCancelledError, LanguageRequestError, type LanguageProgramHost } from './languageProtocol'
import { IndustrialSortingSimulation } from './sorting'

export class SimulationRunFailure extends Error {
  readonly diagnostic: Diagnostic

  constructor(diagnostic: Diagnostic) {
    super(diagnostic.message)
    this.name = 'SimulationRunFailure'
    this.diagnostic = diagnostic
  }
}

export class SimulationRunCancelled extends Error {
  constructor() {
    super('仿真运行已取消')
    this.name = 'SimulationRunCancelled'
  }
}

export interface SimulationRunCallbacks {
  onFrame(frame: RunFrame): void
  onDiagnostic(diagnostic: Diagnostic): void
  onLog(boardId: Id, time: number, text: string): void
}

interface ProgramState {
  readonly board: PreparedBoardBinding
  status: 'active' | 'sleeping' | 'complete' | 'faulted'
  wakeAtNs: number | null
  wakeAtSeconds: number | null
}

interface VoltageState {
  voltage: number
  currentLimit: number | undefined
  enabled: boolean
}

interface ConveyorState {
  speedMps: number
  positionM: number
}

interface SensorSnapshot {
  voltage: number
  digital: number
  reflectance: number
}

interface QueuedInteraction {
  readonly sequence: number
  readonly input: Interaction
}

function cloneSample(sample: Sample): Sample {
  return sample.valid
    ? { time: sample.time, valid: true, value: sample.value }
    : { time: sample.time, valid: false, diagnosticId: sample.diagnosticId }
}

function invalidSample(time: number, diagnosticId: Id): Sample {
  return { time, valid: false, diagnosticId }
}

function readNumberParameter(source: ParametersMap, key: string, fallback: number): number {
  const value = source[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function makeTarget(deviceId: Id, partPath: readonly string[], portId?: string): Target {
  const target: Target = { deviceId, partPath: [...partPath] }
  if (portId !== undefined) target.portId = portId
  return target
}

function isVec3(value: Interaction['value']): value is Vec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((component) => typeof component === 'number' && Number.isFinite(component))
  )
}

/** 校验运行交互对象与输入值，返回诊断或 null。 */
export function validateInteractionInput(
  prepared: PreparedSimulation,
  input: Interaction,
): Diagnostic | null {
  const key = partLocationKey(input.target)
  const entry = prepared.partIndex.get(key)
  const invalid = (message: string): Diagnostic => ({
    id: 'scheduler:invalid-interaction',
    domain: 'scheduler',
    message,
    target: copyTarget(input.target),
  })
  if (entry === undefined) {
    return invalid(`交互目标设备 "${input.target.deviceId}" 部件 ${JSON.stringify(input.target.partPath)} 不存在`)
  }
  const family = behaviorFamilyOf(entry.part, prepared.depth)
  if (family === 'signal-generator') {
    const { settings } = prepared.generators.get(key)!
    if (!Object.hasOwn(settings, input.input)) {
      return invalid(`信号发生器不支持输入 "${input.input}"`)
    }
    try {
      parseSignalGeneratorSettings({ ...settings, [input.input]: input.value })
      return null
    } catch (error) {
      return invalid(String(error))
    }
  }
  if (family === 'bench-supply') {
    if (input.input === 'setVoltageV' || input.input === 'voltage') {
      if (typeof input.value !== 'number' || !Number.isFinite(input.value) || input.value < 0) {
        return invalid('电源电压必须是非负有限数值')
      }
      const maxVoltage = readNumberParameter(entry.part.parameters, 'maxVoltageV', 30)
      if (input.value > maxVoltage) {
        return invalid(`电源电压不得超过 ${maxVoltage} V`)
      }
      return null
    }
    if (input.input === 'outputEnabled' || input.input === 'enabled') {
      if (typeof input.value !== 'boolean') {
        return invalid('电源输出开关必须是布尔值')
      }
      return null
    }
    if (input.input === 'setCurrentLimitA') {
      if (typeof input.value !== 'number' || !Number.isFinite(input.value) || input.value < 0) {
        return invalid('电源限流必须是非负有限数值')
      }
      const maxCurrent = readNumberParameter(entry.part.parameters, 'maxCurrentA', 3)
      if (input.value > maxCurrent) {
        return invalid(`电源限流不得超过 ${maxCurrent} A`)
      }
      return null
    }
    return invalid(`稳压电源不支持输入 "${input.input}"`)
  }
  if (family === 'potentiometer') {
    if (input.input !== 'position') {
      return invalid(`电位器不支持输入 "${input.input}"`)
    }
    if (
      typeof input.value !== 'number' ||
      !Number.isFinite(input.value) ||
      input.value < 0 ||
      input.value > 1
    ) {
      return invalid('电位器位置必须是 0 到 1 之间的数值')
    }
    return null
  }
  if (family === 'switch' || family === 'button') {
    if (input.input !== 'closed') {
      return invalid(`开关不支持输入 "${input.input}"`)
    }
    if (typeof input.value !== 'boolean') {
      return invalid('开关状态必须是布尔值')
    }
    return null
  }
  if (family === 'workpiece') {
    if (input.input !== 'position' && input.input !== 'pose') {
      return invalid(`物料不支持输入 "${input.input}"`)
    }
    if (!isVec3(input.value)) {
      return invalid('物料位置必须是三维数值向量')
    }
    return null
  }
  return invalid(`对象 "${input.target.deviceId}" 不支持运行交互`)
}

export class SimulationRun {
  readonly runId: Id
  readonly prepared: PreparedSimulation
  readonly editSeq: number
  private readonly hosts: ReadonlyMap<Id, LanguageProgramHost>
  private readonly callbacks: SimulationRunCallbacks

  private circuit: Circuit | null = null
  private capture: CircuitCapture | undefined
  private readonly generatorSettings = new Map<string, SignalGeneratorSettings>()
  private physics: Physics | null = null
  private readonly programs: ProgramState[] = []
  private pinWrites = new Map<string, number>()
  private readonly voltageStates = new Map<string, VoltageState>()
  private readonly potStates = new Map<string, number>()
  private readonly switchStates = new Map<string, boolean>()
  private readonly conveyorStates = new Map<string, ConveyorState>()
  private readonly sensorSnapshots = new Map<string, SensorSnapshot>()
  private readonly sorting: IndustrialSortingSimulation
  private lastFrameNs = 0
  private pendingInteractions: QueuedInteraction[] = []
  private interactionSequence = 0
  private pendingPhysicsDrives: Drive[] = []
  private torqueDrives: Drive[] = []
  private motorSpeedDrives: Drive[] = []
  private pendingFrameDiagnostics: Diagnostic[] = []
  private readonly emittedDiagnosticIds = new Set<Id>()
  private diagnosticSequence = 0

  private currentNs = 0
  private tick = 0
  private completedTick = 0
  private completedTimeNs = 0
  private cancelled = false
  private disposed = false

  constructor(
    runId: Id,
    prepared: PreparedSimulation,
    hosts: ReadonlyMap<Id, LanguageProgramHost>,
    callbacks: SimulationRunCallbacks,
    editSeq: number,
  ) {
    this.runId = runId
    this.prepared = prepared
    this.hosts = hosts
    this.callbacks = callbacks
    this.editSeq = editSeq
    const programBoards = [...prepared.boards].sort((left, right) =>
      left.boardId.localeCompare(right.boardId),
    )
    for (const board of programBoards) {
      this.programs.push({ board, status: 'active', wakeAtNs: null, wakeAtSeconds: null })
    }
    for (const binding of prepared.voltageSources) {
      this.voltageStates.set(binding.key, {
        voltage: binding.initialVoltage,
        currentLimit: binding.initialCurrentLimit,
        enabled: binding.initialEnabled,
      })
    }
    for (const binding of prepared.potentiometers) {
      this.potStates.set(binding.key, binding.initialPosition)
    }
    for (const binding of prepared.switches) {
      this.switchStates.set(binding.key, binding.initialClosed)
    }
    for (const binding of prepared.conveyors) {
      this.conveyorStates.set(binding.key, {
        speedMps: 0,
        positionM: binding.initialBeltPositionM,
      })
    }
    this.sorting = new IndustrialSortingSimulation(prepared)
  }

  get completedTickNumber(): number {
    return this.completedTick
  }

  get currentTickNumber(): number {
    return this.tick
  }

  get completedTimeSeconds(): number {
    return nsToSeconds(this.completedTimeNs)
  }

  get isCancelled(): boolean {
    return this.cancelled || this.disposed
  }

  get currentTimeSeconds(): number {
    return nsToSeconds(this.currentNs)
  }

  setCapture(channelIds: Id[]): void {
    const probes = new Set(this.prepared.probePlan.waveformChannelIds)
    const selected = channelIds.filter(id => probes.has(id))
    this.capture = selected.length ? { channelIds: selected, readings: [] } : undefined
  }

  queueInteraction(input: Interaction): void {
    this.interactionSequence += 1
    this.pendingInteractions.push({ sequence: this.interactionSequence, input })
  }

  cancel(): void {
    this.cancelled = true
  }

  async initialize(): Promise<RunFrame> {
    this.assertNotCancelled()
    if (this.prepared.needsCircuit) {
      try {
        this.circuit = createCircuit(this.prepared.runtimeNetwork, this.prepared.design.depth)
        for (const [key, generator] of this.prepared.generators) {
          this.generatorSettings.set(key, generator.settings)
        }
      } catch (error) {
        throw this.failureFromError(
          error,
          'circuit',
          '创建电路求解器失败',
        )
      }
    }
    if (this.prepared.needsPhysics) {
      try {
        this.physics = createPhysics(
          this.prepared.physicsDevices,
          this.prepared.joints,
          this.prepared.design.initial,
        )
      } catch (error) {
        this.circuit?.dispose()
        this.circuit = null
        throw this.failureFromError(error, 'physics', '创建物理世界失败')
      }
    }
    this.currentNs = 0
    this.tick = 0
    this.applyInitialCircuitDrives(0)
    this.applyBackEmfAtBoundary(0)
    await this.processBoundary(0, 0)
    const frame = this.buildFrame(0, 0)
    this.completedTick = 0
    this.completedTimeNs = 0
    if (!this.cancelled) {
      this.callbacks.onFrame(frame)
    }
    return frame
  }

  async advanceTick(): Promise<RunFrame> {
    this.assertNotCancelled()
    const startNs = this.tick * SIMULATION_SYNC_INTERVAL_NS
    const targetNs = startNs + SIMULATION_SYNC_INTERVAL_NS
    if (this.pendingInteractions.length > 0) {
      this.applyPendingInteractions(startNs)
      this.settleCircuitAtCurrent(startNs)
      this.updateConveyorSpeeds()
      this.computeMotorSpeedDrivesAtBoundary(startNs)
    }
    let fromNs = startNs
    while (fromNs < targetNs) {
      this.assertNotCancelled()
      const nextNs = this.computeNextBoundary(fromNs, targetNs)
      this.advanceDomains(fromNs, nextNs)
      this.currentNs = nextNs
      this.applyBackEmfAtBoundary(nextNs)
      const sliceUntilNs =
        nextNs < targetNs ? this.computeNextBoundary(nextNs, targetNs) : targetNs
      await this.processBoundary(nextNs, sliceUntilNs)
      if (this.capture && nextNs < targetNs) {
        this.capture.readings.push(...this.sampleCircuit(this.capture.channelIds))
      }
      fromNs = nextNs
    }
    this.tick += 1
    const frame = this.buildFrame(this.tick, targetNs)
    if (this.capture?.readings.length) {
      frame.capture = this.capture.readings
      this.capture.readings = []
    }
    this.completedTick = this.tick
    this.completedTimeNs = targetNs
    if (!this.cancelled) {
      this.callbacks.onFrame(frame)
    }
    return frame
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.cancelled = true
    const circuit = this.circuit
    const physics = this.physics
    this.circuit = null
    this.physics = null
    if (circuit !== null) circuit.dispose()
    if (physics !== null) physics.dispose()
  }

  private assertNotCancelled(): void {
    if (this.cancelled || this.disposed) {
      throw new SimulationRunCancelled()
    }
  }

  private applyInitialCircuitDrives(ns: number): void {
    const circuit = this.circuit
    if (circuit === null) return
    const time = nsToSeconds(ns)
    const events: Drive[] = []
    const limitUpdates: Array<{ target: Target; currentLimitA: number }> = []
    for (const binding of this.prepared.voltageSources) {
      const state = this.voltageStates.get(binding.key)
      if (state === undefined) continue
      if (state.currentLimit !== undefined) {
        limitUpdates.push({ target: binding.target, currentLimitA: state.currentLimit })
      }
      events.push({
        target: binding.target,
        time,
        value: state.enabled ? state.voltage : 0,
      })
    }
    for (const binding of this.prepared.potentiometers) {
      const position = this.potStates.get(binding.key)
      if (position === undefined) continue
      events.push({ target: binding.target, time, value: position })
    }
    for (const binding of this.prepared.switches) {
      const closed = this.switchStates.get(binding.key)
      if (closed === undefined) continue
      events.push({ target: binding.target, time, value: closed ? 1 : 0 })
    }
    if (events.length === 0) return
    try {
      for (const update of limitUpdates) {
        setVoltageSourceCurrentLimit(circuit, update.target, update.currentLimitA)
      }
      circuit.drive(events)
      circuit.advance(time)
    } catch (error) {
      throw this.failureFromError(error, 'circuit', '初始化电路激励失败')
    }
  }

  private computeNextBoundary(fromNs: number, targetNs: number): number {
    let next = targetNs
    for (const program of this.programs) {
      if (
        program.status === 'sleeping' &&
        program.wakeAtNs !== null &&
        program.wakeAtNs > fromNs &&
        program.wakeAtNs < next
      ) {
        next = program.wakeAtNs
      }
    }
    if (this.prepared.couplings.length > 0) {
      const couplingBoundary =
        (Math.floor(fromNs / SIMULATION_COUPLING_INTERVAL_NS) + 1) *
        SIMULATION_COUPLING_INTERVAL_NS
      if (couplingBoundary > fromNs && couplingBoundary < next) {
        next = couplingBoundary
      }
    }
    return next
  }

  private advanceDomains(fromNs: number, nextNs: number): void {
    const fromSec = nsToSeconds(fromNs)
    const nextSec = nsToSeconds(nextNs)
    const dt = nextSec - fromSec
    if (this.circuit !== null) {
      try {
        this.circuit.advance(nextSec, this.capture)
      } catch (error) {
        throw this.failureFromError(error, 'circuit', `电路推进至 ${nextSec.toFixed(6)} s 失败`)
      }
    }
    if (this.physics !== null) {
      const drives = [
        ...this.pendingPhysicsDrives,
        ...this.torqueDrives,
        ...this.motorSpeedDrives,
      ]
      this.pendingPhysicsDrives = []
      this.torqueDrives = []
      this.motorSpeedDrives = []
      try {
        this.physics.advance(nextSec, drives)
      } catch (error) {
        throw this.failureFromError(error, 'physics', `物理世界推进至 ${nextSec.toFixed(6)} s 失败`)
      }
    } else {
      this.pendingPhysicsDrives = []
      this.torqueDrives = []
      this.motorSpeedDrives = []
    }
    this.advanceKinematics(dt)
  }

  private async processBoundary(ns: number, sliceUntilNs: number): Promise<void> {
    this.assertNotCancelled()
    if (this.pendingInteractions.length > 0) {
      this.applyPendingInteractions(ns)
    }
    this.settleCircuitAtCurrent(ns)
    this.updateConveyorSpeeds()
    this.refreshSensors(ns)
    await this.pumpPrograms(ns, sliceUntilNs)
    this.assertNotCancelled()
    this.settleCircuitAtCurrent(ns)
    this.updateConveyorSpeeds()
    this.computeCouplingTorqueAtBoundary()
    this.computeMotorSpeedDrivesAtBoundary(ns)
  }

  private applyPendingInteractions(ns: number): void {
    if (this.pendingInteractions.length === 0) return
    const pending = this.pendingInteractions
    this.pendingInteractions = []
    const time = nsToSeconds(ns)
    const circuitEvents: Drive[] = []
    const currentLimitEvents: Array<{ target: Target; currentLimitA: number }> = []
    for (const item of pending) {
      const key = partLocationKey(item.input.target)
      const entry = this.prepared.partIndex.get(key)
      if (entry === undefined) continue
      const family = behaviorFamilyOf(entry.part, this.prepared.depth)
      if (family === 'signal-generator') {
        const settings = {
          ...this.generatorSettings.get(key)!,
          [item.input.input]: item.input.value,
        }
        this.generatorSettings.set(key, settings)
        setSignalGenerator(this.circuit!, this.prepared.generators.get(key)!.target, settings)
      } else if (family === 'bench-supply') {
        const state = this.voltageStates.get(key)
        if (state === undefined) continue
        const target: Target = {
          deviceId: item.input.target.deviceId,
          partPath: [...item.input.target.partPath],
        }
        if (item.input.input === 'setVoltageV' || item.input.input === 'voltage') {
          if (typeof item.input.value === 'number') {
            state.voltage = item.input.value
            circuitEvents.push({
              target,
              time,
              value: state.enabled ? state.voltage : 0,
            })
          }
        } else if (item.input.input === 'outputEnabled' || item.input.input === 'enabled') {
          if (typeof item.input.value === 'boolean') {
            state.enabled = item.input.value
            circuitEvents.push({
              target,
              time,
              value: state.enabled ? state.voltage : 0,
            })
          }
        } else if (item.input.input === 'setCurrentLimitA') {
          if (typeof item.input.value === 'number') {
            state.currentLimit = item.input.value
            currentLimitEvents.push({ target, currentLimitA: item.input.value })
          }
        }
        continue
      }
      if (family === 'potentiometer') {
        if (item.input.input !== 'position' || typeof item.input.value !== 'number') continue
        const position = clamp01(item.input.value)
        this.potStates.set(key, position)
        circuitEvents.push({
          target: { deviceId: item.input.target.deviceId, partPath: [...item.input.target.partPath] },
          time,
          value: position,
        })
        continue
      }
      if (family === 'switch' || family === 'button') {
        if (item.input.input !== 'closed' || typeof item.input.value !== 'boolean') continue
        this.switchStates.set(key, item.input.value)
        circuitEvents.push({
          target: { deviceId: item.input.target.deviceId, partPath: [...item.input.target.partPath] },
          time,
          value: item.input.value ? 1 : 0,
        })
        continue
      }
      if (family === 'workpiece') {
        if (!isVec3(item.input.value)) continue
        if (this.prepared.kinematicPieces.some((piece) => piece.key === key)) {
          this.sorting.setWorkpiecePosition(key, item.input.value)
        } else {
          this.physics!.setPosition(item.input.target, item.input.value)
        }
      }
    }
    if (this.circuit !== null && (circuitEvents.length > 0 || currentLimitEvents.length > 0)) {
      try {
        for (const event of currentLimitEvents) {
          setVoltageSourceCurrentLimit(this.circuit, event.target, event.currentLimitA)
        }
        if (circuitEvents.length > 0) {
          this.circuit.drive(circuitEvents)
        }
      } catch (error) {
        throw this.failureFromError(error, 'circuit', `应用运行输入失败（${time.toFixed(6)} s）`)
      }
    }
  }

  private settleCircuitAtCurrent(ns: number): void {
    const circuit = this.circuit
    if (circuit === null) return
    const time = nsToSeconds(ns)
    try {
      circuit.advance(time)
    } catch (error) {
      throw this.failureFromError(error, 'circuit', `电路在 ${time.toFixed(6)} s 结算失败`)
    }
    if (this.prepared.drivers.length === 0) return
    const events = this.computeDriverEvents(time)
    if (events.length === 0) return
    try {
      circuit.drive(events)
      circuit.advance(time)
    } catch (error) {
      throw this.failureFromError(error, 'circuit', `电机驱动在 ${time.toFixed(6)} s 结算失败`)
    }
  }

  private sampleCircuit(probes: readonly Id[]): Reading[] {
    const circuit = this.circuit
    if (circuit === null) {
      return probes.map((channelId) => ({
        channelId,
        sample: invalidSample(nsToSeconds(this.currentNs), `circuit:missing-circuit:${channelId}`),
      }))
    }
    try {
      return circuit.sample([...probes])
    } catch (error) {
      throw this.failureFromError(
        error,
        'circuit',
        `电路采样失败（${nsToSeconds(this.currentNs).toFixed(6)} s）`,
      )
    }
  }

  // 仪表保留无效样本。程序或执行器必须拿到数值才能完成当前边界。
  private requiredCircuitSample({ channelId, sample }: Reading): Extract<Sample, { valid: true }> {
    if (sample.valid) return sample
    const target = targetForChannel(channelId)
    const part = [target.deviceId, ...target.partPath].join('/')
    const label = target.portId ? `${part}.${target.portId}` : `${part} 的绕组电流`
    const cause = readCircuitDiagnostics(this.circuit!).find(item => item.id === sample.diagnosticId)
    const detail = cause?.message ?? `读数无效（${sample.diagnosticId}）`
    throw new SimulationRunFailure({
      id: sample.diagnosticId,
      domain: 'circuit',
      message: `${sample.time.toFixed(6)} s 无法读取 ${label}。${detail}`,
      target,
    })
  }

  private sampleVoltage(nodeId: Id): number {
    const [reading] = this.sampleCircuit([nodeVoltageChannel(nodeId)])
    return this.requiredCircuitSample(reading!).value
  }

  private computeDriverEvents(time: number): Drive[] {
    const events: Drive[] = []
    for (const driver of this.prepared.drivers) {
      const enabled = this.readDriverInput(driver.stby) > 0.5 && this.sampleVoltage(driver.vccNodeId) > 0
      const vm = enabled ? this.sampleVoltage(driver.vmNodeId) : 0
      for (const channel of driver.channels) {
        let output = 0
        if (enabled) {
          const in1 = this.readDriverInput(channel.in1) > 0.5
          const in2 = this.readDriverInput(channel.in2) > 0.5
          const pwm = clamp01(this.readDriverInput(channel.pwm))
          output = (Number(in1) - Number(in2)) * pwm * vm
        }
        events.push({
          target: channel.syntheticSourceTarget,
          time,
          value: output,
        })
      }
    }
    return events
  }

  private readDriverInput(input: LogicInputBinding): number {
    if (input.boardPinKey !== undefined && this.pinWrites.has(input.boardPinKey)) {
      return this.pinWrites.get(input.boardPinKey)!
    }
    const voltage = this.sampleVoltage(input.nodeId)
    return voltage >= 2.0 ? 1 : 0
  }

  private applyBackEmfAtBoundary(ns: number): void {
    if (
      this.circuit === null ||
      this.physics === null ||
      this.prepared.couplings.length === 0
    ) {
      return
    }
    const time = nsToSeconds(ns)
    let signals: Reading[]
    try {
      signals = this.physics.sampleSignals()
    } catch (error) {
      throw this.failureFromError(error, 'physics', `采集电机轴反馈失败（${time.toFixed(6)} s）`)
    }
    const signalMap = new Map<Id, Sample>()
    for (const reading of signals) {
      signalMap.set(reading.channelId, reading.sample)
    }
    const events: Drive[] = []
    for (const binding of this.prepared.couplings) {
      const speed = signalMap.get(binding.coupling.shaftSpeedChannelId)
      if (speed === undefined || !speed.valid) {
        const detail =
          speed === undefined
            ? '未提供该通道'
            : `通道读数无效（${speed.diagnosticId}）`
        throw new SimulationRunFailure({
          id: `physics:coupling-speed:${this.runId}:${++this.diagnosticSequence}`,
          domain: 'physics',
          message: `电机耦合缺少有效轴角速度 ${binding.coupling.shaftSpeedChannelId}（${time.toFixed(6)} s）：${detail}`,
          target: copyTarget(binding.target),
        })
      }
      const drive = binding.coupling.toBackEmf(speed)
      events.push({
        target: drive.target,
        time: drive.time,
        value: drive.value,
      })
    }
    if (events.length === 0) return
    try {
      this.circuit.drive(events)
      this.circuit.advance(time)
    } catch (error) {
      throw this.failureFromError(
        error,
        'circuit',
        `应用电机反电动势失败（${time.toFixed(6)} s）`,
      )
    }
  }

  private computeCouplingTorqueAtBoundary(): void {
    if (this.prepared.couplings.length === 0) {
      this.torqueDrives = []
      return
    }
    if (this.circuit === null) {
      throw new SimulationRunFailure({
        id: `circuit:coupling-missing:${this.runId}:${++this.diagnosticSequence}`,
        domain: 'circuit',
        message: '存在电机耦合但电路求解器未启动',
      })
    }
    const readings = this.sampleCircuit(
      this.prepared.couplings.map(binding => binding.coupling.currentChannelId),
    )
    this.torqueDrives = this.prepared.couplings.map(({ coupling }, index) =>
      coupling.toTorque(this.requiredCircuitSample(readings[index]!)),
    )
  }

  private computeMotorSpeedDrivesAtBoundary(ns: number): void {
    if (this.prepared.motorSpeedDrives.length === 0) {
      this.motorSpeedDrives = []
      return
    }
    if (this.circuit === null) {
      throw new SimulationRunFailure({
        id: `circuit:motor-speed-drive-missing:${this.runId}:${++this.diagnosticSequence}`,
        domain: 'circuit',
        message: '存在简化档电机速度驱动但电路求解器未启动',
      })
    }
    this.motorSpeedDrives = motorSpeedDriveEvents(
      this.prepared.motorSpeedDrives,
      (nodeId) => this.sampleVoltage(nodeId),
      nsToSeconds(ns),
    )
  }

  private async pumpPrograms(ns: number, nextBoundaryNs: number): Promise<void> {
    for (const program of this.programs) {
      this.assertNotCancelled()
      if (program.status === 'complete' || program.status === 'faulted') continue
      if (
        program.status === 'sleeping' &&
        program.wakeAtNs !== null &&
        program.wakeAtNs > ns
      ) {
        continue
      }
      let wakeAtSeconds: number | null = null
      if (program.status === 'sleeping') {
        wakeAtSeconds = program.wakeAtSeconds
        program.status = 'active'
        program.wakeAtNs = null
        program.wakeAtSeconds = null
      }
      const canonicalFrom = nsToSeconds(ns)
      const sliceFrom =
        wakeAtSeconds !== null && wakeAtSeconds > canonicalFrom
          ? wakeAtSeconds
          : canonicalFrom
      const host = this.hosts.get(program.board.boardId)
      if (host === undefined) {
        throw new SimulationRunFailure({
          id: `program:host-missing:${this.runId}:${++this.diagnosticSequence}`,
          domain: 'program',
          message: `程序板 "${program.board.boardId}" 缺少语言宿主`,
          target: { deviceId: program.board.boardId, partPath: [] },
        })
      }
      let reply: { operationId: Id; value: number | number[] | null } | undefined
      let operations = 0
      for (;;) {
        this.assertNotCancelled()
        operations += 1
        if (operations > 20_000) {
          throw new SimulationRunFailure({
            id: `program:io-bound:${this.runId}:${++this.diagnosticSequence}`,
            domain: 'program',
            message: `程序在 ${nsToSeconds(ns).toFixed(6)} s 边界连续执行 I/O 超过上限`,
            target: { deviceId: program.board.boardId, partPath: [] },
          })
        }
        const untilNs = nextBoundaryNs >= ns ? nextBoundaryNs : ns
        const canonicalUntil = nsToSeconds(untilNs)
        const slice: ProgramSlice = {
          runId: this.runId,
          boardId: program.board.boardId,
          from: sliceFrom,
          until: canonicalUntil >= sliceFrom ? canonicalUntil : sliceFrom,
          inputs: [],
        }
        if (reply !== undefined) {
          slice.reply = { operationId: reply.operationId, value: reply.value }
        }
        let result: SliceResult | null
        try {
          result = await host.runSlice(slice)
        } catch (error) {
          if (this.cancelled || this.disposed || error instanceof LanguageHostCancelledError) {
            throw new SimulationRunCancelled()
          }
          throw this.programFailure(error, program.board)
        }
        if (this.cancelled || this.disposed) {
          throw new SimulationRunCancelled()
        }
        if (result === null) {
          program.status = 'faulted'
          throw new SimulationRunFailure({
            id: `program:null-slice:${this.runId}:${++this.diagnosticSequence}`,
            domain: 'program',
            message: `板 "${program.board.boardId}" 的语言宿主返回空切片结果`,
            target: { deviceId: program.board.boardId, partPath: [] },
          })
        }
        if (result.runId !== this.runId || result.boardId !== program.board.boardId) {
          throw new SimulationRunFailure({
            id: `program:late:${this.runId}:${++this.diagnosticSequence}`,
            domain: 'program',
            message: `程序切片结果运行标识或板标识不匹配：${result.runId}/${result.boardId}`,
            target: { deviceId: program.board.boardId, partPath: [] },
          })
        }
        if (result.reason === 'io') {
          let value: number | number[] | null
          try {
            value = this.handleBoardRequest(program.board, result.request, ns)
          } catch (error) {
            if (error instanceof SimulationRunFailure) throw error
            if (error instanceof SimulationRunCancelled) throw error
            throw this.programFailure(error, program.board)
          }
          reply = { operationId: result.operationId, value }
          continue
        }
        if (result.reason === 'sleep') {
          const wakeAtNs = Math.max(ns + 1, secondsToNsCeil(result.wakeAt))
          program.status = 'sleeping'
          program.wakeAtNs = wakeAtNs
          program.wakeAtSeconds = result.wakeAt
          reply = undefined
          break
        }
        if (result.reason === 'boundary') {
          reply = undefined
          break
        }
        if (result.reason === 'complete') {
          program.status = 'complete'
          reply = undefined
          break
        }
        if (result.reason === 'fault') {
          program.status = 'faulted'
          throw new SimulationRunFailure(result.diagnostic)
        }
      }
    }
  }

  private handleBoardRequest(
    board: PreparedBoardBinding,
    request: BoardRequest,
    ns: number,
  ): number | number[] | null {
    if (request.endpoint.deviceId !== board.boardId) {
      throw new SimulationRunFailure({
        id: `program:endpoint-board:${this.runId}:${++this.diagnosticSequence}`,
        domain: 'program',
        message: `程序只能访问本板 ${board.boardId}，收到 ${request.endpoint.deviceId}`,
        target: { deviceId: board.boardId, partPath: [] },
      })
    }
    const portId = request.endpoint.portId
    if (request.kind === 'read') {
      const readable = request.mode === 'analog' ? board.pins.adc : board.pins.digital
      if (!readable.includes(portId)) {
        throw new SimulationRunFailure({
          id: `program:unknown-pin:${this.runId}:${++this.diagnosticSequence}`,
          domain: 'program',
          message: `开发板 ${board.boardId} 的 ${portId} 不支持${request.mode === 'analog' ? ' ADC 采样' : '数字读取'}。`,
          target: { deviceId: board.boardId, partPath: [] },
        })
      }
      return this.readBoardPin(board, portId, request.mode)
    }
    if (request.kind === 'write') {
      if (!board.pins.pwm.includes(portId)) {
        throw new SimulationRunFailure({
          id: `program:unknown-pin:${this.runId}:${++this.diagnosticSequence}`,
          domain: 'program',
          message: `开发板 ${board.boardId} 的 ${portId} 不支持输出。`,
          target: { deviceId: board.boardId, partPath: [] },
        })
      }
      const { value, pwmHz } = request
      const actualTarget = makeTarget(board.deviceId, board.partPath, portId)
      const key = locationKey(actualTarget)
      this.pinWrites.set(key, value)
      if (this.circuit !== null) {
        try {
          this.circuit.drive([
            { target: actualTarget, time: nsToSeconds(ns), value, ...(pwmHz === undefined ? {} : { pwmHz }) },
          ])
        } catch (error) {
          throw this.failureFromError(
            error,
            'circuit',
            `写入引脚 ${portId} 失败（${nsToSeconds(ns).toFixed(6)} s）`,
            actualTarget,
          )
        }
        this.settleCircuitAtCurrent(ns)
      }
      const links = this.prepared.armLinksByPinKey.get(key)
      if (links !== undefined) {
        for (const link of links) {
          this.applyArmLink(link, value, ns, pwmHz)
        }
      }
      return null
    }
    return this.handleTransfer(board, portId, request.bytes, ns)
  }

  private readBoardPin(
    board: PreparedBoardBinding,
    portId: string,
    mode: 'digital' | 'analog',
  ): number {
    const sensor = board.sensorOutputByPortId.get(portId)
    if (sensor !== undefined) {
      const snapshot = this.sensorSnapshots.get(sensor.sensorKey)!
      if (sensor.output === 'do') return snapshot.digital
      const voltage = snapshot.voltage
      if (mode === 'analog') return clamp01(voltage / board.adcReferenceV)
      return Number(voltage > board.supplyVoltageV / 2)
    }
    const target = makeTarget(board.deviceId, board.partPath, portId)
    const channelId = mode === 'analog' ? adcRatioChannel(target) : digitalChannel(target)
    const [reading] = this.sampleCircuit([channelId])
    return this.requiredCircuitSample(reading!).value
  }

  private handleTransfer(
    board: PreparedBoardBinding,
    portId: string,
    bytes: number[],
    ns: number,
  ): number[] {
    const upper = portId.toUpperCase()
    if (upper.startsWith('I2C')) {
      return this.handleI2cTransfer(board, bytes, ns)
    }
    if (upper.startsWith('UART') || upper.startsWith('SERIAL')) {
      const text = new TextDecoder().decode(Uint8Array.from(bytes))
      if (text.length > 0) {
        this.callbacks.onLog(board.boardId, nsToSeconds(ns), text)
      }
      return []
    }
    return []
  }

  private handleI2cTransfer(
    board: PreparedBoardBinding,
    bytes: number[],
    ns: number,
  ): number[] {
    const sensor = board.colorSensor
    if (sensor === null || bytes.length === 0) return []
    return this.sorting.handleI2cTransfer(sensor, bytes, nsToSeconds(ns))
  }

  private applyArmLink(link: ArmLink, duty: number, ns: number, frequencyHz = link.frequencyHz): void {
    const pulseUs = servoPulseUsFromDuty(duty, frequencyHz)
    const angleRad = servoAngleRadFromPulse(pulseUs)
    if (link.isGripper) {
      this.sorting.setGripperAngle(link.armTarget.deviceId, (angleRad * 180) / Math.PI)
      return
    }
    const target: Target = {
      deviceId: link.armTarget.deviceId,
      partPath: [...link.armTarget.partPath],
      portId: link.armPortId,
    }
    this.pendingPhysicsDrives.push({
      target,
      time: nsToSeconds(ns),
      value: angleRad,
    })
  }

  private updateConveyorSpeeds(): void {
    for (const conveyor of this.prepared.conveyors) {
      const state = this.conveyorStates.get(conveyor.key)
      if (state === undefined) continue
      let speed = 0
      if (
        this.circuit !== null &&
        conveyor.mPlusNodeId !== null &&
        conveyor.mMinusNodeId !== null
      ) {
        const voltage = this.sampleVoltage(conveyor.mPlusNodeId) - this.sampleVoltage(conveyor.mMinusNodeId)
        const angularSpeed =
          (voltage / conveyor.motorRatedVoltageV) *
          ((conveyor.motorNoLoadSpeedRpm * 2 * Math.PI) / 60)
        speed = clampNumber(
          angularSpeed * conveyor.drumRadiusM,
          -conveyor.maxSpeedMps,
          conveyor.maxSpeedMps,
        )
      }
      state.speedMps = speed
    }
  }

  private advanceKinematics(dt: number): void {
    for (const state of this.conveyorStates.values()) {
      state.positionM += state.speedMps * dt
    }
  }

  private refreshSensors(ns: number): void {
    if (this.prepared.sensors.length === 0) return
    const physics = this.physics
    if (physics === null) {
      throw new SimulationRunFailure({
        id: `physics:sensor-missing:${this.runId}:${++this.diagnosticSequence}`,
        domain: 'physics',
        message: '反射传感器需要物理世界提供探头查询',
      })
    }
    const time = nsToSeconds(ns)
    const environment = this.prepared.design.initial.environment
    for (const sensor of this.prepared.sensors) {
      let reflectance = 0
      try {
        const hit = physics.queryProbe(sensor.target, sensor.maxDistanceM)
        if (hit !== null) {
          const track = this.prepared.trackByKey.get(
            partLocationKey({ deviceId: hit.target.deviceId, partPath: hit.target.partPath }),
          )
          if (track !== undefined) {
            reflectance = reflectanceAtTrackPoint(track, hit.point)
          } else {
            reflectance = readNumberParameter(environment, 'surfaceReflectance', 0.85)
          }
        }
      } catch (error) {
        throw this.failureFromError(
          error,
          'physics',
          `反射传感器探头查询失败（${time.toFixed(6)} s）`,
          sensor.target,
        )
      }
      const behaviorInput: BehaviorInput = {
        time,
        local: sensor.part.world,
        environment: { surfaceReflectance: reflectance },
        ports: {},
        parameters: sensor.parameters,
      }
      try {
        const measurement = sensor.behavior.measure(behaviorInput)
        const voltage = measurement.value
        const digital = readReflectanceDigital(behaviorInput) ? 1 : 0
        this.sensorSnapshots.set(sensor.key, { voltage, digital, reflectance })
      } catch (error) {
        throw this.failureFromError(
          error,
          'physics',
          `反射传感器行为计算失败（${time.toFixed(6)} s）`,
          sensor.target,
        )
      }
    }
  }

  private buildFrame(tick: number, ns: number): RunFrame {
    const time = nsToSeconds(ns)
    const dt = Math.max(0, nsToSeconds(ns - this.lastFrameNs))
    this.lastFrameNs = ns
    let physicsSample: ReturnType<Physics['sample']> = {
      contacts: [],
      poses: [],
      signals: [],
    }
    if (this.physics !== null) {
      try {
        physicsSample = this.physics.sample()
      } catch (error) {
        throw this.failureFromError(error, 'physics', `采样物理世界失败（${time.toFixed(6)} s）`)
      }
    }
    const sortingContacts = this.sorting.update({
      time,
      dt,
      conveyorSpeeds: this.conveyorStates,
      poses: physicsSample.poses,
    })
    const poses: BodyPose[] = physicsSample.poses.map((pose) => ({
      target: copyTarget(pose.target),
      pose: clonePose(pose.pose),
    }))
    poses.push(...this.sorting.poses())
    const signals = this.collectReadings(physicsSample.signals, ns)
    signals.push(...this.sorting.signals(time))
    const diagnostics = this.pendingFrameDiagnostics
    this.pendingFrameDiagnostics = []
    return {
      runId: this.runId,
      tick,
      time,
      poses,
      contacts: physicsSample.contacts.concat(sortingContacts),
      signals,
      diagnostics,
    }
  }

  private collectReadings(physicsSignals: Reading[], ns: number): Reading[] {
    const time = nsToSeconds(ns)
    const readings: Reading[] = physicsSignals.map((reading) => ({
      channelId: reading.channelId,
      sample: cloneSample(reading.sample),
    }))
    const plan = this.prepared.probePlan
    if (plan.waveformChannelIds.length) {
      const samples = this.sampleCircuit(plan.waveformChannelIds)
      for (const reading of samples) readings.push(reading)
      if (plan.supplies.length) {
        const byChannel = new Map(samples.map(({ channelId, sample }) => [channelId, sample]))
        for (const { target, positive, negative, current } of plan.supplies) {
          const plus = byChannel.get(positive)!
          const minus = byChannel.get(negative)!
          const input = byChannel.get(current)!
          let voltage: Sample
          if (!plus.valid) voltage = plus
          else if (!minus.valid) voltage = minus
          else voltage = { time, valid: true, value: plus.value - minus.value }
          readings.push({ channelId: makeChannelId(target, 'voltage'), sample: voltage })
          readings.push({
            channelId: makeChannelId(target, 'current'),
            sample: input.valid ? { time, valid: true, value: -input.value } : input,
          })
        }
      }
      this.reportCircuitDiagnostics()
    }
    for (const { link, target, board } of plan.sensorPins) {
      const snapshot = this.sensorSnapshots.get(link.sensorKey)!
      const digital = link.output === 'do' ? snapshot.digital : Number(snapshot.voltage > board.supplyVoltageV / 2)
      readings.push({ channelId: digitalChannel(target), sample: { time, valid: true, value: digital } })
      if (board.pins.adc.includes(target.portId!)) {
        const voltage = link.output === 'do' ? digital * board.supplyVoltageV : snapshot.voltage
        const ratio = clamp01(voltage / board.adcReferenceV)
        readings.push({ channelId: adcChannel(target), sample: { time, valid: true, value: voltage } })
        readings.push({ channelId: adcRatioChannel(target), sample: { time, valid: true, value: ratio } })
      }
    }
    for (const binding of this.prepared.voltageSources) {
      if (binding.initialCurrentLimit === undefined) continue
      const { enabled } = this.voltageStates.get(binding.key)!
      readings.push({
        channelId: makeChannelId(binding.target, 'digital'),
        sample: { time, valid: true, value: Number(enabled) },
      })
    }
    for (const { key, target } of this.prepared.potentiometers) {
      readings.push({
        channelId: makeChannelId(target, 'knobPosition'),
        sample: { time, valid: true, value: this.potStates.get(key)! },
      })
    }
    for (const { key, target } of this.prepared.switches) {
      readings.push({
        channelId: makeChannelId(target, 'digital'),
        sample: { time, valid: true, value: Number(this.switchStates.get(key)) },
      })
    }
    for (const [key, { target }] of this.prepared.generators) {
      const { outputEnabled } = this.generatorSettings.get(key)!
      readings.push({
        channelId: makeChannelId(target, 'digital'),
        sample: { time, valid: true, value: Number(outputEnabled) },
      })
    }
    for (const sensor of this.prepared.sensors) {
      const snapshot = this.sensorSnapshots.get(sensor.key)!
      readings.push({
        channelId: makeChannelId(sensor.target, 'voltage'),
        sample: { time, valid: true, value: snapshot.voltage },
      })
      readings.push({
        channelId: makeChannelId(sensor.target, 'digital'),
        sample: { time, valid: true, value: snapshot.digital },
      })
    }
    for (const conveyor of this.prepared.conveyors) {
      const state = this.conveyorStates.get(conveyor.key)
      if (state === undefined) continue
      const encoded = partTargetKey(conveyor.target)
      readings.push({
        channelId: `kinematic:${encoded}:beltSpeedMps`,
        sample: { time, valid: true, value: state.speedMps },
      })
      readings.push({
        channelId: `kinematic:${encoded}:beltPositionM`,
        sample: { time, valid: true, value: state.positionM },
      })
      void conveyor
    }
    return readings
  }

  private reportCircuitDiagnostics(): void {
    const circuit = this.circuit
    if (circuit === null) return
    const diagnostics: readonly CircuitDiagnostic[] = readCircuitDiagnostics(circuit)
    for (const diagnostic of diagnostics) {
      if (this.emittedDiagnosticIds.has(diagnostic.id)) continue
      let target: Target | undefined
      const firstBranchId = diagnostic.branchIds[0]
      if (firstBranchId !== undefined) {
        const branch = this.prepared.baseNetwork.branches.find(
          (candidate) => candidate.id === firstBranchId,
        )
        if (branch !== undefined) {
          target = {
            deviceId: branch.device.deviceId,
            partPath: [...branch.device.partPath],
          }
        }
      }
      const parsed: Diagnostic = {
        id: diagnostic.id,
        domain: 'circuit',
        message: diagnostic.message,
      }
      if (target !== undefined) parsed.target = target
      this.reportDiagnostic(parsed)
    }
  }

  private reportDiagnostic(diagnostic: Diagnostic): void {
    if (this.emittedDiagnosticIds.has(diagnostic.id)) return
    this.emittedDiagnosticIds.add(diagnostic.id)
    this.pendingFrameDiagnostics.push(diagnostic)
    this.callbacks.onDiagnostic(diagnostic)
  }

  private programFailure(error: unknown, board: PreparedBoardBinding): SimulationRunFailure {
    const cause = error instanceof LanguageRequestError ? error.diagnostic : error
    const diagnostic = diagnosticFromUnknown(cause, {
      domain: 'program',
      id: `program:${board.boardId}:error:${++this.diagnosticSequence}`,
      target: { deviceId: board.boardId, partPath: [] },
    })
    return new SimulationRunFailure(diagnostic)
  }

  private failureFromError(
    error: unknown,
    domain: 'circuit' | 'physics' | 'scheduler',
    context: string,
    target?: Target,
  ): SimulationRunFailure {
    if (error instanceof SimulationRunFailure) return error
    this.diagnosticSequence += 1
    const detail = error instanceof Error ? error.message : String(error)
    const diagnostic: Diagnostic = {
      id: `${domain}:${this.runId}:${this.diagnosticSequence}`,
      domain,
      message: `${context}：${detail}`,
    }
    if (target !== undefined) diagnostic.target = copyTarget(target)
    return new SimulationRunFailure(diagnostic)
  }
}

export const SIMULATION_MEASUREMENT_CAPACITY = MEASUREMENT_BUFFER_CAPACITY
export const SIMULATION_TICK_NS = SIMULATION_SYNC_INTERVAL_NS
