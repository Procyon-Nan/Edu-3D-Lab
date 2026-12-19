<script setup lang="ts">
import { RouterView } from 'vue-router'
import { UiButton } from '@edu/ui'
import { startupError } from './router'

function reload() {
  location.reload()
}
</script>

<template>
  <main v-if="startupError" class="service-error">
    <h1>无法打开实训平台</h1>
    <p role="alert">{{ startupError }}</p>
    <UiButton variant="primary" @click="reload">重新连接</UiButton>
  </main>
  <RouterView v-else />
</template>

<style scoped>
.service-error {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 16px;
  min-height: 100dvh;
}
</style>
