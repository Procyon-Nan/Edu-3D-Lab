<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { basicSetup } from 'codemirror'
import { Compartment, EditorState, Transaction } from '@codemirror/state'
import type { EditorState as CodeMirrorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { ViewUpdate } from '@codemirror/view'
import { indentUnit } from '@codemirror/language'
import {
  Blocks,
  BookOpen,
  CircleAlert,
  Cpu,
  FileCode2,
  LockKeyhole,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Star,
  Trash2,
  X,
} from 'lucide-vue-next'
import {
  UiButton,
  UiDialog,
  UiEmptyState,
  UiInput,
  UiReadonlyHint,
  UiSelect,
  UiSpinner,
  UiTabs,
  UiToolButton,
} from '@edu/ui'
import type { UiSelectOption, UiTabItem } from '@edu/ui'
import type { Language, TextProgram } from '@edu/contracts'
import { LANGUAGE_LABELS, errorMessage, isEditableRunState } from '../labels'
import {
  allowedLanguages,
  defaultViewLanguage,
  languageDeniedMessage,
  readTextProgram,
  type TextLanguage,
} from '../languages/languages'
import { analyzeDependencies, type DependencyInfo, type DependencyReport } from '../editor/dependencies'
import {
  computeEditorIssues,
  diagnosticLocation,
  type DiagnosticRequest,
  type EditorIssue,
} from '../editor/diagnostics'
import {
  designHistoryExtension,
  editorKeymap,
  editorSyntaxHighlighting,
  editorTheme,
  externalSync,
  issueGutter,
  issueStateField,
  languageSupportFor,
  setIssuesEffect,
} from '../editor/codemirror'
import { fileSlotKey, type LabStore } from '../store'
import ExampleDialog from './ExampleDialog.vue'

interface ReadonlyHintInfo {
  label: string
  message: string
}

const props = defineProps<{ store: LabStore }>()
const store = props.store
const design = store.design
const board = store.selectedBoard
const state = store.state
const policy = store.ctx.policy

const allowed = computed(() => allowedLanguages(policy))
const boardProgram = computed(() => {
  const current = board.value
  if (!current) return undefined
  return design.value.programs.find((program) => program.boardId === current.boardId)
})
const viewLanguage = computed<Language>(() =>
  defaultViewLanguage(boardProgram.value, allowed.value),
)
const textLanguage = computed<TextLanguage | null>(() => {
  const language = viewLanguage.value
  return language === 'micropython' || language === 'arduino' ? language : null
})
const textSource = computed(() => {
  const current = board.value
  const language = textLanguage.value
  if (!current || language === null) return null
  const result = readTextProgram(design.value, current.boardId, language)
  return { program: result.program, exists: result.exists }
})
const languageAllowed = computed(() => allowed.value.includes(viewLanguage.value))
const languageDenied = computed(() =>
  languageAllowed.value ? null : languageDeniedMessage(policy, viewLanguage.value),
)
const projectLocked = computed(
  () => policy.readOnly || state.projectStatus === 'submitted',
)
const editableNow = computed(
  () => !projectLocked.value && isEditableRunState(state.runState) && languageAllowed.value,
)
const showTextEditor = computed(
  () => board.value !== null && allowed.value.length > 0 && textLanguage.value !== null,
)

const activeFile = computed<string | null>(() => {
  const current = board.value
  const language = textLanguage.value
  const source = textSource.value
  if (!current || language === null || !source) return null
  const files = source.program.files
  const stored = state.activeFiles[fileSlotKey(current.boardId, language)]
  if (stored !== undefined && files[stored] !== undefined) return stored
  if (files[source.program.entry] !== undefined) return source.program.entry
  return Object.keys(files)[0] ?? null
})
const fileNames = computed<string[]>(() => {
  const source = textSource.value
  if (!source) return []
  const keys = Object.keys(source.program.files)
  const entry = source.program.entry
  if (!keys.includes(entry)) return keys
  return [entry, ...keys.filter((name) => name !== entry)]
})
const entryName = computed(() => textSource.value?.program.entry ?? '')

const readonlyHint = computed<ReadonlyHintInfo | null>(() => {
  if (state.projectStatus === 'submitted') {
    return { label: '已提交', message: '项目已提交，程序编辑已锁定。' }
  }
  if (policy.readOnly) {
    return { label: '只读', message: '当前项目为只读状态，程序编辑已锁定。' }
  }
  if (!isEditableRunState(state.runState)) {
    if (state.runState === 'running') {
      return { label: '运行中', message: '仿真运行中，停止后可编辑程序。' }
    }
    if (state.runState === 'paused') {
      return { label: '已暂停', message: '暂停时可观察与单步，停止后可编辑程序。' }
    }
    if (state.runState === 'preparing') {
      return { label: '准备中', message: '仿真准备完成后可运行，停止后可编辑程序。' }
    }
    if (state.runState === 'failed') {
      return { label: '运行失败', message: '停止本轮仿真后可编辑程序。' }
    }
    return { label: '已关闭', message: '仿真已关闭。' }
  }
  if (allowed.value.length === 0) {
    return { label: '不可用', message: '当前授权与作业设置下没有可用的编程方式。' }
  }
  if (!languageAllowed.value) {
    return {
      label: '语言受限',
      message: '当前程序语言不在授权或作业允许范围内，请切换编程方式。',
    }
  }
  return null
})

const languageOptions = computed<UiSelectOption<string>[]>(() => {
  const options: UiSelectOption<string>[] = []
  const current = viewLanguage.value
  if (!allowed.value.includes(current)) {
    options.push({
      value: current,
      label: `${LANGUAGE_LABELS[current]}（不可用）`,
      disabled: true,
    })
  }
  for (const language of allowed.value) {
    options.push({ value: language, label: LANGUAGE_LABELS[language] })
  }
  return options
})
const switching = ref(false)
const languageDisabled = computed(
  () =>
    projectLocked.value ||
    switching.value ||
    state.runState === 'preparing' ||
    allowed.value.length === 0 ||
    (allowed.value.length === 1 && languageAllowed.value),
)

const canMutateFiles = computed(
  () => editableNow.value && board.value !== null && textLanguage.value !== null,
)
const canSetEntry = computed(
  () =>
    canMutateFiles.value &&
    activeFile.value !== null &&
    activeFile.value !== textSource.value?.program.entry,
)
const canDeleteActiveFile = computed(() => {
  const source = textSource.value
  const file = activeFile.value
  if (!canMutateFiles.value || !source || file === null) return false
  if (file === source.program.entry) return false
  return Object.keys(source.program.files).length > 1
})

const restoreTitle = computed(() => {
  if (state.projectStatus === 'submitted') return '项目已提交，不能恢复起始程序'
  if (policy.readOnly) return '当前项目只读，不能恢复起始程序'
  if (!isEditableRunState(state.runState)) return '请先停止仿真再恢复起始程序'
  if (!languageAllowed.value) return '当前编程方式不可用'
  return '恢复起始程序（一次可撤销命令）'
})

async function onLanguageChange(value: string): Promise<void> {
  const current = board.value
  if (!current || switching.value) return
  if (!allowed.value.includes(value as Language)) return
  switching.value = true
  try {
    await store.selectLanguage(current.boardId, value as Language)
  } finally {
    switching.value = false
  }
}

const cmHost = ref<HTMLElement | null>(null)
const cursor = ref({ line: 1, col: 1 })
const languageCompartment = new Compartment()
const readOnlyCompartment = new Compartment()
const savedCursors = new Map<string, { anchor: number; head: number }>()
let viewRef: EditorView | null = null
let resizeObserver: ResizeObserver | null = null
let stopEditorBridge: (() => void) | null = null
let pendingCompositionWrite = false
let pendingExternal = false
let appliedLanguage: TextLanguage = 'micropython'
let currentDocKey: string | null = null
let diagnosticToken = 0

function docKeyFor(
  boardId: string,
  language: TextLanguage,
  file: string,
): string {
  return `${boardId}\u0000${language}\u0000${file}`
}

function activeDocKey(): string | null {
  const current = board.value
  const language = textLanguage.value
  const file = activeFile.value
  if (!current || language === null || file === null) return null
  return docKeyFor(current.boardId, language, file)
}

function activeDocText(): string {
  const source = textSource.value
  const file = activeFile.value
  if (!source || file === null) return ''
  return source.program.files[file] ?? ''
}

function saveCursorFor(key: string | null): void {
  const view = viewRef
  if (!view || key === null) return
  const main = view.state.selection.main
  savedCursors.set(key, { anchor: main.anchor, head: main.head })
}

function updateCursorFromState(editorState: CodeMirrorState): void {
  const head = editorState.selection.main.head
  const line = editorState.doc.lineAt(head)
  cursor.value = { line: line.number, col: head - line.from + 1 }
}

function commitDocText(text: string): boolean {
  const current = board.value
  const language = textLanguage.value
  const file = activeFile.value
  const source = textSource.value
  if (!current || language === null || file === null || !source) return true
  if ((source.program.files[file] ?? '') === text) return true
  if (!editableNow.value) {
    syncViewFromDesign(true)
    return false
  }
  const next: TextProgram = {
    entry: source.program.entry,
    files: { ...source.program.files, [file]: text },
  }
  const ok = store.writeTextProgram(current.boardId, language, next)
  if (!ok) {
    pendingCompositionWrite = false
    syncViewFromDesign(true)
    return false
  }
  return true
}

function flushPendingEdit(): boolean {
  const view = viewRef
  if (!view) return true
  if (store.isDisposed()) return true
  pendingCompositionWrite = false
  return commitDocText(view.state.doc.toString())
}

function runDesignHistory(action: 'undo' | 'redo'): void {
  if (projectLocked.value || !isEditableRunState(state.runState)) return
  try {
    if (action === 'undo') store.ctx.design.undo()
    else store.ctx.design.redo()
  } catch (error) {
    store.setNotice('error', errorMessage(error))
  }
}

function syncViewFromDesign(force = false): void {
  const view = viewRef
  if (!view) return
  const current = board.value
  const language = textLanguage.value
  const file = activeFile.value
  const source = textSource.value
  if (!current || language === null || file === null || !source) return
  const nextText = source.program.files[file] ?? ''
  const targetKey = docKeyFor(current.boardId, language, file)
  const currentText = view.state.doc.toString()
  if (!force && (view.composing || view.compositionStarted)) {
    if (nextText !== currentText) pendingExternal = true
    return
  }
  pendingExternal = false
  const languageChanged = appliedLanguage !== language
  if (languageChanged) appliedLanguage = language
  if (nextText !== currentText) {
    saveCursorFor(currentDocKey)
    const saved = savedCursors.get(targetKey)
    const length = nextText.length
    const anchor = saved ? Math.min(saved.anchor, length) : 0
    const head = saved ? Math.min(saved.head, length) : anchor
    view.dispatch({
      changes: { from: 0, to: currentText.length, insert: nextText },
      selection: { anchor, head },
      annotations: [externalSync.of(true), Transaction.addToHistory.of(false)],
      effects: languageChanged
        ? languageCompartment.reconfigure(languageSupportFor(language))
        : [],
    })
    currentDocKey = targetKey
    return
  }
  if (currentDocKey !== targetKey) {
    saveCursorFor(currentDocKey)
    const saved = savedCursors.get(targetKey)
    const length = view.state.doc.length
    const anchor = saved ? Math.min(saved.anchor, length) : 0
    const head = saved ? Math.min(saved.head, length) : anchor
    view.dispatch({
      selection: { anchor, head },
      annotations: [externalSync.of(true)],
      effects: languageChanged
        ? languageCompartment.reconfigure(languageSupportFor(language))
        : [],
    })
    currentDocKey = targetKey
    return
  }
  if (languageChanged) {
    view.dispatch({ effects: languageCompartment.reconfigure(languageSupportFor(language)) })
  }
}

function handleViewUpdate(update: ViewUpdate): void {
  if (update.docChanged) {
    const external = update.transactions.some(
      (transaction) => transaction.annotation(externalSync) === true,
    )
    if (!external) {
      if (viewRef && viewRef.composing) {
        pendingCompositionWrite = true
      } else {
        commitDocText(update.state.doc.toString())
      }
    }
  }
  if (update.selectionSet || update.docChanged) updateCursorFromState(update.state)
}

function revealLine(lineNumber: number): void {
  const view = viewRef
  if (!view) return
  const clamped = Math.min(Math.max(1, Math.trunc(lineNumber)), view.state.doc.lines)
  const line = view.state.doc.line(clamped)
  view.dispatch({
    selection: { anchor: line.from },
    effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
  })
  view.focus()
  updateCursorFromState(view.state)
}

const dependencyReport = computed<DependencyReport>(() => {
  const current = board.value
  const language = textLanguage.value
  const file = activeFile.value
  const source = textSource.value
  if (!current || language === null || file === null || !source) {
    return { dependencies: [], issues: [] }
  }
  return analyzeDependencies(source.program, file, language)
})

const combinedIssues = computed<EditorIssue[]>(() =>
  computeEditorIssues(
    state.diagnostics,
    design.value,
    board.value,
    activeFile.value,
    dependencyReport.value.issues,
  ),
)

function applyIssues(issues: readonly EditorIssue[]): void {
  const view = viewRef
  if (!view) return
  view.dispatch({
    effects: setIssuesEffect.of(
      issues.map((issue) => ({
        line: issue.line,
        severity: issue.severity,
        message: issue.message,
      })),
    ),
  })
}

async function handleDiagnosticRequest(request: DiagnosticRequest): Promise<void> {
  const token = ++diagnosticToken
  const location = request.location ?? diagnosticLocation(request.diagnostic)
  if (request.stale) {
    store.setNotice('warning', `源版本已变化：${location ?? '未提供原始位置'}`)
    return
  }
  const targetDeviceId = request.diagnostic.target?.deviceId
  if (
    targetDeviceId !== undefined &&
    store.state.selectedBoardId !== targetDeviceId &&
    store.boards.value.some((candidate) => candidate.boardId === targetDeviceId)
  ) {
    store.selectBoard(targetDeviceId, false)
    await nextTick()
    if (token !== diagnosticToken) return
  }
  const source = request.diagnostic.source
  if (!source) return
  if (source.file === undefined) {
    if (source.blockId !== undefined) {
      store.setNotice('info', `积木块 ${source.blockId}${location ? `（${location}）` : ''}`)
    }
    return
  }
  const current = board.value
  const language = textLanguage.value
  if (!current || language === null) {
    store.setNotice('warning', `无法在文本编辑器中定位：${location ?? source.file}`)
    return
  }
  const read = readTextProgram(design.value, current.boardId, language)
  if (read.program.files[source.file] === undefined) {
    store.setNotice('warning', `当前程序中没有源文件 ${source.file}。`)
    return
  }
  if (!flushPendingEdit()) return
  store.setActiveFile(current.boardId, language, source.file)
  await nextTick()
  if (token !== diagnosticToken) return
  syncViewFromDesign()
  revealLine(source.line ?? 1)
  if (state.notice !== null) store.clearNotice()
}

watch(
  () => state.diagnosticRequest,
  (request) => {
    if (!request) return
    state.diagnosticRequest = null
    void handleDiagnosticRequest(request)
  },
  { immediate: true },
)

watch(editableNow, (value) => {
  const view = viewRef
  if (!view) return
  view.dispatch({
    effects: readOnlyCompartment.reconfigure(EditorState.readOnly.of(!value)),
  })
})

watch(
  [() => board.value?.boardId ?? null, viewLanguage, activeFile, () => design.value, showTextEditor],
  () => {
    syncViewFromDesign()
    applyIssues(combinedIssues.value)
    if (showTextEditor.value) {
      void nextTick(() => viewRef?.requestMeasure())
    }
  },
)

watch(combinedIssues, (issues) => {
  applyIssues(issues)
})

function selectFile(name: string): void {
  const current = board.value
  const language = textLanguage.value
  if (!current || language === null || name === activeFile.value) return
  if (!flushPendingEdit()) return
  store.setActiveFile(current.boardId, language, name)
}

function restoreStarter(): void {
  const current = board.value
  if (!current) return
  store.restoreInitialProgram(current.boardId, viewLanguage.value)
}

const examplesOpen = ref(false)
const exampleDialogProps = computed(() => {
  const current = board.value
  const language = textLanguage.value
  if (!examplesOpen.value || !current || language === null) return null
  return { board: current, language }
})

function openExamples(): void {
  if (!canMutateFiles.value) return
  if (!flushPendingEdit()) return
  examplesOpen.value = true
}

function insertExample(text: string): void {
  const view = viewRef
  if (!view || !canMutateFiles.value) return
  view.dispatch({ ...view.state.replaceSelection(text), userEvent: 'input.paste' })
  view.focus()
}

const fileDialogOpen = ref(false)
const fileDialogMode = ref<'create' | 'rename'>('create')
const fileNameDraft = ref('')
const fileNameError = ref('')
const fileDialogTitle = computed(() =>
  fileDialogMode.value === 'create' ? '新建文件' : '重命名文件',
)

function nextFileName(files: Readonly<Record<string, string>>, language: TextLanguage): string {
  const prefix = language === 'micropython' ? 'module' : 'file'
  const suffix = language === 'micropython' ? '.py' : '.h'
  let index = 1
  while (files[`${prefix}${index}${suffix}`] !== undefined) index += 1
  return `${prefix}${index}${suffix}`
}

function validateFileName(
  name: string,
  files: Readonly<Record<string, string>>,
  existing: string | null,
): string | null {
  if (name.length === 0) return '请输入文件名。'
  if (name !== name.trim()) return '文件名首尾不能包含空白。'
  if (name === '.' || name === '..') return '文件名无效。'
  if (/[\\/:*?"<>|]/.test(name) || /[\u0000-\u001f]/.test(name)) {
    return '文件名不能包含路径分隔符或特殊字符。'
  }
  if (existing !== name && files[name] !== undefined) return '已存在同名文件。'
  return null
}

function openCreateFile(): void {
  const language = textLanguage.value
  const source = textSource.value
  if (!canMutateFiles.value || language === null || !source) return
  if (!flushPendingEdit()) return
  fileDialogMode.value = 'create'
  fileNameDraft.value = nextFileName(source.program.files, language)
  fileNameError.value = ''
  fileDialogOpen.value = true
}

function openRenameFile(): void {
  const file = activeFile.value
  if (!canMutateFiles.value || file === null) return
  if (!flushPendingEdit()) return
  fileDialogMode.value = 'rename'
  fileNameDraft.value = file
  fileNameError.value = ''
  fileDialogOpen.value = true
}

function submitFileDialog(): void {
  const current = board.value
  const language = textLanguage.value
  if (!current || language === null || !canMutateFiles.value) return
  const name = fileNameDraft.value.trim()
  const oldName = fileDialogMode.value === 'rename' ? activeFile.value : null
  if (!flushPendingEdit()) return
  const source = readTextProgram(design.value, current.boardId, language).program
  const error = validateFileName(name, source.files, oldName)
  if (error !== null) {
    fileNameError.value = error
    return
  }
  if (fileDialogMode.value === 'rename') {
    if (oldName === null) return
    if (oldName === name) {
      fileDialogOpen.value = false
      return
    }
  }
  const files: Record<string, string> = {}
  for (const [fileName, text] of Object.entries(source.files)) {
    if (fileDialogMode.value === 'rename' && fileName === oldName) files[name] = text
    else files[fileName] = text
  }
  if (fileDialogMode.value === 'create') files[name] = ''
  const entry = source.entry === oldName ? name : source.entry
  if (!store.writeTextProgram(current.boardId, language, { entry, files })) return
  store.setActiveFile(current.boardId, language, name)
  fileDialogOpen.value = false
  store.setNotice(
    'info',
    fileDialogMode.value === 'create' ? `已新建文件 ${name}。` : `已重命名文件为 ${name}。`,
  )
}

function setActiveAsEntry(): void {
  const current = board.value
  const language = textLanguage.value
  const file = activeFile.value
  if (!current || language === null || file === null || !canMutateFiles.value) return
  if (!flushPendingEdit()) return
  const source = readTextProgram(design.value, current.boardId, language).program
  if (source.entry === file) return
  if (
    !store.writeTextProgram(current.boardId, language, {
      entry: file,
      files: { ...source.files },
    })
  ) {
    return
  }
  store.setNotice('info', `已将 ${file} 设为入口文件。`)
}

function deleteActiveFile(): void {
  const current = board.value
  const language = textLanguage.value
  const file = activeFile.value
  if (!current || language === null || file === null || !canMutateFiles.value) return
  if (!flushPendingEdit()) return
  const source = readTextProgram(design.value, current.boardId, language).program
  if (file === source.entry || Object.keys(source.files).length <= 1) return
  const files: Record<string, string> = {}
  for (const [fileName, text] of Object.entries(source.files)) {
    if (fileName !== file) files[fileName] = text
  }
  if (!store.writeTextProgram(current.boardId, language, { entry: source.entry, files })) {
    return
  }
  store.setActiveFile(current.boardId, language, source.entry)
  store.setNotice('info', `已删除 ${file}。`)
}

const drawerOpen = ref(false)
const drawerTab = ref<'issues' | 'deps'>('issues')
const drawerTabs = computed<UiTabItem[]>(() => [
  { id: 'issues', label: `问题 ${combinedIssues.value.length}` },
  { id: 'deps', label: `依赖 ${dependencyReport.value.dependencies.length}` },
])

function toggleDrawer(tab: 'issues' | 'deps'): void {
  if (drawerOpen.value && drawerTab.value === tab) {
    drawerOpen.value = false
    return
  }
  drawerOpen.value = true
  drawerTab.value = tab
}

async function openFileAtLine(file: string, line: number): Promise<void> {
  const current = board.value
  const language = textLanguage.value
  if (!current || language === null) return
  const source = readTextProgram(design.value, current.boardId, language).program
  if (source.files[file] === undefined) return
  if (!flushPendingEdit()) return
  store.setActiveFile(current.boardId, language, file)
  await nextTick()
  syncViewFromDesign()
  revealLine(line)
}

function jumpToIssue(issue: EditorIssue): void {
  void openFileAtLine(issue.file, issue.line)
}

function openDependency(dep: DependencyInfo): void {
  if (dep.kind !== 'project' || dep.resolvedFile === null) return
  void openFileAtLine(dep.resolvedFile, 1)
}

onMounted(() => {
  const host = cmHost.value
  if (!host) return
  const initialLanguage = textLanguage.value ?? 'micropython'
  appliedLanguage = initialLanguage
  currentDocKey = activeDocKey()
  const editable = editableNow.value
  viewRef = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: activeDocText(),
      extensions: [
        basicSetup,
        designHistoryExtension(
          () => runDesignHistory('undo'),
          () => runDesignHistory('redo'),
        ),
        editorTheme,
        editorSyntaxHighlighting,
        indentUnit.of('    '),
        EditorState.tabSize.of(4),
        languageCompartment.of(languageSupportFor(initialLanguage)),
        readOnlyCompartment.of(EditorState.readOnly.of(!editable)),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          'aria-label': '程序代码编辑器',
          spellcheck: 'false',
          autocapitalize: 'off',
          autocomplete: 'off',
        }),
        EditorView.updateListener.of(handleViewUpdate),
        EditorView.domEventHandlers({
          compositionend: () => {
            queueMicrotask(() => {
              if (!viewRef || store.isDisposed()) return
              if (pendingCompositionWrite) {
                pendingCompositionWrite = false
                commitDocText(viewRef.state.doc.toString())
              }
              if (pendingExternal) syncViewFromDesign()
            })
          },
        }),
        issueStateField,
        issueGutter,
        editorKeymap,
      ],
    }),
  })
  updateCursorFromState(viewRef.state)
  applyIssues(combinedIssues.value)
  resizeObserver = new ResizeObserver(() => {
    viewRef?.requestMeasure()
  })
  resizeObserver.observe(host)
  stopEditorBridge = store.attachEditor({
    flush: () => flushPendingEdit(),
  })
  syncViewFromDesign()
})

