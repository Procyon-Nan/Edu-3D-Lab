<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, useSlots, watch } from 'vue'
import type { Component } from 'vue'
import {
  ArrowLeft,
  BookOpen,
  Bot,
  Box,
  ChevronRight,
  CircleHelp,
  Code2,
  Focus,
  Hand,
  Keyboard,
  Layers,
  LockKeyhole,
  Maximize,
  Minimize,
  Minus,
  Mouse,
  NotebookPen,
  NotepadText,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  Pause,
  Play,
  Plus,
  Redo2,
  Rotate3D,
  RotateCcw,
  Square,
  StepForward,
  Timer,
  Wrench,
  Undo2,
  X,
} from 'lucide-vue-next'
import {
  SplitPane,
  UiButton,
  UiDialog,
  UiErrorState,
  UiSaveStatus,
  UiTabs,
  UiTextarea,
  UiThemeToggle,
  UiToolButton,
} from '@edu/ui'
import type { ThemeName, UiTabItem } from '@edu/ui'
import type { Language, RunAction, RunState, Target } from '@edu/contracts'
import type { WorkbenchProps, RegisteredTool } from '../state'
import type { DiagnosticOpenEvent } from '../host'
import { findSceneNode } from '../tree'
import { buildChannelCatalog, formatChannelSummary } from '../debug/signal-labels'
import { errorMessage, formatSimulationClock } from '../format'
import SceneTree from './SceneTree.vue'
import ParametersPanel from './ParametersPanel.vue'
import ExperimentGuide from './ExperimentGuide.vue'
import DebugPanel from './DebugPanel.vue'
import ToolHost from './ToolHost.vue'

const props = withDefaults(defineProps<WorkbenchProps>(), { showBack: false })

const emit = defineEmits<{
  save: []
  submit: []
  leave: []
  'update:theme': [theme: ThemeName]
  'theme-change': [theme: ThemeName]
  'diagnostic-open': [payload: DiagnosticOpenEvent]
  'note-save': [note: string]
}>()

const instance = props.instance
const state = props.instance.state
const ctx = props.instance.ctx
const slots = useSlots()
const hasAssistant = computed(() => slots.assistant !== undefined)

const leftOpen = ref(true)
const rightOpen = ref(true)
const editorOpen = ref(false)
const debugOpen = ref(true)
const maximized = ref(false)
const leftSize = ref(258)
const rightSize = ref(309)
const debugHeight = ref(240)
const windowHeight = ref(typeof window !== 'undefined' ? window.innerHeight : 900)
const cameraMode = ref<'orbit' | 'pan'>('orbit')
const rightTab = ref<'guide' | 'assistant'>('guide')
const runBusy = ref(false)
const noteOpen = ref(false)
const helpOpen = ref(false)
const noteDraft = ref('')
const mountedTools = reactive(new Set<string>())

const debugMax = computed(() => Math.max(224, Math.round(windowHeight.value * 0.44)))
const debugMin = computed(() => (debugOpen.value ? 224 : 44))
const debugSize = computed(() => debugOpen.value ? debugHeight.value : 44)

const guideTool = computed(() => state.tools.find((tool) => tool.id === state.activeTools.guide))
const libraryTools = computed(() => state.tools.filter((tool) => tool.slot === 'library'))
const editorTools = computed(() => state.tools.filter((tool) => tool.slot === 'editor'))
const inspectorTools = computed(() => state.tools.filter((tool) => tool.slot === 'inspector'))

function toTabs(tools: readonly RegisteredTool[]): UiTabItem[] {
  return tools.map((tool) => ({ id: tool.id, label: tool.title }))
}

const libraryTabs = computed(() => toTabs(libraryTools.value))
const editorTabs = computed(() => toTabs(editorTools.value))
const inspectorTabs = computed(() => toTabs(inspectorTools.value))

const rightTabs: UiTabItem[] = [
  { id: 'guide', label: '实验指导', icon: BookOpen },
  { id: 'assistant', label: 'AI 助手', icon: Bot },
]

watch(
  () => [
    state.tools,
    state.activeTools.library,
    state.activeTools.inspector,
    state.activeTools.editor,
    leftOpen.value,
    editorOpen.value,
    maximized.value,
  ] as const,
  () => {
    const activeIds: string[] = []
    if (leftOpen.value && !maximized.value) {
      if (state.activeTools.library) activeIds.push(state.activeTools.library)
      if (state.activeTools.inspector) activeIds.push(state.activeTools.inspector)
    }
    if (editorOpen.value && !maximized.value && state.activeTools.editor) {
      activeIds.push(state.activeTools.editor)
    }
    const known = new Set(state.tools.map((tool) => tool.id))
    for (const id of [...mountedTools]) {
      if (!known.has(id)) mountedTools.delete(id)
    }
    for (const id of activeIds) mountedTools.add(id)
  },
  { immediate: true },
)

watch(
  () => state.theme,
  (theme) => {
    emit('update:theme', theme)
    emit('theme-change', theme)
  },
)

const RUN_STATE_LABELS: Record<RunState, string> = {
  idle: '待运行',
  preparing: '准备中',
  ready: '就绪',
  running: '运行中',
  paused: '已暂停',
  stopped: '已停止',
  failed: '运行失败',
  disposed: '已关闭',
}

const DEPTH_LABELS = {
  basic: '基础仿真',
  standard: '标准仿真',
  advanced: '进阶仿真',
} as const

