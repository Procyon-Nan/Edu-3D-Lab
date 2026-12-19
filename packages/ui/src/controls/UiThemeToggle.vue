<script setup lang="ts">
import { computed } from 'vue'
import { Moon, Sun } from 'lucide-vue-next'
import type { ThemeName } from '../theme'
import type { UiSize } from '../types'
import UiToolButton from './UiToolButton.vue'

interface Props {
  modelValue: ThemeName
  size?: Extract<UiSize, 'sm' | 'md'>
}

const props = withDefaults(defineProps<Props>(), {
  size: 'md',
})

const emit = defineEmits<{
  'update:modelValue': [value: ThemeName]
}>()

const nextTheme = computed<ThemeName>(() => (props.modelValue === 'dark' ? 'light' : 'dark'))
const label = computed(() => (props.modelValue === 'dark' ? '切换到浅色界面' : '切换到深色界面'))

function toggle(): void {
  emit('update:modelValue', nextTheme.value)
}
</script>

<template>
  <UiToolButton
    class="ui-theme-toggle"
    :label="label"
    :size="size"
    @click="toggle"
  >
    <component :is="modelValue === 'dark' ? Sun : Moon" :size="size === 'sm' ? 15 : 17" aria-hidden="true" />
  </UiToolButton>
</template>
