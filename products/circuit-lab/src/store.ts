import { computed, markRaw, reactive } from 'vue'
import { parseSignalGeneratorSettings } from '@edu/contracts'
import type {
  AssetRef,
  ChangeSet,
  Connection,
  DeviceDefinition,
  Diagnostic,
  EffectivePolicy,
  Endpoint,
  ExperimentDesign,
  Id,
  Interaction,
  Network,
  ParametersMap,
  Pose,
  RunAck,
  RunFrame,
  RunState,
  Sample,
  SignalGeneratorSettings,
  SimEvent,
  Target,
  Vec3,
} from '@edu/contracts'
import type { WorkbenchContext } from '@edu/workbench'
import type { SignalSeries, SignalTimeWindow, ThemeName } from '@edu/ui'
import {
  branchCurrentChannel,
  channelUnit as fallbackChannelUnit,
  endpointKey,
  nodeVoltageChannel,
  partTargetKey,
  targetKey,
} from './channels'
import {
  buildDefinitionIndex,
  cloneTarget,
  definitionKey,
  defaultParameters,
  errorText,
  isBreadboardDefinition,
  isSignalGeneratorDefinition,
  partLabel,
  resolveDevicePart,
  resolveDeviceParts,
  resolveElectricalPorts,
  safeFilePart,
  samePartTarget,
  sameTarget,
  targetLabel,
  targetOfEndpoint,
  type ElectricalPortInfo,
  type ResolvedPartInfo,
} from './model'
import {
  buildSourceCatalog,
  endpointNodeId,
  type AnalogSource,
  type DigitalSource,
  type SourceCatalog,
} from './instruments/sources'
import {
  buildMeasurementCsv,
  formatValue,
  retainedRange,
  type ChannelBufferData,
  type CsvColumn,
  type EdgeDirection,
} from './instruments/sampling'
import { buildBreadboardModel, type BreadboardModel } from './wiring/breadboard'
import type { PlotRange } from './instruments/plot'
import {
  diagnoseCircuit,
  measurementIssue,
  summarizeInvalid,
  type DiagnosisReport,
  type InvalidSummary,
  type StoredDiagnostic,
} from './diagnostics/diagnose'

export type WireColor = 'red' | 'black' | 'yellow' | 'green' | 'orange' | 'blue' | 'white'
export const WIRE_COLORS: ReadonlyArray<{ value: WireColor; label: string; css: string }> = [
  { value: 'red', label: '红', css: '#d64545' },
  { value: 'black', label: '黑', css: '#3b4658' },
  { value: 'yellow', label: '黄', css: '#d6a514' },
  { value: 'green', label: '绿', css: '#2b9b6d' },
  { value: 'orange', label: '橙', css: '#dc7a25' },
  { value: 'blue', label: '蓝', css: '#2e67cf' },
  { value: 'white', label: '白', css: '#d7dde8' },
]

export type DmmMode = 'dcv' | 'dca' | 'continuity'

export interface DmmState {
  mode: DmmMode
  red: Target | null
  black: Target | null
  branchId: Id | null
}

export interface WiringState {
  armed: boolean
  a: Target | null
  b: Target | null
  color: WireColor
  selectedWireId: Id | null
  highlightedNodeId: Id | null
  hoveredEndpointKey: string | null
  breadboardDeviceId: Id | null
}

export interface ScopeChannelState {
  id: string
  sourceId: Id | null
}

export interface ScopeState {
  channels: ScopeChannelState[]
  selected: string[]
  view: SignalTimeWindow | null
  follow: boolean
  timebaseSec: number
  autoRange: boolean
  ranges: Record<string, PlotRange>
  includeZero: boolean
  triggerSourceId: Id | null
  triggerEdge: EdgeDirection
  triggerLevel: number
  triggerCursor: number | null
}

export interface LogicChannelState {
  id: string
  sourceId: Id | null
}

export interface LogicState {
  channels: LogicChannelState[]
  selected: string[]
  view: SignalTimeWindow | null
  follow: boolean
  timebaseSec: number
}

export interface SignalGeneratorDevice {
  key: string
  target: Target
  label: string
  description: string
  settings: SignalGeneratorSettings
}

export interface ReadingState {
  status: 'ok' | 'invalid' | 'unattached' | 'waiting' | 'unavailable'
  label: string
  text: string
  value: number | null
  unit: string
  detail: string | null
  sampleTime: number | null
  channels: Id[]
}

export interface PowerSupplyDevice {
  deviceId: Id
  partPath: string[]
  label: string
  description: string
  voltage: number
  minVoltage: number
  maxVoltage: number
  currentLimit: number
  minCurrent: number
  maxCurrent: number
  outputEnabled: boolean
  outputConfigured: boolean
  voltageKey: 'setVoltageV'
  currentKey: 'setCurrentLimitA'
}

export interface BufferSummary {
  range: SignalTimeWindow | null
  overwritten: number
  invalid: number
  sampleCount: number
}

interface CircuitState {
  design: ExperimentDesign
  selection: Target | null
  theme: ThemeName
  projectStatus: 'editable' | 'submitted'
  runState: RunState
  runId: Id | null
  tick: number
  time: number
  lastRun: boolean
  lastRunTime: number
  topology: Network | null
  topologyLoading: boolean
  topologyError: string | null
  measurementError: string | null
  actionError: string | null
  actionNotice: string | null
  dataVersion: number
  wire: WiringState
  dmm: DmmState
  scope: ScopeState
  logic: LogicState
  generatorRuntime: Record<string, Partial<SignalGeneratorSettings>>
  psuRuntime: Record<Id, { setVoltageV?: number; setCurrentLimitA?: number; outputEnabled?: boolean }>
  analogSources: AnalogSource[]
  digitalSources: DigitalSource[]
  nodeCount: number
  branchCount: number
  runDiagnostics: StoredDiagnostic[]
  focusedDiagnostic: { diagnostic: Diagnostic; stale: boolean; location: string | null } | null
  diagnosis: DiagnosisReport | null
}

export interface CircuitStore {
  ctx: WorkbenchContext
  state: CircuitState
  definitions: Map<string, DeviceDefinition>
  scopeSeries(): SignalSeries[]
  logicSeries(label?: 'port' | 'full'): SignalSeries[]
  scopeColumns(): CsvColumn[]
  logicColumns(): CsvColumn[]
  scopeSummary(): BufferSummary
  logicSummary(): BufferSummary
  retainedFor(kind: 'scope' | 'logic'): SignalTimeWindow | null
  getBuffer(channelId: Id): ChannelBufferData | null
  latestSample(channelId: Id): Sample | null
  channelName(channelId: Id): string
  channelUnit(channelId: Id): string
  analogSource(sourceId: Id | null): AnalogSource | null
  digitalSource(sourceId: Id | null): DigitalSource | null
  scopePlotWindow(): SignalTimeWindow | null
  logicPlotWindow(): SignalTimeWindow | null
  invalidSummary(): InvalidSummary[]
  canEditDesign(): boolean
  designBlockedReason(): string | null
  isRuntimeActive(): boolean
  policy(): EffectivePolicy
  selectTarget(target: Target | null, options?: { stageWire?: boolean }): void
  selectEndpoint(target: Target, options?: { stageWire?: boolean }): void
  selectComponent(target: Target): void
  selectNode(nodeId: Id): void
  selectWire(connectionId: Id): void
  refreshTopology(): Promise<void>
  electricalPorts(): ElectricalPortInfo[]
  resolvedParts(): ResolvedPartInfo[]
  breadboardParts(): ResolvedPartInfo[]
  breadboardModel(deviceId: Id): BreadboardModel | null
  addDevice(ref: AssetRef): boolean
  removeDevice(deviceId: Id): boolean
  setWiringArmed(value: boolean): void
  stageEndpoint(target: Target): void
  setWireEndpoint(slot: 'a' | 'b', target: Target | null): void
  clearWireDraft(): void
  setWireColor(color: WireColor): void
  confirmWire(): boolean
  removeWire(connectionId: Id): boolean
  setHoveredEndpoint(key: string | null): void
  setBreadboardDevice(deviceId: Id): void
  setDmmMode(mode: DmmMode): void
  setDmmProbe(side: 'red' | 'black', target: Target | null): void
  setDmmBranch(branchId: Id | null): void
  attachDmmFromSelection(side: 'red' | 'black'): void
  dmmReading(): ReadingState
  setScopeSource(channelId: string, sourceId: Id | null): void
  setScopeSelected(ids: readonly string[]): void
  setScopeView(view: SignalTimeWindow): void
  setScopeFollow(value: boolean): void
  setScopeTimebase(value: number): void
  setScopeAutoRange(value: boolean): void
  setScopeRange(unit: string, min: number, max: number): void
  setScopeIncludeZero(value: boolean): void
  setScopeTriggerSource(sourceId: Id | null): void
  setScopeTriggerEdge(edge: EdgeDirection): void
  setScopeTriggerLevel(level: number): void
  setScopeTriggerCursor(time: number | null): void
  setLogicSource(channelId: string, sourceId: Id | null): void
  setLogicSelected(ids: readonly string[]): void
  setLogicView(view: SignalTimeWindow): void
  setLogicFollow(value: boolean): void
  setLogicTimebase(value: number): void
  signalGenerators(): SignalGeneratorDevice[]
  setSignalGeneratorParameter<K extends keyof SignalGeneratorSettings>(
    target: Target,
    input: K,
    value: SignalGeneratorSettings[K],
  ): void
  powerSupplies(): PowerSupplyDevice[]
  setPowerSupplyParameter(deviceId: Id, key: 'setVoltageV' | 'setCurrentLimitA', value: number, throttleMs?: number): void
  setPowerSupplyOutput(deviceId: Id, enabled: boolean): void
  runtimeInteract(input: Interaction, throttleMs?: number): void
  refreshMeasurements(): Promise<void>
  requestDiagnosis(): void
  clearDiagnosis(): void
  diagnosticMessage(diagnosticId: Id): string
  canExport(): boolean
  exportScopeCsv(): void
  exportScopePng(): Promise<void>
  exportLogicCsv(): void
  exportLogicPng(): Promise<void>
  downloadBlob(filename: string, blob: Blob): void
  dispose(): void
}

