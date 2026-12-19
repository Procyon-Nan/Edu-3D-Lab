<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Maximize, ZoomIn, ZoomOut } from 'lucide-vue-next'
import { UiEmptyState, UiSelect, UiToolButton } from '@edu/ui'
import { endpointKey } from '../channels'
import { targetLabel } from '../model'
import { useCircuitStore } from '../ui/context'
import { WIRE_COLORS } from '../store'
import {
  buildBreadboardWires,
  holeTarget,
  nearestBreadboardHole,
  type BreadboardHole,
} from './breadboard'

const store = useCircuitStore()
const svgEl = ref<SVGSVGElement | null>(null)
const hoveredPortId = ref<string | null>(null)
const zoom = ref(1)
const panX = ref(0)
const panZ = ref(0)
const dragging = ref(false)
let dragStartClientX = 0
let dragStartClientY = 0
let dragStartPanX = 0
let dragStartPanZ = 0
let dragMoved = false

const breadboards = computed(() => store.breadboardParts())
const deviceOptions = computed(() =>
  breadboards.value.map((part) => ({ value: part.deviceId, label: part.deviceId })),
)
const effectiveDeviceId = computed<string | null>(() => {
  const preferred = store.state.wire.breadboardDeviceId
  if (preferred !== null && breadboards.value.some((part) => part.deviceId === preferred)) {
    return preferred
  }
  return breadboards.value[0]?.deviceId ?? null
})
const model = computed(() => {
  const id = effectiveDeviceId.value
  if (id === null) return null
  return store.breadboardModel(id)
})

const viewBox = computed(() => {
  const current = model.value
  if (current === null) return '0 0 1 1'
  const pad = Math.max(current.pitch * 2.5, 0.003)
  const baseWidth = current.bounds.maxX - current.bounds.minX + pad * 2
  const baseHeight = current.bounds.maxZ - current.bounds.minZ + pad * 2
  const width = baseWidth / zoom.value
  const height = baseHeight / zoom.value
  const centerX = (current.bounds.minX + current.bounds.maxX) / 2 + panX.value
  const centerZ = (current.bounds.minZ + current.bounds.maxZ) / 2 + panZ.value
  return `${centerX - width / 2} ${centerZ - height / 2} ${width} ${height}`
})

const hoveredHole = computed<BreadboardHole | null>(() => {
  const current = model.value
  if (current === null || hoveredPortId.value === null) return null
  return current.holeByPortId.get(hoveredPortId.value) ?? null
})

const selectedHole = computed<BreadboardHole | null>(() => {
  const current = model.value
  const selection = store.state.selection
  if (current === null || selection === null || selection.portId === undefined) return null
  if (selection.deviceId !== current.deviceId) return null
  if (selection.partPath.length !== current.partPath.length) return null
  if (!selection.partPath.every((segment, index) => segment === current.partPath[index])) return null
  return current.holeByPortId.get(selection.portId) ?? null
})

const highlightGroupId = computed(() => hoveredHole.value?.groupId ?? selectedHole.value?.groupId ?? null)

const activeHole = computed(() => hoveredHole.value ?? selectedHole.value)

const wireViews = computed(() => {
  const current = model.value
  if (current === null) return []
  return buildBreadboardWires(store.state.design.connections, current)
})

function colorCss(name: string): string {
  return WIRE_COLORS.find((item) => item.value === name)?.css ?? 'var(--ui-color-accent)'
}

function holeMatchesTarget(hole: BreadboardHole, slot: 'a' | 'b'): boolean {
  const target = slot === 'a' ? store.state.wire.a : store.state.wire.b
  if (target === null || target.deviceId !== hole.target.deviceId) return false
  if (target.partPath.length !== hole.target.partPath.length) return false
  if (!target.partPath.every((segment, index) => segment === hole.target.partPath[index])) return false
  return target.portId === hole.portId
}

const draftA = computed(() => {
  const current = model.value
  if (current === null) return null
  return current.holes.find((hole) => holeMatchesTarget(hole, 'a')) ?? null
})
const draftB = computed(() => {
  const current = model.value
  if (current === null) return null
  return current.holes.find((hole) => holeMatchesTarget(hole, 'b')) ?? null
})

const previewEnd = computed<BreadboardHole | null>(() => {
  if (draftB.value !== null) return draftB.value
  if (store.state.wire.a === null) return hoveredHole.value
  if (hoveredHole.value !== null && !holeMatchesTarget(hoveredHole.value, 'a')) return hoveredHole.value
  return null
})

