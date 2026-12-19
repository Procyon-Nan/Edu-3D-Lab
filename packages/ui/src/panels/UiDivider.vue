<script setup lang="ts">
interface Props {
  orientation?: 'horizontal' | 'vertical'
  label?: string
}

withDefaults(defineProps<Props>(), {
  orientation: 'horizontal',
})
</script>

<template>
  <div
    class="ui-divider"
    :class="[`ui-divider--${orientation}`, { 'ui-divider--labeled': Boolean(label) }]"
    role="separator"
    :aria-orientation="orientation"
    :aria-label="label"
  >
    <span v-if="label" class="ui-divider__label">{{ label }}</span>
  </div>
</template>
