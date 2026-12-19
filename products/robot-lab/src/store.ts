import { computed, reactive, shallowRef } from 'vue'
import type {
  AssetRef,
  BodyPose,
  ChangeSet,
  DeviceDefinition,
  Diagnostic,
  EditCommand,
  ExperimentDesign,
  Id,
  Interaction,
  MeasurementWindow,
  Pose,
  Reading,
  RunAck,
  RunState,
  Sample,
  Target,
} from '@edu/contracts'
import type {
  AssemblyPreview,
  Dispose,
  WorkbenchContext,
} from '@edu/workbench'
import {
  resolveAssembly,
  resolveAssemblyDevice,
  definitionKey,
  isSamePartPath,
  type ResolvedAssemblyDevice,
} from './assembly'
import {
  buildControlMap,
  type RobotControlMap,
} from './control/mapping'
import {
  parseSignalChannel,
  type ParsedSignalChannel,
} from './control/channels'
import {
  findExperimentContext,
  listObstacleCandidates,
  observationGuide,
  type ObservationDepthGuide,
  type RobotExperimentContext,
} from './experiments/observation'
import { resolveSelection, type SelectionContext } from './selection'

export interface RobotLabPolicySnapshot {
  readOnly: boolean
  submitted: boolean
  hasAssignment: boolean
  lockHardware: boolean
  language: 'blocks' | 'micropython' | 'arduino' | 'free'
  assistantMode: 'off' | 'guide' | 'full'
  depth: ExperimentDesign['depth']
  depthLabel: string
}

export interface CommandOutcome {
  ok: boolean
  change: ChangeSet | null
  error: string | null
  message: string | null
}

export interface InteractionOutcome {
  ok: boolean
  error: string | null
  message: string | null
}

export interface RobotLabState {
  selection: Target | null
  projectStatus: 'editable' | 'submitted'
  runState: RunState
  runId: Id | null
  tick: number
  time: number
  poses: BodyPose[]
  signals: Reading[]
  frameDiagnostics: Diagnostic[]
  measurementWindows: MeasurementWindow[]
  measurementError: string | null
  measurementLoading: boolean
  previewOwner: string | null
  libraryRef: AssetRef | null
  interactionMessage: string | null
  interactionError: string | null
}

