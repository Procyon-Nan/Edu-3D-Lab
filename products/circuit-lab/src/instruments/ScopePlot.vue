<script setup lang="ts">
import { computed, ref } from 'vue'
import { Download, Image, RefreshCw } from 'lucide-vue-next'
import {
  SignalPlot,
  SignalReadout,
  UiButton,
  UiEmptyState,
  UiSelect,
} from '@edu/ui'
import type { SignalTimeWindow } from '@edu/ui'
import { timebaseOptions } from './plot'
import { useCircuitStore } from '../ui/context'

const props = defineProps<{
  height: number
  showControls?: boolean
}>()

const store = useCircuitStore()
const pngBusy = ref(false)

const attachedChannels = computed(() =>
  store.state.scope.channels.filter((channel) => channel.sourceId !== null),
)

const series = computed(() => store.scopeSeries())
const selected = computed(() => [...store.state.scope.selected])
const view = computed<SignalTimeWindow>(() => {
  const stored = store.scopePlotWindow()
  if (stored !== null) return stored
  return { start: 0, end: store.state.scope.timebaseSec * 10 }
})
const units = computed(() => new Set(
  series.value.filter(item => selected.value.includes(item.id)).map(item => item.unit),
))
const ranges = computed(() => store.state.scope.autoRange ? {} : store.state.scope.ranges)
const extraPlotProps = computed(() => {
  const cursor = store.state.scope.triggerCursor
  return cursor === null ? {} : { cursorTime: cursor }
})
const summary = computed(() => store.scopeSummary())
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

interface ChannelReadout {
  id: string
  label: string
  unit: string
  value: number | null
  status: string
  invalid: boolean
}

const readouts = computed<ChannelReadout[]>(() => {
  void store.state.dataVersion
  const list: ChannelReadout[] = []
  for (const channel of attachedChannels.value) {
    if (channel.sourceId === null) continue
    const source = store.analogSource(channel.sourceId)
    const sample = store.latestSample(channel.sourceId)
    if (sample === null) {
      list.push({
        id: channel.id,
        label: `${channel.id} ${source?.label ?? channel.sourceId}`,
        unit: source?.unit ?? store.channelUnit(channel.sourceId),
        value: null,
        status: '等待采样',
        invalid: false,
      })
    } else if (!sample.valid) {
      const message = store.diagnosticMessage(sample.diagnosticId)
      list.push({
        id: channel.id,
        label: `${channel.id} ${source?.label ?? channel.sourceId}`,
        unit: source?.unit ?? store.channelUnit(channel.sourceId),
        value: null,
        status: `不可用 · ${message}`,
        invalid: true,
      })
    } else {
      list.push({
        id: channel.id,
        label: `${channel.id} ${source?.label ?? channel.sourceId}`,
        unit: source?.unit ?? store.channelUnit(channel.sourceId),
        value: sample.value,
        status: `t = ${Number(sample.time.toFixed(6))} s`,
        invalid: false,
      })
    }
  }
  return list
})

function onTimebaseChange(value: string): void {
  const numeric = Number(value)
  if (Number.isFinite(numeric)) store.setScopeTimebase(numeric)
}

async function exportPng(): Promise<void> {
  if (pngBusy.value) return
  pngBusy.value = true
  try {
    await store.exportScopePng()
  } finally {
    pngBusy.value = false
  }
}
</script>

<template>
  <div class="cl-plot">
    <div v-if="showControls !== false" class="cl-plot-tools">
      <UiSelect
        :model-value="String(store.state.scope.timebaseSec)"
        :options="timebaseOptions"
        size="sm"
        hide-label
        aria-label="示波器时基"
        @update:model-value="onTimebaseChange"
      />
      <UiButton
        variant="ghost"
        size="sm"
        :pressed="store.state.scope.follow"
        @click="store.setScopeFollow(true)"
      >
        <RefreshCw :size="13" aria-hidden="true" />
        跟随最新
      </UiButton>
    </div>

    <UiEmptyState
      v-if="attachedChannels.length === 0"
      title="未接入示波器通道"
      description="在虚拟仪器中为 CH1 或 CH2 选择节点电压、支路电流等信号源。"
    />
    <template v-else>
      <div class="cl-plot-stage">
        <SignalPlot
          :key="store.state.theme"
          :series="series"
          :view="view"
          :selected="selected"
          :unit-ranges="ranges"
          :time-divisions="10"
          :include-zero="store.state.scope.includeZero"
          time-unit="s"
          :height="units.size > 1 ? 'clamp(224px, 100vh - 686px, 330px)' : props.height"
          v-bind="extraPlotProps"
          aria-label="示波器波形"
          @update:view="store.setScopeView($event)"
          @update:selected="store.setScopeSelected($event)"
        />
      </div>

      <p class="cl-plot-meta">{{ summaryText }}</p>

      <div class="cl-readouts">
        <div v-for="(item, index) in readouts" :key="item.id" class="cl-readout-item">
          <SignalReadout
            :label="item.label"
            :value="item.value"
            :unit="item.unit"
            :channel="index"
          />
          <small :class="{ 'is-invalid': item.invalid }">{{ item.status }}</small>
        </div>
      </div>

      <div class="cl-export-row">
        <UiButton
          variant="secondary"
          size="sm"
          :disabled="!canExport || !hasAnySamples"
          @click="store.exportScopeCsv()"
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
    </template>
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
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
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

.cl-readouts {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.cl-readout-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cl-readout-item small {
  color: var(--ui-color-text-muted);
  font-size: 10.5px;
  line-height: 1.35;
}

.cl-readout-item small.is-invalid {
  color: var(--ui-color-danger);
}

.cl-export-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
</style>