const LANGUAGE_LABELS: Record<Language, string> = {
  blocks: 'MicroBlocks',
  micropython: 'MicroPython',
  arduino: 'Arduino C++',
}

const runStateLabel = computed(() => RUN_STATE_LABELS[state.runState])

const selectedLabel = computed(() => {
  const selection = state.selection
  if (!selection) return null
  const node = findSceneNode(state.tree, selection)
  const label = node ? node.label : selection.deviceId
  return selection.portId ? `${label} · ${selection.portId}` : label
})

const canEditDesign = computed(() => {
  if (ctx.policy.readOnly) return false
  if (state.projectStatus === 'submitted') return false
  return (
    state.runState === 'idle' ||
    state.runState === 'ready' ||
    state.runState === 'stopped'
  )
})

const canSave = computed(
  () =>
    !ctx.policy.readOnly &&
    state.projectStatus !== 'submitted' &&
    state.saveStatus !== 'saving',
)

const hasAssignment = computed(() => ctx.policy.assignment !== undefined)

const canSubmit = computed(
  () =>
    hasAssignment.value &&
    !ctx.policy.readOnly &&
    state.projectStatus === 'editable' &&
    state.saveStatus !== 'saving',
)

interface PrimaryRunState {
  label: string
  icon: Component
  action: RunAction | null
  disabled: boolean
  title: string
  loading: boolean
}

const primaryRun = computed<PrimaryRunState>(() => {
  if (state.runState === 'running') {
    return {
      label: '暂停',
      icon: Pause,
      action: 'pause',
      disabled: runBusy.value,
      title: '暂停 (空格)',
      loading: runBusy.value,
    }
  }
  if (state.runState === 'paused') {
    return {
      label: '继续运行',
      icon: Play,
      action: 'resume',
      disabled: runBusy.value,
      title: '继续运行 (空格)',
      loading: runBusy.value,
    }
  }
  if (state.runState === 'preparing') {
    return {
      label: '准备中…',
      icon: Play,
      action: null,
      disabled: true,
      title: '正在准备仿真',
      loading: true,
    }
  }
  if (state.runState === 'failed') {
    return {
      label: '运行失败',
      icon: Play,
      action: null,
      disabled: true,
      title: '运行失败，请先停止仿真',
      loading: false,
    }
  }
  if (state.runState === 'disposed') {
    return {
      label: '已关闭',
      icon: Play,
      action: null,
      disabled: true,
      title: '仿真已关闭',
      loading: false,
    }
  }
  return {
    label: '运行',
    icon: Play,
    action: 'start',
    disabled: runBusy.value,
    title: '运行 (空格)',
    loading: runBusy.value,
  }
})

const canStep = computed(() => state.runState === 'paused' && !runBusy.value)
const stopping = ref(false)
const canStop = computed(() =>
  !stopping.value && ['preparing', 'running', 'paused', 'failed'].includes(state.runState),
)
const canRestart = computed(
  () =>
    !runBusy.value &&
    (state.runState === 'running' ||
      state.runState === 'paused' ||
      state.runState === 'stopped'),
)

const avatarText = computed(() => {
  const name = state.identityName.trim()
  return name.length > 0 ? name.slice(0, 1) : '—'
})

const programLanguageLabel = computed(() => {
  if (state.design.programs.length === 0) return '未添加程序'
  const labels = new Set(
    state.design.programs.map((program) => LANGUAGE_LABELS[program.activeLanguage]),
  )
  return [...labels].join(' / ')
})

const depthLabel = computed(() => DEPTH_LABELS[state.design.depth])
const readingTime = computed(() =>
  state.lastRun ? state.lastRunTime : state.signalTime,
)

async function runAction(action: RunAction): Promise<void> {
  if (stopping.value || (runBusy.value && action !== 'stop')) return
  if (action === 'stop') stopping.value = true
  else runBusy.value = true
  try {
    await instance.control(action)
  } catch (error) {
    instance.notify(errorMessage(error), 'error')
  } finally {
    if (action === 'stop') stopping.value = false
    else runBusy.value = false
  }
}

function triggerPrimary(): void {
  const run = primaryRun.value
  if (run.action && !run.disabled) void runAction(run.action)
}

function doUndo(): void {
  if (!canEditDesign.value) return
  try {
    instance.undo()
  } catch (error) {
    instance.notify(errorMessage(error), 'error')
  }
}

function doRedo(): void {
  if (!canEditDesign.value) return
  try {
    instance.redo()
  } catch (error) {
    instance.notify(errorMessage(error), 'error')
  }
}

function requestSave(): void {
  if (!canSave.value) return
  emit('save')
}

function requestSubmit(): void {
  if (!canSubmit.value) return
  emit('submit')
}

function onThemeToggle(theme: ThemeName): void {
  instance.setTheme(theme)
}

function setCameraMode(mode: 'orbit' | 'pan'): void {
  if (cameraMode.value === mode) return
  cameraMode.value = mode
  try {
    instance.setViewCameraMode(mode)
  } catch (error) {
    instance.notify(errorMessage(error), 'error')
  }
}

function zoomView(factor: number): void {
  try {
    instance.zoomView(factor)
  } catch (error) {
    instance.notify(errorMessage(error), 'error')
  }
}

function presetView(preset: 'top' | 'front' | 'side'): void {
  try {
    instance.setViewPreset(preset)
  } catch (error) {
    instance.notify(errorMessage(error), 'error')
  }
}