export interface RobotLabStore {
  readonly ctx: WorkbenchContext
  readonly state: RobotLabState
  definitions(): readonly DeviceDefinition[]
  definitionFor(ref: AssetRef): DeviceDefinition | undefined
  design(): ExperimentDesign
  resolvedDevices(): ResolvedAssemblyDevice[]
  resolveDevice(deviceId: Id): ResolvedAssemblyDevice | null
  selectionContext(): SelectionContext
  experiment(): RobotExperimentContext
  controlMap(): RobotControlMap
  channels(): ParsedSignalChannel[]
  obstacleCandidates(): ResolvedAssemblyDevice[]
  observationGuide(): ObservationDepthGuide
  policy(): RobotLabPolicySnapshot
  editBlockReason(): string | null
  canEditHardware(): boolean
  select(target: Target | null): void
  setLibraryRef(ref: AssetRef | null): void
  runCommands(commands: readonly EditCommand[]): CommandOutcome
  interact(input: Interaction): Promise<InteractionOutcome>
  showPreview(owner: string, preview: AssemblyPreview): void
  clearPreview(owner?: string): void
  refreshMeasurements(): Promise<void>
  latestSample(channelId: Id): Sample | null
  unitFor(channelId: Id): string
  samplesFor(channelId: Id): readonly Sample[]
  poseForTarget(target: Target, fallback: Pose | null): { pose: Pose | null; live: boolean }
  dispose(): void
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createRobotLabStore(ctx: WorkbenchContext): RobotLabStore {
  const catalog: DeviceDefinition[] = [...ctx.definitions.list()]
  const definitionIndex = new Map<string, DeviceDefinition>()
  for (const definition of catalog) {
    definitionIndex.set(definitionKey(definition.ref), definition)
  }

  const state = reactive<RobotLabState>({
    selection: ctx.selection.get(),
    projectStatus: ctx.project.status.get(),
    runState: ctx.run.state(),
    runId: null,
    tick: 0,
    time: 0,
    poses: [],
    signals: [],
    frameDiagnostics: [],
    measurementWindows: [],
    measurementError: null,
    measurementLoading: false,
    previewOwner: null,
    libraryRef: null,
    interactionMessage: null,
    interactionError: null,
  })

  let disposed = false
  let measurementToken = 0

  const design = shallowRef<ExperimentDesign>(ctx.design.read())
  const resolvedDevices = computed<ResolvedAssemblyDevice[]>(() =>
    resolveAssembly(design.value, catalog),
  )
  const experiment = computed<RobotExperimentContext>(() =>
    findExperimentContext(design.value, catalog),
  )
  const controlMap = computed<RobotControlMap>(() =>
    buildControlMap(design.value, catalog),
  )
  const selectionContext = computed<SelectionContext>(() =>
    resolveSelection(resolvedDevices.value, state.selection),
  )
  const channels = computed<ParsedSignalChannel[]>(() => {
    const ids = new Set<Id>()
    for (const reading of state.signals) ids.add(reading.channelId)
    for (const window of state.measurementWindows) ids.add(window.channelId)
    return [...ids].map(parseSignalChannel)
  })
  const obstacleCandidates = computed<ResolvedAssemblyDevice[]>(() =>
    listObstacleCandidates(resolvedDevices.value),
  )
  const observationGuideComputed = computed<ObservationDepthGuide>(() =>
    observationGuide(design.value.depth),
  )

  function currentChannelIds(): Id[] {
    const ids = new Set<Id>()
    for (const reading of state.signals) ids.add(reading.channelId)
    for (const window of state.measurementWindows) ids.add(window.channelId)
    return [...ids]
  }

  function clearPreview(owner?: string): void {
    if (owner !== undefined && state.previewOwner !== owner) return
    if (owner === undefined && state.previewOwner === null) return
    state.previewOwner = null
    ctx.view.previewAssembly(null)
  }

  function showPreview(owner: string, preview: AssemblyPreview): void {
    if (disposed) return
    state.previewOwner = owner
    ctx.view.previewAssembly(preview)
  }

  const stopDesign = ctx.design.subscribe(() => {
    if (disposed) return
    const next = ctx.design.read()
    if (next === design.value) return
    design.value = next
    if (state.previewOwner !== null) clearPreview()
  })

  const stopProjectStatus = ctx.project.status.subscribe((status) => {
    if (disposed) return
    state.projectStatus = status
    if (status === 'submitted' && state.previewOwner !== null) clearPreview()
  })

  const stopSelection = ctx.selection.subscribe((target) => {
    if (disposed) return
    state.selection = target
  })

  function resetRunData(): void {
    measurementToken += 1
    state.poses = []
    state.signals = []
    state.frameDiagnostics = []
    state.measurementWindows = []
    state.measurementError = null
    state.measurementLoading = false
    state.interactionError = null
    state.interactionMessage = null
  }

  async function refreshMeasurements(): Promise<void> {
    if (disposed) return
    const ids = currentChannelIds()
    if (ids.length === 0) return
    const token = ++measurementToken
    const expectedRunId = state.runId
    state.measurementLoading = true
    state.measurementError = null
    try {
      const windows = await ctx.measurements.read(ids)
      if (disposed || token !== measurementToken) return
      if (state.runId !== expectedRunId) return
      state.measurementWindows = windows
    } catch (error) {
      if (!disposed && token === measurementToken) {
        state.measurementError = errorMessage(error)
      }
    } finally {
      if (!disposed && token === measurementToken) {
        state.measurementLoading = false
      }
    }
  }

  function applyRunAck(ack: RunAck): void {
    if (disposed) return
    const previousState = state.runState
    if (ack.runId !== null && ack.runId !== state.runId) {
      resetRunData()
    }
    if (ack.runId !== null) state.runId = ack.runId
    state.runState = ack.state
    state.tick = ack.tick
    state.time = ack.time
    if (ack.state === 'idle' || ack.state === 'stopped' || ack.state === 'disposed') {
      if (ack.state === 'stopped' && previousState !== 'stopped') {
        void refreshMeasurements()
      }
      state.poses = []
      state.signals = []
      state.frameDiagnostics = []
      return
    }
    if (
      (ack.state === 'paused' && previousState !== 'paused') ||
      (ack.state === 'failed' && previousState !== 'failed')
    ) {
      void refreshMeasurements()
    }
  }

  const stopRun = ctx.run.subscribe((event) => {
    if (disposed) return
    if (event.kind === 'state') {
      applyRunAck(event.value)
      return
    }
    if (event.kind === 'frame') {
      const frame = event.value
      if (state.runId !== frame.runId) {
        resetRunData()
        state.runId = frame.runId
      }
      state.tick = frame.tick
      state.time = frame.time
      state.poses = frame.poses
      state.signals = frame.signals
      state.frameDiagnostics = frame.diagnostics
      return
    }
    if (event.kind === 'diagnostic') {
      state.frameDiagnostics = [...state.frameDiagnostics.slice(-19), event.value]
    }
  })

  let stopLifecycle: Dispose = () => undefined

  function editBlockReason(): string | null {
    if (disposed || ctx.lifecycle.disposed) return '工作台已释放'
    if (ctx.policy.readOnly) return '当前项目为只读状态'
    if (state.projectStatus === 'submitted') return '项目已提交，不能修改设计'
    if (ctx.policy.assignment?.lockHardware === true) return '作业已锁定硬件与装配结构'
    if (state.runState === 'preparing') return '仿真准备中，停止后可编辑装配'
    if (state.runState === 'running' || state.runState === 'paused') {
      return '仿真运行中，停止后可编辑装配与位姿'
    }
    if (state.runState === 'failed') return '运行失败，停止仿真后可编辑装配'
    if (state.runState === 'disposed') return '仿真会话已关闭'
    return null
  }

  function policy(): RobotLabPolicySnapshot {
    const assignment = ctx.policy.assignment
    return {
      readOnly: ctx.policy.readOnly,
      submitted: state.projectStatus === 'submitted',
      hasAssignment: assignment !== undefined,
      lockHardware: assignment?.lockHardware === true,
      language: assignment?.language ?? 'free',
      assistantMode: assignment?.assistantMode ?? 'full',
      depth: design.value.depth,
      depthLabel: observationGuideComputed.value.label,
    }
  }

  function latestSample(channelId: Id): Sample | null {
    const live = state.signals.find((reading) => reading.channelId === channelId)
    if (live !== undefined) return live.sample
    const window = state.measurementWindows.find(
      (item) => item.channelId === channelId,
    )
    if (window !== undefined && window.samples.length > 0) {
      return window.samples[window.samples.length - 1] ?? null
    }
    return null
  }

  function unitFor(channelId: Id): string {
    const window = state.measurementWindows.find(
      (item) => item.channelId === channelId,
    )
    if (window !== undefined && window.unit.length > 0) return window.unit
    return parseSignalChannel(channelId).unit
  }

  function samplesFor(channelId: Id): readonly Sample[] {
    const window = state.measurementWindows.find(
      (item) => item.channelId === channelId,
    )
    return window?.samples ?? []
  }

  function poseForTarget(
    target: Target,
    fallback: Pose | null,
  ): { pose: Pose | null; live: boolean } {
    if (state.runState === 'running' || state.runState === 'paused') {
      const exact = state.poses.find(
        (item) =>
          item.target.deviceId === target.deviceId &&
          isSamePartPath(item.target.partPath, target.partPath),
      )
      if (exact !== undefined) {
        return { pose: exact.pose, live: true }
      }
      const root = state.poses.find(
        (item) =>
          item.target.deviceId === target.deviceId &&
          item.target.partPath.length === 0,
      )
      if (root !== undefined) {
        return { pose: root.pose, live: true }
      }
    }
    return { pose: fallback, live: false }
  }

  function runCommands(commands: readonly EditCommand[]): CommandOutcome {
    if (commands.length === 0) {
      return {
        ok: false,
        change: null,
        error: '没有可提交的编辑命令',
        message: null,
      }
    }
    const blocked = editBlockReason()
    if (blocked !== null) {
      return {
        ok: false,
        change: null,
        error: blocked,
        message: null,
      }
    }
    try {
      const change = ctx.design.dispatchBatch(commands)
      if (state.previewOwner !== null) clearPreview()
      return {
        ok: true,
        change,
        error: null,
        message: `已提交编辑，编辑序号 #${change.editSeq}`,
      }
    } catch (error) {
      return {
        ok: false,
        change: null,
        error: errorMessage(error),
        message: null,
      }
    }
  }

  async function interact(input: Interaction): Promise<InteractionOutcome> {
    try {
      const ack = await ctx.run.interact(input)
      applyRunAck(ack)
      const message = `运行输入已接收（${ack.state}，t=${ack.time.toFixed(3)} s）`
      state.interactionMessage = message
      state.interactionError = null
      return { ok: true, error: null, message }
    } catch (error) {
      const message = errorMessage(error)
      state.interactionError = message
      state.interactionMessage = null
      return { ok: false, error: message, message: null }
    }
  }

  const store: RobotLabStore = {
    ctx,
    state,
    definitions: () => catalog,
    definitionFor: (ref) => definitionIndex.get(definitionKey(ref)),
    design: () => design.value,
    resolvedDevices: () => resolvedDevices.value,
    resolveDevice: (deviceId) => {
      const instance = design.value.devices.find((item) => item.id === deviceId)
      if (instance === undefined) return null
      return (
        resolvedDevices.value.find((device) => device.instance.id === deviceId) ??
        resolveAssemblyDevice(instance, catalog)
      )
    },
    selectionContext: () => selectionContext.value,
    experiment: () => experiment.value,
    controlMap: () => controlMap.value,
    channels: () => channels.value,
    obstacleCandidates: () => obstacleCandidates.value,
    observationGuide: () => observationGuideComputed.value,
    policy,
    editBlockReason,
    canEditHardware: () => editBlockReason() === null,
    select: (target) => {
      ctx.view.select(target)
    },
    setLibraryRef: (ref) => {
      state.libraryRef = ref
    },
    runCommands,
    interact,
    showPreview,
    clearPreview,
    refreshMeasurements,
    latestSample,
    unitFor,
    samplesFor,
    poseForTarget,
    dispose: () => {
      if (disposed) return
      disposed = true
      measurementToken += 1
      stopDesign()
      stopProjectStatus()
      stopSelection()
      stopRun()
      stopLifecycle()
      if (state.previewOwner !== null) {
        state.previewOwner = null
        ctx.view.previewAssembly(null)
      }
    },
  }

  stopLifecycle = ctx.lifecycle.onDispose(() => {
    store.dispose()
  })

  return store
}
