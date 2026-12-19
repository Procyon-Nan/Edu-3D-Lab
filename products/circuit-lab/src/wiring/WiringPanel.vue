<script setup lang="ts">
import { computed } from 'vue'
import { Cable, Plug, Unplug, X } from 'lucide-vue-next'
import {
  UiButton,
  UiEmptyState,
  UiReadonlyHint,
  UiSelect,
  UiSwitch,
  UiToolButton,
} from '@edu/ui'
import type { Connection, Endpoint, Target } from '@edu/contracts'
import { endpointKey } from '../channels'
import { targetLabel } from '../model'
import { useCircuitStore } from '../ui/context'
import { WIRE_COLORS, type WireColor } from '../store'
import StoreNotice from '../ui/StoreNotice.vue'

const store = useCircuitStore()

const editable = computed(() => {
  void store.state.design
  void store.state.runState
  return store.canEditDesign()
})
const blockedReason = computed(() => {
  void store.state.design
  void store.state.runState
  return store.designBlockedReason()
})

function targetPortKey(target: Target | null): string {
  if (target === null || target.portId === undefined) return ''
  const endpoint: Endpoint = {
    deviceId: target.deviceId,
    partPath: target.partPath,
    portId: target.portId,
  }
  return endpointKey(endpoint)
}

const portOptions = computed(() => {
  const options = [{ value: '', label: '选择电气端点…' }]
  for (const port of store.electricalPorts()) {
    options.push({ value: port.key, label: targetLabel(port.target) })
  }
  return options
})

const portTargets = computed(() => {
  const map = new Map<string, Target>()
  for (const port of store.electricalPorts()) {
    map.set(port.key, {
      deviceId: port.target.deviceId,
      partPath: [...port.target.partPath],
      portId: port.target.portId,
    })
  }
  return map
})

const startValue = computed(() => targetPortKey(store.state.wire.a))
const endValue = computed(() => targetPortKey(store.state.wire.b))

function onSelectEndpoint(slot: 'a' | 'b', value: string): void {
  if (value === '') {
    store.setWireEndpoint(slot, null)
    return
  }
  const target = portTargets.value.get(value)
  if (target !== undefined) store.setWireEndpoint(slot, target)
}

function useSelectionFor(slot: 'a' | 'b'): void {
  const selection = store.state.selection
  if (selection === null || selection.portId === undefined) {
    store.setWireEndpoint(slot, null)
    return
  }
  store.setWireEndpoint(slot, selection)
}

const wires = computed(() =>
  store.state.design.connections.filter(
    (connection): connection is Extract<Connection, { kind: 'wire' }> =>
      connection.kind === 'wire',
  ),
)

const colorMap = new Map(WIRE_COLORS.map((item) => [item.value as string, item.css]))

function wireColorCss(connection: Connection): string {
  const color = typeof connection.parameters.color === 'string' ? connection.parameters.color : 'red'
  return colorMap.get(color) ?? 'var(--ui-color-accent)'
}

function endpointText(endpoint: Endpoint): string {
  return targetLabel({
    deviceId: endpoint.deviceId,
    partPath: endpoint.partPath,
    portId: endpoint.portId,
  })
}
</script>