function resetView(): void {
  try {
    instance.resetView()
  } catch (error) {
    instance.notify(errorMessage(error), 'error')
  }
}

function retryView(): void {
  void instance.loadView()
}

function toggleMaximize(): void {
  maximized.value = !maximized.value
}

function toggleDebug(): void {
  debugOpen.value = !debugOpen.value
}

function onDebugOpenRequest(): void {
  debugOpen.value = true
}

function onLeftCollapsed(collapsed: boolean): void {
  if (maximized.value) return
  leftOpen.value = !collapsed
}

function onRightCollapsed(collapsed: boolean): void {
  if (maximized.value) return
  rightOpen.value = !collapsed
}

function onDebugResize(value: number): void {
  if (maximized.value || !debugOpen.value) return
  debugHeight.value = value
}

function handleDiagnosticOpen(payload: DiagnosticOpenEvent): void {
  instance.openDiagnostic(payload)
  emit('diagnostic-open', payload)
}

function toggleEditor(open: boolean): void {
  if (open && editorTools.value.length === 0) return
  editorOpen.value = open
}

function toggleGuidePanel(): void {
  if (!rightOpen.value) {
    rightOpen.value = true
    rightTab.value = 'guide'
    return
  }
  if (rightTab.value !== 'guide' && hasAssistant.value) {
    rightTab.value = 'guide'
    return
  }
  rightOpen.value = false
}

function onRightTab(value: string): void {
  if (value === 'guide' || value === 'assistant') {
    if (value === 'assistant' && !hasAssistant.value) return
    rightTab.value = value
  }
}

const sceneEl = ref<HTMLElement | null>(null)
let scenePointer: { id: number; x: number; y: number } | null = null

function onScenePointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  scenePointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
}

function onScenePointerUp(event: PointerEvent): void {
  const start = scenePointer
  if (!start || start.id !== event.pointerId) return
  scenePointer = null
  if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return
  const host = sceneEl.value
  if (!host) return
  const rect = host.getBoundingClientRect()
  try {
    const hit = ctx.view.pick({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    })
    if (!hit) {
      instance.select(null)
      return
    }
    const target: Target = { deviceId: hit.deviceId, partPath: [...hit.partPath] }
    if (hit.portId !== undefined) target.portId = hit.portId
    instance.select(target)
  } catch (error) {
    instance.notify(errorMessage(error), 'error')
  }
}

function onScenePointerCancel(): void {
  scenePointer = null
}

function openNote(): void {
  noteDraft.value = state.note
  noteOpen.value = true
}

function buildReadingLine(): string | null {
  if (state.signals.length === 0) return null
  const parts = [formatSimulationClock(readingTime.value)]
  const selected = buildChannelCatalog(state.selectedChannels, state.channelUnits, {
    design: state.design,
    definitions: ctx.definitions.list(),
  })
  const samples = new Map(state.signals.map(({ channelId, sample }) => [channelId, sample]))
  for (const channel of selected) parts.push(formatChannelSummary(channel, samples.get(channel.id)))
  return parts.length > 1 ? parts.join('　') : null
}

function insertReading(): void {
  const line = buildReadingLine()
  if (!line) {
    instance.notify('当前没有可插入的读数', 'error')
    return
  }
  noteDraft.value = noteDraft.value.length > 0 ? `${noteDraft.value}\n${line}` : line
}

function saveNote(): void {
  instance.saveNote(noteDraft.value)
  emit('note-save', noteDraft.value)
  noteOpen.value = false
  instance.notify('实验记录已保存')
}

function isTextInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  )
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (isTextInput(target)) return true
  return target.closest('button, [role="button"], a[href], [contenteditable="true"]') !== null
}

function onKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
    event.preventDefault()
    if (noteOpen.value) saveNote()
    else requestSave()
    return
  }
  if (noteOpen.value || helpOpen.value) return

  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'z') {
    if (isTextInput(event.target)) return
    event.preventDefault()
    if (event.shiftKey) doRedo()
    else doUndo()
    return
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'y') {
    if (isTextInput(event.target)) return
    event.preventDefault()
    doRedo()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return

  if (event.key === 'Escape') {
    if (maximized.value) {
      maximized.value = false
      return
    }
    if (editorOpen.value && editorTools.value.length > 0) {
      editorOpen.value = false
      return
    }
    if (state.selection !== null) {
      instance.select(null)
    }
    return
  }

  if (event.key.toLowerCase() === 'f' && !isTextInput(event.target)) {
    event.preventDefault()
    resetView()
    return
  }
  if (isInteractiveTarget(event.target)) return

  if (event.code === 'Space') {
    event.preventDefault()
    triggerPrimary()
    return
  }
  if (event.key === 'ArrowRight') {
    if (canStep.value) {
      event.preventDefault()
      void runAction('step')
    }
  }
}

function updateWindowSize(): void {
  windowHeight.value = window.innerHeight
}

onMounted(() => {
  updateWindowSize()
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', updateWindowSize)
  if (window.innerWidth < 1200) leftSize.value = 204
  if (window.innerWidth < 1100) leftOpen.value = false
  if (window.innerWidth < 850) rightOpen.value = false
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', updateWindowSize)
  props.instance.dispose()
})
</script>

