<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Image,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Terminal,
  X,
} from 'lucide-vue-next'
import {
  renderPng,
  SignalPlot,
  UiButton,
  UiDialog,
  UiEmptyState,
  UiInput,
  UiTabs,
  UiToolButton,
} from '@edu/ui'
import type {
  SignalSeries,
  SignalTimeWindow,
  UiTabItem,
} from '@edu/ui'
import type { Diagnostic, Id, Sample } from '@edu/contracts'
import type { WorkbenchInstance } from '../state'
import type { DiagnosticOpenEvent } from '../host'
import type { ChannelInfo } from '../debug/signal-labels'
import { diagnosticLocation, isDiagnosticStale } from '../debug/export'
import {
  buildChannelCatalog,
  channelUnitGroupKey,
  channelUnitGroupLabel,
  formatChannelReading,
  recommendDefaultChannels,
} from '../debug/signal-labels'
import { errorMessage, formatSimulationClock, safeFilename } from '../format'
import ToolHost from './ToolHost.vue'

const props = defineProps<{
  instance: WorkbenchInstance
  open: boolean
}>()

const emit = defineEmits<{
  toggle: []
  'open-request': []
  'diagnostic-open': [payload: DiagnosticOpenEvent]
}>()

const state = props.instance.state
const ctx = props.instance.ctx
const activeTab = ref('plot')
const activatedTools = reactive(new Set<string>())
const pngBusy = ref(false)
const csvBusy = ref(false)
const userAdjusted = ref(false)
const pickerOpen = ref(false)
const channelQuery = ref('')
const selection = ref<Id[]>([])
const selectionMode = ref<'auto' | 'manual'>('auto')
const recommendedIds = ref<Id[]>([])

const MAX_SERIES = 8
const SERIES_GROUP_ORDER = ['V', 'A', 'rad/s', 'rad', 'm/s', 'm', 'N·m', 'Ω', '']

const debugTools = computed(() => state.tools.filter((tool) => tool.slot === 'debug'))

const tabs = computed<UiTabItem[]>(() => {
  const consoleTab: UiTabItem = { id: 'console', label: '控制台', icon: Terminal }
  if (state.diagnostics.length) consoleTab.badge = state.diagnostics.length
  const list: UiTabItem[] = [
    { id: 'plot', label: '数据曲线', icon: Activity },
    consoleTab,
  ]
  for (const tool of debugTools.value) {
    list.push({ id: tool.id, label: tool.title })
  }
  return list
})

function selectTab(id: string): void {
  activeTab.value = id
  if (!props.open) emit('open-request')
}

watch(
  activeTab,
  (id) => {
    if (debugTools.value.some((tool) => tool.id === id)) {
      activatedTools.add(id)
    }
  },
  { immediate: true },
)

watch(debugTools, (tools) => {
  const ids = new Set(tools.map((tool) => tool.id))
  for (const id of [...activatedTools]) {
    if (!ids.has(id)) activatedTools.delete(id)
  }
  if (
    activeTab.value !== 'plot' &&
    activeTab.value !== 'console' &&
    !ids.has(activeTab.value)
  ) {
    activeTab.value = 'plot'
  }
})

const catalog = computed<ChannelInfo[]>(() =>
  buildChannelCatalog(state.channelIds, state.channelUnits, {
    design: state.design,
    definitions: ctx.definitions.list(),
  }),
)

const catalogById = computed(() => {
  const map = new Map<Id, ChannelInfo>()
  for (const info of catalog.value) map.set(info.id, info)
  return map
})

const selectedInfos = computed<ChannelInfo[]>(() => {
  const map = catalogById.value
  const list: ChannelInfo[] = []
  for (const id of selection.value) {
    const info = map.get(id)
    if (info) list.push(info)
  }
  return list
})

const selectedSet = computed(() => new Set(selection.value))

const recommendedInfos = computed<ChannelInfo[]>(() => {
  const map = catalogById.value
  const list: ChannelInfo[] = []
  for (const id of recommendedIds.value) {
    const info = map.get(id)
    if (info) list.push(info)
  }
  return list
})

