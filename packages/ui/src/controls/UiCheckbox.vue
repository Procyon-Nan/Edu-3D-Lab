<script setup lang="ts">
import { Check } from 'lucide-vue-next'

interface Props {
  modelValue?: boolean
  label?: string
  disabled?: boolean
}

withDefaults(defineProps<Props>(), {
  modelValue: false,
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  change: [value: boolean]
}>()

function onChange(event: Event): void {
  const checked = (event.target as HTMLInputElement).checked
  emit('update:modelValue', checked)
  emit('change', checked)
}
</script>

<template>
  <label class="ui-checkbox" :class="{ 'is-checked': modelValue, 'is-disabled': disabled }">
    <input
      class="ui-checkbox__input"
      type="checkbox"
      :checked="modelValue"
      :disabled="disabled"
      @change="onChange"
    />
    <span class="ui-checkbox__box" aria-hidden="true">
      <Check v-if="modelValue" :size="12" :stroke-width="2.5" />
    </span>
    <span v-if="label || $slots.default" class="ui-checkbox__label"><slot>{{ label }}</slot></span>
  </label>
</template>
