<script setup lang="ts">
import type { UiSize } from '../types'
import UiButton from './UiButton.vue'

interface Props {
  label: string
  pressed?: boolean
  disabled?: boolean
  size?: Extract<UiSize, 'sm' | 'md'>
  title?: string
}

withDefaults(defineProps<Props>(), {
  size: 'md',
})

defineEmits<{
  click: [event: MouseEvent]
}>()
</script>

<template>
  <UiButton
    class="ui-tool-button"
    variant="ghost"
    icon-only
    :size="size"
    :disabled="disabled"
    :pressed="pressed"
    :title="title ?? label"
    :aria-label="label"
    @click="$emit('click', $event)"
  >
    <slot />
  </UiButton>
</template>