const readouts = computed(() => {
  const infos = selectedInfos.value
  const wanted = new Set(infos.map((info) => info.id))
  const samples = new Map<Id, Sample>()
  for (const reading of state.signals) {
    if (wanted.has(reading.channelId)) samples.set(reading.channelId, reading.sample)
  }
  const hasRunData = state.runId !== null || state.lastRun || state.signals.length > 0
  return infos.map((info, index) => {
    if (!hasRunData) {
      return { info, index, text: '—', unit: '', missing: true }
    }
    const display = formatChannelReading(info, samples.get(info.id))
    return {
      info,
      index,
      text: display.missing ? '缺测' : display.text,
      unit: display.missing ? '' : display.unit,
      missing: display.missing,
    }
  })
})

const series = computed<SignalSeries[]>(() => {
  void state.dataVersion
  return selectedInfos.value.map((info) => ({
    id: info.id,
    label: info.label,
    unit: info.displayUnit,
    samples: props.instance.getChannelSamples(info.id),
  }))
})

const cursorTime = computed(() => (state.lastRun ? state.lastRunTime : state.signalTime))
const plotAriaLabel = computed(() => {
  const labels = selectedInfos.value.map((info) =>
    info.displayUnit.length > 0 ? `${info.label}（${info.displayUnit}）` : info.label,
  )
  return labels.length > 0 ? `采样数据曲线：${labels.join('、')}` : '采样数据曲线'
})

function sameSelection(a: readonly Id[], b: readonly Id[]): boolean {
  if (a.length !== b.length) return false
  return a.every((id, index) => id === b[index])
}

function collectValidIds(): Set<Id> {
  const valid = new Set<Id>()
  for (const reading of state.signals) {
    if (reading.sample.valid) valid.add(reading.channelId)
  }
  return valid
}

function computeRecommended(): Id[] {
  const valid = collectValidIds()
  return recommendDefaultChannels(catalog.value, {
    isValid: (id) => valid.has(id),
    max: 3,
  })
}

function applyRecommended(): void {
  const recommended = computeRecommended()
  recommendedIds.value = recommended
  if (selectionMode.value !== 'auto') return
  if (!sameSelection(selection.value, recommended)) selection.value = recommended
}

watch(
  () => state.runId,
  () => {
    selectionMode.value = 'auto'
    selection.value = []
  },
)

watch(
  catalog,
  () => {
    if (selectionMode.value === 'auto') {
      applyRecommended()
      return
    }
    const known = new Set(catalog.value.map((info) => info.id))
    const pruned = selection.value.filter((id) => known.has(id))
    if (pruned.length !== selection.value.length) selection.value = pruned
    recommendedIds.value = computeRecommended()
  },
  { immediate: true },
)

watch(
  () => state.dataVersion,
  () => {
    if (state.signals.length === 0) return
    if (selectionMode.value === 'auto' && selection.value.length === 0) {
      applyRecommended()
      return
    }
    if (recommendedIds.value.length === 0) recommendedIds.value = computeRecommended()
  },
)

watch(
  selection,
  (ids) => {
    props.instance.setSelectedChannels(ids)
  },
  { immediate: true },
)

watch(pickerOpen, (open) => {
  if (!open) channelQuery.value = ''
})

function removeChannel(channelId: Id): void {
  selectionMode.value = 'manual'
  selection.value = selection.value.filter((id) => id !== channelId)
}

function resetRecommended(): void {
  selectionMode.value = 'auto'
  applyRecommended()
}

function toggleChannel(info: ChannelInfo): void {
  if (selectedSet.value.has(info.id)) {
    removeChannel(info.id)
    return
  }
  const current = selectedInfos.value
  const activeUnit = current[0] ? channelUnitGroupKey(current[0]) : null
  if (activeUnit !== null && activeUnit !== channelUnitGroupKey(info)) {
    selectionMode.value = 'manual'
    selection.value = [info.id]
    return
  }
  if (current.length >= MAX_SERIES) {
    props.instance.notify(`最多同时对照 ${MAX_SERIES} 条曲线`, 'info')
    return
  }
  selectionMode.value = 'manual'
  selection.value = [...selection.value.filter((id) => id !== info.id), info.id]
}

