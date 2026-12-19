<script setup lang="ts">
import { computed, useId } from 'vue'

interface Props {
  modelValue: string
  label: string
  message?: string
  invalid?: boolean
  disabled?: boolean
  required?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  invalid: false,
  disabled: false,
  required: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const generatedId = useId()
const inputId = computed(() => `platform-datetime-${generatedId}`)
const messageId = computed(() => `${inputId.value}-message`)

function onInput(event: Event) {
  emit('update:modelValue', (event.target as HTMLInputElement).value)
}
</script>

<template>
  <div class="ui-field plat-datetime-field">
    <label class="ui-field__label" :for="inputId">{{ label }}</label>
    <input
      :id="inputId"
      class="ui-input plat-datetime-input"
      type="datetime-local"
      :value="props.modelValue"
      :disabled="props.disabled"
      :required="props.required"
      :aria-invalid="props.invalid || undefined"
      :aria-describedby="props.message ? messageId : undefined"
      @input="onInput"
    />
    <p
      v-if="props.message"
      :id="messageId"
      class="ui-field__message"
      :class="{ 'is-error': props.invalid }"
      :role="props.invalid ? 'alert' : undefined"
    >
      {{ props.message }}
    </p>
  </div>
</template>

<style scoped>
.plat-datetime-input {
  width: 100%;
  min-width: 0;
  padding: 0 10px;
  font-family: var(--ui-font-family);
  font-size: var(--ui-font-size-md);
  color: var(--ui-color-text);
  outline: none;
}

.plat-datetime-input:focus {
  border-color: var(--ui-color-focus);
  box-shadow: 0 0 0 1px var(--ui-color-focus);
}

.plat-datetime-input:disabled {
  background: var(--ui-color-input-bg-disabled);
  opacity: 0.75;
}
</style>
