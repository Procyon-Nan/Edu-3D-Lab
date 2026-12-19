<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { X } from 'lucide-vue-next'
import type { UiSize } from '../types'
import { controlAttrs, rootStyle } from '../internal/attrs'

interface Props {
  id?: string
  modelValue?: string
  label?: string
  type?: 'text' | 'search' | 'email' | 'password' | 'url' | 'tel'
  placeholder?: string
  disabled?: boolean
  readonly?: boolean
  invalid?: boolean
  message?: string
  hideLabel?: boolean
  size?: UiSize
  clearable?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  type: 'text',
  disabled: false,
  readonly: false,
  invalid: false,
  hideLabel: false,
  size: 'md',
  clearable: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
  clear: []
}>()

defineOptions({ inheritAttrs: false })

const generatedId = useId()
const inputId = computed(() => props.id ?? generatedId)
const messageId = computed(() => `${inputId.value}-message`)
const hasMessage = computed(() => Boolean(props.message))
const inputEl = ref<HTMLInputElement | null>(null)

function onInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLInputElement).value)
}

function onClear(): void {
  emit('update:modelValue', '')
  emit('clear')
  inputEl.value?.focus()
}

defineExpose({
  focus: () => inputEl.value?.focus(),
  blur: () => inputEl.value?.blur(),
})
</script>

<template>
  <div
    class="ui-field ui-input-field"
    :style="rootStyle($attrs)"
    :class="[
      $attrs.class,
      {
        'is-invalid': invalid,
        'is-disabled': disabled,
        'is-readonly': readonly,
        [`ui-field--${size}`]: true,
      },
    ]"
  >
    <label v-if="label" class="ui-field__label" :class="{ 'ui-visually-hidden': hideLabel }" :for="inputId">
      {{ label }}
    </label>
    <div class="ui-input">
      <span v-if="$slots.prefix" class="ui-input__affix" aria-hidden="true"><slot name="prefix" /></span>
      <input
        :id="inputId"
        ref="inputEl"
        v-bind="controlAttrs($attrs)"
        class="ui-input__control"
        :type="type"
        :value="modelValue"
        :placeholder="placeholder"
        :disabled="disabled"
        :readonly="readonly"
        :aria-invalid="invalid || undefined"
        :aria-describedby="hasMessage ? messageId : undefined"
        @input="onInput"
        @focus="emit('focus', $event)"
        @blur="emit('blur', $event)"
      />
      <button
        v-if="clearable && modelValue && !disabled && !readonly"
        type="button"
        class="ui-input__clear"
        aria-label="清空输入"
        title="清空输入"
        @click="onClear"
      >
        <X :size="14" aria-hidden="true" />
      </button>
      <span v-if="$slots.suffix" class="ui-input__affix"><slot name="suffix" /></span>
    </div>
    <p v-if="message" :id="messageId" class="ui-field__message" :class="{ 'is-error': invalid }" :role="invalid ? 'alert' : undefined">
      {{ message }}
    </p>
  </div>
</template>