function chipStyle(index: number): Record<string, string> {
  return { '--wb-series-color': `var(--ui-channel-${(index % 8) + 1})` }
}

const focusUnitKey = computed(() => {
  const selected = selectedInfos.value[0]
  if (selected) return channelUnitGroupKey(selected)
  const recommended = recommendedInfos.value[0]
  if (recommended) return channelUnitGroupKey(recommended)
  const first = catalog.value[0]
  return first ? channelUnitGroupKey(first) : ''
})

const pickerDescription = computed(() => {
  const selected = selectedInfos.value[0]
  if (selected) {
    return `当前量纲：${channelUnitGroupLabel(selected.unit)}。选择其他量纲的通道会替换当前曲线。`
  }
  return '同一张图只比较相同量纲的信号；选择其他量纲的通道会替换当前曲线。'
})

interface PickerGroup {
  key: string
  label: string
  items: ChannelInfo[]
}

function groupRank(key: string): number {
  const index = SERIES_GROUP_ORDER.indexOf(key)
  return index < 0 ? SERIES_GROUP_ORDER.length : index
}

const pickerGroups = computed<PickerGroup[]>(() => {
  const tokens = channelQuery.value
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0)
  const groups = new Map<string, ChannelInfo[]>()
  for (const info of catalog.value) {
    if (tokens.length > 0 && !tokens.every((token) => info.searchText.includes(token))) continue
    const key = channelUnitGroupKey(info)
    const list = groups.get(key)
    if (list) list.push(info)
    else groups.set(key, [info])
  }
  const keys = [...groups.keys()].sort((a, b) => {
    if (a === focusUnitKey.value) return -1
    if (b === focusUnitKey.value) return 1
    return groupRank(a) - groupRank(b)
  })
  return keys.map((key) => ({
    key,
    label: channelUnitGroupLabel(key),
    items: groups.get(key) ?? [],
  }))
})

function fittedView(): SignalTimeWindow {
  const coverage = state.coverage
  if (!coverage) return { start: 0, end: 1 }
  if (coverage.end > coverage.start) {
    return { start: coverage.start, end: coverage.end }
  }
  if (coverage.start === 0) return { start: 0, end: 1 }
  return { start: coverage.start - 0.5, end: coverage.end + 0.5 }
}

const plotView = ref<SignalTimeWindow>(fittedView())

watch(
  () => state.dataVersion,
  () => {
    if (userAdjusted.value) return
    plotView.value = fittedView()
  },
)

watch(
  () => state.runId,
  () => {
    userAdjusted.value = false
    plotView.value = fittedView()
  },
)

function updateView(view: SignalTimeWindow): void {
  plotView.value = view
  const fit = fittedView()
  userAdjusted.value = !(view.start === fit.start && view.end === fit.end)
}

function resetPlotView(): void {
  userAdjusted.value = false
  plotView.value = fittedView()
}

const canExport = computed(
  () => state.runState === 'paused' || state.runState === 'stopped',
)
const hasChannels = computed(() => state.channelIds.length > 0)
const coverageText = computed(() => {
  const coverage = state.coverage
  if (!coverage) return ''
  return `${coverage.start.toFixed(2)}–${coverage.end.toFixed(2)} s`
})

const DOMAIN_LABELS: Record<Diagnostic['domain'], string> = {
  program: '程序',
  circuit: '电路',
  physics: '物理',
  scheduler: '调度',
}

interface ConsoleItem {
  id: string
  kind: 'log' | 'diagnostic'
  time: number
  label: string | null
  text: string
  note: string | null
  clickable: boolean
  diagnostic: Diagnostic | null
}

