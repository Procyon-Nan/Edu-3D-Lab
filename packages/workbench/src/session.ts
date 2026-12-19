import { markRaw, reactive } from 'vue'
import { MeasurementRingBuffer } from '@edu/device-model'
import { applyTheme, readTheme } from '@edu/ui'
import type {
  AssetRef,
  ChangeSet,
  CourseStep,
  DeviceDefinition,
  Diagnostic,
  EditCommand,
  ExperimentDesign,
  Id,
  Interaction,
  ProductId,
  RunAck,
  RunAction,
  RunFrame,
  Sample,
  SimEvent,
  Target,
} from '@edu/contracts'
import type { ThemeName } from '@edu/ui'
import type { DiagnosticOpenEvent, Dispose, WorkbenchOptions } from './host'
import type {
  ProductModule,
  ToolDescriptor,
  ToolSlot,
  WorkbenchContext,
} from './registry'
import type {
  ConsoleLogEntry,
  DiagnosticEntry,
  RegisteredTool,
  ToastMessage,
  WorkbenchInstance,
  WorkbenchState,
} from './state'
import { disposableOnce } from './signal'
import { buildSceneTree, definitionKey, findSceneNode } from './tree'
import { buildMeasurementCsv, createExportManager } from './debug/export'
import { errorMessage, safeFilename } from './format'

const TOOL_SLOTS: readonly ToolSlot[] = ['library', 'editor', 'inspector', 'debug', 'guide']

function normalizeTarget(target: Target): Target {
  const copy: Target = { deviceId: target.deviceId, partPath: [...target.partPath] }
  if (target.portId !== undefined) copy.portId = target.portId
  return copy
}

function sameTarget(a: Target | null, b: Target | null): boolean {
  if (a === b) return true
  if (a === null || b === null) return false
  if (a.deviceId !== b.deviceId || a.portId !== b.portId) return false
  if (a.partPath.length !== b.partPath.length) return false
  return a.partPath.every((segment, index) => segment === b.partPath[index])
}

function isWithin(selection: Target, scope: Target): boolean {
  if (selection.deviceId !== scope.deviceId) return false
  if (scope.partPath.length > selection.partPath.length) return false
  return scope.partPath.every((segment, index) => selection.partPath[index] === segment)
}

