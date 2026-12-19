<script setup lang="ts">
import { computed } from 'vue'
import { seriesColorStyle } from './palette'
import { formatValue } from './scale'

interface Props {
  label: string
  value?: number | null
  unit?: string
  min?: number
  max?: number
  channel?: number
  stacked?: boolean
  color?: string
  format?: (value: number) => string
}

const props = withDefaults(defineProps<Props>(), {
  channel: 0,
})

const isMissing = computed(() => props.value === null || props.value === undefined || !Number.isFinite(props.value))
const displayValue = computed(() => {
  if (isMissing.value || props.value === null || props.value === undefined) return '—'
  if (props.format) return props.format(props.value)
  return formatValue(props.value)
})
const ratio = computed<number | null>(() => {
  if (isMissing.value || props.value === null || props.value === undefined) return null
  if (props.min === undefined || props.max === undefined || !(props.max > props.min)) return null
  return Math.min(100, Math.max(0, ((props.value - props.min) / (props.max - props.min)) * 100))
})
const colorStyle = computed(() => seriesColorStyle(props.channel, props.color))
</script>

<template>
  <div class="ui-signal-readout" :class="{ 'is-missing': isMissing, 'is-stacked': stacked }" :style="colorStyle">
    <div class="ui-signal-readout__head">
      <span class="ui-signal-readout__label">
        <i class="ui-signal-readout__dot" aria-hidden="true"></i>{{ label }}
      </span>
      <span class="ui-signal-readout__value">
        <strong>{{ displayValue }}</strong>
        <small v-if="unit">{{ unit }}</small>
      </span>
    </div>
    <div v-if="ratio !== null" class="ui-signal-readout__track" aria-hidden="true">
      <span class="ui-signal-readout__bar" :style="{ transform: `scaleX(${(ratio / 100).toFixed(4)})` }"></span>
    </div>
  </div>
</template>
