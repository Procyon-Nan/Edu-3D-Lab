<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { ColliderSpec, DeviceDefinition, ExperimentDesign, Pose, RunFrame, Target } from '@edu/contracts'
import { UiBusyState, UiErrorState } from '@edu/ui'
import { errorMessage } from '../../api'
import { createViewport } from '../runtime'
import { platformVisualUrl } from '../asset-catalog'

const props = withDefaults(
  defineProps<{
    design: ExperimentDesign
    definitions: DeviceDefinition[]
    colliders?: readonly ColliderSpec[]
    selected: Target | null
    frame: RunFrame | null
    calibrating?: boolean
    label?: string
  }>(),
  {
    calibrating: false,
    label: '设备三维预览与标定视口',
  },
)

const emit = defineEmits<{
  pick: [hit: { target: Target; world: Pose } | null]
}>()

const canvas = ref<HTMLCanvasElement | null>(null)
const ready = ref(false)
const loadError = ref('')
let viewport: ReturnType<typeof createViewport> | null = null
let loadedDesign: ExperimentDesign | null = null
let loadingScene = false
let sceneQueued = false
let reloadTimer: number | undefined

function clearReloadTimer() {
  if (reloadTimer !== undefined) {
    window.clearTimeout(reloadTimer)
    reloadTimer = undefined
  }
}

async function refreshScene() {
  if (!viewport) return
  if (loadingScene) {
    sceneQueued = true
    return
  }
  loadingScene = true
  loadError.value = ''
  try {
    const design = props.design
    const camera = loadedDesign && props.colliders ? viewport.getViewPose() : null
    await viewport.loadScene(design, props.definitions)
    if (!viewport) return
    loadedDesign = design
    if (camera) viewport.setViewPose(camera)
    if (props.colliders) viewport.previewColliders(design.devices[0]!.id, props.colliders)
    viewport.highlight(props.selected)
  } catch (cause) {
    loadError.value = errorMessage(cause)
  } finally {
    loadingScene = false
    if (sceneQueued) {
      sceneQueued = false
      void refreshScene()
    }
  }
}

function scheduleSceneReload() {
  if (props.frame) return
  clearReloadTimer()
  reloadTimer = window.setTimeout(() => {
    reloadTimer = undefined
    void refreshScene()
  }, 140)
}

function onCanvasClick(event: MouseEvent) {
  if (!viewport || !canvas.value) return
  const rect = canvas.value.getBoundingClientRect()
  const hit = viewport.pick({
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  })
  if (!hit) {
    emit('pick', null)
    return
  }
  const target: Target = {
    deviceId: hit.deviceId,
    partPath: [...hit.partPath],
  }
  if (hit.portId) {
    target.portId = hit.portId
  }
  emit('pick', { target, world: hit.world })
}

watch(
  () => [props.design, props.definitions],
  scheduleSceneReload,
)

watch(
  () => props.colliders,
  colliders => {
    if (viewport && colliders && loadedDesign === props.design) {
      viewport.previewColliders(props.design.devices[0]!.id, colliders)
    }
  },
)

watch(
  () => props.frame,
  (frame) => {
    if (!viewport) return
    clearReloadTimer()
    if (frame) {
      viewport.present(frame)
      return
    }
    void refreshScene()
  },
)

watch(
  () => props.selected,
  (target) => {
    viewport?.highlight(target)
  },
)

async function initialize() {
  if (!canvas.value) return
  loadError.value = ''
  if (!viewport) {
    try {
      viewport = createViewport(canvas.value, {
        resolveVisual: platformVisualUrl,
      })
      ready.value = true
    } catch (cause) {
      loadError.value = errorMessage(cause)
      return
    }
  }
  await refreshScene()
}

onMounted(() => {
  void initialize()
})

onBeforeUnmount(() => {
  clearReloadTimer()
  sceneQueued = false
  viewport?.dispose()
  viewport = null
})
</script>

<template>
  <div class="device-viewport" :class="{ 'is-calibrating': props.calibrating }">
    <canvas
      ref="canvas"
      class="device-viewport__canvas"
      :aria-label="label"
      @click="onCanvasClick"
    />
    <div v-if="!ready && !loadError" class="device-viewport__overlay">
      <UiBusyState compact label="初始化三维视口…" />
    </div>
    <div v-if="loadError" class="device-viewport__overlay">
      <UiErrorState title="三维预览加载失败" :message="loadError" retry-label="重试" @retry="initialize" />
    </div>
    <slot />
  </div>
</template>

<style scoped>
.device-viewport {
  position: relative;
  min-height: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: var(--ui-radius-lg);
  background:
    radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--ui-color-accent-soft) 60%, var(--ui-color-surface)), transparent 65%),
    var(--ui-color-surface-subtle);
}

.device-viewport.is-calibrating .device-viewport__canvas {
  cursor: crosshair;
}

.device-viewport__canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: default;
}

.device-viewport__overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 16px;
  background: color-mix(in srgb, var(--ui-color-surface) 88%, transparent);
  backdrop-filter: blur(2px);
}
</style>