const consoleEntries = computed<ConsoleItem[]>(() => {
  const items: ConsoleItem[] = []
  state.logs.forEach((entry, index) => {
    items.push({
      id: `log-${index}-${entry.time}`,
      kind: 'log',
      time: entry.time,
      label: entry.boardId,
      text: entry.text,
      note: null,
      clickable: false,
      diagnostic: null,
    })
  })
  state.diagnostics.forEach((entry, index) => {
    const diagnostic = entry.diagnostic
    const stale = isDiagnosticStale(diagnostic, state.editSeq)
    const location = diagnosticLocation(diagnostic)
    let note: string | null = null
    if (diagnostic.source) {
      if (stale) {
        note = `源版本 #${diagnostic.source.editSeq}（当前 #${state.editSeq}）：${location ?? '未提供原始位置'}`
      } else {
        note = location
      }
    }
    items.push({
      id: `diagnostic-${diagnostic.id}-${index}`,
      kind: 'diagnostic',
      time: entry.time,
      label: DOMAIN_LABELS[diagnostic.domain],
      text: diagnostic.message,
      note,
      clickable: !stale && Boolean(diagnostic.source || diagnostic.target),
      diagnostic,
    })
  })
  return items.sort((a, b) => a.time - b.time)
})

function openDiagnostic(item: ConsoleItem): void {
  if (!item.clickable || !item.diagnostic) return
  emit('diagnostic-open', {
    diagnostic: item.diagnostic,
    stale: false,
    location: item.note,
  })
}

async function exportPng(): Promise<void> {
  if (!canExport.value || series.value.length === 0 || pngBusy.value) return
  pngBusy.value = true
  try {
    const selected = series.value.map((item) => item.id)
    const blob = await renderPng({
      mode: 'waveform',
      series: series.value,
      view: plotView.value,
      selected,
      title: `${state.projectTitle} - 数据曲线`,
      timeUnit: 's',
      theme: state.theme,
      cursorTime: cursorTime.value,
    })
    props.instance.downloadFile(
      `${safeFilename(state.projectTitle)}-数据曲线.png`,
      blob,
    )
    props.instance.notify('已导出 PNG 图表')
  } catch (error) {
    props.instance.notify(errorMessage(error), 'error')
  } finally {
    pngBusy.value = false
  }
}

async function exportCsv(): Promise<void> {
  if (!canExport.value || !hasChannels.value || csvBusy.value) return
  csvBusy.value = true
  try {
    await props.instance.exportCsv()
    props.instance.notify('已导出 CSV 采样数据')
  } catch (error) {
    props.instance.notify(errorMessage(error), 'error')
  } finally {
    csvBusy.value = false
  }
}
</script>

