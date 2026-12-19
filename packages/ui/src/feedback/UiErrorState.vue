<script setup lang="ts">
import { AlertTriangle } from 'lucide-vue-next'
import UiButton from '../controls/UiButton.vue'

interface Props {
  message: string
  title?: string
  retryLabel?: string
}

withDefaults(defineProps<Props>(), {
  title: '出错了',
})

const emit = defineEmits<{
  retry: []
}>()
</script>

<template>
  <div class="ui-state ui-error-state" role="alert">
    <div class="ui-state__icon is-danger" aria-hidden="true">
      <AlertTriangle :size="24" />
    </div>
    <p class="ui-state__title">{{ title }}</p>
    <p class="ui-state__description">{{ message }}</p>
    <div v-if="$slots.actions || retryLabel" class="ui-state__actions">
      <slot name="actions">
        <UiButton v-if="retryLabel" variant="secondary" size="sm" @click="emit('retry')">{{ retryLabel }}</UiButton>
      </slot>
    </div>
  </div>
</template>