onBeforeUnmount(() => {
  if (!store.isDisposed()) flushPendingEdit()
  stopEditorBridge?.()
  stopEditorBridge = null
  resizeObserver?.disconnect()
  resizeObserver = null
  viewRef?.destroy()
  viewRef = null
})
</script>

<template>
  <div class="esp32-editor">
    <header class="esp32-editor__bar">
      <div class="esp32-editor__lang">
        <UiSelect
          :model-value="viewLanguage"
          :options="languageOptions"
          label="编程方式"
          hide-label
          :disabled="languageDisabled"
          size="sm"
          @update:model-value="onLanguageChange"
        />
      </div>
      <UiToolButton
        label="恢复起始程序"
        :title="restoreTitle"
        size="sm"
        :disabled="!board || !editableNow"
        @click="restoreStarter"
      >
        <RotateCcw :size="15" aria-hidden="true" />
      </UiToolButton>
      <UiToolButton
        label="示例程序"
        title="插入示例程序"
        size="sm"
        :disabled="!canMutateFiles"
        @click="openExamples"
      >
        <BookOpen :size="15" aria-hidden="true" />
      </UiToolButton>
      <UiSpinner v-if="switching" size="sm" label="切换编程方式" />
    </header>

    <div v-if="board && textLanguage !== null" class="esp32-editor__files">
      <div class="esp32-file-tabs" role="tablist" aria-label="源文件">
        <button
          v-for="name in fileNames"
          :key="name"
          type="button"
          role="tab"
          class="esp32-file-tab"
          :class="{ 'is-active': name === activeFile, 'is-entry': name === entryName }"
          :aria-selected="name === activeFile"
          @click="selectFile(name)"
        >
          <FileCode2 :size="13" aria-hidden="true" />
          <span class="esp32-file-tab__name">{{ name }}</span>
          <span v-if="name === entryName" class="esp32-file-tab__badge">入口</span>
        </button>
      </div>
      <div class="esp32-file-actions">
        <UiToolButton
          label="新建文件"
          size="sm"
          :disabled="!canMutateFiles"
          @click="openCreateFile"
        >
          <Plus :size="14" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton
          label="重命名当前文件"
          size="sm"
          :disabled="!canMutateFiles || activeFile === null"
          @click="openRenameFile"
        >
          <Pencil :size="14" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton
          label="设为入口文件"
          size="sm"
          :disabled="!canSetEntry"
          @click="setActiveAsEntry"
        >
          <Star :size="14" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton
          label="删除当前文件"
          size="sm"
          :disabled="!canDeleteActiveFile"
          @click="deleteActiveFile"
        >
          <Trash2 :size="14" aria-hidden="true" />
        </UiToolButton>
      </div>
    </div>

    <div v-if="readonlyHint" class="esp32-editor__hint">
      <UiReadonlyHint :label="readonlyHint.label" :message="readonlyHint.message" />
    </div>

    <div
      v-if="state.notice"
      class="esp32-editor__notice"
      :class="`is-${state.notice.tone}`"
      role="status"
    >
      <span class="esp32-editor__notice-text">{{ state.notice.text }}</span>
      <UiToolButton label="关闭提示" size="sm" @click="store.clearNotice()">
        <X :size="13" aria-hidden="true" />
      </UiToolButton>
    </div>

    <div class="esp32-editor__workspace">
      <div ref="cmHost" v-show="showTextEditor" class="esp32-editor__cm"></div>
      <div v-if="!showTextEditor" class="esp32-editor__empty">
        <UiEmptyState
          v-if="!board"
          title="没有可编辑的开发板"
          description="当前实验中没有 ESP32 开发板设备。"
          :icon="Cpu"
        />
        <UiEmptyState
          v-else-if="allowed.length === 0"
          title="没有可用的编程方式"
          description="当前院校授权与作业设置限制了所有编程方式。"
          :icon="LockKeyhole"
        />
        <UiEmptyState
          v-else-if="!languageAllowed"
          title="当前编程方式不可用"
          :description="languageDenied ?? '当前编程方式不在授权或作业允许范围内，请切换编程方式。'"
          :icon="LockKeyhole"
        />
        <UiEmptyState
          v-else
          title="积木程序由 MicroBlocks 编辑"
          description="当前编程方式为 MicroBlocks，请打开工作台中的 MicroBlocks 积木编辑器；此处保留语言切换与起始程序恢复。"
          :icon="Blocks"
        />
      </div>
    </div>

    <section v-if="drawerOpen" class="esp32-editor__drawer">
      <UiTabs
        :tabs="drawerTabs"
        :model-value="drawerTab"
        variant="pill"
        size="sm"
        aria-label="检查结果"
        @update:model-value="drawerTab = $event === 'deps' ? 'deps' : 'issues'"
      />
      <div v-show="drawerTab === 'issues'" class="esp32-editor__list">
        <p v-if="combinedIssues.length === 0" class="esp32-editor__muted">
          当前文件没有诊断或依赖问题。
        </p>
        <ul v-else class="esp32-issue-list">
          <li v-for="issue in combinedIssues" :key="issue.id">
            <button
              type="button"
              class="esp32-issue"
              :class="`is-${issue.severity}`"
              @click="jumpToIssue(issue)"
            >
              <span class="esp32-issue__loc">第 {{ issue.line }} 行</span>
              <span class="esp32-issue__source">
                {{ issue.source === 'runtime' ? '运行' : '检查' }}
              </span>
              <span class="esp32-issue__msg">{{ issue.message }}</span>
            </button>
          </li>
        </ul>
      </div>
      <div v-show="drawerTab === 'deps'" class="esp32-editor__list">
        <p v-if="dependencyReport.dependencies.length === 0" class="esp32-editor__muted">
          当前文件未声明导入或包含依赖。
        </p>
        <ul v-else class="esp32-dep-list">
          <li v-for="dep in dependencyReport.dependencies" :key="`${dep.name}:${dep.kind}`">
            <button
              v-if="dep.kind === 'project'"
              type="button"
              class="esp32-dep is-project"
              @click="openDependency(dep)"
            >
              <span class="esp32-dep__kind">项目文件</span>
              <span class="esp32-dep__name">{{ dep.resolvedFile ?? dep.name }}</span>
              <span class="esp32-dep__line">第 {{ dep.line }} 行</span>
            </button>
            <span v-else class="esp32-dep">
              <span class="esp32-dep__kind">外部 / 运行库</span>
              <span class="esp32-dep__name">{{ dep.name }}</span>
              <span class="esp32-dep__line">第 {{ dep.line }} 行</span>
            </span>
          </li>
        </ul>
      </div>
    </section>

    <footer class="esp32-editor__footer">
      <span class="esp32-editor__meta" title="光标行与列">行 {{ cursor.line }}, 列 {{ cursor.col }}</span>
      <div class="esp32-editor__spacer"></div>
      <UiButton
        variant="ghost"
        size="sm"
        :pressed="drawerOpen && drawerTab === 'issues'"
        :disabled="!board || textLanguage === null"
        @click="toggleDrawer('issues')"
      >
        <CircleAlert :size="13" aria-hidden="true" />
        问题 {{ combinedIssues.length }}
      </UiButton>
      <UiButton
        variant="ghost"
        size="sm"
        :pressed="drawerOpen && drawerTab === 'deps'"
        :disabled="!board || textLanguage === null"
        @click="toggleDrawer('deps')"
      >
        <Package :size="13" aria-hidden="true" />
        依赖 {{ dependencyReport.dependencies.length }}
      </UiButton>
    </footer>

    <UiDialog
      :model-value="fileDialogOpen"
      :title="fileDialogTitle"
      size="sm"
      @update:model-value="fileDialogOpen = $event"
    >
      <UiInput
        v-model="fileNameDraft"
        label="文件名"
        placeholder="例如 main.py 或 sensors.h"
        :invalid="fileNameError.length > 0"
        :message="fileNameError"
        @keydown.enter.prevent="submitFileDialog"
      />
      <template #footer>
        <UiButton variant="secondary" size="sm" @click="fileDialogOpen = false">取消</UiButton>
        <UiButton variant="primary" size="sm" @click="submitFileDialog">确定</UiButton>
      </template>
    </UiDialog>

    <ExampleDialog
      v-if="exampleDialogProps"
      :open="examplesOpen"
      :board="exampleDialogProps.board"
      :language="exampleDialogProps.language"
      :editable="canMutateFiles"
      @update:open="examplesOpen = $event"
      @insert="insertExample"
    />
  </div>
