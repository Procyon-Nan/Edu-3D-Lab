<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Maximize, ZoomIn, ZoomOut } from 'lucide-vue-next'
import { UiEmptyState, UiErrorState, UiReadonlyHint, UiSpinner, UiToolButton } from '@edu/ui'
import type { Target } from '@edu/contracts'
import { partLabel, samePartTarget, targetLabel } from '../model'
import { useCircuitStore } from '../ui/context'
import {
  buildSchematicLayout,
  componentPrimaryValue,
  type SchematicComponent,
  type SchematicNodeSummary,
  type SchematicPin,
  type SchematicWire,
} from './layout'

const store = useCircuitStore()
const svgEl = ref<SVGSVGElement | null>(null)
const hoveredNodeId = ref<string | null>(null)
const dragging = ref(false)
const view = reactive({ x: 0, y: 0, w: 800, h: 600 })
let dragStartX = 0
let dragStartY = 0
let dragStartClientX = 0
let dragStartClientY = 0
let dragMoved = false

const layout = computed(() => {
  const network = store.state.topology
  if (network === null) return null
  return buildSchematicLayout(network, store.state.design, store.definitions)
})

watch(
  layout,
  (next) => {
    if (next === null) return
    view.x = 0
    view.y = 0
    view.w = next.width
    view.h = next.height
  },
  { immediate: true },
)

const viewBox = computed(() => `${view.x} ${view.y} ${view.w} ${view.h}`)

const selectedComponentKey = computed(() => {
  const selection = store.state.selection
  if (selection === null) return null
  if (layout.value === null) return null
  const found = layout.value.components.find((component) =>
    samePartTarget(component.target, selection),
  )
  return found?.key ?? null
})

const selectedComponent = computed<SchematicComponent | null>(() => {
  if (layout.value === null) return null
  const key = selectedComponentKey.value
  if (key === null) return null
  return layout.value.components.find((component) => component.key === key) ?? null
})

const highlightedNodeId = computed(() => store.state.wire.highlightedNodeId)

const highlightedNode = computed<SchematicNodeSummary | null>(() => {
  if (layout.value === null) return null
  const nodeId = highlightedNodeId.value
  if (nodeId === null) return null
  return layout.value.nodes.find((node) => node.id === nodeId) ?? null
})

const blockedReason = computed(() => {
  void store.state.design
  void store.state.runState
  return store.designBlockedReason()
})

function svgPoint(event: MouseEvent | WheelEvent): { x: number; y: number } | null {
  const svg = svgEl.value
  if (svg === null) return null
  const ctm = svg.getScreenCTM()
  if (ctm === null) return null
  const point = svg.createSVGPoint()
  point.x = event.clientX
  point.y = event.clientY
  const mapped = point.matrixTransform(ctm.inverse())
  return { x: mapped.x, y: mapped.y }
}

function zoomBy(factor: number, anchor?: { x: number; y: number }): void {
  const current = layout.value
  if (current === null) return
  const minWidth = Math.min(160, current.width * 0.35)
  const maxWidth = current.width * 2.4
  const nextWidth = Math.min(maxWidth, Math.max(minWidth, view.w / factor))
  const actualFactor = view.w / nextWidth
  const center = anchor ?? { x: view.x + view.w / 2, y: view.y + view.h / 2 }
  view.x = center.x - (center.x - view.x) / actualFactor
  view.y = center.y - (center.y - view.y) / actualFactor
  const aspect = current.height / current.width
  view.w = nextWidth
  view.h = nextWidth * aspect
}

function resetView(): void {
  const current = layout.value
  if (current === null) return
  view.x = 0
  view.y = 0
  view.w = current.width
  view.h = current.height
}

function onWheel(event: WheelEvent): void {
  const anchor = svgPoint(event)
  zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15, anchor ?? undefined)
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  dragging.value = true
  dragMoved = false
  dragStartX = view.x
  dragStartY = view.y
  dragStartClientX = event.clientX
  dragStartClientY = event.clientY
  svgEl.value?.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging.value) return
  const dxPx = event.clientX - dragStartClientX
  const dyPx = event.clientY - dragStartClientY
  if (Math.abs(dxPx) > 2 || Math.abs(dyPx) > 2) dragMoved = true
  const rect = svgEl.value?.getBoundingClientRect()
  if (rect === undefined || rect.width <= 0 || rect.height <= 0) return
  const scale = Math.min(rect.width / view.w, rect.height / view.h)
  if (!(scale > 0)) return
  view.x = dragStartX - dxPx / scale
  view.y = dragStartY - dyPx / scale
}

