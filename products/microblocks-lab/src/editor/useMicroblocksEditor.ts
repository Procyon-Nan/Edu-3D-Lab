import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'
import type {
  BoardProgram,
  ChangeSet,
  EditCommand,
  ExperimentDesign,
  Language,
  RunState,
  Target,
} from '@edu/contracts'
import type { BoardieCompileIssue, BoardieUnit } from '@edu/runtimes'
import type { ThemeName, UiSelectOption } from '@edu/ui'
import type {
  DiagnosticOpenEvent,
  Dispose,
  WorkbenchContext,
} from '@edu/workbench'
import { compileBlocksUbp } from '../diagnostics/compile'
import { resolveBoardieSite } from '../diagnostics/locate'
import { decodeUbpText, downloadUbp, encodeBase64Utf8 } from '../format/ubp'
import { EditorBridge } from './bridge'
import type { EditorCommand, ProjectTextError } from './asset'

const LANGUAGE_LABELS: Record<Language, string> = {
  blocks: 'MicroBlocks',
  micropython: 'MicroPython',
  arduino: 'Arduino C++',
}

const EDITABLE_RUN_STATES: readonly RunState[] = ['idle', 'ready', 'stopped']

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function formatValidationErrors(errors: readonly ProjectTextError[]): string {
  return errors
    .map((item) => (item.line === undefined ? item.message : `第 ${item.line} 行：${item.message}`))
    .join('；')
}

function formatCompileIssues(issues: readonly BoardieCompileIssue[]): string {
  return issues
    .map((issue) => (issue.line === undefined ? issue.message : `第 ${issue.line} 行：${issue.message}`))
    .join('；')
}

function isEditableRunState(state: RunState): boolean {
  return EDITABLE_RUN_STATES.includes(state)
}

function chooseBoardId(design: ExperimentDesign, selectedDeviceId: string | null): string | null {
  const deviceIds = new Set(design.devices.map((device) => device.id))
  if (selectedDeviceId !== null) {
    const selectedProgram = design.programs.find((program) => program.boardId === selectedDeviceId)
    if (selectedProgram && deviceIds.has(selectedProgram.boardId)) return selectedProgram.boardId
  }
  const firstProgram = design.programs[0]
  if (firstProgram && deviceIds.has(firstProgram.boardId)) return firstProgram.boardId
  return design.devices[0]?.id ?? null
}

function collectBoardIds(
  design: ExperimentDesign,
  selectedDeviceId: string | null,
  activeBoardId: string | null,
): string[] {
  const ids: string[] = []
  const deviceIds = new Set(design.devices.map((device) => device.id))
  const push = (id: string | null): void => {
    if (id === null || !deviceIds.has(id) || ids.includes(id)) return
    ids.push(id)
  }
  for (const program of design.programs) push(program.boardId)
  push(selectedDeviceId)
  if (ids.length === 0) push(design.devices[0]?.id ?? null)
  push(activeBoardId)
  return ids
}

function describeBoard(design: ExperimentDesign, boardId: string): string {
  const device = design.devices.find((item) => item.id === boardId)
  if (!device) return boardId
  return `${boardId} · ${device.definition.assetId}`
}

export interface MicroblocksEditorOptions {
  readonly ctx: WorkbenchContext
  readonly frameEl: Ref<HTMLIFrameElement | null>
}

