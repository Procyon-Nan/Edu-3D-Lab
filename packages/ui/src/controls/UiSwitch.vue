<script setup lang="ts">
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
  <label class="ui-switch-field" :class="{ 'is-checked': modelValue, 'is-disabled': disabled }">
    <input
      class="ui-switch-field__input"
      type="checkbox"
      role="switch"
      :checked="modelValue"
      :disabled="disabled"
      @change="onChange"
    />
    <span class="ui-switch-field__track" aria-hidden="true">
      <span class="ui-switch-field__thumb"></span>
    </span>
    <span v-if="label || $slots.default" class="ui-switch-field__label"><slot>{{ label }}</slot></span>
  </label>
</template>
