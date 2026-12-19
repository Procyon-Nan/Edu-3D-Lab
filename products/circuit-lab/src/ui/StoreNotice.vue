<script setup lang="ts">
import { computed } from 'vue'
import { AlertTriangle, Info } from 'lucide-vue-next'
import { useCircuitStore } from './context'

const store = useCircuitStore()
const errorText = computed(() => store.state.actionError)
const noticeText = computed(() => store.state.actionNotice)
</script>

<template>
  <div v-if="errorText" class="cl-notice is-error" role="alert">
    <AlertTriangle :size="14" aria-hidden="true" />
    <span>{{ errorText }}</span>
  </div>
  <div v-else-if="noticeText" class="cl-notice is-info" role="status">
    <Info :size="14" aria-hidden="true" />
    <span>{{ noticeText }}</span>
  </div>
</template>

<style scoped>
.cl-notice {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--ui-radius-sm);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
  word-break: break-word;
}

.cl-notice svg {
  flex: none;
  margin-top: 2px;
}

.cl-notice.is-error {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}

.cl-notice.is-info {
  background: var(--ui-color-accent-soft);
  color: var(--ui-color-accent);
}
</style>
