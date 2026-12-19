<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import type { UiMenuItem, UiSize } from '../types'
import UiButton from './UiButton.vue'

interface Props {
  label: string
  items: readonly UiMenuItem[]
  align?: 'start' | 'end'
  disabled?: boolean
  size?: UiSize
  iconOnly?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  align: 'end',
  disabled: false,
  size: 'md',
  iconOnly: false,
})

const emit = defineEmits<{
  select: [item: UiMenuItem]
}>()

const rootEl = ref<HTMLElement | null>(null)
const menuEl = ref<HTMLElement | null>(null)
const itemEls = ref<Array<HTMLButtonElement | null>>([])
const open = ref(false)
const menuStyle = ref<Record<string, string>>({ top: '0px', left: '0px' })
const menuId = `ui-menu-${useId()}`

function triggerElement(): HTMLButtonElement | null {
  return rootEl.value?.querySelector<HTMLButtonElement>('button') ?? null
}

function enabledItems(): Array<{ item: UiMenuItem; el: HTMLButtonElement }> {
  const result: Array<{ item: UiMenuItem; el: HTMLButtonElement }> = []
  props.items.forEach((item, index) => {
    const el = itemEls.value[index]
    if (!item.disabled && el) result.push({ item, el })
  })
  return result
}

function setItemRef(el: unknown, index: number): void {
  itemEls.value[index] = el instanceof HTMLButtonElement ? el : null
}

function positionMenu(): void {
  const trigger = triggerElement()
  const panel = menuEl.value
  if (!trigger || !panel) return
  const rect = trigger.getBoundingClientRect()
  const gap = 4
  const margin = 8
  const panelWidth = panel.offsetWidth
  const panelHeight = panel.offsetHeight
  let left = props.align === 'end' ? rect.right - panelWidth : rect.left
  left = Math.min(Math.max(margin, left), Math.max(margin, window.innerWidth - panelWidth - margin))
  let top = rect.bottom + gap
  if (top + panelHeight > window.innerHeight - margin && rect.top - gap - panelHeight > margin) {
    top = rect.top - gap - panelHeight
  }
  top = Math.min(Math.max(margin, top), Math.max(margin, window.innerHeight - panelHeight - margin))
  menuStyle.value = { top: `${Math.round(top)}px`, left: `${Math.round(left)}px` }
}

function onDocumentPointerDown(event: PointerEvent): void {
  const target = event.target
  if (!(target instanceof Node)) return
  if (rootEl.value?.contains(target) || menuEl.value?.contains(target)) return
  closeMenu(false)
}

function bindListeners(): void {
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  window.addEventListener('resize', positionMenu)
  window.addEventListener('scroll', positionMenu, true)
}

function unbindListeners(): void {
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  window.removeEventListener('resize', positionMenu)
  window.removeEventListener('scroll', positionMenu, true)
}

async function openMenu(focusLast: boolean): Promise<void> {
  if (props.disabled || open.value) return
  open.value = true
  bindListeners()
  await nextTick()
  positionMenu()
  const available = enabledItems()
  const target = focusLast ? available[available.length - 1] : available[0]
  target?.el.focus()
}

function closeMenu(restoreFocus: boolean): void {
  if (!open.value) return
  open.value = false
  unbindListeners()
  if (restoreFocus) {
    nextTick(() => triggerElement()?.focus())
  }
}

function toggleMenu(): void {
  if (open.value) closeMenu(false)
  else void openMenu(false)
}

function onTriggerKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    void openMenu(false)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    void openMenu(true)
  } else if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    closeMenu(true)
  }
}

function moveFocus(direction: 1 | -1): void {
  const available = enabledItems()
  if (available.length === 0) return
  const active = document.activeElement
  const index = available.findIndex((entry) => entry.el === active)
  const start = direction === 1 ? 0 : available.length - 1
  const nextIndex = index < 0 ? start : (index + direction + available.length) % available.length
  available[nextIndex].el.focus()
}

function onMenuKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveFocus(1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveFocus(-1)
  } else if (event.key === 'Home') {
    event.preventDefault()
    enabledItems()[0]?.el.focus()
  } else if (event.key === 'End') {
    event.preventDefault()
    const available = enabledItems()
    available[available.length - 1]?.el.focus()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeMenu(true)
  } else if (event.key === 'Tab') {
    closeMenu(true)
  }
}

function selectItem(item: UiMenuItem): void {
  if (item.disabled) return
  emit('select', item)
  closeMenu(true)
}

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) closeMenu(false)
  },
)

watch(
  () => props.items,
  () => {
    if (open.value) {
      nextTick(() => positionMenu())
    }
  },
)

onBeforeUnmount(() => {
  unbindListeners()
})
</script>

<template>
  <div ref="rootEl" class="ui-menu">
    <UiButton
      variant="ghost"
      :size="size"
      :icon-only="iconOnly"
      :disabled="disabled"
      :aria-label="label"
      :title="label"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="menuId"
      @click="toggleMenu"
      @keydown="onTriggerKeydown"
    >
      <slot />
    </UiButton>
    <Teleport to="body">
      <Transition name="ui-menu">
        <div
          v-if="open"
          :id="menuId"
          ref="menuEl"
          class="ui-menu__panel"
          role="menu"
          :aria-label="label"
          :style="menuStyle"
          @keydown="onMenuKeydown"
        >
          <template v-for="(item, index) in items" :key="item.id">
            <div v-if="item.separatorBefore" class="ui-menu__separator" role="separator" aria-hidden="true" />
            <button
              :ref="(el) => setItemRef(el, index)"
              type="button"
              class="ui-menu__item"
              :class="{ 'is-danger': item.danger === true }"
              role="menuitem"
              tabindex="-1"
              :disabled="item.disabled"
              @click="selectItem(item)"
            >
              <component :is="item.icon" v-if="item.icon" class="ui-menu__icon" :size="15" aria-hidden="true" />
              <span class="ui-menu__item-label">{{ item.label }}</span>
              <kbd v-if="item.shortcut" class="ui-menu__shortcut">{{ item.shortcut }}</kbd>
            </button>
          </template>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
