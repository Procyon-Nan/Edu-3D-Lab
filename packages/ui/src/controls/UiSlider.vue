<script setup lang="ts">
import { computed, useId } from 'vue'

interface Props {
  id?: string
  modelValue: number
  label?: string
  min?: number
  max?: number
  step?: number
  unit?: string
  disabled?: boolean
  showValue?: boolean
  format?: (value: number) => string
}

const props = withDefaults(defineProps<Props>(), {
  min: 0,
  max: 100,
  step: 1,
  disabled: false,
  showValue: true,
})

const emit = defineEmits<{
  'update:modelValue': [value: number]
  change: [value: number]
}>()

const generatedId = useId()
const inputId = computed(() => props.id ?? generatedId)
const range = computed(() => props.max - props.min)
const ratio = computed(() => {
  if (range.value <= 0) return 0
  return Math.min(1, Math.max(0, (props.modelValue - props.min) / range.value))
})
const sliderStyle = computed<Record<string, string>>(() => ({
  '--ui-slider-ratio': `${(ratio.value * 100).toFixed(2)}%`,
}))
const displayValue = computed(() => (props.format ? props.format(props.modelValue) : String(props.modelValue)))

function onInput(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value)
  emit('update:modelValue', value)
}
</script>

<template>
  <div class="ui-field ui-slider-field" :class="{ 'is-disabled': disabled }">
    <div class="ui-slider-field__head">
      <label v-if="label" class="ui-field__label" :for="inputId">{{ label }}</label>
      <span v-if="showValue" class="ui-slider-field__value">
        {{ displayValue }}<small v-if="unit">{{ unit }}</small>
      </span>
    </div>
    <input
      :id="inputId"
      class="ui-slider"
      type="range"
      :min="min"
      :max="max"
      :step="step"
      :value="modelValue"
      :disabled="disabled"
      :style="sliderStyle"
      @input="onInput"
      @change="emit('change', ($event.target as HTMLInputElement).valueAsNumber)"
    />
  </div>
</template>