<template>
  <main class="wb-root">
    <header v-if="!maximized" class="wb-header">
      <UiToolButton v-if="showBack" label="返回" @click="emit('leave')">
        <ArrowLeft :size="18" aria-hidden="true" />
      </UiToolButton>
      <div class="wb-brand">
        <b aria-hidden="true"><Box :size="22" :stroke-width="2.2" /></b>
        <span>Edu-3D-Lab</span>
      </div>
      <template v-if="state.contextLabel">
        <span class="wb-divider"></span>
        <span class="wb-crumb">{{ state.contextLabel }}</span>
        <ChevronRight class="wb-crumb" :size="15" aria-hidden="true" />
      </template>
      <strong class="wb-project" :title="state.projectTitle">{{ state.projectTitle }}</strong>
      <div class="wb-fill"></div>
      <span v-if="state.projectStatus === 'submitted'" class="wb-badge">
        <LockKeyhole :size="14" aria-hidden="true" />已提交
      </span>
      <span v-else-if="ctx.policy.readOnly" class="wb-badge">
        <LockKeyhole :size="14" aria-hidden="true" />只读
      </span>
      <slot name="project-actions" />
      <UiToolButton label="撤销 (Ctrl+Z)" :disabled="!canEditDesign" @click="doUndo">
        <Undo2 :size="16" aria-hidden="true" />
      </UiToolButton>
      <UiToolButton
        label="重做 (Ctrl+Shift+Z)"
        :disabled="!canEditDesign"
        @click="doRedo"
      >
        <Redo2 :size="16" aria-hidden="true" />
      </UiToolButton>
      <UiButton
        variant="ghost"
        size="sm"
        class="wb-save-button"
        :disabled="!canSave"
        title="保存 (Ctrl + S)"
        @click="requestSave"
      >
        <UiSaveStatus :status="state.saveStatus" />
      </UiButton>
      <UiButton
        v-if="hasAssignment && state.projectStatus !== 'submitted'"
        variant="secondary"
        size="sm"
        :disabled="!canSubmit"
        @click="requestSubmit"
      >
        提交
      </UiButton>
      <span class="wb-divider"></span>
      <UiThemeToggle :model-value="state.theme" @update:model-value="onThemeToggle" />
      <UiToolButton label="操作帮助" @click="helpOpen = true">
        <CircleHelp :size="18" aria-hidden="true" />
      </UiToolButton>
      <div class="wb-avatar" :title="state.identityName">{{ avatarText }}</div>
    </header>

    <nav v-if="!maximized" class="wb-nav" aria-label="工作台工具栏">
      <div class="wb-mode">
        <UiToolButton
          :label="leftOpen ? '收起左栏' : '展开左栏'"
          @click="leftOpen = !leftOpen"
        >
          <component
            :is="leftOpen ? PanelLeftClose : PanelLeftOpen"
            :size="18"
            aria-hidden="true"
          />
        </UiToolButton>
        <UiButton variant="ghost" :pressed="!editorOpen" @click="toggleEditor(false)">
          <Box :size="17" aria-hidden="true" />
          三维场景
        </UiButton>
        <UiButton
          variant="ghost"
          :pressed="editorOpen"
          :disabled="editorTools.length === 0"
          :title="editorTools.length ? editorTools.map(tool => tool.title).join('、') : '当前实验未提供工具'"
          @click="toggleEditor(true)"
        >
          <Wrench :size="17" aria-hidden="true" />
          实验工具
        </UiButton>
      </div>
      <div class="wb-run">
        <UiButton
          class="wb-run-primary"
          variant="primary"
          :loading="primaryRun.loading"
          :disabled="primaryRun.disabled"
          :title="primaryRun.title"
          @click="triggerPrimary"
        >
          <component
            :is="primaryRun.icon"
            :size="15"
            fill="currentColor"
            aria-hidden="true"
          />
          {{ primaryRun.label }}
        </UiButton>
        <UiToolButton
          label="单步"
          title="单步 (→)"
          :disabled="!canStep"
          @click="runAction('step')"
        >
          <StepForward :size="17" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton label="停止并复位" :disabled="!canStop" @click="runAction('stop')">
          <Square :size="15" fill="currentColor" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton label="重新运行" :disabled="!canRestart" @click="runAction('restart')">
          <RotateCcw :size="17" aria-hidden="true" />
        </UiToolButton>
        <span class="wb-divider"></span>
        <span class="wb-clock">
          <Timer :size="16" aria-hidden="true" />
          {{ formatSimulationClock(state.time) }}
        </span>
      </div>
      <div class="wb-aux">
        <UiButton variant="ghost" @click="openNote">
          <NotepadText :size="16" aria-hidden="true" />
          实验记录
        </UiButton>
        <UiButton variant="ghost" :pressed="rightOpen" @click="toggleGuidePanel">
          <BookOpen :size="16" aria-hidden="true" />
          实验指导
        </UiButton>
      </div>
    </nav>

    <div class="wb-body">
      <SplitPane
        class="wb-split-left"
        direction="horizontal"
        :size="leftSize"
        :min="185"
        :max="315"
        :second-min="420"
        collapsible
        :collapsed="!leftOpen || maximized"
        :disabled="maximized"
        separator-label="调整左侧面板宽度"
        collapse-label="收起左栏"
        expand-label="展开左栏"
        @update:size="leftSize = $event"
        @update:collapsed="onLeftCollapsed"
      >
        <template #first>
          <aside class="wb-left">
            <div class="wb-tree-slot">
              <SceneTree :instance="instance" />
            </div>
            <ParametersPanel :instance="instance" />
            <section v-if="libraryTools.length > 0" class="wb-tool-section">
              <div class="wb-cap wb-tool-cap">
                <h3 v-if="libraryTools.length === 1">
                  <Layers :size="16" aria-hidden="true" />
                  {{ libraryTools[0]?.title }}
                </h3>
                <UiTabs
                  v-else
                  :tabs="libraryTabs"
                  :model-value="state.activeTools.library ?? ''"
                  variant="underline"
                  size="sm"
                  aria-label="工具库工具"
                  @update:model-value="instance.setActiveTool('library', $event)"
                />
              </div>
              <div class="wb-tool-body">
                <div
                  v-for="tool in libraryTools"
                  v-show="state.activeTools.library === tool.id"
                  :key="tool.id"
                  class="wb-tool-pane"
                >
                  <ToolHost
                    v-if="mountedTools.has(tool.id)"
                    :instance="instance"
                    :tool="tool"
                  />
                </div>
              </div>
            </section>
            <section v-if="inspectorTools.length > 0" class="wb-tool-section">
              <div class="wb-cap wb-tool-cap">
                <h3 v-if="inspectorTools.length === 1">
                  <Layers :size="16" aria-hidden="true" />
                  {{ inspectorTools[0]?.title }}
                </h3>
                <UiTabs
                  v-else
                  :tabs="inspectorTabs"
                  :model-value="state.activeTools.inspector ?? ''"
                  variant="underline"
                  size="sm"
                  aria-label="属性工具"
                  @update:model-value="instance.setActiveTool('inspector', $event)"
                />
              </div>
              <div class="wb-tool-body">
                <div
                  v-for="tool in inspectorTools"
                  v-show="state.activeTools.inspector === tool.id"
                  :key="tool.id"
                  class="wb-tool-pane"
                >
                  <ToolHost
                    v-if="mountedTools.has(tool.id)"
                    :instance="instance"
                    :tool="tool"
                  />
                </div>
              </div>
            </section>
          </aside>
        </template>

        <template #second>
          <SplitPane
            class="wb-split-right"
            direction="horizontal"
            reverse
            :size="rightSize"
            :min="245"
            :max="390"
            :second-min="360"
            collapsible
            :collapsed="!rightOpen || maximized"
            :disabled="maximized"
            separator-label="调整右侧面板宽度"
            collapse-label="收起右侧面板"
            expand-label="展开右侧面板"
            @update:size="rightSize = $event"
            @update:collapsed="onRightCollapsed"
          >
            <template #second>
              <SplitPane
                class="wb-split-middle"
                direction="vertical"
                reverse
                :size="debugSize"
                :min="debugMin"
                :max="debugMax"
                :second-min="180"
                :collapsed="maximized"
                :disabled="!debugOpen || maximized"
                separator-label="调整调试面板高度"
                @update:size="onDebugResize"
              >
                <template #second>
                  <div class="wb-upper">
                    <div class="wb-view">
                      <div
                        ref="sceneEl"
                        class="wb-scene"
                        @pointerdown="onScenePointerDown"
                        @pointerup="onScenePointerUp"
                        @pointercancel="onScenePointerCancel"
                      >
                        <slot name="viewport" />
                      </div>
                      <div class="wb-state" :class="`is-${state.runState}`">
                        <i aria-hidden="true"></i>
                        <span>{{ runStateLabel }}</span>
                        <span v-if="selectedLabel" class="wb-state-selection">
                          / {{ selectedLabel }}
                        </span>
                      </div>
                      <div class="wb-axis" title="俯视 / 正视 / 侧视">
                        <button
                          type="button"
                          class="wb-axis-btn is-x"
                          title="侧视"
                          aria-label="侧视"
                          @click="presetView('side')"
                        >
                          X
                        </button>
                        <button
                          type="button"
                          class="wb-axis-btn is-y"
                          title="俯视"
                          aria-label="俯视"
                          @click="presetView('top')"
                        >
                          Y
                        </button>
                        <button
                          type="button"
                          class="wb-axis-btn is-z"
                          title="正视"
                          aria-label="正视"
                          @click="presetView('front')"
                        >
                          Z
                        </button>
                      </div>
                      <div class="wb-overlay wb-viewtools" role="toolbar" aria-label="视图工具">
                        <UiToolButton
                          label="拖动旋转"
                          :pressed="cameraMode === 'orbit'"
                          @click="setCameraMode('orbit')"
                        >
                          <Rotate3D :size="17" aria-hidden="true" />
                        </UiToolButton>
                        <UiToolButton
                          label="平移视角"
                          :pressed="cameraMode === 'pan'"
                          @click="setCameraMode('pan')"
                        >
                          <Hand :size="17" aria-hidden="true" />
                        </UiToolButton>
                        <span class="wb-divider"></span>
                        <UiToolButton label="放大" @click="zoomView(0.84)">
                          <Plus :size="17" aria-hidden="true" />
                        </UiToolButton>
                        <UiToolButton label="缩小" @click="zoomView(1.19)">
                          <Minus :size="17" aria-hidden="true" />
                        </UiToolButton>
                        <UiToolButton label="恢复视角 (F)" @click="resetView">
                          <Focus :size="17" aria-hidden="true" />
                        </UiToolButton>
                      </div>
                      <div class="wb-overlay wb-extend">
                        <UiToolButton
                          :label="maximized ? '还原场景' : '最大化场景'"
                          @click="toggleMaximize"
                        >
                          <component
                            :is="maximized ? Minimize : Maximize"
                            :size="17"
                            aria-hidden="true"
                          />
                        </UiToolButton>
                      </div>
                      <div v-if="maximized" class="wb-overlay wb-mini">
                        <UiButton
                          variant="primary"
                          size="sm"
                          :loading="primaryRun.loading"
                          :disabled="primaryRun.disabled"
                          :title="primaryRun.title"
                          @click="triggerPrimary"
                        >
                          <component
                            :is="primaryRun.icon"
                            :size="15"
                            fill="currentColor"
                            aria-hidden="true"
                          />
                          {{ primaryRun.label }}
                        </UiButton>
                        <UiToolButton
                          label="单步"
                          size="sm"
                          :disabled="!canStep"
                          @click="runAction('step')"
                        >
                          <StepForward :size="16" aria-hidden="true" />
                        </UiToolButton>
                        <span class="wb-clock">
                          <Timer :size="15" aria-hidden="true" />
                          {{ formatSimulationClock(state.time) }}
                        </span>
                      </div>
                      <div v-if="state.viewError" class="wb-view-error">
                        <UiErrorState
                          title="三维场景加载失败"
                          :message="state.viewError"
                          retry-label="重试"
                          @retry="retryView"
                        />
                      </div>
                    </div>

                    <div
                      v-show="editorOpen && !maximized && editorTools.length > 0"
                      class="wb-editor"
                    >
                      <div class="wb-cap wb-editor-cap">
                        <h3 v-if="editorTools.length === 1">
                          <Wrench :size="17" aria-hidden="true" />
                          {{ editorTools[0]?.title }}
                        </h3>
                        <UiTabs
                          v-else
                          :tabs="editorTabs"
                          :model-value="state.activeTools.editor ?? ''"
                          variant="underline"
                          size="sm"
                          aria-label="程序工具"
                          @update:model-value="instance.setActiveTool('editor', $event)"
                        />
                        <UiToolButton label="收起实验工具" size="sm" @click="editorOpen = false">
                          <X :size="16" aria-hidden="true" />
                        </UiToolButton>
                      </div>
                      <div class="wb-editor-body">
                        <div
                          v-for="tool in editorTools"
                          v-show="state.activeTools.editor === tool.id"
                          :key="tool.id"
                          class="wb-tool-pane"
                        >
                          <ToolHost
                            v-if="mountedTools.has(tool.id)"
                            :instance="instance"
                            :tool="tool"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </template>
                <template #first>
                  <DebugPanel
                    :instance="instance"
                    :open="debugOpen"
                    @toggle="toggleDebug"
                    @open-request="onDebugOpenRequest"
                    @diagnostic-open="handleDiagnosticOpen"
                  />
                </template>
              </SplitPane>
            </template>

            <template #first>
              <aside class="wb-right">
                <div class="wb-cap wb-right-cap">
                  <h3>
                    <component
                      :is="rightTab === 'assistant' ? Bot : BookOpen"
                      :size="18"
                      aria-hidden="true"
                    />
                    {{ rightTab === 'assistant' ? 'AI 助手' : '实验指导' }}
                  </h3>
                  <UiToolButton label="收起右侧面板" @click="rightOpen = false">
                    <PanelRightClose :size="16" aria-hidden="true" />
                  </UiToolButton>
                </div>
                <div v-if="hasAssistant" class="wb-right-tabs">
                  <UiTabs
                    :tabs="rightTabs"
                    :model-value="rightTab"
                    variant="underline"
                    size="sm"
                    aria-label="右侧面板"
                    @update:model-value="onRightTab"
                  />
                </div>
                <div class="wb-right-body">
                  <div v-show="rightTab === 'guide'" class="wb-right-pane">
                    <ToolHost
                      v-if="guideTool && state.viewReady"
                      :key="guideTool.id"
                      :instance="instance"
                      :tool="guideTool"
                    />
                    <ExperimentGuide v-else :instance="instance" @record="openNote" />
                  </div>
                  <div
                    v-if="hasAssistant"
                    v-show="rightTab === 'assistant'"
                    class="wb-right-pane wb-assistant-pane"
                  >
                    <slot name="assistant" />
                  </div>
                </div>
              </aside>
            </template>
          </SplitPane>
        </template>
      </SplitPane>
    </div>

    <footer v-if="!maximized" class="wb-footer">
      <span><Layers :size="14" aria-hidden="true" />{{ state.design.devices.length }} 个设备</span>
      <i aria-hidden="true"></i>
      <span><Code2 :size="14" aria-hidden="true" />{{ programLanguageLabel }}</span>
      <i aria-hidden="true"></i>
      <span>{{ depthLabel }}</span>
      <div class="wb-fill"></div>
      <span>
        <Mouse :size="14" aria-hidden="true" />
        拖动{{ cameraMode === 'pan' ? '平移' : '旋转' }}　滚轮缩放
      </span>
      <UiButton variant="ghost" size="sm" @click="helpOpen = true">
        <Keyboard :size="15" aria-hidden="true" />
        快捷键
      </UiButton>
    </footer>

    <UiDialog v-model="helpOpen" title="操作帮助" size="sm">
      <div class="wb-help">
        <p>拖动旋转或平移三维场景，滚轮缩放。点击坐标轴切换视角，按 F 恢复基准视角。</p>
        <ul>
          <li>运行 / 暂停 <kbd>空格</kbd></li>
          <li>暂停时单步 <kbd>→</kbd></li>
          <li>恢复视角 <kbd>F</kbd></li>
          <li>保存 <kbd>Ctrl + S</kbd></li>
          <li>撤销 <kbd>Ctrl + Z</kbd></li>
          <li>重做 <kbd>Ctrl + Shift + Z</kbd></li>
          <li>退出最大化或关闭浮层 <kbd>Esc</kbd></li>
        </ul>
      </div>
    </UiDialog>

    <UiDialog v-model="noteOpen" title="实验记录" size="md">
      <UiTextarea
        v-model="noteDraft"
        label="实验记录内容"
        placeholder="记录实验现象、读数和分析过程…"
        :rows="10"
      />
      <template #actions>
        <UiButton variant="ghost" @click="insertReading">
          <NotebookPen :size="15" aria-hidden="true" />
          插入当前读数
        </UiButton>
        <UiButton variant="primary" @click="saveNote">保存记录</UiButton>
      </template>
    </UiDialog>

    <div v-if="state.toast" class="wb-toast" :class="`is-${state.toast.tone}`" role="status">
      {{ state.toast.message }}
    </div>
  </main>