const columnLabels = computed(() => {
  const current = model.value
  if (current === null) return []
  return current.columnLabels.filter((item) => item.column === 1 || item.column % 5 === 0)
})

const railLabels = computed(() => {
  const current = model.value
  if (current === null) return []
  return current.railLabels
})

const hoverInfo = computed(() => {
  const hole = activeHole.value
  if (hole === null) return null
  return {
    portId: hole.portId,
    groupLabel: hole.groupLabel,
    count: hole.groupPortIds.length,
    members: hole.groupPortIds.join('、'),
    targetText: targetLabel(holeTarget(hole)),
  }
})

function clientToLocal(event: PointerEvent | MouseEvent): { x: number; z: number } | null {
  const svg = svgEl.value
  if (svg === null) return null
  const ctm = svg.getScreenCTM()
  if (ctm === null) return null
  const point = svg.createSVGPoint()
  point.x = event.clientX
  point.y = event.clientY
  const local = point.matrixTransform(ctm.inverse())
  return { x: local.x, z: local.y }
}

function updateHover(event: PointerEvent): void {
  const current = model.value
  if (current === null) return
  const local = clientToLocal(event)
  if (local === null) return
  const widthInMeters = (current.bounds.maxX - current.bounds.minX + current.pitch * 5) / zoom.value
  const radius = Math.max(current.pitch * 0.7, widthInMeters * 0.009)
  const hole = nearestBreadboardHole(current, local.x, local.z, radius)
  const nextId = hole?.portId ?? null
  if (nextId !== hoveredPortId.value) {
    hoveredPortId.value = nextId
    store.setHoveredEndpoint(hole === null ? null : endpointKey(hole.target))
  }
}

function onWheel(event: WheelEvent): void {
  const current = model.value
  if (current === null) return
  const local = clientToLocal(event)
  const oldZoom = zoom.value
  const factor = event.deltaY < 0 ? 1.18 : 1 / 1.18
  const nextZoom = Math.min(8, Math.max(0.6, oldZoom * factor))
  if (local !== null) {
    const oldCenterX = (current.bounds.minX + current.bounds.maxX) / 2 + panX.value
    const oldCenterZ = (current.bounds.minZ + current.bounds.maxZ) / 2 + panZ.value
    const ratio = oldZoom / nextZoom
    const newCenterX = local.x + (oldCenterX - local.x) * ratio
    const newCenterZ = local.z + (oldCenterZ - local.z) * ratio
    panX.value = newCenterX - (current.bounds.minX + current.bounds.maxX) / 2
    panZ.value = newCenterZ - (current.bounds.minZ + current.bounds.maxZ) / 2
  }
  zoom.value = nextZoom
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  dragging.value = true
  dragMoved = false
  dragStartClientX = event.clientX
  dragStartClientY = event.clientY
  dragStartPanX = panX.value
  dragStartPanZ = panZ.value
  svgEl.value?.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  const current = model.value
  if (current === null) return
  if (dragging.value) {
    const dx = event.clientX - dragStartClientX
    const dy = event.clientY - dragStartClientY
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragMoved = true
    const rect = svgEl.value?.getBoundingClientRect()
    if (rect && rect.width > 0 && rect.height > 0) {
      const scaleX = (current.bounds.maxX - current.bounds.minX + current.pitch * 5) / zoom.value / rect.width
      const scaleZ = (current.bounds.maxZ - current.bounds.minZ + current.pitch * 5) / zoom.value / rect.height
      panX.value = dragStartPanX - dx * scaleX
      panZ.value = dragStartPanZ - dy * scaleZ
    }
    return
  }
  updateHover(event)
}

function onPointerUp(event: PointerEvent): void {
  if (dragging.value) {
    dragging.value = false
    try {
      svgEl.value?.releasePointerCapture(event.pointerId)
    } catch {
      // 指针捕获已由浏览器释放
    }
  }
}

function onPointerLeave(): void {
  if (!dragging.value) {
    hoveredPortId.value = null
    store.setHoveredEndpoint(null)
  }
}

function onClick(event: MouseEvent): void {
  if (dragMoved) {
    dragMoved = false
    return
  }
  const current = model.value
  if (current === null) return
  updateHover(event as PointerEvent)
  const hole = hoveredHole.value
  if (hole !== null) {
    store.selectTarget(holeTarget(hole))
  }
}

function zoomBy(factor: number): void {
  zoom.value = Math.min(8, Math.max(0.6, zoom.value * factor))
}

