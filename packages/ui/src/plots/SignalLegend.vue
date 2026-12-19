<script setup lang="ts">
import { seriesColorStyle } from './palette'
import type { SignalSeries } from './types'

interface Props {
  series: readonly SignalSeries[]
  selected: readonly string[]
  ariaLabel?: string
}

withDefaults(defineProps<Props>(), {
  ariaLabel: '信号通道',
})

const emit = defineEmits<{
  toggle: [id: string]
}>()
</script>

<template>
  <div class="ui-signal-legend" role="group" :aria-label="ariaLabel">
    <button
      v-for="(item, index) in series"
      :key="item.id"
      type="button"
      class="ui-signal-legend__item"
      :class="{ 'is-off': !selected.includes(item.id) }"
      :aria-pressed="selected.includes(item.id)"
      :style="seriesColorStyle(index, item.color)"
      @click="emit('toggle', item.id)"
    >
      <span class="ui-signal-legend__swatch" aria-hidden="true"></span>
      <span class="ui-signal-legend__label">{{ item.label }}</span>
      <span v-if="item.unit" class="ui-signal-legend__unit">{{ item.unit }}</span>
    </button>
  </div>
</template>