</template>

<style>
.wb-root {
  height: 100dvh;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--ui-color-surface);
  color: var(--ui-color-text);
  font-family: var(--ui-font-family);
  font-size: var(--ui-font-size-base);
  font-variant-numeric: tabular-nums;
  user-select: none;
}

.wb-root input,
.wb-root textarea {
  user-select: text;
}

.wb-fill {
  flex: 1 1 auto;
  min-width: 0;
}

.wb-divider {
  width: 1px;
  height: 19px;
  flex: none;
  margin: 0 8px;
  background: var(--ui-color-border);
}

.wb-header,
.wb-nav,
.wb-footer {
  display: flex;
  align-items: center;
  flex: none;
  border-bottom: 1px solid var(--ui-color-border);
}

.wb-header {
  height: 60px;
  gap: 7px;
  padding: 0 18px;
  background: var(--ui-color-surface);
}

.wb-brand {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-right: 3px;
  color: var(--ui-color-text-strong);
  font-size: 18px;
  font-weight: 740;
  letter-spacing: -0.5px;
  white-space: nowrap;
}

.wb-brand b {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--ui-color-accent-solid);
  color: var(--ui-color-text-on-accent);
}

.wb-brand svg {
  width: 23px;
  height: 23px;
  stroke-width: 2.2;
}

