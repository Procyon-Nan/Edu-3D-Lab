<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-vue-next'
import UiButton from '../controls/UiButton.vue'

const DIVIDER_SIZE = 7

interface Props {
  direction?: 'horizontal' | 'vertical'
  size: number
  min?: number
  max?: number
  secondMin?: number
  reverse?: boolean
  collapsible?: boolean
  collapsed?: boolean
  disabled?: boolean
  separatorLabel?: string
  collapseLabel?: string
  expandLabel?: string
}

const props = withDefaults(defineProps<Props>(), {
  direction: 'horizontal',
  min: 160,
  secondMin: 120,
  reverse: false,
  collapsible: false,
  collapsed: false,
  disabled: false,
  separatorLabel: '调整面板大小',
  collapseLabel: '收起面板',
  expandLabel: '展开面板',
})

const emit = defineEmits<{
  'update:size': [value: number]
  'update:collapsed': [value: boolean]
  'resize-start': []
  'resize-end': [value: number]
}>()

const rootEl = ref<HTMLElement | null>(null)
const dividerEl = ref<HTMLElement | null>(null)
const measured = ref(0)
const dragging = ref(false)

let activePointerId: number | null = null
let dragStartPosition = 0
let dragStartSize = 0
let dragCurrentSize = 0
let resizeObserver: ResizeObserver | null = null

interface SizeBounds {
  lower: number
  upper: number
}

const bounds = computed<SizeBounds>(() => {
  const lower = Math.max(0, props.min)
  const available =
    measured.value > 0
      ? Math.max(0, measured.value - DIVIDER_SIZE - Math.max(0, props.secondMin))
      : Number.POSITIVE_INFINITY
  const upper = props.max !== undefined ? Math.min(props.max, available) : available
  return { lower, upper: Math.max(lower, upper) }
})

function clampSize(value: number): number {
  const { lower, upper } = bounds.value
  const clamped = Math.min(Math.max(value, lower), upper)
  return Number.isFinite(clamped) ? clamped : lower
}

const clampedSize = computed(() => Math.round(clampSize(props.size)))
const lastExpanded = ref(clampedSize.value)

watch(clampedSize, (value) => {
  if (!props.collapsed) lastExpanded.value = value
})

const visibleSize = computed(() => (props.collapsed ? 0 : clampedSize.value))
const contentSize = computed(() => (props.collapsed ? lastExpanded.value : clampedSize.value))

const rootStyle = computed<Record<string, string>>(() => ({
  '--ui-split-size': `${visibleSize.value}px`,
  '--ui-split-content-size': `${contentSize.value}px`,
}))

const classes = computed(() => [
  `ui-split-pane--${props.direction}`,
  {
    'is-reversed': props.reverse,
    'is-collapsed': props.collapsed,
    'is-dragging': dragging.value,
    'is-disabled': props.disabled,
  },
])

const dividerOrientation = computed(() => (props.direction === 'horizontal' ? 'vertical' : 'horizontal'))
const ariaMax = computed(() => (Number.isFinite(bounds.value.upper) ? Math.round(bounds.value.upper) : undefined))

const collapseIcon = computed(() => {
  if (props.direction === 'vertical') return props.reverse ? ChevronDown : ChevronUp
  return props.reverse ? ChevronRight : ChevronLeft
})

const expandIcon = computed(() => {
  if (props.direction === 'vertical') return props.reverse ? ChevronUp : ChevronDown
  return props.reverse ? ChevronLeft : ChevronRight
})

const toggleLabel = computed(() => (props.collapsed ? props.expandLabel : props.collapseLabel))

function toggleButtonElement(): HTMLButtonElement | null {
  const root = rootEl.value
  if (!root) return null
  return root.querySelector<HTMLButtonElement>('.ui-split-pane__toggle')
}

function focusToggle(): void {
  void nextTick(() => {
    toggleButtonElement()?.focus()
  })
}

function requestCollapse(next: boolean): void {
  if (props.disabled) return
  emit('update:collapsed', next)
  focusToggle()
}

function onToggleClick(): void {
  requestCollapse(!props.collapsed)
}

function mainAxis(event: PointerEvent): number {
  return props.direction === 'horizontal' ? event.clientX : event.clientY
}

function beginBoundsClamp(): void {
  if (props.collapsed || props.disabled || measured.value <= 0) return
  const next = Math.round(clampSize(props.size))
  if (next !== props.size) {
    emit('update:size', next)
  }
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0 || props.disabled || props.collapsed) return
  const target = event.target
  if (target instanceof Element && target.closest('.ui-split-pane__toggle')) return
  event.preventDefault()
  const divider = dividerEl.value
  if (!divider) return
  divider.setPointerCapture(event.pointerId)
  activePointerId = event.pointerId
  dragging.value = true
  dragStartPosition = mainAxis(event)
  dragStartSize = clampedSize.value
  dragCurrentSize = dragStartSize
  emit('resize-start')
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging.value || event.pointerId !== activePointerId) return
  const rawDelta = mainAxis(event) - dragStartPosition
  const delta = props.reverse ? -rawDelta : rawDelta
  const next = Math.round(clampSize(dragStartSize + delta))
  if (next === dragCurrentSize) return
  dragCurrentSize = next
  emit('update:size', next)
}

function endDrag(): void {
  if (!dragging.value) return
  dragging.value = false
  const divider = dividerEl.value
  if (divider && activePointerId !== null && divider.hasPointerCapture(activePointerId)) {
    divider.releasePointerCapture(activePointerId)
  }
  activePointerId = null
  emit('resize-end', dragCurrentSize)
}

