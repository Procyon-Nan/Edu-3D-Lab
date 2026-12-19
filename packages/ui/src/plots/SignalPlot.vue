<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { readTheme } from '../theme'
import { drawWaveformChart, renderPng, waveformPlotRect } from './draw'
import { resolveChartPalette, seriesColorStyle } from './palette'
import { formatTimeValue, formatValue, sampleValueAt } from './scale'
import { useChartCanvas } from './useChartCanvas'
import { useChartInteraction } from './useChartInteraction'
import { useChartPointer } from './useChartPointer'
import SignalLegend from './SignalLegend.vue'
import type { SignalPngOptions, SignalSeries, SignalTimeWindow } from './types'

interface Props {
  series: readonly SignalSeries[]
  view?: SignalTimeWindow
  selected?: readonly string[]
  cursorTime?: number
  title?: string
  timeUnit?: string
  timeDivisions?: number
  unitRanges?: SignalPngOptions['unitRanges']
  height?: number | string
  yMin?: number
  yMax?: number
  includeZero?: boolean
  showLegend?: boolean
  ariaLabel?: string
}

const props = withDefaults(defineProps<Props>(), {
  timeUnit: 's',
  includeZero: true,
  showLegend: true,
})

const emit = defineEmits<{
  'update:view': [view: SignalTimeWindow]
  'update:selected': [ids: string[]]
}>()

const { resolvedView, visibleIds, visibleSet, setView, resetView, toggleSeries, zoom } = useChartInteraction({
  series: () => props.series,
  view: () => props.view,
  selected: () => props.selected,
  onViewChange: (view) => emit('update:view', view),
  onSelectedChange: (ids) => emit('update:selected', ids),
})

const canvasEl = ref<HTMLCanvasElement | null>(null)
const {
  hover,
  dragging,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onLostPointerCapture,
  onPointerLeave,
  onWheel,
  onDoubleClick,
} = useChartPointer({
  canvasEl,
  view: () => resolvedView.value,
  plotRect: waveformPlotRect,
  setView,
  zoom,
  resetView,
})

const { size, schedule } = useChartCanvas((ctx, width, height) => {
  const palette = resolveChartPalette(canvasEl.value ?? document.documentElement)
  drawWaveformChart(ctx, width, height, {
    series: props.series,
    selected: visibleIds.value,
    view: resolvedView.value,
    palette,
    timeUnit: props.timeUnit,
    timeDivisions: props.timeDivisions,
    unitRanges: props.unitRanges,
    yMin: props.yMin,
    yMax: props.yMax,
    includeZero: props.includeZero,
    cursorTime: props.cursorTime ?? null,
    hoverTime: hover.value?.time ?? null,
  })
}, canvasEl)

const seriesFingerprint = computed(() =>
  props.series
    .map((item) => {
      const count = item.samples.length
      const last = count > 0 ? item.samples[count - 1].time : 0
      return `${item.id}:${item.label}:${item.unit}:${item.color ?? ''}:${count}:${last}`
    })
    .join('|'),
)
const viewKey = computed(() => `${resolvedView.value.start}:${resolvedView.value.end}`)
const visibleKey = computed(() => visibleIds.value.join('|'))

watch(
  [
    () => props.series,
    seriesFingerprint,
    viewKey,
    visibleKey,
    () => props.timeUnit,
    () => props.timeDivisions,
    () => props.unitRanges,
    () => props.yMin,
    () => props.yMax,
    () => props.includeZero,
    () => props.cursorTime,
    () => hover.value?.time,
  ],
  schedule,
)

interface HoverItem {
  id: string
  label: string
  unit: string
  colorStyle: Record<string, string>
  text: string
  missing: boolean
}

interface HoverInfo {
  time: string
  items: HoverItem[]
}

const hoverInfo = computed<HoverInfo | null>(() => {
  const current = hover.value
  if (!current) return null
  const items: HoverItem[] = []
  props.series.forEach((item, index) => {
    if (!visibleSet.value.has(item.id)) return
    const value = sampleValueAt(item.samples, current.time)
    items.push({
      id: item.id,
      label: item.label,
      unit: item.unit,
      colorStyle: seriesColorStyle(index, item.color),
      text: value === null ? '—' : formatValue(value),
      missing: value === null,
    })
  })
  return {
    time: formatTimeValue(current.time, props.timeUnit),
    items,
  }
})