.wb-crumb {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-md);
  white-space: nowrap;
}

.wb-project {
  min-width: 0;
  max-width: 36vw;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-base);
  font-weight: 620;
}

.wb-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 550;
  white-space: nowrap;
}

.wb-avatar {
  display: grid;
  place-items: center;
  width: 31px;
  height: 31px;
  flex: none;
  margin-left: 4px;
  border-radius: 50%;
  background: var(--ui-color-accent-soft);
  color: var(--ui-color-accent);
  font-size: var(--ui-font-size-md);
  font-weight: 650;
}

.wb-save-button {
  min-width: 86px;
}

.wb-nav {
  position: relative;
  justify-content: space-between;
  height: 53px;
  padding: 0 15px;
  background: var(--ui-color-surface);
}

.wb-mode,
.wb-run,
.wb-aux {
  display: flex;
  align-items: center;
  gap: 4px;
}

.wb-run {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
}

.wb-run-primary {
  min-width: 102px;
  margin-right: 2px;
}

.wb-clock {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-md);
  font-weight: 560;
  letter-spacing: 0.25px;
  white-space: nowrap;
}

.wb-clock svg {
  color: var(--ui-color-text-muted);
}

.wb-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
}

.wb-left,
.wb-right {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--ui-color-surface);
}

.wb-left {
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.wb-tree-slot {
  display: flex;
  flex-direction: column;
  flex: 0 1 31%;
  min-height: 136px;
}

.wb-right-cap {
  flex: none;
  border-bottom: 1px solid var(--ui-color-border-subtle);
  padding: 0 18px;
}

.wb-right-cap h3 svg {
  color: var(--ui-color-accent);
}

.wb-right-tabs {
  flex: none;
  padding: 0 12px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
}

.wb-right-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
}