function onPointerUp(event: PointerEvent): void {
  if (!dragging.value) return
  dragging.value = false
  try {
    svgEl.value?.releasePointerCapture(event.pointerId)
  } catch {
    // 指针捕获已释放
  }
}

function onBackgroundClick(event: MouseEvent): void {
  if (dragMoved) {
    dragMoved = false
    return
  }
  const target = event.target as Element | null
  if (target !== null && target.classList.contains('cl-sch-bg')) {
    store.selectTarget(null, { stageWire: false })
  }
}

function selectComponent(component: SchematicComponent): void {
  store.selectComponent(component.target)
}

function selectWire(wire: SchematicWire): void {
  store.selectNode(wire.nodeId)
}

function selectPin(pin: SchematicPin): void {
  const target: Target = {
    deviceId: pin.target.deviceId,
    partPath: [...pin.target.partPath],
    portId: pin.portId,
  }
  store.selectTarget(target, { stageWire: false })
}

const INSIDE_PIN_LABEL_KINDS = new Set<string>([
  'npn',
  'opamp',
  'logic-gate',
  'd-flip-flop',
  'counter-2bit',
  'decoder-2to4',
  'generic',
])

const ALWAYS_PIN_LABEL_KINDS = new Set<string>([
  'diode',
  'npn',
  'opamp',
  'logic-gate',
  'd-flip-flop',
  'counter-2bit',
  'decoder-2to4',
  'signal-generator',
])

function pinLabelX(pin: SchematicPin, component: SchematicComponent): number {
  const inside = INSIDE_PIN_LABEL_KINDS.has(component.kind)
  if (pin.side === 'left') return inside ? component.body.x + 6 : pin.x + 2
  if (pin.side === 'right') {
    return inside ? component.body.x + component.body.width - 6 : pin.x - 2
  }
  if (pin.side === 'top' && (component.kind === 'npn' || component.kind === 'opamp')) {
    return pin.x + 5
  }
  if (pin.side === 'bottom' && component.kind === 'potentiometer') return pin.x + 6
  return pin.x
}

function pinLabelY(pin: SchematicPin, component: SchematicComponent): number {
  const inside = INSIDE_PIN_LABEL_KINDS.has(component.kind)
  if (inside) {
    if (pin.side === 'top') return component.body.y + 13
    if (pin.side === 'bottom') return component.body.y + component.body.height - 4
    return pin.y + 3
  }
  if (pin.side === 'bottom') return pin.y + 3
  if (pin.side === 'top') return pin.y - 6
  return pin.y - 5
}

function pinLabelAnchor(
  pin: SchematicPin,
  component: SchematicComponent,
): 'end' | 'start' | 'middle' {
  const inside = INSIDE_PIN_LABEL_KINDS.has(component.kind)
  if (inside) {
    if (pin.side === 'left') return 'start'
    if (pin.side === 'right') return 'end'
    if (
      (component.kind === 'npn' || component.kind === 'opamp') &&
      (pin.side === 'top' || pin.side === 'bottom')
    ) {
      return 'start'
    }
    return 'middle'
  }
  if (pin.side === 'left') return 'start'
  if (pin.side === 'right') return 'end'
  if (pin.side === 'bottom' && component.kind === 'potentiometer') return 'start'
  return 'middle'
}

function showPinLabel(component: SchematicComponent, pin: SchematicPin): boolean {
  if (component.pins.length > 3) return true
  if (ALWAYS_PIN_LABEL_KINDS.has(component.kind)) return true
  if (selectedComponentKey.value !== component.key) return false
  return store.state.selection?.portId === pin.portId
}

function pinTitle(pin: SchematicPin): string {
  const purpose = pin.purpose.length > 0 && pin.purpose !== pin.portId ? ` · ${pin.purpose}` : ''
  return `端点 ${targetLabel(pin.target)} · ${pin.nodeIndex === null ? '未接入节点' : `节点 N${pin.nodeIndex}`}${purpose}`
}

function wireTitle(wire: SchematicWire): string {
  const node = layout.value?.nodes.find((item) => item.id === wire.nodeId)
  return node === undefined ? wire.nodeId : `${node.label}（点击在三维视图定位同一节点）`
}

function componentTitle(component: SchematicComponent): string {
  return `${partLabel(component.target)}：${component.description}`
}
</script>

