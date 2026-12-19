<script setup lang="ts">
import { Lock } from 'lucide-vue-next'

interface Props {
  label?: string
  message?: string
}

withDefaults(defineProps<Props>(), {
  label: '只读',
})
</script>

<template>
  <div class="ui-readonly-hint" role="note">
    <Lock class="ui-readonly-hint__icon" :size="14" aria-hidden="true" />
    <span class="ui-readonly-hint__label">{{ label }}</span>
    <span v-if="message || $slots.default" class="ui-readonly-hint__text"><slot>{{ message }}</slot></span>
  </div>
</template>