function cloneTargetOrNull(target: Target | null): Target | null {
  return target === null ? null : cloneTarget(target)
}

function targetHasPort(target: Target | null): target is Target & { portId: string } {
  return target !== null && target.portId !== undefined
}

function endpointTarget(target: Target & { portId: string }): Endpoint {
  return {
    deviceId: target.deviceId,
    partPath: [...target.partPath],
    portId: target.portId,
  }
}

export function createCircuitStore(ctx: WorkbenchContext): CircuitStore {
  const definitions = buildDefinitionIndex(ctx.definitions.list())
  let disposed = false
  const disposers: Array<() => void> = []
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const objectUrls = new Set<string>()
  const pendingInteractions = new Map<
    string,
    { input: Interaction; timer: ReturnType<typeof setTimeout> | null; lastSent: number }
  >()

  const latest = new Map<Id, Sample>()
  const channelNames = new Map<Id, string>()
  const channelUnits = new Map<Id, string>()
  let catalog: SourceCatalog = buildSourceCatalog(null, ctx.design.read(), definitions)
  let suppressWireStage = 0
  let topologyToken = 0
  let latestFrameTime = 0

  const initialState = ctx.design.read()
  const state = reactive<CircuitState>({
    design: initialState,
    selection: ctx.selection.get(),
    theme: ctx.theme.get(),
    projectStatus: ctx.project.status.get(),
    runState: ctx.run.state(),
    runId: null,
    tick: 0,
    time: 0,
    lastRun: false,
    lastRunTime: 0,
    topology: null,
    topologyLoading: false,
    topologyError: null,
    measurementError: null,
    actionError: null,
    actionNotice: null,
    dataVersion: 0,
    wire: {
      armed: false,
      a: null,
      b: null,
      color: 'red',
      selectedWireId: null,
      highlightedNodeId: null,
      hoveredEndpointKey: null,
      breadboardDeviceId: null,
    },
    dmm: {
      mode: 'dcv',
      red: null,
      black: null,
      branchId: null,
    },
    scope: {
      channels: [
        { id: 'CH1', sourceId: null },
        { id: 'CH2', sourceId: null },
      ],
      selected: [],
      view: null,
      follow: true,
      timebaseSec: 0.0002,
      autoRange: true,
      ranges: {},
      includeZero: true,
      triggerSourceId: null,
      triggerEdge: 'rising',
      triggerLevel: 0,
      triggerCursor: null,
    },
    logic: {
      channels: Array.from({ length: 8 }, (_, index) => ({
        id: `D${index}`,
        sourceId: null,
      })),
      selected: [],
      view: null,
      follow: true,
      timebaseSec: 0.0002,
    },
    generatorRuntime: {},
    psuRuntime: {},
    analogSources: markRaw(catalog.analog),
    digitalSources: markRaw(catalog.digital),
    nodeCount: 0,
    branchCount: 0,
    runDiagnostics: [],
    focusedDiagnostic: null,
    diagnosis: null,
  })

  const partsComputed = computed(() => resolveDeviceParts(state.design, definitions))
  const portsComputed = computed(() => resolveElectricalPorts(state.design, definitions))

  function policy(): EffectivePolicy {
    return ctx.policy
  }

  function isRuntimeActive(): boolean {
    return state.runState === 'running' || state.runState === 'paused'
  }

  function canEditDesign(): boolean {
    const current = policy()
    if (current.readOnly) return false
    if (state.projectStatus === 'submitted') return false
    if (current.assignment?.lockHardware === true) return false
    return (
      state.runState === 'idle' ||
      state.runState === 'ready' ||
      state.runState === 'stopped'
    )
  }

  function designBlockedReason(): string | null {
    const current = policy()
    if (current.readOnly) return '当前项目为只读状态，不能修改设计。'
    if (state.projectStatus === 'submitted') return '项目已提交，不能修改设计。'
    if (current.assignment?.lockHardware === true) {
      return '作业已锁定硬件与场景，不能修改接线、器材和仪器的初始设定。'
    }
    if (
      state.runState !== 'idle' &&
      state.runState !== 'ready' &&
      state.runState !== 'stopped'
    ) {
      return '请先停止仿真再修改设计；运行时可在虚拟仪器中调节允许的输入。'
    }
    return null
  }

  function setError(message: string | null): void {
    state.actionError = message
    if (message !== null) state.actionNotice = null
  }

  function setNotice(message: string | null): void {
    state.actionNotice = message
    if (message !== null) state.actionError = null
  }

  function bumpData(): void {
    state.dataVersion += 1
  }

  function definitionOf(ref: AssetRef): DeviceDefinition | undefined {
    return definitions.get(definitionKey(ref))
  }

  function isElectricalTarget(target: Target): boolean {
    if (target.portId === undefined) return false
    const part = resolveDevicePart(state.design, definitions, target)
    if (part === null) return false
    return part.definition.ports.some((port) => port.id === target.portId && port.kind === 'electrical')
  }

  function activeChannelIds(): Id[] {
    const ids = new Set<Id>()
    if (state.dmm.mode === 'dcv' || state.dmm.mode === 'continuity') {
      for (const probe of [state.dmm.red, state.dmm.black]) {
        if (!targetHasPort(probe)) continue
        const nodeId = endpointNodeId(catalog, endpointTarget(probe))
        if (nodeId !== undefined) ids.add(nodeVoltageChannel(nodeId))
      }
    } else if (state.dmm.mode === 'dca' && state.dmm.branchId !== null) {
      ids.add(branchCurrentChannel(state.dmm.branchId))
    }
    for (const channel of state.scope.channels) {
      if (channel.sourceId !== null) ids.add(channel.sourceId)
    }
    for (const channel of state.logic.channels) {
      if (channel.sourceId !== null) ids.add(channel.sourceId)
    }
    return [...ids]
  }

  // 读取工作台已经收到的仿真采样。暂停、单步和导出均沿用该窗口。
  const buffers = computed(() => {
    void state.dataVersion
    return new Map(activeChannelIds().map(id => [id, ctx.measurements.window(id)]))
  })

  function channelName(channelId: Id): string {
    return channelNames.get(channelId) ?? channelId
  }

  function channelUnit(channelId: Id): string {
    const buffer = buffers.value.get(channelId)
    if (buffer !== undefined && buffer.unit.length > 0) return buffer.unit
    return channelUnits.get(channelId) ?? fallbackChannelUnit(channelId)
  }

  function clearChannelNames(): void {
    channelNames.clear()
    channelUnits.clear()
    for (const source of catalog.analog) {
      channelNames.set(source.channelId, source.label)
      channelUnits.set(source.channelId, source.unit)
    }
    for (const source of catalog.digital) {
      channelNames.set(source.channelId, source.label)
      channelUnits.set(source.channelId, '1')
    }
  }

  function resetRunData(runId: Id | null): void {
    latest.clear()
    state.runDiagnostics = []
    state.focusedDiagnostic = null
    state.diagnosis = null
    state.measurementError = null
    state.lastRun = false
    state.lastRunTime = 0
    state.tick = 0
    state.time = 0
    latestFrameTime = 0
    state.runId = runId
    state.generatorRuntime = {}
    state.psuRuntime = {}
    for (const entry of pendingInteractions.values()) {
      if (entry.timer !== null) {
        clearTimeout(entry.timer)
        timers.delete(entry.timer)
      }
    }
    pendingInteractions.clear()
    bumpData()
  }

  function addDiagnostic(diagnostic: Diagnostic, time: number): void {
    if (state.runDiagnostics.some((entry) => entry.diagnostic.id === diagnostic.id)) return
    state.runDiagnostics = [
      ...state.runDiagnostics,
      { diagnostic, time, stale: false, location: null },
    ]
  }

  function applyAck(ack: RunAck): void {
    if (disposed) return
    const previousState = state.runState
    if (ack.runId !== null && ack.runId !== state.runId) {
      const isNewRun =
        ack.state === 'running' ||
        ack.state === 'paused' ||
        ack.state === 'ready' ||
        ack.state === 'preparing'
      if (isNewRun) {
        resetRunData(ack.runId)
      } else {
        state.runId = ack.runId
      }
    }
    state.runState = ack.state
    state.tick = ack.tick
    state.time = ack.time
    if (ack.state === 'stopped' && previousState !== 'stopped') {
      state.lastRun = true
      state.lastRunTime = latestFrameTime
      state.psuRuntime = {}
      state.generatorRuntime = {}
      cancelPendingInteractions()
    }
  }

  function applyFrame(frame: RunFrame): void {
    if (state.runState !== 'running' && state.runState !== 'paused') return
    if (state.runId === null) {
      state.runId = frame.runId
    } else if (frame.runId !== state.runId) {
      return
    }
    state.tick = frame.tick
    state.time = frame.time
    latestFrameTime = frame.time
    for (const { channelId, sample } of frame.signals) latest.set(channelId, sample)
    for (const diagnostic of frame.diagnostics) {
      addDiagnostic(diagnostic, frame.time)
    }
    bumpData()
  }

  function handleRunEvent(event: SimEvent): void {
    if (disposed) return
    if (event.kind === 'state') {
      applyAck(event.value)
    } else if (event.kind === 'frame') {
      applyFrame(event.value)
    } else if (event.kind === 'diagnostic') {
      addDiagnostic(event.value, state.time)
    }
  }

  async function refreshMeasurements(): Promise<void> {
    try {
      await ctx.measurements.setProbes(activeChannelIds())
      state.measurementError = null
    } catch (error) {
      state.measurementError = errorText(error)
    }
  }

  function applyTopology(network: Network, design: ExperimentDesign): void {
    state.topology = markRaw(network)
    state.topologyLoading = false
    state.topologyError = null
    catalog = buildSourceCatalog(network, design, definitions)
    state.analogSources = markRaw(catalog.analog)
    state.digitalSources = markRaw(catalog.digital)
    state.nodeCount = network.nodes.length
    state.branchCount = network.branches.length
    clearChannelNames()
    reconcileInstruments()
    state.diagnosis = null
    void refreshMeasurements()
  }

  function syncHighlightedNode(): void {
    const selectedWire =
      state.wire.selectedWireId === null
        ? undefined
        : state.design.connections.find(
            (connection) =>
              connection.id === state.wire.selectedWireId && connection.kind === 'wire',
          )
    if (selectedWire !== undefined && selectedWire.kind === 'wire') {
      state.wire.highlightedNodeId = catalog.endpointToNode.get(endpointKey(selectedWire.a)) ?? null
      return
    }
    const selection = state.selection
    if (selection !== null && selection.portId !== undefined) {
      state.wire.highlightedNodeId =
        catalog.endpointToNode.get(
          endpointKey({
            deviceId: selection.deviceId,
            partPath: selection.partPath,
            portId: selection.portId,
          }),
        ) ?? null
      return
    }
    state.wire.highlightedNodeId = null
  }

  function reconcileInstruments(): void {
    syncHighlightedNode()
    const validEndpoint = (target: Target | null): Target | null => {
      if (!targetHasPort(target)) return null
      const key = endpointKey(endpointTarget(target))
      if (!catalog.endpointToNode.has(key)) return null
      return target
    }
    const nextRed = validEndpoint(state.dmm.red)
    const nextBlack = validEndpoint(state.dmm.black)
    if (!sameTarget(nextRed, state.dmm.red)) state.dmm.red = nextRed
    if (!sameTarget(nextBlack, state.dmm.black)) state.dmm.black = nextBlack
    if (state.dmm.branchId !== null && !catalog.branchById.has(state.dmm.branchId)) {
      state.dmm.branchId = null
    }
    const analogIds = new Set(catalog.analog.map((source) => source.channelId))
    const digitalIds = new Set(catalog.digital.map((source) => source.channelId))
    for (const channel of state.scope.channels) {
      if (channel.sourceId !== null && !analogIds.has(channel.sourceId)) {
        channel.sourceId = null
      }
    }
    state.scope.selected = state.scope.selected.filter((id) => {
      const channel = state.scope.channels.find((item) => item.id === id)
      return channel !== undefined && channel.sourceId !== null
    })
    if (
      state.scope.triggerSourceId !== null &&
      !state.scope.channels.some((channel) => channel.sourceId === state.scope.triggerSourceId)
    ) {
      state.scope.triggerSourceId = null
      state.scope.triggerCursor = null
    }
    for (const channel of state.logic.channels) {
      if (channel.sourceId !== null && !digitalIds.has(channel.sourceId)) {
        channel.sourceId = null
      }
    }
    state.logic.selected = state.logic.selected.filter((id) => {
      const channel = state.logic.channels.find((item) => item.id === id)
      return channel !== undefined && channel.sourceId !== null
    })
    if (
      state.wire.highlightedNodeId !== null &&
      !catalog.nodeById.has(state.wire.highlightedNodeId)
    ) {
      state.wire.highlightedNodeId = null
    }
    const connectionExists =
      state.wire.selectedWireId !== null &&
      state.design.connections.some(
        (connection) =>
          connection.id === state.wire.selectedWireId && connection.kind === 'wire',
      )
    if (!connectionExists) state.wire.selectedWireId = null
    if (state.wire.breadboardDeviceId !== null) {
      const part = partsComputed.value.find(
        (candidate) =>
          candidate.deviceId === state.wire.breadboardDeviceId &&
          isBreadboardDefinition(candidate.definition, state.design.depth),
      )
      if (part === undefined) state.wire.breadboardDeviceId = null
    }
  }

  async function refreshTopology(): Promise<void> {
    if (disposed) return
    const design = ctx.design.read()
    const token = ++topologyToken
    state.topologyLoading = true
    state.topologyError = null
    try {
      const network = await ctx.run.topology()
      if (disposed || token !== topologyToken) return
      if (ctx.design.read() !== design) {
        void refreshTopology()
        return
      }
      applyTopology(network, design)
    } catch (error) {
      if (disposed || token !== topologyToken) return
      state.topologyLoading = false
      state.topologyError = errorText(error)
    }
  }

  function handleDesignChanged(next: ExperimentDesign, change: ChangeSet): void {
    if (disposed || next === state.design) return
    state.design = next
    state.diagnosis = null
    state.actionError = null
    state.wire.hoveredEndpointKey = null
    const wireIds = new Set(
      next.connections.filter((connection) => connection.kind === 'wire').map((connection) => connection.id),
    )
    if (state.wire.selectedWireId !== null && !wireIds.has(state.wire.selectedWireId)) {
      state.wire.selectedWireId = null
    }
    if (state.wire.a !== null && !isElectricalTarget(state.wire.a)) {
      state.wire.a = null
      state.wire.b = null
    }
    if (state.wire.b !== null && !isElectricalTarget(state.wire.b)) {
      state.wire.b = null
    }
    if (change.topologyChanged) {
      void refreshTopology()
    } else {
      reconcileInstruments()
    }
  }

  function handleProjectStatus(status: 'editable' | 'submitted'): void {
    if (disposed || status === state.projectStatus) return
    state.projectStatus = status
    if (status === 'submitted') {
      state.wire.armed = false
      state.wire.a = null
      state.wire.b = null
      state.wire.hoveredEndpointKey = null
    }
  }

  function handleSelection(target: Target | null): void {
    state.selection = target
    if (target === null) {
      state.wire.highlightedNodeId = null
      if (suppressWireStage === 0) state.wire.selectedWireId = null
      return
    }
    if (target.portId !== undefined) {
      const nodeId = catalog.endpointToNode.get(
        endpointKey({
          deviceId: target.deviceId,
          partPath: target.partPath,
          portId: target.portId,
        }),
      )
      state.wire.highlightedNodeId = nodeId ?? null
    } else {
      state.wire.highlightedNodeId = null
    }
    if (suppressWireStage > 0) return
    state.wire.selectedWireId = null
    if (state.wire.armed && canEditDesign() && target.portId !== undefined && isElectricalTarget(target)) {
      stageEndpoint(target)
    }
  }

  function selectTarget(target: Target | null, options?: { stageWire?: boolean }): void {
    if (disposed) return
    const stageWire = options?.stageWire !== false
    if (!stageWire) suppressWireStage += 1
    try {
      ctx.view.select(target)
    } finally {
      if (!stageWire) suppressWireStage -= 1
    }
    if (target === null) {
      state.wire.highlightedNodeId = null
      state.wire.selectedWireId = null
    } else if (target.portId === undefined) {
      state.wire.highlightedNodeId = null
      state.wire.selectedWireId = null
    }
  }

  function selectEndpoint(target: Target, options?: { stageWire?: boolean }): void {
    selectTarget(cloneTarget(target), options)
  }

  function selectComponent(target: Target): void {
    selectTarget({ deviceId: target.deviceId, partPath: [...target.partPath] }, { stageWire: false })
  }

  function selectNode(nodeId: Id): void {
    const node = catalog.nodeById.get(nodeId)
    if (node === undefined) return
    state.wire.highlightedNodeId = nodeId
    state.wire.selectedWireId = null
    selectTarget(targetOfEndpoint(node.primaryEndpoint), { stageWire: false })
    state.wire.highlightedNodeId = nodeId
  }

  function selectWire(connectionId: Id): void {
    const design = ctx.design.read()
    const connection = design.connections.find(
      (item): item is Extract<Connection, { kind: 'wire' }> =>
        item.id === connectionId && item.kind === 'wire',
    )
    if (connection === undefined) return
    const primary = targetOfEndpoint(connection.a)
    const nodeId = catalog.endpointToNode.get(endpointKey(connection.a))
    state.wire.selectedWireId = connectionId
    state.wire.highlightedNodeId = nodeId ?? null
    selectTarget(primary, { stageWire: false })
    state.wire.selectedWireId = connectionId
    state.wire.highlightedNodeId = nodeId ?? null
  }

  function setWiringArmed(value: boolean): void {
    state.wire.armed = value
    if (!value) {
      state.wire.a = null
      state.wire.b = null
    }
    setError(null)
  }

  function stageEndpoint(target: Target): void {
    if (!targetHasPort(target) || !isElectricalTarget(target)) {
      setError('请选择电气端口作为接线端点。')
      return
    }
    const clipped = cloneTarget(target)
    if (state.wire.a === null) {
      state.wire.a = clipped
      state.wire.b = null
      setNotice(`已选择起点 ${targetLabel(clipped)}，请继续选择终点。`)
      return
    }
    if (sameTarget(state.wire.a, clipped)) {
      state.wire.b = null
      setError('起点和终点不能是同一个端口。')
      return
    }
    if (state.wire.b !== null && !sameTarget(state.wire.b, clipped)) {
      state.wire.a = clipped
      state.wire.b = null
      setNotice(`已选择新起点 ${targetLabel(clipped)}，请继续选择终点。`)
      return
    }
    state.wire.b = clipped
    setNotice(`已选择终点 ${targetLabel(clipped)}，确认后写入连接。`)
  }

  function clearWireDraft(): void {
    state.wire.a = null
    state.wire.b = null
    state.wire.hoveredEndpointKey = null
    setError(null)
  }

  function setWireEndpoint(slot: 'a' | 'b', target: Target | null): void {
    if (target === null) {
      if (slot === 'a') state.wire.a = null
      else state.wire.b = null
      setError(null)
      return
    }
    if (!targetHasPort(target) || !isElectricalTarget(target)) {
      setError('请选择电气端口作为接线端点。')
      return
    }
    const copy = cloneTarget(target)
    if (slot === 'a') {
      state.wire.a = copy
      if (state.wire.b !== null && sameTarget(copy, state.wire.b)) state.wire.b = null
    } else {
      state.wire.b = copy
      if (state.wire.a !== null && sameTarget(copy, state.wire.a)) state.wire.a = null
    }
    setError(null)
  }

  function setWireColor(color: WireColor): void {
    state.wire.color = color
  }

  function uniqueConnectionId(design: ExperimentDesign): Id {
    const existing = new Set(design.connections.map((connection) => connection.id))
    let index = 1
    while (existing.has(`wire-${index}`)) index += 1
    return `wire-${index}`
  }

  function confirmWire(): boolean {
    const a = state.wire.a
    const b = state.wire.b
    if (!targetHasPort(a) || !targetHasPort(b)) {
      setError('需要选择起点和终点两个电气端口后才能确认连接。')
      return false
    }
    const reason = designBlockedReason()
    if (reason !== null) {
      setError(reason)
      return false
    }
    const design = ctx.design.read()
    const connection: Connection = {
      id: uniqueConnectionId(design),
      kind: 'wire',
      parameters: { color: state.wire.color },
      a: endpointTarget(a),
      b: endpointTarget(b),
    }
    try {
      ctx.design.dispatch({ kind: 'connect', connection })
      state.wire.a = null
      state.wire.b = null
      state.wire.hoveredEndpointKey = null
      setNotice(`已连接 ${targetLabel(a)} 与 ${targetLabel(b)}。`)
      return true
    } catch (error) {
      setError(errorText(error))
      return false
    }
  }

  function removeWire(connectionId: Id): boolean {
    const reason = designBlockedReason()
    if (reason !== null) {
      setError(reason)
      return false
    }
    const connection = ctx.design.read().connections.find((item) => item.id === connectionId)
    if (connection === undefined) {
      setError(`连接 "${connectionId}" 不存在。`)
      return false
    }
    try {
      ctx.design.dispatch({ kind: 'disconnect', connectionId })
      if (state.wire.selectedWireId === connectionId) {
        state.wire.selectedWireId = null
        state.wire.highlightedNodeId = null
      }
      setNotice(`已断开连接 ${connectionId}。`)
      return true
    } catch (error) {
      setError(errorText(error))
      return false
    }
  }

  function setHoveredEndpoint(key: string | null): void {
    state.wire.hoveredEndpointKey = key
  }

  function setBreadboardDevice(deviceId: Id): void {
    state.wire.breadboardDeviceId = deviceId
  }

  function electricalPorts(): ElectricalPortInfo[] {
    return portsComputed.value
  }

  function resolvedParts(): ResolvedPartInfo[] {
    return partsComputed.value
  }

  function breadboardParts(): ResolvedPartInfo[] {
    return partsComputed.value.filter((part) =>
      isBreadboardDefinition(part.definition, state.design.depth),
    )
  }

  function breadboardModel(deviceId: Id): BreadboardModel | null {
    const part = partsComputed.value.find(
      (candidate) =>
        candidate.deviceId === deviceId &&
        isBreadboardDefinition(candidate.definition, state.design.depth),
    )
    if (part === undefined) return null
    try {
      return buildBreadboardModel(part)
    } catch (error) {
      setError(errorText(error))
      return null
    }
  }

  function uniqueDeviceId(design: ExperimentDesign, assetId: string): Id {
    const base = assetId.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'device'
    const existing = new Set(design.devices.map((device) => device.id))
    if (!existing.has(base)) return base
    let index = 2
    while (existing.has(`${base}-${index}`)) index += 1
    return `${base}-${index}`
  }

  function freePlacement(design: ExperimentDesign): Pose {
    if (design.devices.length === 0) {
      return { position: [0, 0, 0], rotation: [0, 0, 0, 1] }
    }
    const occupied = design.devices.map((device) => device.transform.position)
    const candidates: Vec3[] = []
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 7; col += 1) {
        candidates.push([-0.24 + col * 0.08, 0.02, 0.12 + row * 0.08])
      }
    }
    for (const candidate of candidates) {
      let free = true
      for (const position of occupied) {
        const dx = position[0] - candidate[0]
        const dy = position[1] - candidate[1]
        const dz = position[2] - candidate[2]
        if (dx * dx + dy * dy + dz * dz < 0.055 * 0.055) {
          free = false
          break
        }
      }
      if (free) return { position: candidate, rotation: [0, 0, 0, 1] }
    }
    return {
      position: [candidates[candidates.length - 1]![0], 0.02, candidates[candidates.length - 1]![2]],
      rotation: [0, 0, 0, 1],
    }
  }

  function addDevice(ref: AssetRef): boolean {
    const reason = designBlockedReason()
    if (reason !== null) {
      setError(reason)
      return false
    }
    const definition = definitionOf(ref)
    if (definition === undefined) {
      setError(`未提供设备定义 ${ref.assetId}@${ref.version}。`)
      return false
    }
    const design = ctx.design.read()
    const device = {
      id: uniqueDeviceId(design, ref.assetId),
      definition: { assetId: ref.assetId, version: ref.version },
      transform: freePlacement(design),
      parameters: {},
    }
    try {
      ctx.design.dispatch({ kind: 'device.add', device })
      setNotice(`已添加 ${definition.annotations[0]?.text.split('：')[0] ?? ref.assetId}。`)
      return true
    } catch (error) {
      setError(errorText(error))
      return false
    }
  }

  function removeDevice(deviceId: Id): boolean {
    const reason = designBlockedReason()
    if (reason !== null) {
      setError(reason)
      return false
    }
    try {
      ctx.design.dispatch({ kind: 'device.remove', deviceId })
      if (state.selection?.deviceId === deviceId) {
        selectTarget(null, { stageWire: false })
      }
      setNotice(`已移除设备 ${deviceId}。`)
      return true
    } catch (error) {
      setError(errorText(error))
      return false
    }
  }

  function setDmmMode(mode: DmmMode): void {
    state.dmm.mode = mode
    setError(null)
    void refreshMeasurements()
  }

  function setDmmProbe(side: 'red' | 'black', target: Target | null): void {
    const copy = cloneTargetOrNull(target)
    if (side === 'red') state.dmm.red = copy
    else state.dmm.black = copy
    setError(null)
    void refreshMeasurements()
  }

  function setDmmBranch(branchId: Id | null): void {
    state.dmm.branchId = branchId
    setError(null)
    void refreshMeasurements()
  }

  function attachDmmFromSelection(side: 'red' | 'black'): void {
    const selection = state.selection
    if (selection === null || selection.portId === undefined) {
      setError('请先在三维视图、原理图或面包板中选择一个电气端口。')
      return
    }
    const selected: Target & { portId: string } = {
      deviceId: selection.deviceId,
      partPath: [...selection.partPath],
      portId: selection.portId,
    }
    if (state.dmm.mode === 'dca') {
      const selectedEndpoint = endpointTarget(selected)
      const selectedKey = endpointKey(selectedEndpoint)
      const branch = catalog.endpointToNode.has(selectedKey)
        ? catalog.branches.find(
            (item) =>
              item.target.deviceId === selected.deviceId &&
              samePartTarget(item.target, selected),
          )
        : undefined
      if (branch === undefined) {
        const nodeId = catalog.endpointToNode.get(selectedKey)
        const byNode = nodeId === undefined
          ? undefined
          : catalog.branches.find((item) => item.supportsCurrent && item.nodes.includes(nodeId))
        if (byNode === undefined) {
          setError('所选端点不属于可测电流的支路。')
          return
        }
        state.dmm.branchId = byNode.id
        setNotice(`已接入支路 ${byNode.label}。`)
        void refreshMeasurements()
        return
      }
      if (!branch.supportsCurrent) {
        setError('所选端点所属支路不支持电流测量。')
        return
      }
      state.dmm.branchId = branch.id
      setNotice(`已接入支路 ${branch.label}。`)
      void refreshMeasurements()
      return
    }
    setDmmProbe(side, selection)
    setNotice(`已接入${side === 'red' ? '红' : '黑'}表笔：${targetLabel(selection)}。`)
  }

  function sampleForChannel(channelId: Id): Sample | null {
    const sample = latest.get(channelId)
    if (sample !== undefined) return sample
    const buffer = buffers.value.get(channelId)
    const last = buffer?.samples[buffer.samples.length - 1]
    return last ?? null
  }

  function invalidDetail(channelId: Id, sample: Sample, channelLabel: string): string {
    if (sample.valid) return ''
    const diagnostic = state.runDiagnostics.find(
      (entry) => entry.diagnostic.id === sample.diagnosticId,
    )
    const reason = diagnostic?.diagnostic.message ?? `诊断 ID ${sample.diagnosticId}`
    return `${channelLabel} 在 t = ${sample.time} s 的采样无效：${reason}`
  }

  function dmmReading(): ReadingState {
    const mode = state.dmm.mode
    if (mode === 'continuity') {
      const base: ReadingState = {
        status: 'unattached',
        label: '通断',
        text: '—',
        value: null,
        unit: '',
        detail: '请将红、黑表笔分别接入两个电气端点。',
        sampleTime: null,
        channels: [],
      }
      const red = state.dmm.red
      const black = state.dmm.black
      if (!targetHasPort(red) || !targetHasPort(black)) return base
      if (state.topology === null) {
        return { ...base, status: 'waiting', detail: '正在生成电气网络…' }
      }
      const redNode = endpointNodeId(catalog, endpointTarget(red))
      const blackNode = endpointNodeId(catalog, endpointTarget(black))
      if (redNode === undefined || blackNode === undefined) {
        return { ...base, status: 'unavailable', detail: '表笔所在端点未出现在当前电气网络中。' }
      }
      const connected = redNode === blackNode
      return {
        status: 'ok',
        label: '通断',
        text: connected ? '导通（同一电气节点）' : '断开（不同电气节点）',
        value: null,
        unit: '',
        detail: `${targetLabel(red)} 位于节点 ${redNode}；${targetLabel(black)} 位于节点 ${blackNode}。`,
        sampleTime: null,
        channels: [nodeVoltageChannel(redNode), nodeVoltageChannel(blackNode)],
      }
    }
    if (mode === 'dcv') {
      const red = state.dmm.red
      const black = state.dmm.black
      const base: ReadingState = {
        status: 'unattached',
        label: '直流电压',
        text: '—',
        value: null,
        unit: 'V',
        detail: '请将红表笔和黑表笔分别接入两个电气端点。',
        sampleTime: null,
        channels: [],
      }
      if (!targetHasPort(red) || !targetHasPort(black)) return base
      if (state.topology === null) {
        return { ...base, status: 'waiting', detail: '正在生成电气网络…' }
      }
      const redNode = endpointNodeId(catalog, endpointTarget(red))
      const blackNode = endpointNodeId(catalog, endpointTarget(black))
      if (redNode === undefined || blackNode === undefined) {
        return { ...base, status: 'unavailable', detail: '表笔所在端点未出现在当前电气网络中。' }
      }
      const plusChannel = nodeVoltageChannel(redNode)
      const minusChannel = nodeVoltageChannel(blackNode)
      const channels = [plusChannel, minusChannel]
      const plusSample = sampleForChannel(plusChannel)
      const minusSample = sampleForChannel(minusChannel)
      if (plusSample === null || minusSample === null) {
        return {
          ...base,
          status: 'waiting',
          detail: '等待仿真采样；运行仿真后可读取电压。',
          channels,
        }
      }
      if (!plusSample.valid || !minusSample.valid) {
        const invalidSample = !plusSample.valid ? plusSample : minusSample
        const invalidChannel = !plusSample.valid ? plusChannel : minusChannel
        return {
          ...base,
          status: 'invalid',
          detail: invalidDetail(invalidChannel, invalidSample, channelName(invalidChannel)),
          sampleTime: invalidSample.time,
          channels,
        }
      }
      return {
        status: 'ok',
        label: `${targetLabel(red)} − ${targetLabel(black)}`,
        text: formatValue(plusSample.value - minusSample.value),
        value: plusSample.value - minusSample.value,
        unit: 'V',
        detail: `V(${targetLabel(red)}) = ${formatValue(plusSample.value)} V，V(${targetLabel(black)}) = ${formatValue(minusSample.value)} V`,
        sampleTime: plusSample.time,
        channels,
      }
    }
    const base: ReadingState = {
      status: 'unattached',
      label: '支路电流',
      text: '—',
      value: null,
      unit: 'A',
      detail: '请选择串联接入的支路。',
      sampleTime: null,
      channels: [],
    }
    if (state.dmm.branchId === null) return base
    if (state.topology === null) {
      return { ...base, status: 'waiting', detail: '正在生成电气网络…' }
    }
    const branch = catalog.branchById.get(state.dmm.branchId)
    if (branch === undefined || !branch.supportsCurrent) {
      return { ...base, status: 'unavailable', detail: '该支路不在当前网络中或没有电流通道。' }
    }
    const channelId = branchCurrentChannel(branch.id)
    const sample = sampleForChannel(channelId)
    if (sample === null) {
      return { ...base, status: 'waiting', detail: '等待仿真采样；运行仿真后可读取支路电流。', channels: [channelId] }
    }
    if (!sample.valid) {
      return {
        ...base,
        status: 'invalid',
        detail: invalidDetail(channelId, sample, channelName(channelId)),
        sampleTime: sample.time,
        channels: [channelId],
      }
    }
    return {
      status: 'ok',
      label: `支路电流 ${branch.label}`,
      text: formatValue(sample.value),
      value: sample.value,
      unit: 'A',
      detail: `支路 ${branch.id}`,
      sampleTime: sample.time,
      channels: [channelId],
    }
  }

  function analogSource(sourceId: Id | null): AnalogSource | null {
    if (sourceId === null) return null
    return catalog.analog.find((source) => source.channelId === sourceId) ?? null
  }

  function digitalSource(sourceId: Id | null): DigitalSource | null {
    if (sourceId === null) return null
    return catalog.digital.find((source) => source.channelId === sourceId) ?? null
  }

  function setScopeSource(channelId: string, sourceId: Id | null): void {
    const channel = state.scope.channels.find((item) => item.id === channelId)
    if (channel === undefined) return
    channel.sourceId = sourceId
    if (sourceId === null) {
      state.scope.selected = state.scope.selected.filter((id) => id !== channelId)
    } else if (!state.scope.selected.includes(channelId)) {
      state.scope.selected = [...state.scope.selected, channelId]
    }
    if (sourceId !== null) {
      const unit = analogSource(sourceId)!.unit
      const limit = unit === 'A' ? 0.005 : 5
      state.scope.ranges[unit] ??= { min: -limit, max: limit }
    }
    if (state.scope.triggerSourceId === null && sourceId !== null) {
      state.scope.triggerSourceId = sourceId
    }
    if (
      state.scope.triggerSourceId !== null &&
      !state.scope.channels.some((item) => item.sourceId === state.scope.triggerSourceId)
    ) {
      state.scope.triggerSourceId = null
      state.scope.triggerCursor = null
    }
    setError(null)
    void refreshMeasurements()
  }

  function setScopeSelected(ids: readonly string[]): void {
    state.scope.selected = [...ids]
  }

  function setScopeView(view: SignalTimeWindow): void {
    state.scope.view = { start: view.start, end: view.end }
    state.scope.follow = false
  }

  function setScopeFollow(value: boolean): void {
    state.scope.follow = value
    if (value) state.scope.view = null
  }

  function setScopeTimebase(value: number): void {
    state.scope.timebaseSec = value
    if (!state.scope.follow && state.scope.view !== null) {
      const center = (state.scope.view.start + state.scope.view.end) / 2
      const span = value * 10
      state.scope.view = { start: center - span / 2, end: center + span / 2 }
    }
  }

  function setScopeAutoRange(value: boolean): void {
    state.scope.autoRange = value
  }

  function setScopeRange(unit: string, min: number, max: number): void {
    if (min >= max) {
      setError('量程上限须大于下限。')
      return
    }
    state.scope.ranges = { ...state.scope.ranges, [unit]: { min, max } }
    setError(null)
  }

  function setScopeIncludeZero(value: boolean): void {
    state.scope.includeZero = value
  }

  function setScopeTriggerSource(sourceId: Id | null): void {
    state.scope.triggerSourceId = sourceId
    state.scope.triggerCursor = null
  }

  function setScopeTriggerEdge(edge: EdgeDirection): void {
    state.scope.triggerEdge = edge
    state.scope.triggerCursor = null
  }

  function setScopeTriggerLevel(level: number): void {
    state.scope.triggerLevel = level
    state.scope.triggerCursor = null
  }

  function setScopeTriggerCursor(time: number | null): void {
    state.scope.triggerCursor = time
  }

  function setLogicSource(channelId: string, sourceId: Id | null): void {
    const channel = state.logic.channels.find((item) => item.id === channelId)
    if (channel === undefined) return
    channel.sourceId = sourceId
    if (sourceId === null) {
      state.logic.selected = state.logic.selected.filter((id) => id !== channelId)
    } else if (!state.logic.selected.includes(channelId)) {
      state.logic.selected = [...state.logic.selected, channelId]
    }
    setError(null)
    void refreshMeasurements()
  }

  function setLogicSelected(ids: readonly string[]): void {
    state.logic.selected = [...ids]
  }

  function setLogicView(view: SignalTimeWindow): void {
    state.logic.view = { start: view.start, end: view.end }
    state.logic.follow = false
  }

  function setLogicFollow(value: boolean): void {
    state.logic.follow = value
    if (value) state.logic.view = null
  }

  function setLogicTimebase(value: number): void {
    state.logic.timebaseSec = value
    if (!state.logic.follow && state.logic.view !== null) {
      const center = (state.logic.view.start + state.logic.view.end) / 2
      const span = value * 10
      state.logic.view = { start: center - span / 2, end: center + span / 2 }
    }
  }

  function scopeSeries(): SignalSeries[] {
    void state.dataVersion
    const result: SignalSeries[] = []
    for (const channel of state.scope.channels) {
      if (channel.sourceId === null) continue
      const source = analogSource(channel.sourceId)
      const buffer = buffers.value.get(channel.sourceId)
      result.push({
        id: channel.id,
        label: `${channel.id} ${source?.label ?? channel.sourceId}`,
        unit: buffer?.unit || source?.unit || channelUnit(channel.sourceId),
        samples: buffer?.samples ?? [],
      })
    }
    return result
  }

  function logicSeries(label: 'port' | 'full' = 'full'): SignalSeries[] {
    void state.dataVersion
    const result: SignalSeries[] = []
    for (const channel of state.logic.channels) {
      if (channel.sourceId === null) continue
      const source = digitalSource(channel.sourceId)
      const name = label === 'port' ? source?.portId : source?.label
      const buffer = buffers.value.get(channel.sourceId)
      result.push({
        id: channel.id,
        label: `${channel.id} ${name ?? channel.sourceId}`,
        unit: '',
        samples: buffer?.samples ?? [],
      })
    }
    return result
  }

  function scopeColumns(): CsvColumn[] {
    const columns: CsvColumn[] = []
    for (const channel of state.scope.channels) {
      if (channel.sourceId === null) continue
      const source = analogSource(channel.sourceId)
      columns.push({
        channelId: channel.sourceId,
        label: `${channel.id} ${source?.label ?? channel.sourceId}`,
        unit: source?.unit ?? channelUnit(channel.sourceId),
      })
    }
    return columns
  }

  function logicColumns(): CsvColumn[] {
    const columns: CsvColumn[] = []
    for (const channel of state.logic.channels) {
      if (channel.sourceId === null) continue
      const source = digitalSource(channel.sourceId)
      columns.push({
        channelId: channel.sourceId,
        label: `${channel.id} ${source?.label ?? channel.sourceId}`,
        unit: '1',
      })
    }
    return columns
  }

  function summarizeColumns(columns: readonly CsvColumn[]): BufferSummary {
    void state.dataVersion
    const selectedBuffers: ChannelBufferData[] = []
    let overwritten = 0
    let invalid = 0
    let sampleCount = 0
    for (const column of columns) {
      const buffer = buffers.value.get(column.channelId)
      if (buffer === undefined) continue
      selectedBuffers.push(buffer)
      overwritten += buffer.overwritten
      sampleCount += buffer.samples.length
      for (const sample of buffer.samples) {
        if (!sample.valid) invalid += 1
      }
    }
    return {
      range: retainedRange(selectedBuffers),
      overwritten,
      invalid,
      sampleCount,
    }
  }

  function scopeSummary(): BufferSummary {
    void state.dataVersion
    return summarizeColumns(scopeColumns())
  }

  function logicSummary(): BufferSummary {
    void state.dataVersion
    return summarizeColumns(logicColumns())
  }

  function retainedFor(kind: 'scope' | 'logic'): SignalTimeWindow | null {
    const summary = kind === 'scope' ? scopeSummary() : logicSummary()
    return summary.range
  }

  function scopePlotWindow(): SignalTimeWindow | null {
    void state.dataVersion
    if (state.scope.view !== null) return state.scope.view
    const range = scopeSummary().range
    if (range === null) return null
    const span = state.scope.timebaseSec * 10
    const end = Math.max(range.end, span)
    const start = Math.max(range.start, end - span)
    return { start, end }
  }

  function logicPlotWindow(): SignalTimeWindow | null {
    void state.dataVersion
    if (state.logic.view !== null) return state.logic.view
    const range = logicSummary().range
    if (range === null) return null
    const span = state.logic.timebaseSec * 10
    const end = Math.max(range.end, span)
    const start = Math.max(range.start, end - span)
    return { start, end }
  }

  function invalidSummary(): InvalidSummary[] {
    return summarizeInvalid(buffers.value)
  }

  function signalGenerators(): SignalGeneratorDevice[] {
    const depth = state.design.depth
    const result: SignalGeneratorDevice[] = []
    for (const part of partsComputed.value) {
      if (!isSignalGeneratorDefinition(part.definition, depth)) continue
      const target: Target = { deviceId: part.deviceId, partPath: [...part.partPath] }
      const key = partTargetKey(target)
      const runtime = isRuntimeActive() ? state.generatorRuntime[key] : undefined
      const parameters = runtime === undefined ? part.parameters : { ...part.parameters, ...runtime }
      result.push({
        key,
        target,
        label: `${partLabel(target)} · 信号发生器`,
        description:
          part.definition.annotations.find((item) => item.partPath.length === 0)?.text ??
          part.definition.annotations[0]?.text ??
          part.definition.ref.assetId,
        settings: parseSignalGeneratorSettings(parameters),
      })
    }
    return result
  }

  function setSignalGeneratorParameter<K extends keyof SignalGeneratorSettings>(
    target: Target,
    input: K,
    value: SignalGeneratorSettings[K],
  ): void {
    if (isRuntimeActive()) {
      const key = partTargetKey(target)
      void sendInteraction({ target, input, value }).then((accepted) => {
        if (accepted && isRuntimeActive()) {
          state.generatorRuntime[key] = { ...state.generatorRuntime[key], [input]: value }
        }
      })
      return
    }
    const reason = designBlockedReason()
    if (reason !== null) {
      setError(reason)
      return
    }
    const part = resolveDevicePart(state.design, definitions, target)!
    try {
      if (part.partPath.length === 0) {
        ctx.design.dispatch({
          kind: 'device.parameters',
          deviceId: part.deviceId,
          values: { ...part.device.parameters, [input]: value },
        })
      } else {
        const first = part.partPath[0]!
        const partPath: [string, ...string[]] = [first, ...part.partPath.slice(1)]
        ctx.design.dispatch({
          kind: 'part.set',
          deviceId: part.deviceId,
          change: {
            partPath,
            part: {
              definition: { ...part.definition.ref },
              local: structuredClone(part.local),
              parameters: { ...part.parameters, [input]: value },
            },
          },
        })
      }
      setNotice(`已更新 ${partLabel(target)} 的信号发生器参数。`)
    } catch (error) {
      setError(errorText(error))
    }
  }

  function cancelPendingInteractions(): void {
    for (const entry of pendingInteractions.values()) {
      if (entry.timer !== null) {
        clearTimeout(entry.timer)
        timers.delete(entry.timer)
      }
    }
    pendingInteractions.clear()
  }

  async function sendInteraction(input: Interaction): Promise<boolean> {
    if (disposed) return false
    if (!isRuntimeActive()) {
      setError('仿真未运行，无法发送运行输入。')
      return false
    }
    try {
      const ack = await ctx.run.interact(input)
      if (disposed) return false
      applyAck(ack)
      setError(null)
      return true
    } catch (error) {
      setError(errorText(error))
      return false
    }
  }

  function runtimeInteract(input: Interaction, throttleMs = 0): void {
    if (disposed) return
    if (!isRuntimeActive()) {
      setError('仿真未运行，无法发送运行输入。')
      return
    }
    if (throttleMs <= 0) {
      void sendInteraction(input)
      return
    }
    const key = `${targetKey(input.target)}|${input.input}`
    const existing = pendingInteractions.get(key)
    if (existing !== undefined && existing.timer !== null) {
      existing.input = input
      return
    }
    const now = Date.now()
    if (existing !== undefined && now - existing.lastSent < throttleMs) {
      const waiting = existing
      waiting.input = input
      waiting.timer = setTimeout(() => {
        timers.delete(waiting.timer!)
        waiting.timer = null
        waiting.lastSent = Date.now()
        pendingInteractions.delete(key)
        if (!disposed) void sendInteraction(waiting.input)
      }, throttleMs - (now - existing.lastSent))
      timers.add(waiting.timer)
      return
    }
    const entry: { input: Interaction; timer: ReturnType<typeof setTimeout> | null; lastSent: number } = {
      input,
      timer: null,
      lastSent: now,
    }
    pendingInteractions.set(key, entry)
    void sendInteraction(input)
  }

  function powerSupplies(): PowerSupplyDevice[] {
    const result: PowerSupplyDevice[] = []
    for (const device of state.design.devices) {
      const definition = definitionOf(device.definition)
      if (definition === undefined) continue
      const voltageDecl = definition.parameters.setVoltageV
      const currentDecl = definition.parameters.setCurrentLimitA
      if (voltageDecl === undefined || currentDecl === undefined) continue
      const parameters: ParametersMap = {
        ...defaultParameters(definition),
        ...device.parameters,
      }
      const readNumber = (key: string, fallback: string | number | boolean): number => {
        const raw = parameters[key] ?? fallback
        return typeof raw === 'number' ? raw : Number(raw)
      }
      const stateEntry = state.design.initial.deviceState[device.id]
      const runtimeEntry = isRuntimeActive() ? state.psuRuntime[device.id] : undefined
      const initialVoltage = stateEntry?.setVoltageV
      const initialCurrent = stateEntry?.setCurrentLimitA
      const outputConfigured =
        (stateEntry !== undefined && Object.hasOwn(stateEntry, 'outputEnabled')) ||
        typeof runtimeEntry?.outputEnabled === 'boolean'
      const voltage = runtimeEntry?.setVoltageV ??
        (typeof initialVoltage === 'number' ? initialVoltage : readNumber('setVoltageV', voltageDecl.value))
      const currentLimit = runtimeEntry?.setCurrentLimitA ??
        (typeof initialCurrent === 'number' ? initialCurrent : readNumber('setCurrentLimitA', currentDecl.value))
      const outputEnabled =
        typeof runtimeEntry?.outputEnabled === 'boolean'
          ? runtimeEntry.outputEnabled
          : stateEntry?.outputEnabled === true
      result.push({
        deviceId: device.id,
        partPath: [],
        label: `${device.id} · 可调直流电源`,
        description:
          definition.annotations.find((item) => item.partPath.length === 0)?.text ??
          definition.ref.assetId,
        voltage,
        minVoltage: voltageDecl.min ?? 0,
        maxVoltage: voltageDecl.max ?? (typeof voltageDecl.value === 'number' ? voltageDecl.value : 30),
        currentLimit,
        minCurrent: currentDecl.min ?? 0,
        maxCurrent: currentDecl.max ?? (typeof currentDecl.value === 'number' ? currentDecl.value : 3),
        outputEnabled,
        outputConfigured,
        voltageKey: 'setVoltageV',
        currentKey: 'setCurrentLimitA',
      })
    }
    return result
  }

  function setPowerSupplyParameter(
    deviceId: Id,
    key: 'setVoltageV' | 'setCurrentLimitA',
    value: number,
    throttleMs = 0,
  ): void {
    const target: Target = { deviceId, partPath: [] }
    if (isRuntimeActive()) {
      const previous = state.psuRuntime[deviceId] ?? {}
      state.psuRuntime = {
        ...state.psuRuntime,
        [deviceId]: { ...previous, [key]: value },
      }
      runtimeInteract({ target, input: key, value }, throttleMs)
      return
    }
    const reason = designBlockedReason()
    if (reason !== null) {
      setError(reason)
      return
    }
    const design = ctx.design.read()
    const device = design.devices.find((item) => item.id === deviceId)
    if (device === undefined) {
      setError(`设备 "${deviceId}" 不存在。`)
      return
    }
    try {
      ctx.design.dispatch({
        kind: 'device.parameters',
        deviceId,
        values: { ...device.parameters, [key]: value },
      })
      setNotice(`已设置 ${deviceId} 的 ${key} = ${value}。`)
    } catch (error) {
      setError(errorText(error))
    }
  }

  function setPowerSupplyOutput(deviceId: Id, enabled: boolean): void {
    if (isRuntimeActive()) {
      const previous = state.psuRuntime[deviceId] ?? {}
      state.psuRuntime = {
        ...state.psuRuntime,
        [deviceId]: { ...previous, outputEnabled: enabled },
      }
      runtimeInteract({ target: { deviceId, partPath: [] }, input: 'outputEnabled', value: enabled })
      return
    }
    const reason = designBlockedReason()
    if (reason !== null) {
      setError(reason)
      return
    }
    const design = ctx.design.read()
    const previousState = design.initial.deviceState[deviceId] ?? {}
    const nextInitial = {
      environment: { ...design.initial.environment },
      deviceState: {
        ...design.initial.deviceState,
        [deviceId]: { ...previousState, outputEnabled: enabled },
      },
    }
    try {
      ctx.design.dispatch({ kind: 'initial.set', initial: nextInitial })
      setNotice(`已${enabled ? '开启' : '关闭'} ${deviceId} 输出。`)
    } catch (error) {
      setError(errorText(error))
    }
  }

  function requestDiagnosis(): void {
    const report = diagnoseCircuit({
      design: ctx.design.read(),
      definitions,
      network: state.topology,
      topologyError: state.topologyError,
      measurementError: state.measurementError,
      diagnostics: state.runDiagnostics,
      buffers: buffers.value,
      latest,
      channelNames,
      runId: state.runId,
    })
    state.diagnosis = report
    setNotice('已完成当前电路诊断。')
  }

  function clearDiagnosis(): void {
    state.diagnosis = null
  }

  function diagnosticMessage(diagnosticId: Id): string {
    const entry = state.runDiagnostics.find((item) => item.diagnostic.id === diagnosticId)
    return entry?.diagnostic.message ?? measurementIssue(diagnosticId)
  }

  function canExport(): boolean {
    return state.runState === 'paused' || state.runState === 'stopped'
  }

  function downloadBlob(filename: string, blob: Blob): void {
    const url = URL.createObjectURL(blob)
    objectUrls.add(url)
    const link = document.createElement('a')
    link.href = url
    link.download = safeFilePart(filename)
    link.rel = 'noopener'
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
    link.remove()
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (objectUrls.delete(url)) URL.revokeObjectURL(url)
    }, 5000)
    timers.add(timer)
  }

  function exportBaseName(): string {
    return safeFilePart(state.runId ?? 'circuit')
  }

  function exportCsv(kind: 'scope' | 'logic'): void {
    if (!canExport()) {
      setError('暂停或停止仿真后可导出采样数据。')
      return
    }
    const columns = kind === 'scope' ? scopeColumns() : logicColumns()
    if (columns.length === 0) {
      setError(kind === 'scope' ? '尚未接入示波器通道。' : '尚未接入逻辑分析仪通道。')
      return
    }
    const csv = buildMeasurementCsv(columns, buffers.value)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    downloadBlob(`${exportBaseName()}-${kind === 'scope' ? '示波器' : '逻辑分析仪'}.csv`, blob)
    setNotice(kind === 'scope' ? '已导出示波器 CSV。' : '已导出逻辑分析仪 CSV。')
  }

  function exportScopeCsv(): void {
    exportCsv('scope')
  }

  function exportLogicCsv(): void {
    exportCsv('logic')
  }

  async function exportPng(kind: 'scope' | 'logic'): Promise<void> {
    if (!canExport()) {
      setError('暂停或停止仿真后可导出波形图。')
      return
    }
    const series = kind === 'scope' ? scopeSeries() : logicSeries()
    const selected = kind === 'scope' ? state.scope.selected : state.logic.selected
    const view = kind === 'scope' ? scopePlotWindow() : logicPlotWindow()
    if (series.length === 0 || view === null) {
      setError(kind === 'scope' ? '没有可导出的示波器波形。' : '没有可导出的逻辑时序。')
      return
    }
    const units = new Set(series.filter(item => selected.includes(item.id)).map(item => item.unit))
    try {
      const { renderPng } = await import('@edu/ui')
      const blob = await renderPng({
        mode: kind === 'scope' ? 'waveform' : 'digital',
        series,
        view,
        selected,
        title: kind === 'scope' ? '示波器波形' : '逻辑分析仪时序',
        timeUnit: 's',
        theme: state.theme,
        width: 960,
        height: kind === 'scope' && units.size > 1 ? 600 : 420,
        timeDivisions: 10,
        ...(kind === 'scope' && {
          unitRanges: state.scope.autoRange ? {} : state.scope.ranges,
          includeZero: state.scope.includeZero,
          cursorTime: state.scope.triggerCursor ?? undefined,
        }),
      })
      const filename = `${exportBaseName()}-${kind === 'scope' ? '示波器' : '逻辑分析仪'}.png`
      downloadBlob(filename, blob)
      setNotice(kind === 'scope' ? '已导出示波器 PNG。' : '已导出逻辑分析仪 PNG。')
    } catch (error) {
      setError(errorText(error))
    }
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    topologyToken += 1
    void ctx.measurements.setProbes([])
    cancelPendingInteractions()
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    for (const url of objectUrls) URL.revokeObjectURL(url)
    objectUrls.clear()
    for (const stop of disposers.splice(0).reverse()) stop()
    latest.clear()
    channelNames.clear()
    channelUnits.clear()
  }

  disposers.push(
    ctx.design.subscribe((change) => {
      if (disposed) return
      handleDesignChanged(ctx.design.read(), change)
    }),
  )
  disposers.push(
    ctx.project.status.subscribe((status) => {
      handleProjectStatus(status)
    }),
  )
  disposers.push(
    ctx.selection.subscribe((target) => {
      if (!disposed) handleSelection(target)
    }),
  )
  disposers.push(
    ctx.theme.subscribe((theme) => {
      if (!disposed) state.theme = theme
    }),
  )
  disposers.push(
    ctx.run.subscribe((event) => {
      if (!disposed) handleRunEvent(event)
    }),
  )
  disposers.push(
    ctx.diagnostics.subscribe((event) => {
      if (disposed) return
      state.focusedDiagnostic = {
        diagnostic: event.diagnostic,
        stale: event.stale,
        location: event.location,
      }
    }),
  )
  disposers.push(
    ctx.lifecycle.onDispose(() => {
      dispose()
    }),
  )

  clearChannelNames()

  const store: CircuitStore = {
    ctx,
    state,
    definitions,
    scopeSeries,
    logicSeries,
    scopeColumns,
    logicColumns,
    scopeSummary,
    logicSummary,
    retainedFor,
    getBuffer: (channelId) => {
      void state.dataVersion
      return buffers.value.get(channelId) ?? null
    },
    latestSample: (channelId) => {
      void state.dataVersion
      return latest.get(channelId) ?? null
    },
    channelName,
    channelUnit,
    analogSource,
    digitalSource,
    scopePlotWindow,
    logicPlotWindow,
    invalidSummary,
    canEditDesign,
    designBlockedReason,
    isRuntimeActive,
    policy,
    selectTarget,
    selectEndpoint,
    selectComponent,
    selectNode,
    selectWire,
    refreshTopology,
    electricalPorts,
    resolvedParts,
    breadboardParts,
    breadboardModel,
    addDevice,
    removeDevice,
    setWiringArmed,
    stageEndpoint,
    setWireEndpoint,
    clearWireDraft,
    setWireColor,
    confirmWire,
    removeWire,
    setHoveredEndpoint,
    setBreadboardDevice,
    setDmmMode,
    setDmmProbe,
    setDmmBranch,
    attachDmmFromSelection,
    dmmReading,
    setScopeSource,
    setScopeSelected,
    setScopeView,
    setScopeFollow,
    setScopeTimebase,
    setScopeAutoRange,
    setScopeRange,
    setScopeIncludeZero,
    setScopeTriggerSource,
    setScopeTriggerEdge,
    setScopeTriggerLevel,
    setScopeTriggerCursor,
    setLogicSource,
    setLogicSelected,
    setLogicView,
    setLogicFollow,
    setLogicTimebase,
    signalGenerators,
    setSignalGeneratorParameter,
    powerSupplies,
    setPowerSupplyParameter,
    setPowerSupplyOutput,
    runtimeInteract,
    refreshMeasurements,
    requestDiagnosis,
    clearDiagnosis,
    diagnosticMessage,
    canExport,
    exportScopeCsv,
    exportScopePng: async () => {
      await exportPng('scope')
    },
    exportLogicCsv,
    exportLogicPng: async () => {
      await exportPng('logic')
    },
    downloadBlob,
    dispose,
  }

  void refreshTopology()
  return store
}