function onPointerUp(event: PointerEvent): void {
  if (event.pointerId !== activePointerId) return
  endDrag()
}

function onLostPointerCapture(): void {
  if (dragging.value) endDrag()
}

function onDividerKeydown(event: KeyboardEvent): void {
  if (props.disabled) return
  if (event.key === 'Enter' || event.key === ' ') {
    if (props.collapsible) {
      event.preventDefault()
      requestCollapse(!props.collapsed)
    }
    return
  }
  let direction = 0
  if (props.direction === 'horizontal') {
    if (event.key === 'ArrowRight') direction = props.reverse ? -1 : 1
    else if (event.key === 'ArrowLeft') direction = props.reverse ? 1 : -1
  } else if (event.key === 'ArrowDown') direction = props.reverse ? -1 : 1
  else if (event.key === 'ArrowUp') direction = props.reverse ? 1 : -1

  if (direction !== 0) {
    event.preventDefault()
    if (props.collapsed) {
      if (direction > 0) requestCollapse(false)
      return
    }
    const step = event.shiftKey ? 32 : 8
    const next = Math.round(clampSize(clampedSize.value + direction * step))
    if (next !== clampedSize.value) {
      emit('update:size', next)
    }
    return
  }

  if (props.collapsed) return
  if (event.key === 'Home') {
    event.preventDefault()
    emit('update:size', Math.round(bounds.value.lower))
  } else if (event.key === 'End' && Number.isFinite(bounds.value.upper)) {
    event.preventDefault()
    emit('update:size', Math.round(bounds.value.upper))
  }
}

function measureNow(): void {
  const root = rootEl.value
  if (!root) return
  const rect = root.getBoundingClientRect()
  measured.value = props.direction === 'horizontal' ? rect.width : rect.height
}

onMounted(() => {
  measureNow()
  beginBoundsClamp()
  const root = rootEl.value
  if (root) {
    resizeObserver = new ResizeObserver(() => {
      measureNow()
      beginBoundsClamp()
    })
    resizeObserver.observe(root)
  }
})

watch(
  () => [props.min, props.max, props.secondMin, props.collapsed, props.direction] as const,
  () => {
    if (props.direction === 'horizontal' || props.direction === 'vertical') measureNow()
    beginBoundsClamp()
  },
)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
})

defineExpose({
  focusToggle,
  collapse: () => requestCollapse(true),
  expand: () => requestCollapse(false),
})
</script>

<template>
  <div ref="rootEl" class="ui-split-pane" :class="classes" :style="rootStyle">
    <template v-if="!reverse">
      <div class="ui-split-pane__pane ui-split-pane__pane--first" :inert="collapsed || undefined">
        <div class="ui-split-pane__pane-inner">
          <slot name="first" :collapsed="collapsed" />
        </div>
      </div>
      <div
        ref="dividerEl"
        class="ui-split-pane__divider"
        role="separator"
        :aria-orientation="dividerOrientation"
        :aria-label="separatorLabel"
        :aria-valuenow="Math.round(visibleSize)"
        :aria-valuemin="Math.round(bounds.lower)"
        :aria-valuemax="ariaMax"
        :aria-disabled="disabled || undefined"
        :tabindex="disabled ? -1 : 0"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @lostpointercapture="onLostPointerCapture"
        @keydown="onDividerKeydown"
      >
        <span class="ui-split-pane__grip" aria-hidden="true"></span>
        <UiButton
          v-if="collapsible"
          class="ui-split-pane__toggle"
          variant="ghost"
          size="sm"
          icon-only
          :aria-label="toggleLabel"
          :title="toggleLabel"
          @pointerdown.stop
          @click.stop="onToggleClick"
        >
          <component :is="collapsed ? expandIcon : collapseIcon" :size="14" aria-hidden="true" />
        </UiButton>
      </div>
      <div class="ui-split-pane__pane ui-split-pane__pane--second">
        <div class="ui-split-pane__pane-inner">
          <slot name="second" :collapsed="collapsed" />
        </div>
      </div>
    </template>
    <template v-else>
      <div class="ui-split-pane__pane ui-split-pane__pane--second">
        <div class="ui-split-pane__pane-inner">
          <slot name="second" :collapsed="collapsed" />
        </div>
      </div>
      <div
        ref="dividerEl"
        class="ui-split-pane__divider"
        role="separator"
        :aria-orientation="dividerOrientation"
        :aria-label="separatorLabel"
        :aria-valuenow="Math.round(visibleSize)"
        :aria-valuemin="Math.round(bounds.lower)"
        :aria-valuemax="ariaMax"
        :aria-disabled="disabled || undefined"
        :tabindex="disabled ? -1 : 0"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @lostpointercapture="onLostPointerCapture"
        @keydown="onDividerKeydown"
      >
        <span class="ui-split-pane__grip" aria-hidden="true"></span>
        <UiButton
          v-if="collapsible"
          class="ui-split-pane__toggle"
          variant="ghost"
          size="sm"
          icon-only
          :aria-label="toggleLabel"
          :title="toggleLabel"
          @pointerdown.stop
          @click.stop="onToggleClick"
        >
          <component :is="collapsed ? expandIcon : collapseIcon" :size="14" aria-hidden="true" />
        </UiButton>
      </div>
      <div class="ui-split-pane__pane ui-split-pane__pane--first" :inert="collapsed || undefined">
        <div class="ui-split-pane__pane-inner">
          <slot name="first" :collapsed="collapsed" />
        </div>
      </div>
    </template>
  </div>
</template>