<template>
  <div class="cl-sch">
    <header class="cl-sch-toolbar">
      <div class="cl-sch-title">
        <strong>只读原理图</strong>
        <small v-if="store.state.topology">
          {{ store.state.nodeCount }} 节点 · {{ store.state.branchCount }} 支路
        </small>
      </div>
      <div class="cl-sch-actions">
        <UiToolButton label="缩小原理图" size="sm" :disabled="layout === null" @click="zoomBy(1 / 1.2)">
          <ZoomOut :size="15" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton label="放大原理图" size="sm" :disabled="layout === null" @click="zoomBy(1.2)">
          <ZoomIn :size="15" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton label="适配原理图" size="sm" :disabled="layout === null" @click="resetView">
          <Maximize :size="15" aria-hidden="true" />
        </UiToolButton>
      </div>
    </header>

    <UiReadonlyHint
      v-if="blockedReason"
      class="cl-sch-hint"
      label="只读"
      :message="blockedReason"
    />

    <div v-if="store.state.topologyLoading && store.state.topology === null" class="cl-sch-state">
      <UiSpinner size="md" />
      <span>正在读取电气网络拓扑…</span>
    </div>
    <div v-else-if="store.state.topologyError" class="cl-sch-state">
      <UiErrorState
        title="电气网络加载失败"
        :message="store.state.topologyError"
        retry-label="重试"
        @retry="store.refreshTopology()"
      />
    </div>
    <div v-else-if="layout === null || layout.nodes.length === 0" class="cl-sch-state">
      <UiEmptyState
        title="当前设计没有电气节点"
        description="添加元件、开发板或面包板后，原理图会按求解器返回的实际网络同步生成。"
      />
    </div>
    <template v-else>
      <div class="cl-sch-stage">
        <svg
          ref="svgEl"
          class="cl-sch-svg"
          :viewBox="viewBox"
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label="只读电路原理图"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
          @wheel.prevent="onWheel"
          @click="onBackgroundClick"
        >
          <rect
            class="cl-sch-bg"
            :x="view.x - 200"
            :y="view.y - 200"
            :width="view.w + 400"
            :height="view.h + 400"
          />

          <g class="cl-sch-wires">
            <g v-for="wire in layout.wires" :key="wire.nodeId">
              <path
                class="cl-sch-wire-hit"
                :d="wire.d"
                @click.stop="selectWire(wire)"
                @pointerenter="hoveredNodeId = wire.nodeId"
                @pointerleave="hoveredNodeId = null"
              >
                <title>{{ wireTitle(wire) }}</title>
              </path>
              <path
                class="cl-sch-wire"
                :class="{
                  'is-highlighted': highlightedNodeId === wire.nodeId,
                  'is-hovered': hoveredNodeId === wire.nodeId,
                }"
                :d="wire.d"
                pointer-events="none"
              />
              <circle
                v-if="wire.hub && wire.pinCount >= 3"
                :cx="wire.hub.x"
                :cy="wire.hub.y"
                r="3.4"
                class="cl-sch-junction"
                :class="{ 'is-highlighted': highlightedNodeId === wire.nodeId }"
                pointer-events="none"
              />
              <text
                v-if="wire.hub"
                :x="wire.hub.x + 6"
                :y="wire.hub.y - 5"
                class="cl-sch-node-label"
                :class="{ 'is-highlighted': highlightedNodeId === wire.nodeId }"
                pointer-events="none"
              >
                N{{ wire.nodeIndex }}
              </text>
            </g>
          </g>

          <g
            v-for="component in layout.components"
            :key="component.key"
            class="cl-sch-component"
            :class="{ 'is-selected': selectedComponentKey === component.key }"
            :transform="`translate(${component.body.x} ${component.body.y})`"
            @click.stop="selectComponent(component)"
          >
            <title>{{ componentTitle(component) }}</title>
            <rect
              :width="component.body.width"
              :height="component.body.height"
              class="cl-sch-component-hit"
              @click.stop="selectComponent(component)"
            />

            <g v-if="component.kind === 'resistor'" class="cl-sch-symbol">
              <line x1="0" :y1="component.body.height / 2" x2="22" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line :x1="component.body.width - 22" :y1="component.body.height / 2" :x2="component.body.width" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <rect
                :x="22"
                :y="component.body.height / 2 - 10"
                :width="component.body.width - 44"
                :height="20"
                rx="3"
                class="cl-sch-symbol-stroke"
              />
            </g>
            <g v-else-if="component.kind === 'capacitor'" class="cl-sch-symbol">
              <line x1="0" :y1="component.body.height / 2" :x2="component.body.width / 2 - 5" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line :x1="component.body.width / 2 + 5" :y1="component.body.height / 2" :x2="component.body.width" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line
                :x1="component.body.width / 2 - 5"
                :y1="14"
                :x2="component.body.width / 2 - 5"
                :y2="component.body.height - 14"
                class="cl-sch-symbol-stroke"
              />
              <line
                :x1="component.body.width / 2 + 5"
                :y1="14"
                :x2="component.body.width / 2 + 5"
                :y2="component.body.height - 14"
                class="cl-sch-symbol-stroke"
              />
            </g>
            <g v-else-if="component.kind === 'inductor'" class="cl-sch-symbol">
              <line x1="0" :y1="component.body.height / 2" :x2="component.body.width / 2 - 32" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line :x1="component.body.width / 2 + 32" :y1="component.body.height / 2" :x2="component.body.width" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <path
                :d="`M ${component.body.width / 2 - 32} ${component.body.height / 2} q 8 -16 16 0 q 8 -16 16 0 q 8 -16 16 0 q 8 -16 16 0`"
                class="cl-sch-symbol-stroke"
                fill="none"
              />
            </g>
            <g v-else-if="component.kind === 'signal-generator'" class="cl-sch-symbol">
              <line x1="0" :y1="component.body.height / 2" :x2="component.body.width / 2 - 18" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line :x1="component.body.width / 2 + 18" :y1="component.body.height / 2" :x2="component.body.width" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <circle
                :cx="component.body.width / 2"
                :cy="component.body.height / 2"
                r="18"
                class="cl-sch-symbol-stroke"
                fill="var(--ui-color-surface)"
              />
              <path
                :d="`M ${component.body.width / 2 - 10} ${component.body.height / 2} q 5 -10 10 0 t 10 0`"
                class="cl-sch-symbol-stroke"
                fill="none"
              />
            </g>
            <g v-else-if="component.kind === 'voltage-source' || component.kind === 'current-source'" class="cl-sch-symbol">
              <line x1="0" :y1="component.body.height / 2" :x2="component.body.width / 2 - 18" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line :x1="component.body.width / 2 + 18" :y1="component.body.height / 2" :x2="component.body.width" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <circle
                :cx="component.body.width / 2"
                :cy="component.body.height / 2"
                r="18"
                class="cl-sch-symbol-stroke"
                fill="var(--ui-color-surface)"
              />
              <text
                v-if="component.kind === 'voltage-source'"
                :x="component.body.width / 2"
                :y="component.body.height / 2 + 4"
                class="cl-sch-symbol-text"
                text-anchor="middle"
              >
                +/−
              </text>
              <text
                v-else
                :x="component.body.width / 2"
                :y="component.body.height / 2 + 4"
                class="cl-sch-symbol-text"
                text-anchor="middle"
              >
                →
              </text>
            </g>
            <g v-else-if="component.kind === 'led'" class="cl-sch-symbol">
              <line x1="0" :y1="component.body.height / 2" :x2="component.body.width / 2 - 16" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line :x1="component.body.width / 2 + 12" :y1="component.body.height / 2" :x2="component.body.width" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <polygon
                :points="`${component.body.width / 2 - 16},${component.body.height / 2 - 14} ${component.body.width / 2 - 16},${component.body.height / 2 + 14} ${component.body.width / 2 + 12},${component.body.height / 2}`"
                class="cl-sch-symbol-fill"
              />
              <line
                :x1="component.body.width / 2 + 12"
                :y1="component.body.height / 2 - 14"
                :x2="component.body.width / 2 + 12"
                :y2="component.body.height / 2 + 14"
                class="cl-sch-symbol-stroke"
              />
              <line
                :x1="component.body.width / 2 + 2"
                :y1="component.body.height / 2 - 20"
                :x2="component.body.width / 2 + 14"
                :y2="component.body.height / 2 - 28"
                class="cl-sch-symbol-thin"
              />
              <line
                :x1="component.body.width / 2 - 10"
                :y1="component.body.height / 2 - 20"
                :x2="component.body.width / 2 + 2"
                :y2="component.body.height / 2 - 28"
                class="cl-sch-symbol-thin"
              />
            </g>
            <g v-else-if="component.kind === 'diode'" class="cl-sch-symbol">
              <line x1="0" :y1="component.body.height / 2" :x2="component.body.width / 2 - 16" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line :x1="component.body.width / 2 + 12" :y1="component.body.height / 2" :x2="component.body.width" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <polygon
                :points="`${component.body.width / 2 - 16},${component.body.height / 2 - 14} ${component.body.width / 2 - 16},${component.body.height / 2 + 14} ${component.body.width / 2 + 12},${component.body.height / 2}`"
                class="cl-sch-symbol-stroke"
                fill="none"
              />
              <line
                :x1="component.body.width / 2 + 12"
                :y1="component.body.height / 2 - 14"
                :x2="component.body.width / 2 + 12"
                :y2="component.body.height / 2 + 14"
                class="cl-sch-symbol-stroke"
              />
            </g>
            <g v-else-if="component.kind === 'npn'" class="cl-sch-symbol">
              <circle
                :cx="component.body.width * 0.44"
                :cy="component.body.height / 2"
                r="25"
                class="cl-sch-symbol-stroke"
                fill="var(--ui-color-surface)"
              />
              <line x1="0" :y1="component.body.height / 2" :x2="component.body.width * 0.36" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line
                :x1="component.body.width * 0.36"
                :y1="component.body.height / 2 - 15"
                :x2="component.body.width * 0.36"
                :y2="component.body.height / 2 + 15"
                class="cl-sch-symbol-stroke"
              />
              <line
                :x1="component.body.width * 0.36"
                :y1="component.body.height / 2 - 9"
                :x2="component.body.width * 0.68"
                :y2="component.body.height * 0.17"
                class="cl-sch-symbol-stroke"
              />
              <line
                :x1="component.body.width * 0.68"
                :y1="component.body.height * 0.17"
                :x2="component.body.width * 0.68"
                y2="0"
                class="cl-sch-symbol-stroke"
              />
              <line
                :x1="component.body.width * 0.36"
                :y1="component.body.height / 2 + 9"
                :x2="component.body.width * 0.68"
                :y2="component.body.height * 0.83"
                class="cl-sch-symbol-stroke"
              />
              <line
                :x1="component.body.width * 0.68"
                :y1="component.body.height * 0.83"
                :x2="component.body.width * 0.68"
                :y2="component.body.height"
                class="cl-sch-symbol-stroke"
              />
              <polygon points="72.4,68 62,67.3 66,59.9" class="cl-sch-symbol-fill" />
            </g>
            <g v-else-if="component.kind === 'opamp'" class="cl-sch-symbol">
              <polygon
                :points="`14,8 14,${component.body.height - 8} ${component.body.width - 18},${component.body.height / 2}`"
                class="cl-sch-symbol-stroke"
                fill="var(--ui-color-surface)"
              />
              <line x1="0" :y1="component.body.height * 0.3" x2="14" :y2="component.body.height * 0.3" class="cl-sch-symbol-stroke" />
              <line x1="0" :y1="component.body.height * 0.7" x2="14" :y2="component.body.height * 0.7" class="cl-sch-symbol-stroke" />
              <line
                :x1="component.body.width - 18"
                :y1="component.body.height / 2"
                :x2="component.body.width"
                :y2="component.body.height / 2"
                class="cl-sch-symbol-stroke"
              />
              <line
                :x1="component.body.width * 0.56"
                y1="0"
                :x2="component.body.width * 0.56"
                :y2="component.body.height * 0.34"
                class="cl-sch-symbol-stroke"
              />
              <line
                :x1="component.body.width * 0.56"
                :y1="component.body.height * 0.66"
                :x2="component.body.width * 0.56"
                :y2="component.body.height"
                class="cl-sch-symbol-stroke"
              />
              <text :x="30" :y="component.body.height * 0.3 + 4" class="cl-sch-symbol-text" text-anchor="middle">+</text>
              <text :x="30" :y="component.body.height * 0.7 + 4" class="cl-sch-symbol-text" text-anchor="middle">−</text>
            </g>
            <g
              v-else-if="component.kind === 'logic-gate' || component.kind === 'd-flip-flop' || component.kind === 'counter-2bit' || component.kind === 'decoder-2to4'"
              class="cl-sch-symbol"
            >
              <rect
                :width="component.body.width"
                :height="component.body.height"
                rx="5"
                class="cl-sch-symbol-stroke cl-sch-body-rect"
              />
              <text
                :x="component.body.width / 2"
                :y="component.body.height / 2 + 4"
                class="cl-sch-symbol-text"
                text-anchor="middle"
              >
                {{ component.symbolText }}
              </text>
            </g>
            <g v-else-if="component.kind === 'dc-motor' || component.kind === 'voltmeter' || component.kind === 'ammeter'" class="cl-sch-symbol">
              <line x1="0" :y1="component.body.height / 2" :x2="component.body.width / 2 - 18" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line :x1="component.body.width / 2 + 18" :y1="component.body.height / 2" :x2="component.body.width" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <circle
                :cx="component.body.width / 2"
                :cy="component.body.height / 2"
                r="18"
                class="cl-sch-symbol-stroke"
                fill="var(--ui-color-surface)"
              />
              <text
                :x="component.body.width / 2"
                :y="component.body.height / 2 + 4"
                class="cl-sch-symbol-text"
                text-anchor="middle"
              >
                {{ component.kind === 'dc-motor' ? 'M' : component.kind === 'voltmeter' ? 'V' : 'A' }}
              </text>
            </g>
            <g v-else-if="component.kind === 'potentiometer'" class="cl-sch-symbol">
              <line x1="0" y1="40" x2="24" y2="40" class="cl-sch-symbol-stroke" />
              <line :x1="component.body.width - 24" y1="40" :x2="component.body.width" y2="40" class="cl-sch-symbol-stroke" />
              <rect
                :x="24"
                y="24"
                :width="component.body.width - 48"
                height="22"
                rx="3"
                class="cl-sch-symbol-stroke"
                fill="var(--ui-color-surface)"
              />
              <line
                :x1="component.body.width / 2"
                :y1="component.body.height"
                :x2="component.body.width / 2"
                :y2="50"
                class="cl-sch-symbol-stroke"
              />
              <polygon
                :points="`${component.body.width / 2 - 5},54 ${component.body.width / 2 + 5},54 ${component.body.width / 2},45`"
                class="cl-sch-symbol-fill"
              />
            </g>
            <g v-else-if="component.kind === 'switch'" class="cl-sch-symbol">
              <line x1="0" :y1="component.body.height / 2" x2="26" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line :x1="component.body.width - 26" :y1="component.body.height / 2" :x2="component.body.width" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <circle cx="26" :cy="component.body.height / 2" r="3.5" class="cl-sch-symbol-fill" />
              <circle
                :cx="component.body.width - 26"
                :cy="component.body.height / 2"
                r="3.5"
                class="cl-sch-symbol-fill"
              />
              <line
                x1="26"
                :y1="component.body.height / 2 - 2"
                :x2="component.body.width - 26"
                :y2="component.body.height / 2 - 16"
                class="cl-sch-symbol-stroke"
              />
            </g>
            <g v-else-if="component.kind === 'ground'" class="cl-sch-symbol">
              <line x1="0" :y1="component.body.height / 2" x2="46" :y2="component.body.height / 2" class="cl-sch-symbol-stroke" />
              <line x1="46" :y1="component.body.height / 2" x2="46" :y2="component.body.height / 2 + 4" class="cl-sch-symbol-stroke" />
              <line x1="32" :y1="component.body.height / 2 + 4" x2="60" :y2="component.body.height / 2 + 4" class="cl-sch-symbol-stroke" />
              <line x1="38" :y1="component.body.height / 2 + 9" x2="54" :y2="component.body.height / 2 + 9" class="cl-sch-symbol-stroke" />
              <line x1="43" :y1="component.body.height / 2 + 14" x2="49" :y2="component.body.height / 2 + 14" class="cl-sch-symbol-stroke" />
            </g>
            <g v-else class="cl-sch-symbol">
              <rect
                :width="component.body.width"
                :height="component.body.height"
                rx="5"
                class="cl-sch-symbol-stroke cl-sch-body-rect"
              />
            </g>

            <g class="cl-sch-pins">
              <g v-for="pin in component.pins" :key="pin.key">
                <line
                  :x1="pin.bodyEdgeX - component.body.x"
                  :y1="pin.bodyEdgeY - component.body.y"
                  :x2="pin.x - component.body.x"
                  :y2="pin.y - component.body.y"
                  class="cl-sch-pin-line"
                />
                <circle
                  :cx="pin.x - component.body.x"
                  :cy="pin.y - component.body.y"
                  r="3.2"
                  class="cl-sch-pin"
                  :class="{
                    'is-selected': store.state.selection?.portId === pin.portId && selectedComponentKey === component.key,
                    'is-open': pin.nodeId === null,
                  }"
                  @click.stop="selectPin(pin)"
                >
                  <title>{{ pinTitle(pin) }}</title>
                </circle>
              </g>
            </g>
          </g>

          <g class="cl-sch-pin-labels" pointer-events="none">
            <template v-for="component in layout.components" :key="`labels-${component.key}`">
              <template v-for="pin in component.pins" :key="`label-${pin.key}`">
                <text
                  v-if="showPinLabel(component, pin)"
                  :x="pinLabelX(pin, component)"
                  :y="pinLabelY(pin, component)"
                  :text-anchor="pinLabelAnchor(pin, component)"
                  class="cl-sch-pin-label"
                >
                  {{ pin.label }}
                </text>
              </template>
            </template>
          </g>

          <g class="cl-sch-labels" pointer-events="none">
            <template v-for="component in layout.components" :key="`text-${component.key}`">
              <text
                :x="component.body.x + component.body.width / 2"
                :y="component.body.y + component.body.height + 42"
                class="cl-sch-component-label"
                text-anchor="middle"
              >
                {{ component.label }}
              </text>
              <text
                v-if="componentPrimaryValue(component)"
                :x="component.body.x + component.body.width / 2"
                :y="component.body.y + component.body.height + 56"
                class="cl-sch-component-value"
                text-anchor="middle"
              >
                {{ componentPrimaryValue(component) }}
              </text>
            </template>
          </g>
        </svg>
      </div>

      <section class="cl-sch-detail">
        <template v-if="highlightedNode">
          <header class="cl-sch-detail-head">
            <strong>节点 N{{ highlightedNode.index }}</strong>
            <small>{{ highlightedNode.endpoints.length }} 个端点</small>
          </header>
          <ul class="cl-sch-endpoint-list">
            <li v-for="endpoint in highlightedNode.endpoints" :key="`${endpoint.deviceId}:${endpoint.partPath.join('.')}:${endpoint.portId}`">
              {{ targetLabel({ deviceId: endpoint.deviceId, partPath: endpoint.partPath, portId: endpoint.portId }) }}
            </li>
          </ul>
        </template>
        <template v-else-if="selectedComponent">
          <header class="cl-sch-detail-head">
            <strong>{{ selectedComponent.label }}</strong>
            <small>{{ selectedComponent.description }}</small>
          </header>
          <div class="cl-sch-pin-purposes">
            <strong>引脚用途</strong>
            <ul class="cl-sch-endpoint-list">
              <li v-for="pin in selectedComponent.pins" :key="`purpose-${pin.key}`">
                {{ pin.portId }} · {{ pin.purpose }}
              </li>
            </ul>
          </div>
          <dl class="cl-sch-params">
            <template v-for="parameter in selectedComponent.parameters" :key="parameter.key">
              <dt>{{ parameter.label }}</dt>
              <dd>{{ parameter.value }}</dd>
            </template>
          </dl>
        </template>
        <template v-else>
          <p class="cl-sch-summary">
            点击元件查看参数，点击导线或引脚高亮同一电气节点；选中结果与三维场景、仪器探头保持同步。
          </p>
          <p class="cl-sch-summary is-muted">
            原理图是当前求解器拓扑的只读投影；接线编辑在三维视图或左侧接线面板完成。
          </p>
        </template>
      </section>
    </template>
  </div>