const tooltipStyle = computed<Record<string, string>>(() => {
  const current = hover.value
  if (!current) return {}
  const rows = hoverInfo.value?.items.length ?? 0
  const tooltipWidth = 200
  const tooltipHeight = 34 + rows * 22
  let left = current.x + 14
  if (left + tooltipWidth > size.width - 4) left = Math.max(4, current.x - 14 - tooltipWidth)
  let top = Math.max(6, current.y - 12)
  if (top + tooltipHeight > size.height - 4) top = Math.max(6, size.height - tooltipHeight - 4)
  return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` }
})

const emptyMessage = computed<string | null>(() => {
  if (props.series.length === 0) return '暂无数据'
  const visible = props.series.filter((item) => visibleSet.value.has(item.id))
  if (visible.length === 0) return '未选择通道'
  return visible.some((item) => item.samples.length > 0) ? null : '暂无数据'
})

const resolvedAriaLabel = computed(() => {
  if (props.ariaLabel) return props.ariaLabel
  const parts = props.series
    .filter((item) => visibleSet.value.has(item.id))
    .map((item) => (item.unit ? `${item.label}（${item.unit}）` : item.label))
  return parts.length > 0 ? `信号曲线图：${parts.join('、')}` : '信号曲线图'
})

const heightStyle = computed<Record<string, string> | undefined>(() => {
  if (props.height === undefined) return undefined
  return {
    height: typeof props.height === 'number' ? `${props.height}px` : props.height,
    flex: '0 0 auto',
  }
})

function exportPng(overrides?: Partial<SignalPngOptions>): Promise<Blob> {
  const options: SignalPngOptions = {
    mode: 'waveform',
    series: props.series,
    view: resolvedView.value,
    selected: visibleIds.value,
    timeUnit: props.timeUnit,
    timeDivisions: props.timeDivisions,
    unitRanges: props.unitRanges,
    theme: readTheme(),
    title: props.title,
    yMin: props.yMin,
    yMax: props.yMax,
    includeZero: props.includeZero,
    cursorTime: props.cursorTime,
  }
  return renderPng({ ...options, ...overrides })
}

defineExpose({
  renderPng: exportPng,
  resetView,
})
</script>

<template>
  <div class="ui-signal-plot" :class="{ 'is-dragging': dragging }">
    <header v-if="title || showLegend" class="ui-signal-plot__header">
      <div v-if="title" class="ui-signal-plot__title">{{ title }}</div>
      <SignalLegend v-if="showLegend" :series="series" :selected="visibleIds" @toggle="toggleSeries" />
    </header>
    <div class="ui-signal-plot__stage" :style="heightStyle">
      <canvas
        ref="canvasEl"
        class="ui-signal-plot__canvas"
        role="img"
        :aria-label="resolvedAriaLabel"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @lostpointercapture="onLostPointerCapture"
        @pointerleave="onPointerLeave"
        @wheel.prevent="onWheel"
        @dblclick="onDoubleClick"
      ></canvas>
      <div v-if="emptyMessage" class="ui-signal-plot__empty">{{ emptyMessage }}</div>
      <div
        v-if="hoverInfo && hover"
        class="ui-chart-tooltip"
        :style="tooltipStyle"
        aria-hidden="true"
      >
        <div class="ui-chart-tooltip__time">{{ hoverInfo.time }}</div>
        <div
          v-for="item in hoverInfo.items"
          :key="item.id"
          class="ui-chart-tooltip__row"
          :style="item.colorStyle"
        >
          <span class="ui-chart-tooltip__swatch" aria-hidden="true"></span>
          <span class="ui-chart-tooltip__label">{{ item.label }}</span>
          <span class="ui-chart-tooltip__value" :class="{ 'is-missing': item.missing }">
            {{ item.text }}<small v-if="item.unit">{{ item.unit }}</small>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
