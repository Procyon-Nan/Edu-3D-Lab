<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { X } from 'lucide-vue-next'
import type { DialogCloseReason, DialogSize } from '../types'
import { lockDocumentScroll } from '../internal/scrollLock'
import UiButton from '../controls/UiButton.vue'

interface Props {
  modelValue: boolean
  title: string
  description?: string
  size?: DialogSize
  dismissible?: boolean
  closeLabel?: string
}

const props = withDefaults(defineProps<Props>(), {
  size: 'md',
  dismissible: true,
  closeLabel: '关闭',
})

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  close: [reason: DialogCloseReason]
}>()

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

const generatedId = useId()
const titleId = `ui-dialog-title-${generatedId}`
const descriptionId = `ui-dialog-description-${generatedId}`
const panelEl = ref<HTMLElement | null>(null)
let restoreTarget: HTMLElement | null = null
let releaseScroll: (() => void) | null = null

function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.hasAttribute('disabled')) return false
    if (element.getAttribute('aria-hidden') === 'true') return false
    return element.getClientRects().length > 0
  })
}

async function focusInitial(): Promise<void> {
  await nextTick()
  const panel = panelEl.value
  if (!panel) return
  const autofocus = panel.querySelector<HTMLElement>('[autofocus]')
  if (autofocus) {
    autofocus.focus()
    return
  }
  const body = panel.querySelector<HTMLElement>('.ui-dialog__body')
  const bodyTarget = body ? focusableIn(body)[0] : undefined
  if (bodyTarget) {
    bodyTarget.focus()
    return
  }
  const panelTarget = focusableIn(panel)[0]
  if (panelTarget) {
    panelTarget.focus()
    return
  }
  panel.focus()
}

function requestClose(reason: DialogCloseReason): void {
  if (!props.dismissible) return
  emit('update:modelValue', false)
  emit('close', reason)
}

function onBackdropClick(): void {
  requestClose('backdrop')
}

function trapFocus(event: KeyboardEvent): void {
  const panel = panelEl.value
  if (!panel) return
  const focusables = focusableIn(panel)
  if (focusables.length === 0) {
    event.preventDefault()
    panel.focus()
    return
  }
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  const active = document.activeElement
  if (event.shiftKey) {
    if (active === first || !panel.contains(active)) {
      event.preventDefault()
      last.focus()
    }
  } else if (active === last || !panel.contains(active)) {
    event.preventDefault()
    first.focus()
  }
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (!props.modelValue) return
  if (event.key === 'Escape') {
    if (!props.dismissible) return
    event.preventDefault()
    event.stopPropagation()
    requestClose('escape')
    return
  }
  if (event.key === 'Tab') trapFocus(event)
}

function restoreFocus(): void {
  const target = restoreTarget
  restoreTarget = null
  if (target && target.isConnected) target.focus()
}

function onAfterLeave(): void {
  if (!props.modelValue) restoreFocus()
}

function cleanupOpenState(): void {
  document.removeEventListener('keydown', onDocumentKeydown, true)
  if (releaseScroll) {
    releaseScroll()
    releaseScroll = null
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      const active = document.activeElement
      if (active instanceof HTMLElement && active !== document.body && !panelEl.value?.contains(active)) {
        restoreTarget = active
      }
      cleanupOpenState()
      releaseScroll = lockDocumentScroll()
      document.addEventListener('keydown', onDocumentKeydown, true)
      void focusInitial()
    } else {
      cleanupOpenState()
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  cleanupOpenState()
  if (props.modelValue) restoreFocus()
})
</script>

<template>
  <Teleport to="body">
    <Transition name="ui-dialog" @after-leave="onAfterLeave">
      <div v-if="modelValue" class="ui-dialog-layer">
        <div class="ui-dialog__backdrop" aria-hidden="true" @click="onBackdropClick"></div>
        <div
          ref="panelEl"
          class="ui-dialog__panel"
          :class="`ui-dialog__panel--${size}`"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          :aria-describedby="description ? descriptionId : undefined"
          tabindex="-1"
        >
          <header class="ui-dialog__header">
            <div class="ui-dialog__heading">
              <span v-if="$slots.icon" class="ui-dialog__icon" aria-hidden="true"><slot name="icon" /></span>
              <div class="ui-dialog__heading-text">
                <h2 :id="titleId" class="ui-dialog__title">{{ title }}</h2>
                <p v-if="description" :id="descriptionId" class="ui-dialog__description">{{ description }}</p>
              </div>
            </div>
            <UiButton
              v-if="dismissible"
              variant="ghost"
              size="sm"
              icon-only
              :aria-label="closeLabel"
              :title="closeLabel"
              @click="requestClose('button')"
            >
              <X :size="16" aria-hidden="true" />
            </UiButton>
          </header>
          <div class="ui-dialog__body">
            <slot />
          </div>
          <footer v-if="$slots.actions || $slots.footer" class="ui-dialog__footer">
            <slot name="actions"><slot name="footer" /></slot>
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
