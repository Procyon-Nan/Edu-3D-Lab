import { computed, effectScope, reactive, shallowRef, watch } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import type {
  Diagnostic,
  ExperimentDesign,
  Id,
  Language,
  RunAck,
  RunFrame,
  RunState,
  Sample,
  SimEvent,
  Sources,
  Target,
  TextProgram,
} from '@edu/contracts'
import type { DiagnosticOpenEvent, Dispose, WorkbenchContext } from '@edu/workbench'
import { discoverBoards, type BoardInfo } from './board/discover'
import type { DiagnosticRecord, DiagnosticRequest } from './editor/diagnostics'
import { diagnosticLocation, isDiagnosticRecordStale } from './editor/diagnostics'
import { errorMessage, isEditableRunState, LANGUAGE_LABELS } from './labels'
import {
  allowedLanguages,
  languageDeniedMessage,
  singleTextSources,
  sourcesForRestore,
  type TextLanguage,
} from './languages/languages'

export interface EditorNotice {
  tone: 'info' | 'success' | 'warning' | 'error'
  text: string
}

export interface EditorBridge {
  flush(): boolean
}

export interface LabState {
  selectedBoardId: Id | null
  selection: Target | null
  activeFiles: Record<string, string>
  runState: RunState
  projectStatus: 'editable' | 'submitted'
  runId: Id | null
  tick: number
  time: number
  lastRun: boolean
  lastRunTime: number
  channelOrder: Id[]
  channelSamples: Record<Id, Sample>
  channelUnits: Record<Id, string>
  diagnostics: DiagnosticRecord[]
  diagnosticRequest: DiagnosticRequest | null
  notice: EditorNotice | null
  measurementError: string | null
}

export interface LabStore {
  readonly ctx: WorkbenchContext
  readonly design: Readonly<Ref<ExperimentDesign>>
  readonly boards: ComputedRef<BoardInfo[]>
  readonly selectedBoard: ComputedRef<BoardInfo | null>
  readonly state: LabState
  isDisposed(): boolean
  activeFileSlot(boardId: Id, language: Language): string
  selectBoard(boardId: Id, syncView: boolean): void
  setActiveFile(boardId: Id, language: Language, file: string): void
  writeTextProgram(boardId: Id, language: TextLanguage, source: TextProgram): boolean
  selectLanguage(boardId: Id, language: Language): Promise<boolean>
  restoreInitialProgram(boardId: Id, language: Language): boolean
  requestDiagnostic(record: DiagnosticRecord): void
  setNotice(tone: EditorNotice['tone'], text: string): void
  clearNotice(): void
  attachEditor(bridge: EditorBridge): Dispose
  flushEditor(): boolean
  dispose(): void
}

export function fileSlotKey(boardId: Id, language: Language): string {
  return `${boardId}\u0000${language}`
}