.wb-right-pane {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.wb-assistant-pane {
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.wb-upper {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

.wb-view {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  isolation: isolate;
  background: var(--ui-color-surface-strong);
}

.wb-scene {
  position: absolute;
  inset: 0;
}

.wb-scene canvas {
  display: block;
  cursor: grab;
}

.wb-scene canvas:active {
  cursor: grabbing;
}

.wb-state {
  position: absolute;
  top: 16px;
  left: 16px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  max-width: min(60%, 360px);
  white-space: nowrap;
  padding: 6px 10px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface);
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
  font-weight: 550;
  pointer-events: none;
  box-shadow: var(--ui-shadow-sm);
}

.wb-state i {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--ui-color-warning);
}

.wb-state.is-running i {
  background: var(--ui-color-success);
}

.wb-state.is-stopped i,
.wb-state.is-idle i,
.wb-state.is-ready i,
.wb-state.is-disposed i {
  background: var(--ui-color-text-muted);
}

.wb-state.is-failed i {
  background: var(--ui-color-danger);
}

.wb-state-selection {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-color-text-muted);
  font-weight: 500;
}

.wb-axis {
  position: absolute;
  top: 17px;
  right: 16px;
  width: 72px;
  height: 70px;
}

.wb-axis-btn {
  position: absolute;
  width: 21px;
  height: 21px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--wb-axis-color);
  color: #ffffff;
  font-size: 10px;
  font-weight: 650;
  line-height: 1;
  box-shadow: 0 1px 2px rgba(20, 35, 60, 0.2);
  cursor: pointer;
  transition: filter var(--ui-duration-fast) var(--ui-ease-standard);
}

