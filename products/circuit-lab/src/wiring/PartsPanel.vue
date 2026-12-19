<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus, Search, Trash2, Crosshair } from 'lucide-vue-next'
import { UiEmptyState, UiInput, UiReadonlyHint, UiToolButton } from '@edu/ui'
import type { AssetRef, DeviceDefinition, DeviceInstance } from '@edu/contracts'
import { useCircuitStore } from '../ui/context'
import StoreNotice from '../ui/StoreNotice.vue'

const store = useCircuitStore()
const query = ref('')

const editable = computed(() => store.canEditDesign())
const blockedReason = computed(() => {
  void store.state.design
  void store.state.runState
  return store.designBlockedReason()
})

function descriptionOf(definition: DeviceDefinition): string {
  return definition.annotations[0]?.text ?? definition.ref.assetId
}

const catalog = computed(() => {
  const needle = query.value.trim().toLowerCase()
  const list = store.ctx.definitions
    .list()
    .filter((definition) => definition.ports.some((port) => port.kind === 'electrical'))
  if (needle.length === 0) return list
  return list.filter(
    (definition) =>
      definition.ref.assetId.toLowerCase().includes(needle) ||
      descriptionOf(definition).toLowerCase().includes(needle),
  )
})

function deviceLabel(device: DeviceInstance): string {
  const definition = store.ctx.definitions.get(device.definition)
  if (definition === undefined) return device.id
  const annotation = definition.annotations.find((item) => item.partPath.length === 0)?.text
  return annotation?.split('：')[0] ?? device.id
}

function addDevice(definition: DeviceDefinition): void {
  const refValue: AssetRef = { assetId: definition.ref.assetId, version: definition.ref.version }
  store.addDevice(refValue)
}

function selectDevice(device: DeviceInstance): void {
  store.selectComponent({ deviceId: device.id, partPath: [] })
}
</script>

<template>
  <div class="cl-panel">
    <div class="cl-search">
      <UiInput v-model="query" size="sm" placeholder="搜索电路元件或开发板" hide-label aria-label="搜索器材" />
    </div>
    <UiReadonlyHint
      v-if="blockedReason"
      label="设计锁定"
      :message="blockedReason"
      class="cl-hint"
    />
    <StoreNotice />

    <section class="cl-section">
      <header class="cl-section-head">
        <span>可用器材</span>
        <small>{{ catalog.length }} 项</small>
      </header>
      <UiEmptyState
        v-if="catalog.length === 0"
        title="没有匹配的器材"
        description="换个关键词查找电阻、LED、开发板或电源。"
        :icon="Search"
      />
      <ul v-else class="cl-list cl-catalog">
        <li v-for="definition in catalog" :key="`${definition.ref.assetId}@${definition.ref.version}`" class="cl-item">
          <div class="cl-item-text">
            <strong>{{ definition.annotations[0]?.text.split('：')[0] ?? definition.ref.assetId }}</strong>
            <span>{{ descriptionOf(definition) }}</span>
          </div>
          <UiToolButton
            label="添加器材"
            size="sm"
            :disabled="!editable"
            @click="addDevice(definition)"
          >
            <Plus :size="15" aria-hidden="true" />
          </UiToolButton>
        </li>
      </ul>
    </section>

    <section class="cl-section">
      <header class="cl-section-head">
        <span>当前设计设备</span>
        <small>{{ store.state.design.devices.length }} 个</small>
      </header>
      <UiEmptyState
        v-if="store.state.design.devices.length === 0"
        title="设计为空"
        description="从上方器材列表添加元件或开发板。"
      />
      <ul v-else class="cl-list">
        <li
          v-for="device in store.state.design.devices"
          :key="device.id"
          class="cl-item"
          :class="{ 'is-selected': store.state.selection?.deviceId === device.id }"
        >
          <button type="button" class="cl-item-text cl-item-button" :title="device.id" @click="selectDevice(device)">
            <strong>{{ deviceLabel(device) }}</strong>
            <span>{{ device.id }}</span>
          </button>
          <UiToolButton label="选中设备" size="sm" @click="selectDevice(device)">
            <Crosshair :size="14" aria-hidden="true" />
          </UiToolButton>
          <UiToolButton
            label="移除设备"
            size="sm"
            :disabled="!editable"
            @click="store.removeDevice(device.id)"
          >
            <Trash2 :size="14" aria-hidden="true" />
          </UiToolButton>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.cl-panel {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  padding: 10px 12px 12px;
  min-width: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
}

.cl-search :deep(.ui-input-field) {
  margin: 0;
}

.cl-hint {
  margin: 0;
}

.cl-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
}

.cl-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
  letter-spacing: 0.02em;
}

.cl-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 116px;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.cl-catalog {
  max-height: 172px;
}

.cl-item {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px 6px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
  transition:
    border-color var(--ui-duration-fast) var(--ui-ease-standard),
    background var(--ui-duration-fast) var(--ui-ease-standard);
}

.cl-item:hover {
  border-color: var(--ui-color-border-strong);
}

.cl-item.is-selected {
  border-color: var(--ui-color-accent);
  background: var(--ui-color-accent-soft);
}

.cl-item-text {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
  text-align: left;
}

.cl-item-text strong {
  overflow: hidden;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cl-item-text span {
  display: -webkit-box;
  overflow: hidden;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.35;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.cl-item-button {
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
</style>