</template>

<style scoped>
.esp32-editor {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--ui-color-surface);
}

.esp32-editor__bar {
  display: flex;
  align-items: center;
  gap: 3px;
  flex: none;
  padding: 6px 8px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
}

.esp32-editor__lang {
  flex: 1 1 120px;
  min-width: 0;
}

.esp32-editor__files {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
  padding: 4px 6px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
  background: var(--ui-color-surface-subtle);
}

.esp32-file-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: thin;
}

.esp32-file-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  height: 26px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: var(--ui-radius-sm);
  background: transparent;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
  white-space: nowrap;
  transition:
    background-color var(--ui-duration-fast) var(--ui-ease-standard),
    color var(--ui-duration-fast) var(--ui-ease-standard),
    border-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.esp32-file-tab:hover {
  background: var(--ui-color-hover);
  color: var(--ui-color-text-strong);
}

.esp32-file-tab:focus-visible {
  outline: 2px solid var(--ui-color-focus);
  outline-offset: -2px;
}

.esp32-file-tab.is-active {
  background: var(--ui-color-surface);
  border-color: var(--ui-color-border);
  color: var(--ui-color-text-strong);
  font-weight: 600;
}

.esp32-file-tab__name {
  max-width: 108px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.esp32-file-tab__badge {
  padding: 1px 5px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-accent-soft);
  color: var(--ui-color-accent);
  font-size: var(--ui-font-size-xs);
  font-weight: 550;
}