.wb-axis-btn:hover {
  filter: brightness(1.1);
}

.wb-axis-btn::after {
  content: '';
  position: absolute;
  width: 2px;
  height: 21px;
  background: var(--wb-axis-color);
  top: 19px;
  left: 9.5px;
  transform-origin: center -9px;
}

.wb-axis-btn.is-x {
  --wb-axis-color: #e76165;
  right: 1px;
  top: 40px;
}

.wb-axis-btn.is-x::after {
  transform: rotate(122deg);
}

.wb-axis-btn.is-y {
  --wb-axis-color: #24af78;
  left: 26px;
  top: 0;
}

.wb-axis-btn.is-z {
  --wb-axis-color: #3b7ada;
  left: 1px;
  top: 40px;
}

.wb-axis-btn.is-z::after {
  transform: rotate(-122deg);
}

.wb-overlay {
  position: absolute;
  display: flex;
  align-items: center;
  padding: 4px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-lg);
  background: var(--ui-color-surface);
  box-shadow: var(--ui-shadow-sm);
}

.wb-viewtools {
  bottom: 15px;
  left: 50%;
  transform: translateX(-50%);
  gap: 2px;
}

.wb-viewtools .wb-divider {
  margin: 0 3px;
}

.wb-extend {
  right: 15px;
  bottom: 15px;
  padding: 3px;
}

.wb-mini {
  top: 13px;
  left: 50%;
  transform: translateX(-50%);
  gap: 6px;
  padding: 4px 11px 4px 4px;
}

.wb-view-error {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--ui-color-surface);
}

.wb-editor {
  display: flex;
  flex-direction: column;
  flex: none;
  width: clamp(320px, 52%, 800px);
  min-height: 0;
  border-left: 1px solid var(--ui-color-border);
  background: var(--ui-color-surface);
}

.wb-editor-cap {
  flex: none;
  min-height: 46px;
  padding: 0 10px 0 15px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
}

.wb-editor-cap .ui-tabs {
  min-width: 0;
  flex: 1 1 auto;
}

.wb-editor-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.wb-cap {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 50px;
  padding: 0 17px;
  color: var(--ui-color-text-muted);
}

.wb-cap h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-base);
  font-weight: 640;
}

.wb-cap small {
  font-size: var(--ui-font-size-sm);
  white-space: nowrap;
}

.wb-tool-section {
  flex: 1 1 0;
  min-height: 160px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top: 1px solid var(--ui-color-border);
}

.wb-tool-cap {
  flex: none;
  min-height: 42px;
  padding: 0 12px;
}

.wb-tool-cap .ui-tabs {
  flex: 1 1 auto;
  min-width: 0;
}

.wb-tool-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.wb-tool-pane {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.wb-tool-host {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.wb-footer {
  height: 30px;
  padding: 0 16px;
  gap: 11px;
  border-top: 1px solid var(--ui-color-border);
  border-bottom: 0;
  color: var(--ui-color-text-muted);
  font-size: 11.5px;
  white-space: nowrap;
}

.wb-footer span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.wb-footer i {
  width: 1px;
  height: 11px;
  background: var(--ui-color-border);
}

.wb-toast {
  position: fixed;
  bottom: 48px;
  left: 50%;
  z-index: 15;
  transform: translateX(-50%);
  padding: 10px 17px;
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-tooltip-bg);
  color: #ffffff;
  font-size: var(--ui-font-size-md);
  box-shadow: var(--ui-shadow-md);
  pointer-events: none;
}

.wb-toast.is-error {
  background: var(--ui-color-danger-solid);
}

.wb-help p,
.wb-help li {
  margin: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-md);
  line-height: 1.75;
}

.wb-help ul {
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}

.wb-help li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 2px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
}

.wb-help kbd {
  flex: none;
  padding: 3px 6px;
  border-radius: 4px;
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text);
  font-family: var(--ui-font-family);
  font-size: var(--ui-font-size-sm);
}

@media (max-height: 850px) {
  .wb-header {
    height: 53px;
  }

  .wb-nav {
    height: 48px;
  }

  .wb-cap {
    min-height: 44px;
  }

  .wb-footer {
    height: 26px;
  }
}

@media (max-width: 1260px) {
  .wb-crumb {
    display: none;
  }

  .wb-run-primary {
    min-width: 86px;
    padding-inline: 10px;
  }
}

@media (max-width: 1100px) {
  .wb-nav {
    padding: 0 8px;
  }

  .wb-project {
    max-width: 24vw;
  }

  .wb-footer span:last-of-type {
    display: none;
  }
}

@media (max-width: 900px) {
  .wb-clock,
  .wb-run .wb-divider {
    display: none;
  }
}
</style>