export function useMicroblocksEditor(options: MicroblocksEditorOptions) {
  const ctx = options.ctx

  const design = shallowRef<ExperimentDesign>(ctx.design.read())
  const selectedDeviceId = ref<string | null>(ctx.selection.get()?.deviceId ?? null)
  const theme = ref<ThemeName>(ctx.theme.get())
  const activeBoardId = ref<string | null>(chooseBoardId(design.value, selectedDeviceId.value))
  const runState = ref<RunState>(ctx.run.state())
  const projectStatus = ref(ctx.project.status.get())

  const bridgeReady = ref(false)
  const frameLoading = ref(true)
  const frameFatal = ref<string | null>(null)
  const emptyText = ref('')
  const loadingProgram = ref(false)
  const writeError = ref<string | null>(null)
  const loadError = ref<string | null>(null)
  const notice = ref<{ tone: 'info' | 'error'; message: string } | null>(null)
  const locatingNotice = ref<string | null>(null)
  const compileIssues = ref<readonly BoardieCompileIssue[]>([])
  const compileStatus = ref<'idle' | 'compiling' | 'ok' | 'empty' | 'error'>('idle')
  const latestUnit = ref<BoardieUnit | null>(null)
  const exportBusy = ref(false)
  const importBusy = ref(false)
  const expanded = ref(false)
  const frameGeneration = ref(0)
  const fileInputEl = ref<HTMLInputElement | null>(null)

  const activeDevice = computed(() => {
    const id = activeBoardId.value
    if (id === null) return null
    return design.value.devices.find((device) => device.id === id) ?? null
  })

  const activeProgram = computed<BoardProgram | null>(() => {
    const id = activeBoardId.value
    if (id === null) return null
    return design.value.programs.find((program) => program.boardId === id) ?? null
  })

  const storedBlocksB64 = computed<string | null>(() => {
    return activeProgram.value?.sources.blocks?.ubp ?? null
  })

  const boardOptions = computed<UiSelectOption<string>[]>(() => {
    return collectBoardIds(design.value, selectedDeviceId.value, activeBoardId.value).map((id) => ({
      value: id,
      label: describeBoard(design.value, id),
    }))
  })

  const initialSourceCache = new Map<string, string | null>()
  function initialBlocksB64(boardId: string): string | null {
    if (initialSourceCache.has(boardId)) return initialSourceCache.get(boardId) ?? null
    const source = ctx.teaching.initialSource(boardId, 'blocks')
    const value = source.blocks?.ubp ?? null
    initialSourceCache.set(boardId, value)
    return value
  }

  const restoreTargetB64 = computed<string | null>(() => {
    const id = activeBoardId.value
    if (id === null) return null
    const initial = initialBlocksB64(id)
    if (initial !== null) return initial
    if (!bridgeReady.value || emptyText.value.length === 0) return null
    return encodeBase64Utf8(emptyText.value)
  })

  const policyLockReason = computed<string | null>(() => {
    if (projectStatus.value === 'submitted') return '项目已提交，不能修改程序'
    if (ctx.policy.readOnly) return '当前项目为只读状态，不能修改程序'
    const assigned = ctx.policy.assignment?.language
    if (assigned !== undefined && assigned !== 'free' && assigned !== 'blocks') {
      return `当前作业限定使用 ${LANGUAGE_LABELS[assigned]}，不能编辑 MicroBlocks 程序`
    }
    return null
  })

  const languageLockReason = computed<string | null>(() => {
    const program = activeProgram.value
    if (!program || program.activeLanguage === 'blocks') return null
    return `当前编程方式为 ${LANGUAGE_LABELS[program.activeLanguage]}，切换为 MicroBlocks 后可编辑`
  })

  const runLockReason = computed<string | null>(() => {
    if (isEditableRunState(runState.value)) return null
    return '仿真运行中，停止仿真后可编辑程序'
  })

  const readOnlyReason = computed<string | null>(() => {
    return (
      policyLockReason.value ??
      languageLockReason.value ??
      runLockReason.value
    )
  })

  const readOnlyLabel = computed(() => (policyLockReason.value !== null ? '只读' : '已锁定'))
  const isReadOnly = computed(() => readOnlyReason.value !== null)

  const canRestore = computed(() => {
    if (!bridgeReady.value || isReadOnly.value || loadingProgram.value) return false
    if (activeBoardId.value === null || restoreTargetB64.value === null) return false
    return restoreTargetB64.value !== storedBlocksB64.value
  })

  const hasBoard = computed(() => activeBoardId.value !== null)
  const busy = computed(() => loadingProgram.value || frameLoading.value || importBusy.value)

  const errorMessage = computed(() => loadError.value ?? writeError.value)
  const statusNotice = computed(() => locatingNotice.value ?? notice.value?.message ?? null)

  let bridge: EditorBridge | null = null
  let readyTimer = 0
  let noticeTimer = 0
  let disposed = false

  let themeUnsub: Dispose | null = null
  let selectionUnsub: Dispose | null = null
  let designUnsub: Dispose | null = null
  let projectStatusUnsub: Dispose | null = null
  let lifecycleUnsub: Dispose | null = null
  let runUnsub: Dispose | null = null
  let diagUnsub: Dispose | null = null

  let syncedBoardId: string | null = null
  let lastAppliedStoredB64: string | null | undefined = undefined
  let failedSyncKey: string | null = null
  let syncToken = 0
  let compileSeq = 0
  let locateSeq = 0
  let switchSeq = 0

  function showNotice(message: string, tone: 'info' | 'error' = 'info'): void {
    notice.value = { tone, message }
    if (noticeTimer) window.clearTimeout(noticeTimer)
    noticeTimer = window.setTimeout(() => {
      notice.value = null
      noticeTimer = 0
    }, tone === 'error' ? 6000 : 3500)
  }

  function applyBoardSelection(nextId: string | null): void {
    activeBoardId.value = nextId
    syncedBoardId = null
    lastAppliedStoredB64 = undefined
    failedSyncKey = null
    syncToken += 1
    compileSeq += 1
    latestUnit.value = null
    compileIssues.value = []
    compileStatus.value = 'idle'
    loadError.value = null
    locatingNotice.value = null
    importBusy.value = false
    exportBusy.value = false
    bindHostSubscriptions(nextId)
    void syncActiveProgram(true)
  }

  function handleDispatchFailure(error: unknown): void {
    writeError.value = errorText(error)
    runState.value = ctx.run.state()
    projectStatus.value = ctx.project.status.get()
  }

  function compileCurrentProgram(boardId: string, ubpBase64: string): void {
    const seq = ++compileSeq
    compileIssues.value = []
    compileStatus.value = 'compiling'
    void compileBlocksUbp(boardId, ubpBase64).then((result) => {
      if (disposed || seq !== compileSeq || activeBoardId.value !== boardId) return
      const current =
        ctx.design.read().programs.find((program) => program.boardId === boardId)?.sources.blocks?.ubp ??
        null
      if (current !== ubpBase64) return
      if (result.ok) {
        latestUnit.value = result.unit
        compileIssues.value = []
        compileStatus.value = 'ok'
      } else if (result.empty) {
        latestUnit.value = null
        compileIssues.value = []
        compileStatus.value = 'empty'
      } else {
        latestUnit.value = null
        compileIssues.value = result.issues
        compileStatus.value = 'error'
      }
    })
  }

  function commitEditorCode(boardId: string, code: string): boolean {
    const b64 = encodeBase64Utf8(code)
    const currentDesign = ctx.design.read()
    const program = currentDesign.programs.find((item) => item.boardId === boardId)
    const currentB64 = program?.sources.blocks?.ubp ?? null
    if (currentB64 === b64) {
      if (boardId === syncedBoardId) lastAppliedStoredB64 = b64
      return true
    }
    const isActiveSynced = boardId === activeBoardId.value && syncedBoardId === boardId
    const previousApplied = lastAppliedStoredB64
    if (isActiveSynced) lastAppliedStoredB64 = b64
    const command: EditCommand = {
      kind: 'program.write',
      boardId,
      language: 'blocks',
      sources: { blocks: { ubp: b64 } },
    }
    try {
      ctx.design.dispatch(command)
    } catch (error) {
      if (isActiveSynced) lastAppliedStoredB64 = previousApplied
      handleDispatchFailure(error)
      if (boardId === activeBoardId.value) restoreEditorFromDesign(boardId)
      return false
    }
    if (isActiveSynced) {
      writeError.value = null
      loadError.value = null
      compileCurrentProgram(boardId, b64)
    }
    return true
  }

  function restoreEditorFromDesign(boardId: string): void {
    if (boardId !== activeBoardId.value) return
    syncedBoardId = null
    lastAppliedStoredB64 = undefined
    failedSyncKey = null
    syncToken += 1
    void syncActiveProgram(true)
  }

  async function syncActiveProgram(force: boolean): Promise<void> {
    const activeBridge = bridge
    const boardId = activeBoardId.value
    if (!activeBridge || !bridgeReady.value || disposed || boardId === null) return
    const storedB64 = storedBlocksB64.value
    if (!force && syncedBoardId === boardId && lastAppliedStoredB64 === storedB64) return
    const syncKey = `${boardId}|${storedB64 ?? ''}`
    if (!force && failedSyncKey === syncKey) return
    failedSyncKey = null

    const token = ++syncToken
    loadingProgram.value = true
    loadError.value = null
    try {
      let text: string
      if (storedB64 !== null) {
        text = await decodeUbpText(storedB64)
      } else {
        const initial = initialBlocksB64(boardId)
        if (initial !== null) text = await decodeUbpText(initial)
        else text = emptyText.value
      }
      if (token !== syncToken || disposed || activeBoardId.value !== boardId || bridge !== activeBridge) {
        return
      }
      await activeBridge.load(text)
      if (token !== syncToken || disposed || activeBoardId.value !== boardId || bridge !== activeBridge) {
        return
      }
      syncedBoardId = boardId
      lastAppliedStoredB64 = storedB64
      if (storedB64 === null) {
        compileSeq += 1
        latestUnit.value = null
        compileIssues.value = []
        compileStatus.value = 'idle'
      } else {
        compileCurrentProgram(boardId, storedB64)
      }
    } catch (error) {
      if (token !== syncToken || disposed) return
      failedSyncKey = syncKey
      loadError.value = `积木工程加载失败：${errorText(error)}`
    } finally {
      if (token === syncToken) loadingProgram.value = false
    }
  }

  function retrySync(): void {
    failedSyncKey = null
    void syncActiveProgram(true)
  }

  async function switchBoard(nextId: string | null): Promise<void> {
    if (nextId === activeBoardId.value) return
    const seq = ++switchSeq
    const previousBoardId = activeBoardId.value
    if (
      bridge &&
      bridgeReady.value &&
      previousBoardId !== null &&
      syncedBoardId === previousBoardId &&
      !loadingProgram.value &&
      !isReadOnly.value
    ) {
      try {
        const code = await bridge.flush()
        if (seq !== switchSeq || disposed) return
        commitEditorCode(previousBoardId, code)
      } catch (error) {
        if (seq !== switchSeq || disposed) return
        writeError.value = errorText(error)
      }
    }
    if (seq !== switchSeq || disposed) return
    writeError.value = null
    applyBoardSelection(nextId)
  }

  function selectBoard(boardId: string): void {
    if (boardId === activeBoardId.value) return
    if (!design.value.devices.some((device) => device.id === boardId)) return
    void switchBoard(boardId)
  }

  function handleDesignChange(_change: ChangeSet): void {
    refreshFromDesign()
  }

  function refreshFromDesign(): void {
    if (disposed || ctx.lifecycle.disposed) return
    const next = ctx.design.read()
    if (next !== design.value) {
      design.value = next
      const currentId = activeBoardId.value
      if (currentId === null || !next.devices.some((device) => device.id === currentId)) {
        const fallback = chooseBoardId(next, selectedDeviceId.value)
        if (fallback !== currentId) {
          applyBoardSelection(fallback)
          return
        }
      }
    }
    void syncActiveProgram(false)
  }

  function handleSelection(target: Target | null): void {
    const id = target?.deviceId ?? null
    selectedDeviceId.value = id
    if (id === null) return
    const currentDesign = design.value
    if (currentDesign.programs.some((program) => program.boardId === id)) {
      if (activeBoardId.value !== id) void switchBoard(id)
    }
  }

  function handleEditorChange(code: string): void {
    if (disposed || !bridgeReady.value) return
    if (loadingProgram.value || syncedBoardId === null || syncedBoardId !== activeBoardId.value) return
    if (isReadOnly.value) {
      restoreEditorFromDesign(activeBoardId.value)
      return
    }
    commitEditorCode(activeBoardId.value, code)
  }

  function handleHistory(action: 'undo' | 'redo'): void {
    if (isReadOnly.value) return
    try {
      if (action === 'undo') ctx.design.undo()
      else ctx.design.redo()
      writeError.value = null
      loadError.value = null
    } catch (error) {
      handleDispatchFailure(error)
    }
  }

  function requestImport(): void {
    if (isReadOnly.value) {
      writeError.value = readOnlyReason.value ?? '当前不能导入程序'
      return
    }
    if (!bridgeReady.value || activeBoardId.value === null || importBusy.value) return
    fileInputEl.value?.click()
  }

  function handleCommand(command: EditorCommand): void {
    switch (command) {
      case 'import':
        requestImport()
        return
      case 'export':
        void exportProgram()
        return
      case 'new':
        void newBlankProgram()
        return
      case 'restore':
        restoreInitialProgram()
        return
    }
  }

  function handleNotice(tone: 'info' | 'error', message: string): void {
    if (!message) return
    if (tone === 'error') writeError.value = message
    else showNotice(message, 'info')
  }

  function handleScriptError(message: string): void {
    writeError.value = message
  }

  function handleFatal(message: string): void {
    if (readyTimer) {
      window.clearTimeout(readyTimer)
      readyTimer = 0
    }
    frameLoading.value = false
    frameFatal.value = `积木编辑器启动失败：${message}`
    bridgeReady.value = false
  }

  function handleReady(info: { emptyText: string; ideVersion: string }): void {
    if (disposed) return
    if (readyTimer) {
      window.clearTimeout(readyTimer)
      readyTimer = 0
    }
    emptyText.value = info.emptyText
    frameLoading.value = false
    frameFatal.value = null
    bridgeReady.value = true
    bridge?.init(theme.value, isReadOnly.value)
    bindHostSubscriptions(activeBoardId.value)
    void syncActiveProgram(true)
  }

  function bindHostSubscriptions(boardId: string | null): void {
    diagUnsub?.()
    diagUnsub = null
    if (boardId === null || disposed) return
    diagUnsub = ctx.diagnostics.subscribe((event) => {
      if (disposed || activeBoardId.value !== boardId) return
      handleDiagnosticOpen(event)
    })
  }

  function handleRunEvent(): void {
    if (disposed) return
    const previous = runState.value
    const next = ctx.run.state()
    runState.value = next
    if (
      previous !== next &&
      (next === 'stopped' || next === 'failed' || next === 'idle')
    ) {
      locateSeq += 1
    }
  }

  function handleDiagnosticOpen(event: DiagnosticOpenEvent): void {
    if (event.stale) return
    const blockId = event.diagnostic.source?.blockId
    if (!blockId || !bridge || !bridgeReady.value) return
    const targetBoard = event.diagnostic.target?.deviceId
    if (targetBoard !== undefined && targetBoard !== activeBoardId.value) return
    const site = resolveBoardieSite(latestUnit.value, blockId)
    const blockPath = site?.blockPath ?? blockId
    const seq = ++locateSeq
    const message = event.diagnostic.message
    void bridge
      .locate(blockPath, message)
      .then((ok) => {
        if (disposed || seq !== locateSeq) return
        if (ok) {
          locatingNotice.value = null
        } else {
          locatingNotice.value = `未能在当前积木工程中定位 ${event.location ?? blockPath}`
        }
      })
      .catch((error: unknown) => {
        if (disposed || seq !== locateSeq) return
        locatingNotice.value = `积木定位失败：${errorText(error)}`
      })
  }

  function dispatchProgramWrite(boardId: string, ubpBase64: string): boolean {
    const command: EditCommand = {
      kind: 'program.write',
      boardId,
      language: 'blocks',
      sources: { blocks: { ubp: ubpBase64 } },
    }
    try {
      ctx.design.dispatch(command)
    } catch (error) {
      handleDispatchFailure(error)
      return false
    }
    writeError.value = null
    loadError.value = null
    return true
  }

  async function newBlankProgram(): Promise<void> {
    const boardId = activeBoardId.value
    if (!bridgeReady.value || boardId === null) return
    if (isReadOnly.value) {
      writeError.value = readOnlyReason.value ?? '当前不能修改程序'
      return
    }
    const target = encodeBase64Utf8(emptyText.value)
    if (storedBlocksB64.value === target) {
      showNotice('当前已是空白程序')
      return
    }
    if (dispatchProgramWrite(boardId, target)) showNotice('已新建空白工程')
  }

  function restoreInitialProgram(): void {
    const boardId = activeBoardId.value
    if (!bridgeReady.value || boardId === null) return
    if (isReadOnly.value) {
      writeError.value = readOnlyReason.value ?? '当前不能恢复起始程序'
      return
    }
    const target = restoreTargetB64.value
    if (target === null) return
    if (target === storedBlocksB64.value) {
      showNotice('当前已是起始程序')
      return
    }
    if (dispatchProgramWrite(boardId, target)) showNotice('已恢复起始程序')
  }

  async function importTextFromFile(text: string): Promise<void> {
    const boardId = activeBoardId.value
    const activeBridge = bridge
    if (!activeBridge || !bridgeReady.value || boardId === null) {
      writeError.value = '积木编辑器尚未就绪'
      return
    }
    if (isReadOnly.value) {
      writeError.value = readOnlyReason.value ?? '当前不能导入程序'
      return
    }
    if (importBusy.value) return
    importBusy.value = true
    writeError.value = null
    try {
      const validation = await activeBridge.validate(text)
      if (disposed || activeBoardId.value !== boardId) return
      if (!validation.ok) {
        writeError.value = `导入失败：${formatValidationErrors(validation.errors)}`
        return
      }
      const b64 = encodeBase64Utf8(text)
      const compiled = await compileBlocksUbp(boardId, b64)
      if (disposed || activeBoardId.value !== boardId) return
      if (!compiled.ok && !compiled.empty) {
        writeError.value = `导入失败：${formatCompileIssues(compiled.issues)}`
        return
      }
      if (isReadOnly.value) {
        writeError.value = readOnlyReason.value ?? '当前不能导入程序'
        return
      }
      const command: EditCommand = {
        kind: 'program.write',
        boardId,
        language: 'blocks',
        sources: { blocks: { ubp: b64 } },
      }
      syncedBoardId = null
      lastAppliedStoredB64 = undefined
      failedSyncKey = null
      syncToken += 1
      try {
        ctx.design.dispatch(command)
      } catch (error) {
        handleDispatchFailure(error)
        restoreEditorFromDesign(boardId)
        return
      }
      writeError.value = null
      loadError.value = null
      showNotice('已导入积木工程')
    } catch (error) {
      writeError.value = `导入失败：${errorText(error)}`
    } finally {
      importBusy.value = false
    }
  }

  async function handleFileInputChange(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    let text: string
    try {
      const buffer = await file.arrayBuffer()
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    } catch {
      writeError.value = `导入失败：${file.name} 不是有效的 UTF-8 文本`
      return
    }
    await importTextFromFile(text)
  }

  async function exportProgram(): Promise<void> {
    const boardId = activeBoardId.value
    const activeBridge = bridge
    if (!activeBridge || !bridgeReady.value || boardId === null) {
      writeError.value = '积木编辑器尚未就绪'
      return
    }
    if (exportBusy.value) return
    exportBusy.value = true
    try {
      const code = await activeBridge.flush()
      if (disposed) return
      if (!isReadOnly.value && !commitEditorCode(boardId, code)) return
      const designNow = ctx.design.read()
      const program = designNow.programs.find((item) => item.boardId === boardId)
      const stored = program?.sources.blocks?.ubp ?? null
      const text = stored !== null ? await decodeUbpText(stored) : code
      if (disposed) return
      const filename = downloadUbp(text, ctx.project.title, boardId)
      showNotice(`已导出 ${filename}`)
      writeError.value = null
    } catch (error) {
      writeError.value = `导出失败：${errorText(error)}`
    } finally {
      exportBusy.value = false
    }
  }

  function toggleExpanded(): void {
    expanded.value = !expanded.value
  }

  function retryFrame(): void {
    frameFatal.value = null
    frameLoading.value = true
    loadError.value = null
    frameGeneration.value += 1
  }

  function teardownBridge(): void {
    if (readyTimer) {
      window.clearTimeout(readyTimer)
      readyTimer = 0
    }
    if (bridge) {
      bridge.dispose()
      bridge = null
    }
    bridgeReady.value = false
    frameLoading.value = true
    syncedBoardId = null
    lastAppliedStoredB64 = undefined
    syncToken += 1
    compileSeq += 1
    loadingProgram.value = false
  }

  function bindFrame(element: HTMLIFrameElement | null): void {
    teardownBridge()
    if (element === null || disposed) return
    frameFatal.value = null
    loadError.value = null
    frameLoading.value = true
    const instance = new EditorBridge(element, {
      onReady: handleReady,
      onChange: handleEditorChange,
      onHistory: handleHistory,
      onCommand: handleCommand,
      onNotice: handleNotice,
      onScriptError: handleScriptError,
      onFatal: handleFatal,
    })
    bridge = instance
    readyTimer = window.setTimeout(() => {
      if (disposed || bridge !== instance || bridgeReady.value) return
      frameLoading.value = false
      frameFatal.value = '积木编辑器加载超时，请重试'
      readyTimer = 0
    }, 20000)
  }

  watch(options.frameEl, (element) => {
    bindFrame(element)
  }, { immediate: true, flush: 'post' })

  watch(theme, (nextTheme) => {
    if (bridgeReady.value) bridge?.setTheme(nextTheme)
  })

  watch(isReadOnly, (readOnly) => {
    if (bridgeReady.value) bridge?.setReadOnly(readOnly)
  })

  function disposeAll(): void {
    if (disposed) return
    disposed = true
    if (noticeTimer) {
      window.clearTimeout(noticeTimer)
      noticeTimer = 0
    }
    themeUnsub?.()
    themeUnsub = null
    selectionUnsub?.()
    selectionUnsub = null
    designUnsub?.()
    designUnsub = null
    projectStatusUnsub?.()
    projectStatusUnsub = null
    lifecycleUnsub?.()
    lifecycleUnsub = null
    runUnsub?.()
    runUnsub = null
    diagUnsub?.()
    diagUnsub = null
    teardownBridge()
  }

  onMounted(() => {
    themeUnsub = ctx.theme.subscribe((nextTheme) => {
      theme.value = nextTheme
    })
    selectionUnsub = ctx.selection.subscribe(handleSelection)
    designUnsub = ctx.design.subscribe(handleDesignChange)
    runState.value = ctx.run.state()
    runUnsub = ctx.run.subscribe(handleRunEvent)
    projectStatus.value = ctx.project.status.get()
    projectStatusUnsub = ctx.project.status.subscribe((status) => {
      if (!disposed) projectStatus.value = status
    })
    lifecycleUnsub = ctx.lifecycle.onDispose(() => {
      disposeAll()
    })
    refreshFromDesign()
  })

  onBeforeUnmount(() => {
    disposeAll()
  })

  return {
    design,
    activeDevice,
    activeProgram,
    activeBoardId,
    boardOptions,
    selectedDeviceId,
    theme,
    runState,
    bridgeReady,
    frameLoading,
    frameFatal,
    loadingProgram,
    importBusy,
    exportBusy,
    busy,
    writeError,
    loadError,
    errorMessage,
    notice,
    statusNotice,
    locatingNotice,
    compileIssues,
    compileStatus,
    latestUnit,
    readOnlyReason,
    readOnlyLabel,
    isReadOnly,
    canRestore,
    hasBoard,
    expanded,
    frameGeneration,
    fileInputEl,
    selectBoard,
    handleFileInputChange,
    requestImport,
    newBlankProgram,
    restoreInitialProgram,
    exportProgram,
    retrySync,
    retryFrame,
    toggleExpanded,
    showNotice,
  }
}