</template>

<style scoped>
.cl-sch {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 0;
  padding: 10px 12px 12px;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
}

.cl-sch-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: none;
}

.cl-sch-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.cl-sch-title strong {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-base);
  font-weight: 650;
}

.cl-sch-title small {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
}

.cl-sch-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.cl-sch-hint {
  flex: none;
  margin: 0;
}

.cl-sch-state {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--ui-color-text-muted);
  min-height: 180px;
}

.cl-sch-stage {
  flex: 1 1 auto;
  min-height: 200px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
  overflow: hidden;
}

.cl-sch-svg {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: grab;
}

.cl-sch-svg:active {
  cursor: grabbing;
}

.cl-sch-bg {
  fill: var(--ui-color-surface-subtle);
}

.cl-sch-wire {
  fill: none;
  stroke: var(--ui-color-text-muted);
  stroke-width: 1.6;
  stroke-linejoin: round;
  stroke-linecap: round;
  transition: stroke var(--ui-duration-fast) var(--ui-ease-standard);
}

.cl-sch-wire.is-hovered {
  stroke: var(--ui-color-text);
}

.cl-sch-wire.is-highlighted {
  stroke: var(--ui-color-accent);
  stroke-width: 2.4;
}

.cl-sch-wire-hit {
  fill: none;
  stroke: transparent;
  stroke-width: 12;
  cursor: pointer;
}