function resetView(): void {
  zoom.value = 1
  panX.value = 0
  panZ.value = 0
}

function onDeviceChange(deviceId: string): void {
  store.setBreadboardDevice(deviceId)
}

watch(effectiveDeviceId, () => {
  hoveredPortId.value = null
  store.setHoveredEndpoint(null)
  resetView()
})

onBeforeUnmount(() => {
  store.setHoveredEndpoint(null)
})
</script>

<template>
  <div class="cl-panel">
    <UiEmptyState
      v-if="breadboards.length === 0"
      title="当前设计没有面包板"
      description="在器材库添加 830 孔面包板后，可在此查看孔位、内部连通组并选择接线端点。"
    />
    <template v-else>
      <div class="cl-bb-toolbar">
        <UiSelect
          v-if="breadboards.length > 1"
          :model-value="effectiveDeviceId ?? ''"
          :options="deviceOptions"
          size="sm"
          hide-label
          aria-label="选择面包板"
          @update:model-value="onDeviceChange"
        />
        <span v-else class="cl-bb-device">{{ effectiveDeviceId }}</span>
        <UiToolButton label="缩小面包板" size="sm" @click="zoomBy(1 / 1.25)">
          <ZoomOut :size="14" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton label="放大面包板" size="sm" @click="zoomBy(1.25)">
          <ZoomIn :size="14" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton label="重置面包板视图" size="sm" @click="resetView">
          <Maximize :size="14" aria-hidden="true" />
        </UiToolButton>
      </div>

      <UiEmptyState v-if="model === null" title="无法读取面包板孔位" />

      <template v-else>
        <div class="cl-bb-stage">
          <svg
            ref="svgEl"
            class="cl-bb-svg"
            :viewBox="viewBox"
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="面包板孔位预览"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerUp"
            @pointerleave="onPointerLeave"
            @click="onClick"
            @wheel.prevent="onWheel"
          >
            <rect
              :x="model.bounds.minX - model.pitch * 1.8"
              :y="model.bounds.minZ - model.pitch * 1.8"
              :width="model.bounds.maxX - model.bounds.minX + model.pitch * 3.6"
              :height="model.bounds.maxZ - model.bounds.minZ + model.pitch * 3.6"
              rx="0.0012"
              class="cl-bb-board"
            />
            <line
              :x1="model.bounds.minX - model.pitch"
              :x2="model.bounds.maxX + model.pitch"
              :y1="(model.bounds.minZ + model.bounds.maxZ) / 2"
              :y2="(model.bounds.minZ + model.bounds.maxZ) / 2"
              class="cl-bb-channel"
            />

            <circle
              v-for="hole in model.holes"
              :key="hole.portId"
              :cx="hole.localX"
              :cy="hole.localZ"
              :r="Math.max(model.pitch * 0.36, (model.bounds.maxX - model.bounds.minX) * 0.003)"
              class="cl-bb-hole"
              :class="{
                'is-group': highlightGroupId !== null && hole.groupId === highlightGroupId,
                'is-hover': hoveredPortId === hole.portId,
                'is-selected': selectedHole?.portId === hole.portId,
                'is-draft': holeMatchesTarget(hole, 'a') || holeMatchesTarget(hole, 'b'),
              }"
            />

            <text
              v-for="col in columnLabels"
              :key="`col-${col.column}`"
              :x="col.x"
              :y="model.bounds.minZ - model.pitch * 1.15"
              class="cl-bb-label"
              text-anchor="middle"
            >
              {{ col.column }}
            </text>
            <text
              v-for="(rail, index) in railLabels"
              :key="`rail-${index}`"
              :x="model.bounds.minX - model.pitch * 1.5"
              :y="rail.z"
              class="cl-bb-rail-label"
              text-anchor="end"
            >
              {{ rail.label }}
            </text>

            <g class="cl-bb-wires">
              <template v-for="wire in wireViews" :key="wire.id">
                <line
                  v-if="wire.bothOnBoard && wire.to"
                  :x1="wire.from.x"
                  :y1="wire.from.z"
                  :x2="wire.to.x"
                  :y2="wire.to.z"
                  :stroke="colorCss(wire.color)"
                  class="cl-bb-wire"
                />
                <circle
                  v-else
                  :cx="wire.from.x"
                  :cy="wire.from.z"
                  :r="model.pitch * 0.42"
                  :stroke="colorCss(wire.color)"
                  class="cl-bb-wire-dot"
                >
                  <title>{{ wire.from.label }} → {{ wire.otherLabel }}</title>
                </circle>
              </template>
            </g>

            <line
              v-if="draftA && previewEnd"
              :x1="draftA.localX"
              :y1="draftA.localZ"
              :x2="previewEnd.localX"
              :y2="previewEnd.localZ"
              class="cl-bb-preview"
            />
            <circle
              v-if="previewEnd"
              :cx="previewEnd.localX"
              :cy="previewEnd.localZ"
              :r="model.pitch * 0.48"
              class="cl-bb-preview-ring"
            />
          </svg>
        </div>

        <div v-if="hoverInfo" class="cl-bb-info">
          <strong>{{ hoverInfo.portId }}</strong>
          <span>{{ hoverInfo.groupLabel }}</span>
          <small>同组 {{ hoverInfo.count }} 孔：{{ hoverInfo.members }}</small>
          <small v-if="hoverInfo.count > 12">（连通组包含同列或同一电源轨分段全部孔位）</small>
        </div>
        <div v-else class="cl-bb-empty-hint">
          拖动平移，滚轮缩放；悬停孔位查看内部连通组，点击孔位选中端点。开启左侧“接线”工具的接线模式后，可依次点击两个端点形成导线预览。
        </div>

        <div v-if="store.state.wire.a" class="cl-bb-draft">
          <span>待确认连线：{{ targetLabel(store.state.wire.a) }} →</span>
          <strong>{{
            previewEnd
              ? targetLabel(holeTarget(previewEnd))
              : store.state.wire.b
                ? targetLabel(store.state.wire.b)
                : '悬停或选择终点'
          }}</strong>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.cl-panel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px 12px;
  min-width: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
}

