<script setup lang="ts">
import { UiBusyState, UiButton, UiEmptyState, UiErrorState } from '@edu/ui'

withDefaults(
  defineProps<{
    expired?: boolean
    error?: string
    loading?: boolean
    label?: string
  }>(),
  {
    expired: false,
    error: '',
    loading: false,
    label: '正在加载…',
  },
)

const emit = defineEmits<{
  refresh: []
}>()
</script>

<template>
  <div v-if="expired" class="p-state">
    <UiEmptyState
      title="授权已到期"
      description="当前授权有效期已结束，过期内容已隐藏。续期或恢复授权后可重新加载。"
    >
      <template #actions>
        <UiButton variant="primary" @click="emit('refresh')">重新检查授权</UiButton>
      </template>
    </UiEmptyState>
  </div>
  <div v-else-if="error" class="p-state">
    <UiErrorState :message="error" retry-label="重试" @retry="emit('refresh')" />
  </div>
  <div v-else-if="loading" class="p-state">
    <UiBusyState :label="label" />
  </div>
  <slot v-else />
</template>