.cl-sch-junction {
  fill: var(--ui-color-text-muted);
}

.cl-sch-junction.is-highlighted {
  fill: var(--ui-color-accent);
}

.cl-sch-node-label {
  fill: var(--ui-color-text-muted);
  font-size: 9px;
  font-weight: 600;
  user-select: none;
}

.cl-sch-node-label.is-highlighted {
  fill: var(--ui-color-accent);
}

.cl-sch-component {
  cursor: pointer;
}

.cl-sch-component-hit {
  fill: transparent;
  stroke: none;
}

.cl-sch-component.is-selected .cl-sch-symbol-stroke {
  stroke: var(--ui-color-accent);
}

.cl-sch-symbol-stroke {
  fill: none;
  stroke: var(--ui-color-text-strong);
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.cl-sch-symbol-fill {
  fill: var(--ui-color-text-strong);
  stroke: var(--ui-color-text-strong);
  stroke-width: 1.4;
  stroke-linejoin: round;
}

.cl-sch-symbol-thin {
  fill: none;
  stroke: var(--ui-color-text-muted);
  stroke-width: 1.1;
  stroke-linecap: round;
}

.cl-sch-body-rect {
  fill: var(--ui-color-surface);
}

.cl-sch-symbol-text {
  fill: var(--ui-color-text-strong);
  font-size: 11px;
  font-weight: 650;
  user-select: none;
  pointer-events: none;
}

.cl-sch-pin-line {
  stroke: var(--ui-color-text-muted);
  stroke-width: 1.3;
}

.cl-sch-pin {
  fill: var(--ui-color-surface);
  stroke: var(--ui-color-text-strong);
  stroke-width: 1.4;
  cursor: pointer;
  transition:
    fill var(--ui-duration-fast) var(--ui-ease-standard),
    stroke var(--ui-duration-fast) var(--ui-ease-standard);
}

.cl-sch-pin:hover,
.cl-sch-pin.is-selected {
  fill: var(--ui-color-accent);
  stroke: var(--ui-color-accent);
}

.cl-sch-pin.is-open {
  stroke: var(--ui-color-text-muted);
  stroke-dasharray: 2 2;
}

.cl-sch-pin-label {
  fill: var(--ui-color-text-muted);
  font-size: 8.5px;
  user-select: none;
  paint-order: stroke;
  stroke: var(--ui-color-surface-subtle);
  stroke-width: 2.5px;
}

.cl-sch-component-label {
  fill: var(--ui-color-text-strong);
  font-size: 10.5px;
  font-weight: 650;
  user-select: none;
  paint-order: stroke;
  stroke: var(--ui-color-surface-subtle);
  stroke-width: 3px;
}

.cl-sch-component-value {
  fill: var(--ui-color-text-muted);
  font-size: 9.5px;
  user-select: none;
  paint-order: stroke;
  stroke: var(--ui-color-surface-subtle);
  stroke-width: 3px;
}

.cl-sch-detail {
  flex: 0 0 auto;
  max-height: 34%;
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.cl-sch-detail-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 6px;
}

.cl-sch-detail-head strong {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
}

.cl-sch-detail-head small {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.45;
}

.cl-sch-pin-purposes {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-bottom: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
}

.cl-sch-pin-purposes strong {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-xs);
}

.cl-sch-endpoint-list {
  margin: 0;
  padding-left: 16px;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  line-height: 1.65;
  word-break: break-all;
}

.cl-sch-params {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
  gap: 3px 8px;
  margin: 0;
  font-size: var(--ui-font-size-xs);
}

.cl-sch-params dt {
  overflow: hidden;
  color: var(--ui-color-text-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cl-sch-params dd {
  margin: 0;
  color: var(--ui-color-text);
  word-break: break-word;
}

.cl-sch-summary {
  margin: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  line-height: 1.55;
}

.cl-sch-summary + .cl-sch-summary {
  margin-top: 4px;
}

.cl-sch-summary.is-muted {
  color: var(--ui-color-text-muted);
}
</style>