.cl-bb-toolbar {
  display: flex;
  align-items: center;
  gap: 4px;
}

.cl-bb-device {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cl-bb-toolbar :deep(.ui-select-field) {
  flex: 1 1 auto;
  margin: 0;
}

.cl-bb-stage {
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
  overflow: hidden;
}

.cl-bb-svg {
  display: block;
  width: 100%;
  height: 168px;
  touch-action: none;
  cursor: crosshair;
}

.cl-bb-board {
  fill: var(--ui-color-surface);
  stroke: var(--ui-color-border-strong);
  stroke-width: 0.0005;
}

.cl-bb-channel {
  stroke: var(--ui-color-border-subtle);
  stroke-width: 0.0008;
}

.cl-bb-hole {
  fill: var(--ui-color-border-strong);
  transition: fill var(--ui-duration-fast) var(--ui-ease-standard);
}

.cl-bb-hole.is-group {
  fill: var(--ui-color-accent-soft-hover);
  stroke: var(--ui-color-accent);
  stroke-width: 0.0003;
}

.cl-bb-hole.is-hover {
  fill: var(--ui-color-accent);
}

.cl-bb-hole.is-selected {
  fill: var(--ui-color-accent);
  stroke: var(--ui-color-accent-active);
  stroke-width: 0.0006;
}

.cl-bb-hole.is-draft {
  fill: var(--ui-color-warning);
}

.cl-bb-label {
  fill: var(--ui-color-text-muted);
  font-size: 0.0045px;
  user-select: none;
}

.cl-bb-rail-label {
  fill: var(--ui-color-text-muted);
  font-size: 0.0036px;
  user-select: none;
}

.cl-bb-wires {
  pointer-events: none;
}

.cl-bb-wire {
  stroke-width: 0.001;
  stroke-linecap: round;
}

.cl-bb-wire-dot {
  fill: var(--ui-color-surface);
  stroke-width: 0.001;
}

.cl-bb-preview {
  stroke: var(--ui-color-accent);
  stroke-width: 0.0011;
  stroke-dasharray: 0.002 0.0012;
  pointer-events: none;
}

.cl-bb-preview-ring {
  fill: none;
  stroke: var(--ui-color-accent);
  stroke-width: 0.0006;
  pointer-events: none;
}

.cl-bb-info,
.cl-bb-draft {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
  font-size: var(--ui-font-size-xs);
  line-height: 1.45;
}

.cl-bb-info strong,
.cl-bb-draft strong {
  color: var(--ui-color-text-strong);
}

.cl-bb-info span {
  color: var(--ui-color-accent);
}

.cl-bb-info small,
.cl-bb-empty-hint,
.cl-bb-draft span {
  color: var(--ui-color-text-muted);
}

.cl-bb-empty-hint {
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.cl-bb-draft {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px;
  border: 1px dashed var(--ui-color-accent);
  background: var(--ui-color-accent-soft);
}
</style>
