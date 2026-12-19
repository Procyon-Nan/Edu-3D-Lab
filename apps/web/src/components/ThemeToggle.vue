<script setup lang="ts">
import { UiThemeToggle } from '@edu/ui'
import { useThemeStore } from '../stores/theme'

const store = useThemeStore()
</script>

<template>
  <UiThemeToggle :model-value="store.theme" @update:model-value="store.toggle" />
</template>