<template>
  <section class="wb-debug" :class="{ 'is-open': open }">
    <div class="wb-debug-bar">
      <UiTabs
        :tabs="tabs"
        :model-value="activeTab"
        variant="underline"
        size="sm"
        aria-label="调试面板"
        @update:model-value="selectTab"
      />
      <span v-if="state.lastRun" class="wb-last">上次运行</span>
      <span
        v-if="state.coverage"
        class="wb-coverage"
        title="当前采样缓冲区保留的仿真时间范围"
      >
        覆盖时段 {{ coverageText }}
      </span>
      <div class="wb-fill"></div>
      <UiToolButton
        label="导出 PNG 图表"
        :disabled="!canExport || !hasChannels || series.length === 0 || pngBusy"
        @click="exportPng"
      >
        <Image :size="15" aria-hidden="true" />
      </UiToolButton>
      <UiToolButton
        label="导出 CSV 数据"
        :disabled="!canExport || !hasChannels || csvBusy"
        @click="exportCsv"
      >
        <Download :size="15" aria-hidden="true" />
      </UiToolButton>
      <UiToolButton
        :label="open ? '收起调试面板' : '展开调试面板'"
        @click="emit('toggle')"
      >
        <component :is="open ? ChevronDown : ChevronUp" :size="17" aria-hidden="true" />
      </UiToolButton>
    </div>
    <div v-show="open" class="wb-debug-content">
      <div v-show="activeTab === 'plot'" class="wb-plot-pane">
        <div class="wb-plot-tools">
          <span class="wb-read-time" title="当前仿真时刻的读数">
            <Clock :size="13" aria-hidden="true" />
            <span>{{ state.lastRun ? '上次读数' : '当前读数' }}</span>
            <span class="wb-read-time-value">{{ formatSimulationClock(cursorTime) }}</span>
          </span>
          <div
            v-if="readouts.length > 0"
            class="wb-series-chips"
            role="group"
            aria-label="已选信号通道"
          >
            <div
              v-for="item in readouts"
              :key="item.info.id"
              class="wb-series-chip"
              :class="{ 'is-missing': item.missing }"
              :style="chipStyle(item.index)"
            >
              <span class="wb-chip-swatch" aria-hidden="true"></span>
              <span class="wb-chip-name" :title="item.info.label">{{ item.info.label }}</span>
              <span class="wb-chip-value">
                {{ item.text }}<small v-if="item.unit">{{ item.unit }}</small>
              </span>
              <button
                type="button"
                class="wb-chip-remove"
                :aria-label="`移除 ${item.info.label}`"
                title="移除该曲线"
                @click="removeChannel(item.info.id)"
              >
                <X :size="12" aria-hidden="true" />
              </button>
            </div>
          </div>
          <span v-else class="wb-series-empty">未选择通道</span>
          <span class="wb-plot-spacer" aria-hidden="true"></span>
          <UiButton
            size="sm"
            variant="secondary"
            aria-label="选择通道"
            :disabled="catalog.length === 0"
            @click="pickerOpen = true"
          >
            <SlidersHorizontal :size="14" aria-hidden="true" />
            选择通道
            <span v-if="catalog.length > 0" class="wb-channel-count">
              {{ selectedInfos.length }}/{{ catalog.length }}
            </span>
          </UiButton>
          <UiToolButton
            label="适应时间范围"
            size="sm"
            :disabled="!hasChannels"
            @click="resetPlotView"
          >
            <RotateCcw :size="15" aria-hidden="true" />
          </UiToolButton>
        </div>
        <SignalPlot
          class="wb-signal-plot"
          :series="series"
          :view="plotView"
          :cursor-time="cursorTime"
          time-unit="s"
          :show-legend="false"
          :aria-label="plotAriaLabel"
          @update:view="updateView"
        />
      </div>
      <div v-show="activeTab === 'console'" class="wb-console" role="log" aria-label="控制台">
        <UiEmptyState
          v-if="consoleEntries.length === 0"
          title="暂无输出"
          description="运行程序后在此查看日志与诊断。"
          :icon="Terminal"
        />
        <template v-else>
          <button
            v-for="item in consoleEntries"
            :key="item.id"
            type="button"
            class="wb-console-row"
            :class="{ 'is-link': item.clickable, 'is-diagnostic': item.kind === 'diagnostic' }"
            :disabled="!item.clickable"
            @click="openDiagnostic(item)"
          >
            <time>{{ formatSimulationClock(item.time) }}</time>
            <span v-if="item.label" class="wb-console-tag">{{ item.label }}</span>
            <span class="wb-console-text">{{ item.text }}</span>
            <span v-if="item.note" class="wb-console-note">{{ item.note }}</span>
          </button>
        </template>
      </div>
      <div
        v-for="tool in debugTools"
        v-show="activeTab === tool.id"
        :key="tool.id"
        class="wb-debug-tool"
      >
        <ToolHost
          v-if="activeTab === tool.id || activatedTools.has(tool.id)"
          :instance="instance"
          :tool="tool"
        />
      </div>
    </div>
    <UiDialog
      v-model="pickerOpen"
      title="选择信号通道"
      :description="pickerDescription"
      size="lg"
    >
      <div class="wb-picker">
        <div class="wb-picker-tools">
          <div class="wb-picker-search">
            <UiInput
              v-model="channelQuery"
              type="search"
              size="sm"
              clearable
              placeholder="搜索名称、部件、引脚或单位"
              aria-label="搜索信号通道"
            >
              <template #prefix>
                <Search :size="15" aria-hidden="true" />
              </template>
            </UiInput>
          </div>
          <UiButton size="sm" variant="secondary" @click="resetRecommended">
            恢复推荐
          </UiButton>
        </div>
        <div
          v-if="channelQuery.trim().length === 0 && recommendedInfos.length > 0"
          class="wb-picker-recommended"
        >
          <div class="wb-picker-section-title">推荐通道</div>
          <div class="wb-picker-rec-list">
            <button
              v-for="item in recommendedInfos"
              :key="`rec-${item.id}`"
              type="button"
              class="wb-picker-rec"
              :class="{ 'is-selected': selectedSet.has(item.id) }"
              :aria-pressed="selectedSet.has(item.id)"
              @click="toggleChannel(item)"
            >
              <span class="wb-picker-check" aria-hidden="true">
                <Check v-if="selectedSet.has(item.id)" :size="12" :stroke-width="2.5" />
              </span>
              <span>{{ item.label }}</span>
              <small v-if="item.displayUnit">{{ item.displayUnit }}</small>
            </button>
          </div>
        </div>
        <div v-if="pickerGroups.length === 0" class="wb-picker-empty">未找到匹配的通道</div>
        <div v-else class="wb-picker-groups">
          <section v-for="group in pickerGroups" :key="group.key" class="wb-picker-group">
            <header class="wb-picker-group-head">
              <span>{{ group.label }}</span>
              <small>{{ group.items.length }} 个通道</small>
            </header>
            <div class="wb-picker-list">
              <button
                v-for="item in group.items"
                :key="item.id"
                type="button"
                class="wb-picker-item"
                :class="{ 'is-selected': selectedSet.has(item.id) }"
                :aria-pressed="selectedSet.has(item.id)"
                @click="toggleChannel(item)"
              >
                <span class="wb-picker-check" aria-hidden="true">
                  <Check v-if="selectedSet.has(item.id)" :size="13" :stroke-width="2.5" />
                </span>
                <span class="wb-picker-text">
                  <span class="wb-picker-name">{{ item.label }}</span>
                  <span class="wb-picker-meta">
                    {{ item.categoryLabel }}<template v-if="item.displayUnit"> · {{ item.displayUnit }}</template>
                  </span>
                </span>
              </button>
            </div>
          </section>
        </div>
      </div>
      <template #actions>
        <UiButton variant="primary" @click="pickerOpen = false">完成</UiButton>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.wb-debug {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--ui-color-surface);
}

