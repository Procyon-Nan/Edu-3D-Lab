<script setup lang="ts">
import { computed } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import type { UiSize } from '../types'

interface Props {
  size?: UiSize
  label?: string
}

const props = withDefaults(defineProps<Props>(), {
  size: 'md',
  label: '加载中',
})

const sizePx = computed(() => ({ sm: 14, md: 18, lg: 24 })[props.size])
</script>

<template>
  <span class="ui-spinner" role="status" :aria-label="label">
    <LoaderCircle class="ui-spin" :size="sizePx" aria-hidden="true" />
  </span>
</template>
