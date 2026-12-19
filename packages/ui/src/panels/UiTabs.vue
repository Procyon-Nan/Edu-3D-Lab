<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { UiTabItem } from '../types'

interface Props {
  modelValue: string
  tabs: readonly UiTabItem[]
  variant?: 'underline' | 'pill'
  size?: 'sm' | 'md'
  ariaLabel?: string
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'underline',
  size: 'md',
  ariaLabel: '页签',
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const listEl = ref<HTMLElement | null>(null)
const tabEls = ref<Array<HTMLButtonElement | null>>([])
const indicator = reactive({ x: 0, width: 0, ready: false })
let resizeObserver: ResizeObserver | null = null
let measureFrame = 0
let readyFrame = 0

const tabFingerprint = computed(() =>
  props.tabs.map((tab) => `${tab.id}:${tab.label}:${tab.disabled === true ? 1 : 0}`).join('|'),
)

const indicatorStyle = computed<Record<string, string>>(() => ({
  transform: `translate3d(${indicator.x.toFixed(2)}px, 0, 0)`,
  width: `${indicator.width.toFixed(2)}px`,
}))

function setTabRef(el: unknown, index: number): void {
  tabEls.value[index] = el instanceof HTMLButtonElement ? el : null
}

function measure(): void {
  measureFrame = 0
  const list = listEl.value
  if (!list) return
  const activeIndex = props.tabs.findIndex((tab) => tab.id === props.modelValue)
  const activeEl = activeIndex >= 0 ? tabEls.value[activeIndex] : null
  if (!activeEl) {
    indicator.ready = false
    return
  }
  const listRect = list.getBoundingClientRect()
  const elRect = activeEl.getBoundingClientRect()
  indicator.x = elRect.left - listRect.left + list.scrollLeft
  indicator.width = elRect.width
  if (!indicator.ready && !readyFrame) {
    nextTick(() => {
      readyFrame = requestAnimationFrame(() => {
        indicator.ready = true
        readyFrame = 0
      })
    })
  }
}

function scheduleMeasure(): void {
  if (measureFrame) return
  measureFrame = requestAnimationFrame(measure)
}

function isDisabled(tab: UiTabItem): boolean {
  return tab.disabled === true
}

function select(tab: UiTabItem): void {
  if (isDisabled(tab) || tab.id === props.modelValue) return
  emit('update:modelValue', tab.id)
}

function focusTab(tab: UiTabItem): void {
  const index = props.tabs.indexOf(tab)
  tabEls.value[index]?.focus()
}

function focusAndSelect(tab: UiTabItem): void {
  focusTab(tab)
  select(tab)
}

function onTabKeydown(event: KeyboardEvent, index: number): void {
  if (event.key === 'Enter' || event.key === ' ') return
  const enabledTabs = props.tabs.filter((tab) => !isDisabled(tab))
  if (enabledTabs.length === 0) return
  const currentIndex = enabledTabs.findIndex((tab) => props.tabs.indexOf(tab) === index)
  let targetIndex = currentIndex
  if (event.key === 'ArrowRight') targetIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % enabledTabs.length
  else if (event.key === 'ArrowLeft') targetIndex = currentIndex < 0 ? enabledTabs.length - 1 : (currentIndex - 1 + enabledTabs.length) % enabledTabs.length
  else if (event.key === 'Home') targetIndex = 0
  else if (event.key === 'End') targetIndex = enabledTabs.length - 1
  else return
  event.preventDefault()
  const target = enabledTabs[targetIndex]
  if (target) focusAndSelect(target)
}

watch(
  () => [props.modelValue, props.variant, tabFingerprint.value] as const,
  () => {
    nextTick(scheduleMeasure)
  },
)

onMounted(() => {
  if (listEl.value) {
    resizeObserver = new ResizeObserver(scheduleMeasure)
    resizeObserver.observe(listEl.value)
  }
  if (document.fonts?.ready) {
    void document.fonts.ready.then(scheduleMeasure)
  }
  scheduleMeasure()
})

onBeforeUnmount(() => {
  if (measureFrame) cancelAnimationFrame(measureFrame)
  if (readyFrame) cancelAnimationFrame(readyFrame)
  resizeObserver?.disconnect()
})
</script>

<template>
  <div
    ref="listEl"
    class="ui-tabs"
    :class="[
      `ui-tabs--${variant}`,
      `ui-tabs--${size}`,
      { 'is-ready': indicator.ready },
    ]"
    role="tablist"
    :aria-label="ariaLabel"
  >
    <span class="ui-tabs__indicator" aria-hidden="true" :style="indicatorStyle"></span>
    <button
      v-for="(tab, index) in tabs"
      :key="tab.id"
      :ref="(el) => setTabRef(el, index)"
      type="button"
      class="ui-tabs__tab"
      :class="{ 'is-active': tab.id === modelValue }"
      role="tab"
      :aria-selected="tab.id === modelValue"
      :tabindex="tab.id === modelValue ? 0 : -1"
      :disabled="tab.disabled"
      @click="select(tab)"
      @keydown="onTabKeydown($event, index)"
    >
      <component :is="tab.icon" v-if="tab.icon" class="ui-tabs__icon" :size="15" aria-hidden="true" />
      <span class="ui-tabs__label">{{ tab.label }}</span>
      <span v-if="tab.badge !== undefined" class="ui-tabs__badge">{{ tab.badge }}</span>
    </button>
  </div>
</template>
