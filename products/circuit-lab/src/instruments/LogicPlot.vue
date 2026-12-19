<script setup lang="ts">
import { computed, ref } from 'vue'
import { Download, Image, RefreshCw } from 'lucide-vue-next'
import {
  DigitalTimingPlot,
  UiButton,
  UiEmptyState,
  UiSelect,
} from '@edu/ui'
import type { SignalTimeWindow } from '@edu/ui'
import { digitalEdges, edgePeriod, invalidSampleCount, lastMatchingEdge } from './sampling'
import { timebaseOptions } from './plot'
import { useCircuitStore } from '../ui/context'

const props = defineProps<{
  height: number | string
}>()

const store = useCircuitStore()
const pngBusy = ref(false)

const attachedChannels = computed(() =>
  store.state.logic.channels.filter((channel) => channel.sourceId !== null),
)

const series = computed(() => store.logicSeries('port'))
const selected = computed(() => [...store.state.logic.selected])
const view = computed<SignalTimeWindow>(() => {
  const stored = store.logicPlotWindow()
  if (stored !== null) return stored
  return { start: 0, end: store.state.logic.timebaseSec * 10 }
})
const summary = computed(() => store.logicSummary())
const summaryText = computed(() => {
  const value = summary.value
  if (value.range === null) return '暂无采样数据'
  const parts = [
    `保留 ${value.range.start.toFixed(3)}–${value.range.end.toFixed(3)} s`,
    `${value.sampleCount} 点`,
  ]
  if (value.overwritten > 0) parts.push(`覆盖 ${value.overwritten} 点`)
  if (value.invalid > 0) parts.push(`无效 ${value.invalid} 点`)
  return parts.join(' · ')
})
const hasAnySamples = computed(() => summary.value.sampleCount > 0)
const canExport = computed(() => {
  void store.state.runState
  return store.canExport()
})

interface EdgeRow {
  id: string
  label: string
  latest: string
  rising: string
  falling: string
  period: string
  invalid: number
}

const edgeRows = computed<EdgeRow[]>(() => {
  void store.state.dataVersion
  const rows: EdgeRow[] = []
  for (const channel of attachedChannels.value) {
    if (channel.sourceId === null) continue
    const source = store.digitalSource(channel.sourceId)
    const buffer = store.getBuffer(channel.sourceId)
    const samples = buffer?.samples ?? []
    const edges = digitalEdges(samples)
    const risingEdges = edges.filter((edge) => edge.direction === 'rising')
    const lastRising = lastMatchingEdge(edges, 'rising')
    const lastFalling = lastMatchingEdge(edges, 'falling')
    const period = edgePeriod(risingEdges)
    const last = samples[samples.length - 1]
    let latest = '等待采样'
    if (last !== undefined) {
      if (last.valid) latest = last.value >= 0.5 ? '高电平 1' : '低电平 0'
      else latest = `无效（${last.diagnosticId}）`
    }
    rows.push({
      id: channel.id,
      label: `${channel.id} ${source?.label ?? channel.sourceId}`,
      latest,
      rising: lastRising === null ? '—' : `${lastRising.time.toFixed(6)} s`,
      falling: lastFalling === null ? '—' : `${lastFalling.time.toFixed(6)} s`,
      period: period === null ? '—' : `${(period * 1000).toFixed(3)} ms`,
      invalid: invalidSampleCount(samples),
    })
  }
  return rows
})

function onTimebaseChange(value: string): void {
  const numeric = Number(value)
  if (Number.isFinite(numeric)) store.setLogicTimebase(numeric)
}

async function exportPng(): Promise<void> {
  if (pngBusy.value) return
  pngBusy.value = true
  try {
    await store.exportLogicPng()
  } finally {
    pngBusy.value = false
  }
}
</script>

<template>
  <div class="cl-plot">
    <div class="cl-plot-tools">
      <UiSelect
        :model-value="String(store.state.logic.timebaseSec)"
        :options="timebaseOptions"
        size="sm"
        hide-label
        class="cl-timebase-select"
        aria-label="逻辑分析仪时基"
        @update:model-value="onTimebaseChange"
      />
      <UiButton
        variant="ghost"
        size="sm"
        :pressed="store.state.logic.follow"
        @click="store.setLogicFollow(true)"
      >
        <RefreshCw :size="13" aria-hidden="true" />
        跟随最新
      </UiButton>
      <div class="cl-plot-export">
        <UiButton
          variant="secondary"
          size="sm"
          :disabled="!canExport || !hasAnySamples"
          @click="store.exportLogicCsv()"
        >
          <Download :size="14" aria-hidden="true" />
          导出 CSV
        </UiButton>
        <UiButton
          variant="secondary"
          size="sm"
          :loading="pngBusy"
          :disabled="!canExport || !hasAnySamples"
          @click="exportPng"
        >
          <Image :size="14" aria-hidden="true" />
          导出 PNG
        </UiButton>
      </div>
    </div>

    <UiEmptyState
      v-if="attachedChannels.length === 0"
      title="未接入逻辑通道"
      description="为 D0–D7 选择开发板 GPIO 的数字通道后，观察电平、边沿与周期。"
    />
    <template v-else>
      <div class="cl-plot-stage">
        <DigitalTimingPlot
          :key="store.state.theme"
          :series="series"
          :view="view"
          :selected="selected"
          time-unit="s"
          :time-divisions="10"
          :height="props.height"
          aria-label="逻辑分析仪时序"
          @update:view="store.setLogicView($event)"
          @update:selected="store.setLogicSelected($event)"
        />
      </div>

      <p class="cl-plot-meta">{{ summaryText }}</p>
    </template>

    <slot name="channels"></slot>

    <ul v-if="attachedChannels.length > 0" class="cl-edge-list">
      <li v-for="row in edgeRows" :key="row.id" class="cl-edge-row">
        <div class="cl-edge-head">
          <strong>{{ row.label }}</strong>
          <span>{{ row.latest }}</span>
        </div>
        <div class="cl-edge-times">
          <span>上升沿 {{ row.rising }}</span>
          <span>下降沿 {{ row.falling }}</span>
          <span>周期 {{ row.period }}</span>
          <span v-if="row.invalid > 0" class="is-invalid">无效 {{ row.invalid }} 点</span>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.cl-plot {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  font-size: var(--ui-font-size-sm);
}

.cl-plot-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.cl-timebase-select {
  flex: 0 0 112px;
}

.cl-plot-export {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.cl-plot-stage {
  min-width: 0;
}

.cl-plot-meta {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.4;
}

.cl-edge-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.cl-edge-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 5px 7px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
}

.cl-edge-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.cl-edge-head strong {
  overflow: hidden;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cl-edge-head span {
  flex: none;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
}

.cl-edge-times {
  display: flex;
  flex-wrap: wrap;
  gap: 3px 10px;
  color: var(--ui-color-text-muted);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.cl-edge-times .is-invalid {
  color: var(--ui-color-danger);
}
</style>