.esp32-file-actions {
  display: flex;
  align-items: center;
  gap: 1px;
  flex: none;
}

.esp32-editor__hint {
  flex: none;
  padding: 6px 8px 0;
}

.esp32-editor__notice {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
  padding: 3px 6px 3px 10px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  line-height: 1.45;
}

.esp32-editor__notice.is-success {
  background: var(--ui-color-success-soft);
}

.esp32-editor__notice.is-warning {
  background: var(--ui-color-warning-soft);
}

.esp32-editor__notice.is-error {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}

.esp32-editor__notice-text {
  flex: 1 1 auto;
  min-width: 0;
}

.esp32-editor__workspace {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}

.esp32-editor__cm {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.esp32-editor__empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 16px;
  overflow: auto;
  background: var(--ui-color-surface);
}

.esp32-editor__drawer {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: none;
  max-height: 170px;
  padding: 4px 8px 6px;
  border-top: 1px solid var(--ui-color-border-subtle);
  background: var(--ui-color-surface-subtle);
}

.esp32-editor__list {
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
}

.esp32-editor__muted {
  margin: 4px 2px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.esp32-issue-list,
.esp32-dep-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.esp32-issue,
.esp32-dep {
  display: flex;
  align-items: baseline;
  gap: 6px;
  width: 100%;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--ui-radius-sm);
  background: transparent;
  color: var(--ui-color-text);
  font: inherit;
  font-size: var(--ui-font-size-xs);
  text-align: left;
  transition: background-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.esp32-issue:hover,
button.esp32-dep.is-project:hover {
  background: var(--ui-color-hover);
}

.esp32-issue:focus-visible,
button.esp32-dep.is-project:focus-visible {
  outline: 2px solid var(--ui-color-focus);
  outline-offset: -2px;
}

.esp32-issue__loc,
.esp32-dep__line {
  flex: none;
  color: var(--ui-color-text-muted);
  font-variant-numeric: tabular-nums;
}

.esp32-issue__source,
.esp32-dep__kind {
  flex: none;
  color: var(--ui-color-text-muted);
  font-weight: 550;
}

.esp32-issue.is-error .esp32-issue__source {
  color: var(--ui-color-danger);
}

.esp32-issue.is-warning .esp32-issue__source {
  color: var(--ui-color-warning);
}

.esp32-issue__msg,
.esp32-dep__name {
  min-width: 0;
  overflow-wrap: anywhere;
  font-family: var(--ui-font-mono);
}

.esp32-dep.is-project {
  cursor: pointer;
}

.esp32-dep.is-project .esp32-dep__name {
  color: var(--ui-color-accent);
}

.esp32-editor__footer {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
  min-height: 32px;
  padding: 2px 6px 2px 10px;
  border-top: 1px solid var(--ui-color-border-subtle);
  background: var(--ui-color-surface);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  overflow: hidden;
}

.esp32-editor__meta {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.esp32-editor__spacer {
  flex: 1 1 auto;
}
</style>