<template>
  <div class="cl-panel">
    <UiReadonlyHint v-if="blockedReason" label="接线锁定" :message="blockedReason" />
    <StoreNotice />

    <div class="cl-row-between">
      <UiSwitch
        :model-value="store.state.wire.armed"
        label="从三维/面包板依次选择端点"
        :disabled="!editable"
        @update:model-value="store.setWiringArmed($event)"
      />
    </div>

    <div class="cl-endpoint-row">
      <label>起点</label>
      <UiSelect
        :model-value="startValue"
        :options="portOptions"
        size="sm"
        hide-label
        aria-label="接线起点"
        :disabled="!editable"
        @update:model-value="onSelectEndpoint('a', $event)"
      />
      <UiToolButton
        label="使用所选端点作为起点"
        size="sm"
        :disabled="!editable || store.state.selection?.portId === undefined"
        @click="useSelectionFor('a')"
      >
        <Plug :size="14" aria-hidden="true" />
      </UiToolButton>
    </div>
    <div class="cl-endpoint-row">
      <label>终点</label>
      <UiSelect
        :model-value="endValue"
        :options="portOptions"
        size="sm"
        hide-label
        aria-label="接线终点"
        :disabled="!editable"
        @update:model-value="onSelectEndpoint('b', $event)"
      />
      <UiToolButton
        label="使用所选端点作为终点"
        size="sm"
        :disabled="!editable || store.state.selection?.portId === undefined"
        @click="useSelectionFor('b')"
      >
        <Plug :size="14" aria-hidden="true" />
      </UiToolButton>
    </div>

    <div v-if="store.state.wire.a || store.state.wire.b" class="cl-preview">
      <div class="cl-preview-head">
        <Cable :size="14" aria-hidden="true" />
        <span>连线预览</span>
        <span
          class="cl-color-dot"
          :style="{
            background:
              WIRE_COLORS.find((item) => item.value === store.state.wire.color)?.css ??
              'var(--ui-color-accent)',
          }"
        />
        <UiToolButton label="清空连线草稿" size="sm" @click="store.clearWireDraft()">
          <X :size="13" aria-hidden="true" />
        </UiToolButton>
      </div>
      <p class="cl-preview-line">
        {{ store.state.wire.a ? targetLabel(store.state.wire.a) : '未选择起点' }}
        <span aria-hidden="true">→</span>
        {{ store.state.wire.b ? targetLabel(store.state.wire.b) : '未选择终点' }}
      </p>
    </div>

    <div class="cl-wire-actions">
      <UiSelect
        :model-value="store.state.wire.color"
        :options="WIRE_COLORS.map((item) => ({ value: item.value, label: `导线颜色：${item.label}` }))"
        size="sm"
        hide-label
        aria-label="导线颜色"
        :disabled="!editable"
        @update:model-value="store.setWireColor($event as WireColor)"
      />
      <UiButton
        variant="primary"
        size="sm"
        :disabled="!editable || !store.state.wire.a || !store.state.wire.b"
        @click="store.confirmWire()"
      >
        <Cable :size="14" aria-hidden="true" />
        确认连线
      </UiButton>
    </div>

    <section class="cl-section">
      <header class="cl-section-head">
        <span>设计中的导线</span>
        <small>{{ wires.length }} 条</small>
      </header>
      <UiEmptyState
        v-if="wires.length === 0"
        title="暂无导线"
        description="选择两个电气端点后确认连线，或从面包板孔位点击端点。"
        :icon="Cable"
      />
      <ul v-else class="cl-list">
        <li
          v-for="connection in wires"
          :key="connection.id"
          class="cl-wire-item"
          :class="{ 'is-selected': store.state.wire.selectedWireId === connection.id }"
        >
          <button
            type="button"
            class="cl-wire-main"
            :title="`选中导线 ${connection.id} 并在原理图中高亮节点`"
            @click="store.selectWire(connection.id)"
          >
            <i class="cl-wire-dot" :style="{ background: wireColorCss(connection) }" aria-hidden="true"></i>
            <span class="cl-wire-text">
              <strong>{{ endpointText(connection.a) }} ↔ {{ endpointText(connection.b) }}</strong>
              <small>{{ connection.id }}</small>
            </span>
          </button>
          <UiToolButton
            label="断开导线"
            size="sm"
            :disabled="!editable"
            @click="store.removeWire(connection.id)"
          >
            <Unplug :size="14" aria-hidden="true" />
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

.cl-row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ui-space-2);
}

.cl-endpoint-row {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  align-items: center;
  gap: 5px;
}

.cl-endpoint-row label {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.cl-endpoint-row :deep(.ui-select-field) {
  margin: 0;
}

.cl-preview {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px;
  border: 1px dashed var(--ui-color-accent);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-accent-soft);
}

.cl-preview-head {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--ui-color-accent);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.cl-preview-head .cl-color-dot {
  width: 9px;
  height: 9px;
  margin-left: auto;
  border-radius: 50%;
}

.cl-preview-line {
  margin: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
  word-break: break-word;
}

.cl-preview-line span {
  margin: 0 3px;
  color: var(--ui-color-accent);
}

.cl-wire-actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
}

.cl-wire-actions :deep(.ui-select-field) {
  margin: 0;
}

.cl-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cl-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.cl-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 130px;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.cl-wire-item {
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 4px 5px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
  transition:
    border-color var(--ui-duration-fast) var(--ui-ease-standard),
    background var(--ui-duration-fast) var(--ui-ease-standard);
}

.cl-wire-item:hover {
  border-color: var(--ui-color-border-strong);
}

.cl-wire-item.is-selected {
  border-color: var(--ui-color-accent);
  background: var(--ui-color-accent-soft);
}

.cl-wire-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.cl-wire-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--ui-color-border);
}

.cl-wire-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.cl-wire-text strong {
  overflow: hidden;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cl-wire-text small {
  color: var(--ui-color-text-muted);
  font-size: 10px;
}
</style>
