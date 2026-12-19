<script setup lang="ts">
import { computed, ref } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import type { UiButtonVariant, UiSize } from '../types'

interface Props {
  variant?: UiButtonVariant
  size?: UiSize
  type?: 'button' | 'submit' | 'reset'
  disabled?: boolean
  loading?: boolean
  pressed?: boolean
  block?: boolean
  align?: 'start' | 'center'
  multiline?: boolean
  iconOnly?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'ghost',
  size: 'md',
  type: 'button',
  disabled: false,
  loading: false,
  block: false,
  align: 'center',
  multiline: false,
  iconOnly: false,
})

const emit = defineEmits<{
  click: [event: MouseEvent]
}>()

const buttonEl = ref<HTMLButtonElement | null>(null)
const iconSize = computed(() => ({ sm: 14, md: 16, lg: 18 })[props.size])

function onClick(event: MouseEvent): void {
  if (props.disabled || props.loading) return
  emit('click', event)
}

defineExpose({
  focus: () => buttonEl.value?.focus(),
  blur: () => buttonEl.value?.blur(),
})
</script>

<template>
  <button
    ref="buttonEl"
    class="ui-button"
    :class="[
      `ui-button--${variant}`,
      `ui-button--${size}`,
      {
        'is-block': block,
        'is-start': align === 'start',
        'is-multiline': multiline,
        'is-icon-only': iconOnly,
        'is-loading': loading,
        'is-pressed': pressed === true,
      },
    ]"
    :type="type"
    :disabled="disabled || loading"
    :aria-pressed="pressed === undefined ? undefined : pressed"
    :aria-busy="loading || undefined"
    @click="onClick"
  >
    <LoaderCircle v-if="loading" class="ui-spin ui-button__spinner" :size="iconSize" aria-hidden="true" />
    <span v-if="$slots.default" class="ui-button__content"><slot /></span>
  </button>
</template>
