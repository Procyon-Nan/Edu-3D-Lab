<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { controlAttrs, rootStyle } from '../internal/attrs'

interface Props {
  id?: string
  modelValue?: string
  label?: string
  placeholder?: string
  rows?: number
  disabled?: boolean
  readonly?: boolean
  invalid?: boolean
  message?: string
  resize?: 'none' | 'vertical'
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  rows: 4,
  disabled: false,
  readonly: false,
  invalid: false,
  resize: 'vertical',
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
}>()

defineOptions({ inheritAttrs: false })

const generatedId = useId()
const textareaId = computed(() => props.id ?? generatedId)
const messageId = computed(() => `${textareaId.value}-message`)
const textareaEl = ref<HTMLTextAreaElement | null>(null)

function onInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLTextAreaElement).value)
}

defineExpose({
  focus: () => textareaEl.value?.focus(),
  blur: () => textareaEl.value?.blur(),
})
</script>

<template>
  <div
    class="ui-field ui-textarea-field"
    :style="rootStyle($attrs)"
    :class="[$attrs.class, { 'is-invalid': invalid, 'is-disabled': disabled, 'is-readonly': readonly }]"
  >
    <label v-if="label" class="ui-field__label" :for="textareaId">{{ label }}</label>
    <textarea
      :id="textareaId"
      ref="textareaEl"
      v-bind="controlAttrs($attrs)"
      class="ui-textarea"
      :class="`ui-textarea--resize-${resize}`"
      :value="modelValue"
      :placeholder="placeholder"
      :rows="rows"
      :disabled="disabled"
      :readonly="readonly"
      :aria-invalid="invalid || undefined"
      :aria-describedby="message ? messageId : undefined"
      @input="onInput"
      @focus="emit('focus', $event)"
      @blur="emit('blur', $event)"
    />
    <p v-if="message" :id="messageId" class="ui-field__message" :class="{ 'is-error': invalid }" :role="invalid ? 'alert' : undefined">
      {{ message }}
    </p>
  </div>
</template>