export function createLabStore(ctx: WorkbenchContext): LabStore {
  let disposed = false
  let requestNonce = 0
  let metadataToken = 0
  let editorBridge: EditorBridge | null = null
  let lastFrameTime = 0

  const listeners: Dispose[] = []
  const state = reactive<LabState>({
    selectedBoardId: null,
    selection: ctx.selection.get(),
    activeFiles: {},
    runState: ctx.run.state(),
    projectStatus: ctx.project.status.get(),
    runId: null,
    tick: 0,
    time: 0,
    lastRun: false,
    lastRunTime: 0,
    channelOrder: [],
    channelSamples: {},
    channelUnits: {},
    diagnostics: [],
    diagnosticRequest: null,
    notice: null,
    measurementError: null,
  })

  const design = shallowRef<ExperimentDesign>(ctx.design.read())
  const scope = effectScope(true)
  let boards!: ComputedRef<BoardInfo[]>
  let selectedBoard!: ComputedRef<BoardInfo | null>

  const reconcileBoards = (list: readonly BoardInfo[]): void => {
    if (list.length === 0) {
      state.selectedBoardId = null
      return
    }
    const selected = state.selectedBoardId
    if (selected !== null && list.some((board) => board.boardId === selected)) return
    state.selectedBoardId = list[0]?.boardId ?? null
  }

  scope.run(() => {
    boards = computed(() =>
      discoverBoards(design.value, (ref) => ctx.definitions.get(ref)),
    )
    selectedBoard = computed(
      () => boards.value.find((board) => board.boardId === state.selectedBoardId) ?? null,
    )
    watch(boards, reconcileBoards, { immediate: true, flush: 'sync' })
  })

  listeners.push(
    ctx.design.subscribe(() => {
      if (disposed) return
      design.value = ctx.design.read()
    }),
  )

  listeners.push(
    ctx.project.status.subscribe((status) => {
      if (disposed) return
      state.projectStatus = status
    }),
  )

  listeners.push(
    ctx.selection.subscribe((target) => {
      if (disposed) return
      state.selection = target
      if (!target) return
      const board = boards.value.find((candidate) => candidate.boardId === target.deviceId)
      if (board && state.selectedBoardId !== board.boardId) {
        state.selectedBoardId = board.boardId
      }
    }),
  )

  listeners.push(
    ctx.diagnostics.subscribe((event: DiagnosticOpenEvent) => {
      handleDiagnosticOpen(event)
    }),
  )

  listeners.push(
    ctx.run.subscribe((event: SimEvent) => {
      handleRunEvent(event)
    }),
  )

  function startNewRun(runId: Id): void {
    state.runId = runId
    state.lastRun = false
    state.lastRunTime = 0
    state.tick = 0
    state.time = 0
    lastFrameTime = 0
    state.channelOrder = []
    state.channelSamples = {}
    state.channelUnits = {}
    state.diagnostics = []
    state.measurementError = null
    metadataToken += 1
  }

  function applyRunAck(ack: RunAck): void {
    if (disposed) return
    const previousState = state.runState
    const previousTime = state.time
    if (ack.state === 'running' && ack.runId !== null && ack.runId !== state.runId) {
      startNewRun(ack.runId)
    } else if (ack.runId !== null && state.runId === null) {
      state.runId = ack.runId
    }
    state.runState = ack.state
    state.tick = ack.tick
    state.time = ack.time
    if (
      ack.runId !== null &&
      (ack.state === 'running' || ack.state === 'paused' || ack.state === 'failed')
    ) {
      state.runId = ack.runId
    }
    if (ack.state === 'stopped' && previousState !== 'stopped') {
      state.lastRun = true
      state.lastRunTime = lastFrameTime > 0 ? lastFrameTime : previousTime
    }
  }

  async function refreshChannelMetadata(): Promise<void> {
    if (disposed) return
    const ids = [...state.channelOrder]
    if (ids.length === 0) return
    const token = ++metadataToken
    try {
      const windows = await ctx.measurements.read(ids)
      if (disposed || token !== metadataToken) return
      const units = { ...state.channelUnits }
      const samples = { ...state.channelSamples }
      const order = [...state.channelOrder]
      const seen = new Set(order)
      for (const window of windows) {
        if (state.runId !== null && window.runId !== state.runId) continue
        units[window.channelId] = window.unit
        if (!seen.has(window.channelId)) {
          seen.add(window.channelId)
          order.push(window.channelId)
        }
        const last = window.samples[window.samples.length - 1]
        if (last) {
          const current = samples[window.channelId]
          if (!current || last.time >= current.time) {
            samples[window.channelId] = last
          }
        }
      }
      state.channelUnits = units
      state.channelSamples = samples
      state.channelOrder = order
      state.measurementError = null
    } catch (error) {
      if (!disposed && token === metadataToken) {
        state.measurementError = errorMessage(error)
      }
    }
  }

  function applyFrame(frame: RunFrame): void {
    const runState = ctx.run.state()
    if (runState !== 'running' && runState !== 'paused') return
    if (state.runId !== frame.runId) startNewRun(frame.runId)
    state.runState = runState
    lastFrameTime = frame.time
    state.tick = frame.tick
    state.time = frame.time
    const samples = { ...state.channelSamples }
    const seen = new Set(state.channelOrder)
    let order = state.channelOrder
    let newChannels = false
    for (const reading of frame.signals) {
      samples[reading.channelId] = reading.sample
      if (!seen.has(reading.channelId)) {
        seen.add(reading.channelId)
        order = [...order, reading.channelId]
        newChannels = true
      }
    }
    state.channelSamples = samples
    state.channelOrder = order
    for (const diagnostic of frame.diagnostics) {
      addDiagnostic(diagnostic, frame.time)
    }
    if (newChannels) void refreshChannelMetadata()
  }

  function addDiagnostic(diagnostic: Diagnostic, time: number): void {
    if (state.diagnostics.some((record) => record.diagnostic.id === diagnostic.id)) return
    const record: DiagnosticRecord = {
      diagnostic,
      time,
      design: design.value,
      staleAtOpen: null,
    }
    state.diagnostics = [...state.diagnostics, record]
  }

  function handleRunEvent(event: SimEvent): void {
    if (disposed) return
    if (event.kind === 'state') applyRunAck(event.value)
    else if (event.kind === 'frame') applyFrame(event.value)
    else if (event.kind === 'diagnostic') addDiagnostic(event.value, state.time)
  }

  function handleDiagnosticOpen(event: DiagnosticOpenEvent): void {
    if (disposed) return
    const existing = state.diagnostics.find(
      (record) => record.diagnostic.id === event.diagnostic.id,
    )
    if (existing) {
      existing.staleAtOpen = event.stale
    } else {
      const record: DiagnosticRecord = {
        diagnostic: event.diagnostic,
        time: state.lastRun ? state.lastRunTime : state.time,
        design: design.value,
        staleAtOpen: event.stale,
      }
      state.diagnostics = [...state.diagnostics, record]
    }
    state.diagnosticRequest = {
      nonce: ++requestNonce,
      diagnostic: event.diagnostic,
      stale: event.stale,
      location: event.location,
    }
  }

  function setNotice(tone: EditorNotice['tone'], text: string): void {
    if (disposed) return
    state.notice = { tone, text }
  }

  function clearNotice(): void {
    if (disposed) return
    state.notice = null
  }

  function dispatchWrite(boardId: Id, language: Language, sources: Sources): boolean {
    try {
      ctx.design.dispatch({ kind: 'program.write', boardId, language, sources })
      if (state.notice !== null && state.notice.tone === 'error') state.notice = null
      return true
    } catch (error) {
      state.notice = { tone: 'error', text: errorMessage(error) }
      return false
    }
  }

  function writeTextProgram(
    boardId: Id,
    language: TextLanguage,
    source: TextProgram,
  ): boolean {
    if (disposed) return false
    return dispatchWrite(boardId, language, singleTextSources(language, source))
  }

  async function stopForEdit(): Promise<boolean> {
    try {
      const ack = await ctx.run.control('stop')
      applyRunAck(ack)
      return true
    } catch (error) {
      setNotice('error', errorMessage(error))
      return false
    }
  }

  async function selectLanguage(boardId: Id, language: Language): Promise<boolean> {
    if (disposed) return false
    if (state.projectStatus === 'submitted') {
      setNotice('error', '项目已提交，不能修改设计')
      return false
    }
    if (ctx.policy.readOnly) {
      setNotice('error', '当前项目为只读状态，不能修改设计')
      return false
    }
    if (!allowedLanguages(ctx.policy).includes(language)) {
      setNotice('error', languageDeniedMessage(ctx.policy, language))
      return false
    }
    if (!flushEditor()) return false
    const current = ctx.design.read().programs.find((program) => program.boardId === boardId)
    if (current?.activeLanguage === language) {
      clearNotice()
      return true
    }
    const runState = ctx.run.state()
    if (runState === 'preparing') {
      setNotice('warning', '仿真正在准备，请稍候再切换编程方式。')
      return false
    }
    if (runState === 'running' || runState === 'paused' || runState === 'failed') {
      if (!(await stopForEdit())) return false
    }
    try {
      ctx.design.dispatch({ kind: 'program.select', boardId, language })
    } catch (error) {
      setNotice('error', errorMessage(error))
      return false
    }
    setNotice('info', `已切换编程方式为 ${LANGUAGE_LABELS[language]}。`)
    return true
  }

  function restoreInitialProgram(boardId: Id, language: Language): boolean {
    if (disposed) return false
    if (state.projectStatus === 'submitted') {
      setNotice('error', '项目已提交，不能恢复起始程序。')
      return false
    }
    if (ctx.policy.readOnly) {
      setNotice('error', '当前项目只读，不能恢复起始程序。')
      return false
    }
    if (!isEditableRunState(ctx.run.state())) {
      setNotice('error', '请先停止仿真再恢复起始程序。')
      return false
    }
    if (!allowedLanguages(ctx.policy).includes(language)) {
      setNotice('error', languageDeniedMessage(ctx.policy, language))
      return false
    }
    if (!flushEditor()) return false
    let restored: { sources: Sources; entry: string | null }
    try {
      restored = sourcesForRestore(ctx.teaching.initialSource(boardId, language), language)
    } catch (error) {
      setNotice('error', errorMessage(error))
      return false
    }
    if (!dispatchWrite(boardId, language, restored.sources)) return false
    if (restored.entry !== null) {
      state.activeFiles[fileSlotKey(boardId, language)] = restored.entry
    }
    setNotice('success', `已恢复 ${LANGUAGE_LABELS[language]} 起始程序。`)
    return true
  }

  function selectBoard(boardId: Id, syncView: boolean): void {
    if (disposed) return
    const board = boards.value.find((candidate) => candidate.boardId === boardId)
    if (!board) return
    if (!flushEditor()) return
    state.selectedBoardId = boardId
    if (syncView) {
      ctx.view.select({ deviceId: board.deviceId, partPath: [...board.partPath] })
    }
  }

  function setActiveFile(boardId: Id, language: Language, file: string): void {
    if (disposed) return
    state.activeFiles[fileSlotKey(boardId, language)] = file
  }

  function requestDiagnostic(record: DiagnosticRecord): void {
    if (disposed) return
    const stale = isDiagnosticRecordStale(record, design.value)
    const location = diagnosticLocation(record.diagnostic)
    if (!stale && record.diagnostic.target) {
      ctx.view.select(record.diagnostic.target)
    }
    state.diagnosticRequest = {
      nonce: ++requestNonce,
      diagnostic: record.diagnostic,
      stale,
      location,
    }
  }

  function attachEditor(bridge: EditorBridge): Dispose {
    editorBridge = bridge
    return () => {
      if (editorBridge === bridge) editorBridge = null
    }
  }

  function flushEditor(): boolean {
    if (disposed) return true
    return editorBridge === null ? true : editorBridge.flush()
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    metadataToken += 1
    editorBridge = null
    for (const stop of listeners) stop()
    listeners.length = 0
    scope.stop()
  }

  return {
    ctx,
    design,
    boards,
    selectedBoard,
    state,
    isDisposed: () => disposed,
    activeFileSlot: fileSlotKey,
    selectBoard,
    setActiveFile,
    writeTextProgram,
    selectLanguage,
    restoreInitialProgram,
    requestDiagnostic,
    setNotice,
    clearNotice,
    attachEditor,
    flushEditor,
    dispose,
  }
}
