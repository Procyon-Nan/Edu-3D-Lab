<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { WorkbenchInstance, RegisteredTool } from '../state'

const props = defineProps<{
  instance: WorkbenchInstance
  tool: RegisteredTool
}>()

const hostEl = ref<HTMLElement | null>(null)
let mountedHost: HTMLElement | null = null

onMounted(() => {
  if (!hostEl.value) return
  mountedHost = hostEl.value
  props.instance.mountTool(props.tool.id, mountedHost)
})

onBeforeUnmount(() => {
  if (mountedHost) props.instance.unmountTool(props.tool.id, mountedHost)
  else props.instance.unmountTool(props.tool.id)
})
</script>

<template>
  <div ref="hostEl" class="wb-tool-host"></div>
</template>
