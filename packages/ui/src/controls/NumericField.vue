<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { ChevronDown, ChevronUp } from 'lucide-vue-next'
import type { UiSize } from '../types'
import { controlAttrs, rootStyle } from '../internal/attrs'

interface Props {
  id?: string
  modelValue: number
  label?: string
  unit?: string
  min?: number
  max?: number
  step?: number
  precision?: number
  placeholder?: string
  disabled?: boolean
  readonly?: boolean
  size?: UiSize
  stepper?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  step: 1,
  disabled: false,
  readonly: false,
  size: 'md',
  stepper: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: number]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
}>()

defineOptions({ inheritAttrs: false })

const generatedId = useId()
const inputId = computed(() => props.id ?? generatedId)
const errorId = computed(() => `${inputId.value}-error`)
const inputEl = ref<HTMLInputElement | null>(null)
const focused = ref(false)
const draft = ref(formatValue(props.modelValue))
const error = ref<string | null>(null)

function formatValue(value: number): string {
  if (props.precision !== undefined) return value.toFixed(props.precision)
  return String(Number(value.toPrecision(10)))
}

function formatBound(value: number): string {
  return String(Number(value.toPrecision(10)))
}

function unitSuffix(): string {
  return props.unit ? ` ${props.unit}` : ''
}

interface ValidationResult {
  value: number | null
  message: string | null
}

function validate(raw: string): ValidationResult {
  const trimmed = raw.trim()
  if (trimmed === '') return { value: null, message: '请输入数值' }
  const numeric = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed) ? Number(trimmed) : Number.NaN
  if (!Number.isFinite(numeric)) return { value: null, message: '请输入有效数值' }
  if (props.min !== undefined && numeric < props.min) {
    return { value: null, message: `不能小于 ${formatBound(props.min)}${unitSuffix()}` }
  }
  if (props.max !== undefined && numeric > props.max) {
    return { value: null, message: `不能大于 ${formatBound(props.max)}${unitSuffix()}` }
  }
  return { value: numeric, message: null }
}

function commit(): void {
  const result = validate(draft.value)
  if (result.message !== null || result.value === null) {
    error.value = result.message
    return
  }
  error.value = null
  draft.value = formatValue(result.value)
  if (result.value !== props.modelValue) {
    emit('update:modelValue', result.value)
  }
}

function clampValue(value: number): number {
  let next = value
  if (props.min !== undefined) next = Math.max(next, props.min)
  if (props.max !== undefined) next = Math.min(next, props.max)
  return props.precision === undefined ? Number(next.toPrecision(10)) : Number(next.toFixed(props.precision))
}

function currentNumeric(): number {
  const result = validate(draft.value)
  return result.value ?? props.modelValue
}

function stepBy(steps: number): void {
  if (props.disabled || props.readonly) return
  const next = clampValue(currentNumeric() + steps * props.step)
  const result = validate(formatValue(next))
  if (result.value === null) return
  draft.value = formatValue(next)
  error.value = null
  if (next !== props.modelValue) {
    emit('update:modelValue', next)
  }
}

const canDecrease = computed(() => {
  if (props.disabled || props.readonly) return false
  return props.min === undefined || currentNumeric() > props.min
})

const canIncrease = computed(() => {
  if (props.disabled || props.readonly) return false
  return props.max === undefined || currentNumeric() < props.max
})

function onInput(event: Event): void {
  draft.value = (event.target as HTMLInputElement).value
  const result = validate(draft.value)
  error.value = result.message
}

function onFocus(event: FocusEvent): void {
  focused.value = true
  emit('focus', event)
}

function onBlur(event: FocusEvent): void {
  focused.value = false
  commit()
  emit('blur', event)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter') {
    event.preventDefault()
    commit()
    return
  }
  if (event.key === 'Escape') {
    draft.value = formatValue(props.modelValue)
    error.value = null
    return
  }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    if (props.disabled || props.readonly) return
    event.preventDefault()
    const direction = event.key === 'ArrowUp' ? 1 : -1
    stepBy(direction * (event.shiftKey ? 10 : 1))
  }
}

watch(
  () => props.modelValue,
  (value) => {
    if (focused.value) return
    draft.value = formatValue(value)
    error.value = null
  },
)

defineExpose({
  focus: () => inputEl.value?.focus(),
  blur: () => inputEl.value?.blur(),
})
</script>

<template>
  <div
    class="ui-field ui-numeric-field"
    :style="rootStyle($attrs)"
    :class="[
      $attrs.class,
      {
        'is-invalid': error !== null,
        'is-disabled': disabled,
        'is-readonly': readonly,
        [`ui-field--${size}`]: true,
      },
    ]"
  >
    <label v-if="label" class="ui-field__label" :for="inputId">{{ label }}</label>
    <div class="ui-numeric">
      <div class="ui-numeric__control">
        <input
          :id="inputId"
          ref="inputEl"
          v-bind="controlAttrs($attrs)"
          class="ui-numeric__input"
          type="text"
          inputmode="decimal"
          autocomplete="off"
          spellcheck="false"
          :value="draft"
          :placeholder="placeholder"
          :disabled="disabled"
          :readonly="readonly"
          :aria-invalid="error !== null || undefined"
          :aria-describedby="error !== null ? errorId : undefined"
          @input="onInput"
          @focus="onFocus"
          @blur="onBlur"
          @keydown="onKeydown"
        />
        <span v-if="unit" class="ui-numeric__unit">{{ unit }}</span>
      </div>
      <div v-if="stepper" class="ui-numeric__stepper">
        <button
          type="button"
          class="ui-numeric__step"
          aria-label="减小数值"
          title="减小数值"
          :disabled="!canDecrease"
          @mousedown.prevent
          @click="stepBy(-1)"
        >
          <ChevronDown :size="13" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="ui-numeric__step"
          aria-label="增大数值"
          title="增大数值"
          :disabled="!canIncrease"
          @mousedown.prevent
          @click="stepBy(1)"
        >
          <ChevronUp :size="13" aria-hidden="true" />
        </button>
      </div>
    </div>
    <p v-if="error !== null" :id="errorId" class="ui-field__message is-error" role="alert">
      {{ error }}
    </p>
  </div>
</template>