export function createWorkbench(options: WorkbenchOptions): WorkbenchInstance {
  const definitions = [...options.definitions]
  const definitionIndex = new Map<string, DeviceDefinition>()
  for (const definition of definitions) {
    definitionIndex.set(definitionKey(definition.ref), definition)
  }

  const initialDesign = markRaw(options.engine.snapshot())
  const initialTree = markRaw(buildSceneTree(initialDesign, definitions))
  const initialTheme =
    options.theme ?? (typeof document !== 'undefined' ? readTheme() : 'light')

  const state = reactive<WorkbenchState>({
    design: initialDesign,
    editSeq: 0,
    tree: initialTree,
    selection: null,
    runState: 'idle',
    runId: null,
    tick: 0,
    time: 0,
    signalTime: 0,
    lastRun: false,
    lastRunTime: 0,
    signals: [],
    channelIds: [],
    channelUnits: {},
    selectedChannels: [],
    coverage: null,
    dataVersion: 0,
    logs: [],
    diagnostics: [],
    viewError: null,
    viewReady: false,
    note: '',
    theme: initialTheme,
    saveStatus: options.project.saveStatus.get(),
    projectStatus: options.project.status.get(),
    projectTitle: options.project.title,
    contextLabel: options.project.context ?? null,
    identityName: options.identity.name,
    tools: [],
    activeTools: { library: null, editor: null, inspector: null, debug: null, guide: null },
    guideTitle: options.guide?.title ?? null,
    guideSteps: options.guide ? [...options.guide.steps] : [],
    activeProductIds: [],
    toast: null,
  })

  if (typeof document !== 'undefined') applyTheme(initialTheme)

  let disposed = false
  let sceneReady = false
  let viewLoadToken = 0
  let latestFrame: RunFrame | null = null
  let currentEditSeq = 0

  const measurements = new MeasurementRingBuffer()
  let instrumentProbes: Id[] = []
  let toastTimer: ReturnType<typeof setTimeout> | null = null
  const exports = createExportManager()

  const registeredTools = new Map<string, RegisteredTool>()
  const mountedTools = new Map<string, { host: HTMLElement; dispose: Dispose }>()
  const activeProducts = new Map<ProductId, { product: ProductModule; cleanup: Dispose }>()
  let activatingProductId: ProductId | null = null

  const selectionListeners = new Set<(target: Target | null) => void>()
  const themeListeners = new Set<(theme: ThemeName) => void>()
  const lifecycleListeners = new Set<() => void>()
  const runListeners = new Set<(event: SimEvent) => void>()
  const diagnosticListeners = new Set<(event: DiagnosticOpenEvent) => void>()

  let guideStepRestorer: Dispose | null = null

  function restoreGuideStep(): void {
    if (guideStepRestorer === null) return
    const restore = guideStepRestorer
    guideStepRestorer = null
    restore()
  }

  function applyGuideStep(step: CourseStep | null): void {
    if (disposed && step !== null) throw new Error('工作台已释放')
    restoreGuideStep()
    if (step !== null) {
      guideStepRestorer = options.view.presentStep(step)
    }
  }

  function addDiagnostic(diagnostic: Diagnostic, time: number): void {
    if (state.diagnostics.some((entry) => entry.diagnostic.id === diagnostic.id)) return
    const entry: DiagnosticEntry = { kind: 'diagnostic', diagnostic, time }
    state.diagnostics = [...state.diagnostics, entry]
    if (diagnostic.id.startsWith('circuit:singular-matrix:') || diagnostic.id.startsWith('circuit:nonconvergence:')) {
      notify(diagnostic.message, 'error')
    }
  }

  function appendFrameSignals(frame: RunFrame): void {
    if (measurements.recordFrame(frame)) {
      state.channelIds = measurements.channelsRecorded()
      state.channelUnits = measurements.units()
    }
    state.coverage = measurements.coverage()
    state.dataVersion += 1
  }

  function startNewRun(runId: Id): void {
    state.runId = runId
    state.lastRun = false
    state.lastRunTime = 0
    state.signalTime = 0
    state.logs = []
    state.diagnostics = []
    state.signals = []
    state.channelIds = []
    state.channelUnits = {}
    state.selectedChannels = []
    state.coverage = null
    measurements.startRun(runId)
    latestFrame = null
    state.dataVersion += 1
  }

  function applyRunAck(value: RunAck): void {
    if (disposed) return
    const previousState = state.runState
    const previousTime = state.time
    const lastFrameTime = latestFrame ? latestFrame.time : previousTime

    if (value.state === 'running' && value.runId !== null && value.runId !== state.runId) {
      startNewRun(value.runId)
    } else if (value.runId !== null && state.runId === null) {
      state.runId = value.runId
    }

    state.runState = value.state
    state.tick = value.tick
    state.time = value.time
    if (
      value.runId !== null &&
      (value.state === 'running' || value.state === 'paused' || value.state === 'failed')
    ) {
      state.runId = value.runId
    }

    if (value.state === 'stopped' && previousState !== 'stopped') {
      state.lastRun = true
      state.lastRunTime = lastFrameTime
      if (sceneReady) {
        try {
          options.view.clearRun()
        } catch (error) {
          sceneReady = false
          state.viewReady = false
          state.viewError = errorMessage(error)
        }
      }
    }
  }

  function handleFrame(value: RunFrame): void {
    if (state.runState !== 'running' && state.runState !== 'paused') return
    if (state.runId === null || value.runId !== state.runId) return
    latestFrame = value
    state.tick = value.tick
    state.time = value.time
    state.signalTime = value.time
    state.signals = markRaw(value.signals)
    appendFrameSignals(value)
    for (const diagnostic of value.diagnostics) {
      addDiagnostic(diagnostic, value.time)
    }
    if (sceneReady) {
      try {
        options.view.present(value)
      } catch (error) {
        sceneReady = false
        state.viewReady = false
        state.viewError = errorMessage(error)
      }
    }
  }

  function handleRunEvent(event: SimEvent): void {
    if (disposed) return
    if (event.kind === 'frame') {
      handleFrame(event.value)
    } else if (event.kind === 'state') {
      applyRunAck(event.value)
    } else if (event.kind === 'log') {
      if (state.runId !== null) {
        const entry: ConsoleLogEntry = {
          kind: 'log',
          boardId: event.boardId,
          time: event.time,
          text: event.text,
        }
        state.logs = [...state.logs, entry]
      }
    } else if (event.kind === 'diagnostic') {
      if (state.runId !== null) {
        addDiagnostic(event.value, latestFrame ? latestFrame.time : state.time)
      }
    }
    for (const listener of [...runListeners]) listener(event)
  }

  async function control(action: RunAction): Promise<RunAck> {
    const ack = await options.run.control(action)
    applyRunAck(ack)
    return ack
  }

  async function interact(input: Interaction): Promise<RunAck> {
    const ack = await options.run.interact(input)
    applyRunAck(ack)
    return ack
  }

  function selectTarget(target: Target | null): void {
    const next = target === null ? null : normalizeTarget(target)
    if (sameTarget(state.selection, next)) {
      options.view.highlight(next)
      return
    }
    state.selection = next
    options.view.highlight(next)
    for (const listener of [...selectionListeners]) listener(next)
  }

  function setVisible(target: Target, visible: boolean): void {
    options.view.setVisible(target, visible)
    if (!visible && state.selection && isWithin(state.selection, target)) {
      selectTarget(null)
    }
  }

  function resetView(): void {
    restoreGuideStep()
    options.view.setViewPreset('reset')
  }

  function openDiagnostic(event: DiagnosticOpenEvent): void {
    if (!event.stale && event.diagnostic.target) {
      selectTarget(event.diagnostic.target)
    }
    for (const listener of [...diagnosticListeners]) listener(event)
  }

  function assertEditable(): void {
    if (options.policy.readOnly) {
      throw new Error('当前项目为只读状态，不能修改设计')
    }
    if (state.projectStatus === 'submitted') {
      throw new Error('项目已提交，不能修改设计')
    }
    if (
      state.runState !== 'idle' &&
      state.runState !== 'ready' &&
      state.runState !== 'stopped'
    ) {
      throw new Error('请先停止仿真再修改设计')
    }
  }

  function dispatchUser(command: EditCommand): ChangeSet {
    assertEditable()
    return options.engine.dispatch(command, { source: 'user' })
  }

  function dispatchBatchUser(commands: readonly EditCommand[]): ChangeSet {
    assertEditable()
    return options.engine.dispatchBatch(commands, { source: 'user' })
  }

  function undo(): void {
    assertEditable()
    options.engine.undo()
  }

  function redo(): void {
    assertEditable()
    options.engine.redo()
  }

  function setTheme(theme: ThemeName): void {
    if (state.theme === theme) return
    state.theme = theme
    if (typeof document !== 'undefined') applyTheme(theme)
    for (const listener of [...themeListeners]) listener(theme)
  }

  function handleEngineChange(change: ChangeSet): void {
    if (disposed) return
    const nextDesign = markRaw(options.engine.snapshot())
    const nextTree = markRaw(buildSceneTree(nextDesign, definitions))
    state.design = nextDesign
    state.editSeq = change.editSeq
    currentEditSeq = change.editSeq
    state.tree = nextTree
    if (state.selection && !findSceneNode(nextTree, state.selection)) {
      selectTarget(null)
    }
    if (sceneReady) {
      try {
        options.view.applyChanges(change, nextDesign)
      } catch (error) {
        sceneReady = false
        state.viewReady = false
        state.viewError = errorMessage(error)
      }
    }
  }

  async function loadView(): Promise<void> {
    if (disposed) return
    const token = ++viewLoadToken
    state.viewError = null
    try {
      while (true) {
        const design = state.design
        const editSeq = currentEditSeq
        const snapshotDefinitions: DeviceDefinition[] = [...definitions]
        await options.view.loadScene(design, snapshotDefinitions)
        if (disposed || token !== viewLoadToken) return
        if (interopStable(editSeq, design)) {
          sceneReady = true
          state.viewReady = true
          if (latestFrame && (state.runState === 'running' || state.runState === 'paused')) {
            options.view.present(latestFrame)
          }
          return
        }
      }
    } catch (error) {
      if (!disposed && token === viewLoadToken) {
        sceneReady = false
        state.viewReady = false
        state.viewError = errorMessage(error)
      }
    }
  }

  function interopStable(editSeq: number, design: ExperimentDesign): boolean {
    return editSeq === currentEditSeq && design === state.design
  }

  function mountTool(toolId: string, host: HTMLElement): void {
    if (disposed) throw new Error('工作台已释放')
    const tool = registeredTools.get(toolId)
    if (!tool) throw new Error(`未注册工具：${toolId}`)
    if (mountedTools.has(toolId)) throw new Error(`工具已挂载：${toolId}`)
    mountedTools.set(toolId, { host, dispose: tool.descriptor.mount(host) })
  }

  function unmountMountedTool(toolId: string): void {
    const mounted = mountedTools.get(toolId)
    if (!mounted) return
    mountedTools.delete(toolId)
    mounted.dispose()
  }

  function unmountTool(toolId: string, host?: HTMLElement): void {
    if (host === undefined) {
      unmountMountedTool(toolId)
      return
    }
    const mounted = mountedTools.get(toolId)
    if (!mounted || mounted.host !== host) return
    mountedTools.delete(toolId)
    mounted.dispose()
  }

  function registerTool(descriptor: ToolDescriptor): Dispose {
    if (disposed) throw new Error('工作台已释放')
    if (descriptor.id.trim().length === 0) throw new Error('工具 ID 不能为空')
    if (descriptor.title.trim().length === 0) throw new Error('工具标题不能为空')
    if (!TOOL_SLOTS.includes(descriptor.slot)) {
      throw new Error(`未知工具区域：${String(descriptor.slot)}`)
    }
    if (registeredTools.has(descriptor.id)) {
      throw new Error(`工具 ID 重复：${descriptor.id}`)
    }
    const entry: RegisteredTool = {
      id: descriptor.id,
      title: descriptor.title,
      slot: descriptor.slot,
      descriptor: markRaw(descriptor),
      productId: activatingProductId,
    }
    registeredTools.set(descriptor.id, entry)
    state.tools = [...registeredTools.values()]
    if (state.activeTools[descriptor.slot] === null) {
      state.activeTools[descriptor.slot] = descriptor.id
    }
    return disposableOnce(() => {
      if (registeredTools.get(descriptor.id) !== entry) return
      unmountMountedTool(descriptor.id)
      registeredTools.delete(descriptor.id)
      state.tools = [...registeredTools.values()]
      if (state.activeTools[descriptor.slot] === descriptor.id) {
        const next = state.tools.find((tool) => tool.slot === descriptor.slot)
        state.activeTools[descriptor.slot] = next ? next.id : null
      }
    })
  }

  function setActiveTool(slot: ToolSlot, toolId: string): void {
    const tool = registeredTools.get(toolId)
    if (!tool) throw new Error(`未注册工具：${toolId}`)
    if (tool.slot !== slot) {
      throw new Error(`工具 ${toolId} 属于 ${tool.slot} 区域，不能激活到 ${slot}`)
    }
    if (state.activeTools[slot] === toolId) return
    state.activeTools[slot] = toolId
  }

  function activate(product: ProductModule): Dispose {
    if (disposed) throw new Error('工作台已释放')
    if (activeProducts.has(product.id)) {
      throw new Error(`产品已激活：${product.id}`)
    }
    if (!options.policy.products.includes(product.id)) {
      throw new Error(`产品未授权：${product.id}`)
    }
    for (const toolId of product.tools) {
      if (!toolId.startsWith(product.id)) {
        throw new Error(`产品 ${product.id} 的工具 ID ${toolId} 必须以产品 ID 开头`)
      }
    }
    const previous = activatingProductId
    activatingProductId = product.id
    const registeredBefore = new Set(registeredTools.keys())
    let cleanup: Dispose
    try {
      const result = product.activate(ctx)
      if (typeof result !== 'function') {
        throw new Error(`产品 ${product.id} 必须返回清理函数`)
      }
      cleanup = result
    } catch (error) {
      for (const id of [...registeredTools.keys()]) {
        if (registeredBefore.has(id)) continue
        const entry = registeredTools.get(id)
        if (!entry || entry.productId !== product.id) continue
        unmountMountedTool(id)
        registeredTools.delete(id)
        if (state.activeTools[entry.slot] === id) {
          const remaining = [...registeredTools.values()].filter(
            (tool) => tool.slot === entry.slot,
          )
          state.activeTools[entry.slot] = remaining[0] ? remaining[0].id : null
        }
      }
      state.tools = [...registeredTools.values()]
      throw error
    } finally {
      activatingProductId = previous
    }
    const entry = { product, cleanup }
    activeProducts.set(product.id, entry)
    state.activeProductIds = [...activeProducts.keys()]
    return disposableOnce(() => {
      if (activeProducts.get(product.id) !== entry) return
      activeProducts.delete(product.id)
      state.activeProductIds = [...activeProducts.keys()]
      cleanup()
    })
  }

  function deactivate(productId: ProductId): void {
    const entry = activeProducts.get(productId)
    if (!entry) return
    activeProducts.delete(productId)
    state.activeProductIds = [...activeProducts.keys()]
    entry.cleanup()
  }

  function saveNote(note: string): void {
    state.note = note
  }

  function notify(message: string, tone: 'info' | 'error' = 'info'): void {
    if (disposed) return
    const toast: ToastMessage = { message, tone }
    state.toast = toast
    if (toastTimer !== null) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      toastTimer = null
      if (state.toast === toast) state.toast = null
    }, 2600)
  }

  async function updateCapture(): Promise<void> {
    if (disposed) return
    const channels = new Set([...state.selectedChannels, ...instrumentProbes])
    await options.run.setCapture([...channels])
  }

  function setSelectedChannels(ids: readonly Id[]): void {
    state.selectedChannels = [...ids]
    void updateCapture().catch(error => notify(errorMessage(error), 'error'))
  }

  function getChannelSamples(channelId: Id): readonly Sample[] {
    return measurements.window(channelId).samples
  }

  function downloadFile(filename: string, blob: Blob): void {
    if (disposed) throw new Error('工作台已释放')
    exports.download(filename, blob)
  }

  async function exportCsv(): Promise<void> {
    if (disposed) throw new Error('工作台已释放')
    const ids = [...state.channelIds]
    const csv = buildMeasurementCsv(measurements.windows(ids), ids, {
      labelContext: { design: state.design, definitions: options.definitions },
    })
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    downloadFile(`${safeFilename(state.projectTitle)}-采样数据.csv`, blob)
  }

  const definitionsPort = {
    list: (): readonly DeviceDefinition[] => definitions,
    get: (ref: AssetRef): DeviceDefinition | undefined =>
      definitionIndex.get(definitionKey(ref)),
  }

  const ctx: WorkbenchContext = {
    project: options.project,
    design: {
      read: () => state.design,
      subscribe: (listener) => options.engine.subscribe(listener),
      undo,
      redo,
      dispatch: dispatchUser,
      dispatchBatch: dispatchBatchUser,
    },
    run: {
      state: () => state.runState,
      control: (action) => control(action),
      interact: (input) => interact(input),
      subscribe: (listener) => {
        runListeners.add(listener)
        return () => {
          runListeners.delete(listener)
        }
      },
      topology: () => options.run.topology(),
    },
    view: {
      pick: (point, mode) =>
        mode === undefined ? options.view.pick(point) : options.view.pick(point, mode),
      previewAssembly: (preview) => options.view.previewAssembly(preview),
      highlight: (target) => options.view.highlight(target),
      getViewPose: () => options.view.getViewPose(),
      presentStep: (step) => options.view.presentStep(step),
      select: (target) => selectTarget(target),
    },
    tools: { register: registerTool },
    measurements: {
      read: (channelIds) => options.run.readMeasurements([...channelIds]),
      window: (channelId) => measurements.window(channelId),
      setProbes(channelIds) {
        instrumentProbes = channelIds
        return updateCapture()
      },
    },
    teaching: options.teaching,
    policy: options.policy,
    definitions: definitionsPort,
    selection: {
      get: () => state.selection,
      subscribe: (listener) => {
        selectionListeners.add(listener)
        return () => {
          selectionListeners.delete(listener)
        }
      },
    },
    lifecycle: {
      get disposed() {
        return disposed
      },
      onDispose: (listener) => {
        if (disposed) {
          listener()
          return () => undefined
        }
        lifecycleListeners.add(listener)
        return () => {
          lifecycleListeners.delete(listener)
        }
      },
    },
    theme: {
      get: () => state.theme,
      set: setTheme,
      subscribe: (listener) => {
        themeListeners.add(listener)
        return () => {
          themeListeners.delete(listener)
        }
      },
    },
    diagnostics: {
      subscribe: (listener) => {
        diagnosticListeners.add(listener)
        return () => {
          diagnosticListeners.delete(listener)
        }
      },
    },
  }

  const stopEngine = options.engine.subscribe(handleEngineChange)
  const stopRun = options.run.subscribe(handleRunEvent)
  const stopSaveStatus = options.project.saveStatus.subscribe((status) => {
    if (!disposed) state.saveStatus = status
  })
  const stopProjectStatus = options.project.status.subscribe((status) => {
    if (!disposed) state.projectStatus = status
  })

  function dispose(): void {
    if (disposed) return
    disposed = true
    const failures: unknown[] = []
    const attempt = (operation: () => void): void => {
      try {
        operation()
      } catch (error) {
        failures.push(error)
      }
    }
    attempt(restoreGuideStep)
    const lifecycle = [...lifecycleListeners].reverse()
    lifecycleListeners.clear()
    for (const listener of lifecycle) attempt(listener)
    const products = [...activeProducts.values()].reverse()
    activeProducts.clear()
    state.activeProductIds = []
    for (const entry of products) attempt(entry.cleanup)
    for (const [toolId, mounted] of [...mountedTools.entries()]) {
      mountedTools.delete(toolId)
      attempt(mounted.dispose)
    }
    registeredTools.clear()
    state.tools = []
    state.activeTools = { library: null, editor: null, inspector: null, debug: null, guide: null }
    attempt(() => options.view.previewAssembly(null))
    attempt(stopEngine)
    attempt(stopRun)
    attempt(stopSaveStatus)
    attempt(stopProjectStatus)
    selectionListeners.clear()
    themeListeners.clear()
    diagnosticListeners.clear()
    runListeners.clear()
    measurements.clear()
    if (toastTimer !== null) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
    state.toast = null
    attempt(() => exports.dispose())
    if (failures.length > 0) throw failures[0]
  }

  void loadView()

  return {
    ctx,
    state,
    activate,
    deactivate,
    setActiveTool,
    mountTool,
    unmountTool,
    select: selectTarget,
    openDiagnostic,
    control,
    undo,
    redo,
    setTheme,
    setViewCameraMode: (mode) => options.view.setCameraMode(mode),
    zoomView: (factor) => options.view.zoom(factor),
    setViewPreset: (preset) => options.view.setViewPreset(preset),
    resetView,
    setVisible,
    applyGuideStep,
    loadView,
    exportCsv,
    downloadFile,
    getChannelSamples,
    setSelectedChannels,
    saveNote,
    notify,
    dispose,
  }
}
