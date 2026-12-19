<script setup lang="ts">
import { computed } from 'vue'
import { CheckCheck, CircleAlert, LoaderCircle, Save } from 'lucide-vue-next'
import type { SaveStatus } from '../types'

interface Props {
  status: SaveStatus
  text?: string
  compact?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  compact: false,
})

const defaultLabels: Record<SaveStatus, string> = {
  saved: '已保存',
  saving: '保存中…',
  unsaved: '未保存',
  error: '保存失败',
}

const label = computed(() => props.text ?? defaultLabels[props.status])
const icon = computed(() => {
  if (props.status === 'saved') return CheckCheck
  if (props.status === 'saving') return LoaderCircle
  if (props.status === 'error') return CircleAlert
  return Save
})
</script>

<template>
  <span
    class="ui-save-status"
    :class="[`is-${status}`, { 'is-compact': compact }]"
    role="status"
    aria-live="polite"
    :aria-label="compact ? label : undefined"
    :title="compact ? label : undefined"
  >
    <component :is="icon" :class="{ 'ui-spin': status === 'saving' }" :size="15" aria-hidden="true" />
    <span class="ui-save-status__text" :class="{ 'ui-visually-hidden': compact }">{{ label }}</span>
  </span>
</template>
