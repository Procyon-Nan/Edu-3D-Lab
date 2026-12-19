import { markRaw, reactive, shallowRef } from 'vue'
import type {
  EditCommand,
  ExperimentDesign,
  Id,
  RunAck,
  RunAction,
  RunState,
  SimEvent,
  Target,
} from '@edu/contracts'
import type { ThemeName } from '@edu/ui'
import type { AssemblyPreview, Dispose, WorkbenchContext } from '@edu/workbench'
import {
  INDUSTRIAL_PROCESS_KEY,
  cloneProcessConfig,
  deriveProcessConfig,
  parseStoredProcessConfig,
  validateProcessConfig,
  type IndustrialProcessConfig,
  type ProcessValidation,
} from '../process/config'
import { buildProcessCommands } from '../process/commands'
import { resolveProcessPlan, type ResolvedProcessPlan } from '../process/plan'
import {
  IndustrialMonitorTracker,
  emptyMonitorSnapshot,
  type MonitorSnapshot,
} from '../monitor/engine'
import { createDefinitionCatalog, type DefinitionCatalog } from './devices'

export interface MonitorViewSnapshot extends MonitorSnapshot {
  channelUnits: Record<Id, string>
  unitError: string | null
}

export interface IndustrialController {
  readonly ctx: WorkbenchContext
  readonly catalog: DefinitionCatalog
  readonly design: ExperimentDesign
  readonly draftConfig: IndustrialProcessConfig
  readonly validation: ProcessValidation
  readonly plan: ResolvedProcessPlan
  readonly storedConfigError: string | null
  readonly draftDirty: boolean
  readonly persisted: boolean
  readonly canEditDesign: boolean
  readonly editBlockReason: string | null
  readonly runState: RunState
  readonly runBusy: boolean
  readonly theme: ThemeName
  readonly selection: Target | null
  readonly monitor: MonitorViewSnapshot
  readonly lastError: string | null
  readonly notice: string | null
  setDraftConfig(next: IndustrialProcessConfig): void
  applyDraft(): boolean
  resetDraft(): void
  dispatchCommands(commands: readonly EditCommand[]): boolean
  previewAssembly(preview: AssemblyPreview | null): void
  selectTarget(target: Target | null): void
  control(action: RunAction): Promise<void>
  reportError(message: string): void
  clearMessages(): void
  dispose(): void
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isEditableRunState(state: RunState): boolean {
  return state === 'idle' || state === 'ready' || state === 'stopped'
}

export function createIndustrialController(ctx: WorkbenchContext): IndustrialController {
  let disposed = false
  const catalog = createDefinitionCatalog(ctx.definitions.list())
  const designRef = shallowRef<ExperimentDesign>(markRaw(ctx.design.read()))
  const draftConfigRef = shallowRef<IndustrialProcessConfig>(
    deriveProcessConfig(designRef.value, catalog),
  )
  const validationRef = shallowRef<ProcessValidation>({
    issues: [],
    errors: [],
    warnings: [],
    complete: false,
  })
  const planRef = shallowRef<ResolvedProcessPlan>(
    resolveProcessPlan(draftConfigRef.value, designRef.value, catalog),
  )
  const storedConfigErrorRef = shallowRef<string | null>(null)
  const draftDirtyRef = shallowRef(false)
  const persistedRef = shallowRef(false)
  const lastErrorRef = shallowRef<string | null>(null)
  const noticeRef = shallowRef<string | null>(null)
  const projectStatusRef = shallowRef<'editable' | 'submitted'>(ctx.project.status.get())
  const runStateRef = shallowRef<RunState>(ctx.run.state())
  const runBusyRef = shallowRef(false)
  const themeRef = shallowRef<ThemeName>(ctx.theme.get())
  const selectionRef = shallowRef<Target | null>(ctx.selection.get())

  const tracker = new IndustrialMonitorTracker()
  const monitor = reactive<MonitorViewSnapshot>({
    ...emptyMonitorSnapshot(),
    channelUnits: {},
    unitError: null,
  })
  const pendingUnits = new Set<Id>()
  const unitCache: Record<Id, string> = {}

  let lastPersistedJson: string | null = null
  let firstSync = true

  function publishSnapshot(snapshot: MonitorSnapshot): void {
    monitor.runId = snapshot.runId
    monitor.runState = snapshot.runState
    monitor.active = snapshot.active
    monitor.tick = snapshot.tick
    monitor.time = snapshot.time
    monitor.lastFrameTime = snapshot.lastFrameTime
    monitor.counts = snapshot.counts
    monitor.materials = snapshot.materials
    monitor.events = snapshot.events
    monitor.signals = snapshot.signals
    monitor.lastDiagnostic = snapshot.lastDiagnostic
    monitor.notice = snapshot.notice
  }

  function refreshDerived(): void {
    const design = designRef.value
    const config = draftConfigRef.value
    validationRef.value = validateProcessConfig(config, design, catalog)
    const plan = resolveProcessPlan(config, design, catalog)
    planRef.value = plan
    if (isEditableRunState(runStateRef.value)) {
      tracker.configure(plan, design)
      publishSnapshot(tracker.snapshot())
    }
  }

  function syncFromDesign(): void {
    if (disposed) return
    const next = ctx.design.read()
    if (!firstSync && next === designRef.value) return
    designRef.value = markRaw(next)
    const rawValue = next.initial.environment[INDUSTRIAL_PROCESS_KEY]
    const rawJson = typeof rawValue === 'string' ? rawValue : null
    const stored = parseStoredProcessConfig(next.initial.environment)
    storedConfigErrorRef.value = stored.error
    persistedRef.value = stored.config !== null
    if (stored.config !== null) {
      const externalChange = firstSync || rawJson !== lastPersistedJson
      if (externalChange) {
        draftConfigRef.value = cloneProcessConfig(stored.config)
        draftDirtyRef.value = false
      }
      lastPersistedJson = rawJson
    } else {
      if (firstSync || !draftDirtyRef.value) {
        draftConfigRef.value = deriveProcessConfig(next, catalog)
        draftDirtyRef.value = false
      }
      lastPersistedJson = null
    }
    firstSync = false
    refreshDerived()
  }

  function fetchChannelUnits(channelIds: readonly Id[]): void {
    if (disposed) return
    const missing: Id[] = []
    for (const id of channelIds) {
      if (unitCache[id] !== undefined) continue
      if (pendingUnits.has(id)) continue
      if (!missing.includes(id)) missing.push(id)
    }
    if (missing.length === 0) return
    for (const id of missing) pendingUnits.add(id)
    ctx.measurements
      .read(missing)
      .then((windows) => {
        if (disposed) return
        const nextUnits: Record<Id, string> = { ...monitor.channelUnits }
        for (const window of windows) {
          unitCache[window.channelId] = window.unit
          nextUnits[window.channelId] = window.unit
        }
        monitor.channelUnits = nextUnits
        monitor.unitError = null
      })
      .catch((error: unknown) => {
        if (disposed) return
        monitor.unitError = errorMessage(error)
      })
      .finally(() => {
        for (const id of missing) pendingUnits.delete(id)
      })
  }

  function clearPreview(): void {
    try {
      ctx.view.previewAssembly(null)
    } catch (error) {
      lastErrorRef.value = errorMessage(error)
    }
  }

  function applyAck(ack: RunAck): void {
    const previousState = runStateRef.value
    runStateRef.value = ack.state
    const snapshot = tracker.handleRunAck(ack)
    publishSnapshot(snapshot)
    if (!isEditableRunState(ack.state) && isEditableRunState(previousState)) {
      clearPreview()
    }
  }

  function handleSimEvent(event: SimEvent): void {
    if (disposed) return
    if (event.kind === 'state') {
      applyAck(event.value)
      return
    }
    if (event.kind === 'frame') {
      const snapshot = tracker.handleFrame(event.value)
      runStateRef.value = snapshot.runState
      publishSnapshot(snapshot)
      const ids = event.value.signals.map((reading) => reading.channelId)
      fetchChannelUnits(ids)
      return
    }
    if (event.kind === 'diagnostic') {
      publishSnapshot(tracker.handleDiagnostic(event.value))
    }
  }

  function writeConfig(config: IndustrialProcessConfig): boolean {
    if (disposed) return false
    if (!controller.canEditDesign) {
      lastErrorRef.value = controller.editBlockReason
      return false
    }
    const validation = validateProcessConfig(config, designRef.value, catalog)
    validationRef.value = validation
    if (validation.errors.length > 0) {
      lastErrorRef.value = `工艺配置存在 ${validation.errors.length} 项校验错误，尚未写入项目`
      return false
    }
    let commands: EditCommand[]
    try {
      commands = buildProcessCommands(designRef.value, config, catalog)
      ctx.design.dispatchBatch(commands)
    } catch (error) {
      lastErrorRef.value = errorMessage(error)
      return false
    }
    draftDirtyRef.value = false
    lastErrorRef.value = null
    noticeRef.value = '工艺配置已写入项目初始条件'
    return true
  }

  function unsubscribeAll(disposers: Dispose[]): void {
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose()
      } catch {
        // 释放流程继续清理其余订阅
      }
    }
  }

  const disposers: Dispose[] = []
  let controllerRef: IndustrialController | null = null
  disposers.push(
    ctx.design.subscribe(() => {
      syncFromDesign()
    }),
  )
  disposers.push(
    ctx.project.status.subscribe((status) => {
      if (disposed) return
      projectStatusRef.value = status
      if (status === 'submitted') clearPreview()
    }),
  )
  disposers.push(ctx.run.subscribe(handleSimEvent))
  disposers.push(
    ctx.theme.subscribe((theme) => {
      themeRef.value = theme
    }),
  )
  disposers.push(
    ctx.selection.subscribe((selection) => {
      selectionRef.value = selection
    }),
  )
  disposers.push(
    ctx.lifecycle.onDispose(() => {
      if (controllerRef !== null) controllerRef.dispose()
      else disposed = true
    }),
  )

  const controller: IndustrialController = {
    ctx,
    catalog,
    get design() {
      return designRef.value
    },
    get draftConfig() {
      return draftConfigRef.value
    },
    get validation() {
      return validationRef.value
    },
    get plan() {
      return planRef.value
    },
    get storedConfigError() {
      return storedConfigErrorRef.value
    },
    get draftDirty() {
      return draftDirtyRef.value
    },
    get persisted() {
      return persistedRef.value
    },
    get canEditDesign() {
      return !disposed && acquireCanEdit()
    },
    get editBlockReason() {
      return acquireEditBlockReason()
    },
    get runState() {
      return runStateRef.value
    },
    get runBusy() {
      return runBusyRef.value
    },
    get theme() {
      return themeRef.value
    },
    get selection() {
      return selectionRef.value
    },
    get monitor() {
      return monitor
    },
    get lastError() {
      return lastErrorRef.value
    },
    get notice() {
      return noticeRef.value
    },
    setDraftConfig(next) {
      if (disposed) return
      const cloned = cloneProcessConfig(next)
      draftConfigRef.value = cloned
      validationRef.value = validateProcessConfig(cloned, designRef.value, catalog)
      planRef.value = resolveProcessPlan(cloned, designRef.value, catalog)
      if (!controller.canEditDesign) {
        draftDirtyRef.value = true
        lastErrorRef.value = controller.editBlockReason
        return
      }
      if (validationRef.value.errors.length > 0) {
        draftDirtyRef.value = true
        return
      }
      const ok = writeConfig(cloned)
      if (!ok) draftDirtyRef.value = true
      else draftDirtyRef.value = false
    },
    applyDraft() {
      if (disposed) return false
      const ok = writeConfig(draftConfigRef.value)
      if (ok) draftDirtyRef.value = false
      else if (validationRef.value.errors.length > 0) draftDirtyRef.value = true
      return ok
    },
    resetDraft() {
      if (disposed) return
      const design = designRef.value
      const stored = parseStoredProcessConfig(design.initial.environment)
      storedConfigErrorRef.value = stored.error
      draftConfigRef.value =
        stored.config !== null
          ? cloneProcessConfig(stored.config)
          : deriveProcessConfig(design, catalog)
      draftDirtyRef.value = false
      lastErrorRef.value = null
      noticeRef.value = null
      refreshDerived()
    },
    dispatchCommands(commands) {
      if (disposed) return false
      if (!controller.canEditDesign) {
        lastErrorRef.value = controller.editBlockReason
        return false
      }
      try {
        ctx.design.dispatchBatch(commands)
      } catch (error) {
        lastErrorRef.value = errorMessage(error)
        return false
      }
      lastErrorRef.value = null
      return true
    },
    previewAssembly(preview) {
      if (disposed) return
      try {
        ctx.view.previewAssembly(preview)
      } catch (error) {
        lastErrorRef.value = errorMessage(error)
      }
    },
    selectTarget(target) {
      if (disposed) return
      ctx.view.select(target)
    },
    async control(action) {
      if (disposed || runBusyRef.value) return
      runBusyRef.value = true
      lastErrorRef.value = null
      try {
        const ack = await ctx.run.control(action)
        if (disposed) return
        applyAck(ack)
      } catch (error) {
        if (!disposed) lastErrorRef.value = errorMessage(error)
      } finally {
        if (!disposed) runBusyRef.value = false
      }
    },
    reportError(message) {
      lastErrorRef.value = message
    },
    clearMessages() {
      lastErrorRef.value = null
      noticeRef.value = null
    },
    dispose() {
      if (disposed) return
      disposed = true
      try {
        ctx.view.previewAssembly(null)
      } catch {
        // 工作台已释放时无需重复清理预览
      }
      unsubscribeAll(disposers)
    },
  }

  function acquireEditBlockReason(): string | null {
    if (ctx.policy.readOnly || projectStatusRef.value === 'submitted') {
      return '当前项目为只读状态，不能修改装配与工艺'
    }
    if (ctx.policy.assignment?.lockHardware === true) {
      return '作业已锁定硬件与初始条件，不能修改装配与工艺'
    }
    if (!isEditableRunState(runStateRef.value)) {
      return '请先停止仿真再修改装配与工艺配置'
    }
    return null
  }

  function acquireCanEdit(): boolean {
    return acquireEditBlockReason() === null
  }

  tracker.syncRunState(runStateRef.value)
  syncFromDesign()
  if (!isEditableRunState(runStateRef.value)) {
    tracker.configure(planRef.value, designRef.value)
    publishSnapshot(tracker.snapshot())
  }
  controllerRef = controller

  return controller
}
