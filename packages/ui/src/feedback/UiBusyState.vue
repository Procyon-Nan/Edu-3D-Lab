<script setup lang="ts">
import UiSpinner from './UiSpinner.vue'

interface Props {
  label?: string
  description?: string
  compact?: boolean
}

withDefaults(defineProps<Props>(), {
  label: '加载中…',
  compact: false,
})
</script>

<template>
  <div class="ui-state ui-busy-state" :class="{ 'is-compact': compact }" role="status" aria-live="polite">
    <UiSpinner :size="compact ? 'sm' : 'md'" :label="label" />
    <p class="ui-state__title">{{ label }}</p>
    <p v-if="description" class="ui-state__description">{{ description }}</p>
    <div v-if="$slots.default" class="ui-state__extra"><slot /></div>
  </div>
</template>
