<script setup lang="ts" generic="T extends string | number">
import { computed, ref, useId } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import type { UiSelectOption, UiSize } from '../types'
import { controlAttrs, rootStyle } from '../internal/attrs'

interface Props {
  id?: string
  modelValue: T
  options: readonly UiSelectOption<T>[]
  label?: string
  placeholder?: string
  disabled?: boolean
  invalid?: boolean
  message?: string
  hideLabel?: boolean
  size?: UiSize
}

const props = withDefaults(defineProps<Props>(), {
  disabled: false,
  invalid: false,
  hideLabel: false,
  size: 'md',
})

const emit = defineEmits<{
  'update:modelValue': [value: T]
  change: [value: T]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
}>()

defineOptions({ inheritAttrs: false })

const generatedId = useId()
const selectId = computed(() => props.id ?? generatedId)
const messageId = computed(() => `${selectId.value}-message`)
const selectEl = ref<HTMLSelectElement | null>(null)
const selectedIndex = computed(() => props.options.findIndex((option) => option.value === props.modelValue))
const currentValue = computed(() => (selectedIndex.value >= 0 ? String(selectedIndex.value) : ''))

function onChange(event: Event): void {
  const raw = (event.target as HTMLSelectElement).value
  if (raw === '') return
  const option = props.options[Number(raw)]
  if (!option) return
  emit('update:modelValue', option.value)
  emit('change', option.value)
}

defineExpose({
  focus: () => selectEl.value?.focus(),
  blur: () => selectEl.value?.blur(),
})
</script>

<template>
  <div
    class="ui-field ui-select-field"
    :style="rootStyle($attrs)"
    :class="[
      $attrs.class,
      {
        'is-invalid': invalid,
        'is-disabled': disabled,
        [`ui-field--${size}`]: true,
      },
    ]"
  >
    <label v-if="label" class="ui-field__label" :class="{ 'ui-visually-hidden': hideLabel }" :for="selectId">
      {{ label }}
    </label>
    <div class="ui-select">
      <select
        :id="selectId"
        ref="selectEl"
        v-bind="controlAttrs($attrs)"
        class="ui-select__control"
        :value="currentValue"
        :disabled="disabled"
        :aria-invalid="invalid || undefined"
        :aria-describedby="message ? messageId : undefined"
        @change="onChange"
        @focus="emit('focus', $event)"
        @blur="emit('blur', $event)"
      >
        <option v-if="placeholder !== undefined" value="" disabled>{{ placeholder }}</option>
        <option v-for="(option, index) in options" :key="String(option.value)" :value="String(index)" :disabled="option.disabled">
          {{ option.label }}
        </option>
      </select>
      <ChevronDown class="ui-select__chevron" :size="15" aria-hidden="true" />
    </div>
    <p v-if="message" :id="messageId" class="ui-field__message" :class="{ 'is-error': invalid }" :role="invalid ? 'alert' : undefined">
      {{ message }}
    </p>
  </div>
</template>