.wb-debug-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  min-height: 44px;
  padding: 0 12px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
}

.wb-debug-bar .ui-tabs {
  min-width: 0;
}

.wb-last {
  flex: none;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
}

.wb-coverage {
  flex: none;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.wb-debug-content {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  position: relative;
}

.wb-plot-pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  gap: 4px;
  padding: 4px 12px 6px;
}

.wb-plot-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  min-width: 0;
  min-height: 26px;
}

.wb-read-time {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.wb-read-time-value {
  color: var(--ui-color-text-strong);
  font-weight: 600;
}

.wb-series-chips {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.wb-series-chips::-webkit-scrollbar {
  display: none;
}

.wb-series-chip {
  --wb-series-color: var(--ui-channel-1);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  height: 26px;
  max-width: 280px;
  padding: 0 4px 0 8px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
}

.wb-chip-swatch {
  flex: none;
  width: 12px;
  height: 3px;
  border-radius: 3px;
  background: var(--wb-series-color);
}

.wb-chip-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wb-chip-value {
  flex: none;
  color: var(--ui-color-text-strong);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.wb-chip-value small {
  margin-left: 2px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 500;
}

.wb-series-chip.is-missing .wb-chip-value {
  color: var(--ui-color-text-muted);
  font-weight: 500;
}

.wb-chip-remove {
  display: grid;
  place-items: center;
  flex: none;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--ui-color-text-muted);
  cursor: pointer;
  transition:
    background-color var(--ui-duration-fast) var(--ui-ease-standard),
    color var(--ui-duration-fast) var(--ui-ease-standard);
}

.wb-chip-remove:hover {
  background: var(--ui-color-hover);
  color: var(--ui-color-text-strong);
}

.wb-chip-remove:focus-visible {
  outline: 2px solid var(--ui-color-focus);
  outline-offset: 1px;
}

.wb-series-empty {
  flex: none;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
}

.wb-plot-spacer {
  flex: 1 1 auto;
  min-width: 4px;
}

.wb-channel-count {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
}

.wb-signal-plot {
  flex: 1 1 auto;
  height: 100%;
  min-height: 0;
}

.wb-console {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 8px 16px 12px;
  font-family: var(--ui-font-mono);
  font-size: var(--ui-font-size-md);
  line-height: 1.85;
  user-select: text;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.wb-console-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px 14px;
  width: 100%;
  padding: 3px 6px;
  border: 0;
  border-radius: var(--ui-radius-sm);
  background: transparent;
  color: var(--ui-color-text);
  font: inherit;
  text-align: left;
  cursor: default;
}

.wb-console-row:disabled {
  opacity: 1;
}

.wb-console-row.is-link {
  cursor: pointer;
}

.wb-console-row.is-link:hover {
  background: var(--ui-color-hover);
}

.wb-console-row.is-link:focus-visible {
  outline: 2px solid var(--ui-color-focus);
  outline-offset: -2px;
}

.wb-console-row time {
  flex: none;
  color: var(--ui-color-text-muted);
  font-variant-numeric: tabular-nums;
}

.wb-console-tag {
  flex: none;
  color: var(--ui-color-accent);
  font-weight: 550;
}

.wb-console-row.is-diagnostic .wb-console-tag {
  color: var(--ui-color-danger);
}

.wb-console-text {
  min-width: 0;
  white-space: pre-wrap;
  word-break: break-word;
}

.wb-console-note {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.wb-debug-tool {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 8px 12px 12px;
}

.wb-picker {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.wb-picker-tools {
  position: sticky;
  top: -4px;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 4px;
  padding-bottom: 4px;
  background: var(--ui-color-surface);
}

.wb-picker-search {
  flex: 1 1 auto;
  min-width: 0;
}

.wb-picker-section-title {
  margin-bottom: 6px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.wb-picker-rec-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.wb-picker-rec {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 0 9px 0 7px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text);
  font: inherit;
  font-size: var(--ui-font-size-sm);
  cursor: pointer;
  transition:
    background-color var(--ui-duration-fast) var(--ui-ease-standard),
    border-color var(--ui-duration-fast) var(--ui-ease-standard),
    color var(--ui-duration-fast) var(--ui-ease-standard);
}

.wb-picker-rec:hover {
  background: var(--ui-color-hover);
}

.wb-picker-rec.is-selected {
  border-color: var(--ui-color-accent);
  background: var(--ui-color-accent-soft);
  color: var(--ui-color-accent);
}

.wb-picker-rec small {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.wb-picker-rec:focus-visible,
.wb-picker-item:focus-visible {
  outline: 2px solid var(--ui-color-focus);
  outline-offset: 1px;
}

.wb-picker-groups {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.wb-picker-group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 0 2px 5px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.wb-picker-group-head small {
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

.wb-picker-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
}

.wb-picker-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: var(--ui-radius-sm);
  background: transparent;
  color: var(--ui-color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--ui-duration-fast) var(--ui-ease-standard),
    border-color var(--ui-duration-fast) var(--ui-ease-standard),
    color var(--ui-duration-fast) var(--ui-ease-standard);
}

.wb-picker-item:hover {
  background: var(--ui-color-hover);
}

.wb-picker-item.is-selected {
  border-color: var(--ui-color-accent-soft-hover);
  background: var(--ui-color-accent-soft);
}

.wb-picker-check {
  display: grid;
  place-items: center;
  flex: none;
  width: 16px;
  height: 16px;
  border: 1px solid var(--ui-color-border-strong);
  border-radius: 4px;
  background: var(--ui-color-surface);
  color: var(--ui-color-accent);
  transition:
    border-color var(--ui-duration-fast) var(--ui-ease-standard),
    background-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.wb-picker-item.is-selected .wb-picker-check,
.wb-picker-rec.is-selected .wb-picker-check {
  border-color: var(--ui-color-accent);
}

.wb-picker-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.wb-picker-name {
  overflow: hidden;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wb-picker-item.is-selected .wb-picker-name {
  color: var(--ui-color-accent);
  font-weight: 600;
}

.wb-picker-meta {
  overflow: hidden;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wb-picker-empty {
  padding: 24px 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
  text-align: center;
}

@media (max-width: 560px) {
  .wb-picker-list {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (prefers-reduced-motion: reduce) {
  .wb-chip-remove,
  .wb-picker-rec,
  .wb-picker-item,
  .wb-picker-check {
    transition: none;
  }
}
</style>
