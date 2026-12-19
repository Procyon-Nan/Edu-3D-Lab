<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  NumericField,
  UiButton,
  UiCheckbox,
  UiCollapsible,
  UiSelect,
} from '@edu/ui'
import { analogEdges, lastMatchingEdge } from './sampling'
import ScopePlot from './ScopePlot.vue'
import { useCircuitStore } from '../ui/context'

const store = useCircuitStore()
const detailsOpen = ref(false)

const sourceOptions = computed(() => [
  { value: '', label: '未接入' },
  ...store.state.analogSources.map((source) => ({
    value: source.channelId,
    label: `${source.label}（${source.unit}）`,
  })),
])

const units = computed(() => {
  const attached = store.state.scope.channels
    .filter(channel => channel.sourceId !== null)
    .map(channel => store.analogSource(channel.sourceId)!.unit)
  return [...new Set(attached)]
})

const triggerOptions = computed(() => {
  const options = [{ value: '', label: '未选择触发通道' }]
  for (const channel of store.state.scope.channels) {
    if (channel.sourceId === null) continue
    const source = store.analogSource(channel.sourceId)
    options.push({
      value: channel.sourceId,
      label: `${channel.id} ${source?.label ?? channel.sourceId}`,
    })
  }
  return options
})

const edgeOptions = [
  { value: 'rising', label: '上升沿' },
  { value: 'falling', label: '下降沿' },
]

const recentEdge = computed(() => {
  void store.state.dataVersion
  const sourceId = store.state.scope.triggerSourceId
  if (sourceId === null) return null
  const buffer = store.getBuffer(sourceId)
  if (buffer === undefined || buffer === null) return null
  const edges = analogEdges(buffer.samples, store.state.scope.triggerLevel, store.state.scope.triggerEdge)
  return lastMatchingEdge(edges, store.state.scope.triggerEdge)
})

const edgeText = computed(() => {
  const edge = recentEdge.value
  if (edge === null) return '当前保留样本未出现所选方向的阈值边沿'
  return `最近${store.state.scope.triggerEdge === 'rising' ? '上升' : '下降'}沿：${edge.time.toFixed(4)} s（阈值 ${store.state.scope.triggerLevel}）`
})

function onSourceChange(channelId: string, value: string): void {
  store.setScopeSource(channelId, value === '' ? null : value)
}

function onTriggerSourceChange(value: string): void {
  store.setScopeTriggerSource(value === '' ? null : value)
}

function locateEdge(): void {
  const edge = recentEdge.value
  store.setScopeTriggerCursor(edge === null ? null : edge.time)
}
</script>

<template>
  <div class="cl-instrument">
    <section class="cl-block">
      <header class="cl-block-head">
        <strong>示波器通道</strong>
        <small>同单位叠加，不同单位共用时间轴</small>
      </header>
      <div v-for="channel in store.state.scope.channels" :key="channel.id" class="cl-field-row">
        <label>{{ channel.id }}</label>
        <UiSelect
          :model-value="channel.sourceId ?? ''"
          :options="sourceOptions"
          size="sm"
          hide-label
          :aria-label="`${channel.id} 信号源`"
          @update:model-value="onSourceChange(channel.id, $event)"
        />
      </div>
    </section>

    <ScopePlot :height="196" :show-controls="true" />

    <UiCollapsible v-model="detailsOpen" title="量程与触发">
      <div class="cl-collapse-body">
        <UiCheckbox
          :model-value="store.state.scope.autoRange"
          label="自动量程（按当前时间窗内选中通道的样本）"
          @update:model-value="store.setScopeAutoRange($event)"
        />
        <div v-for="unit in units" :key="unit" class="cl-field-grid">
          <NumericField
            :model-value="store.state.scope.ranges[unit].min"
            label="量程下限"
            :unit="unit"
            :step="unit === 'A' ? 0.001 : 0.5"
            :disabled="store.state.scope.autoRange"
            size="sm"
            @update:model-value="store.setScopeRange(unit, $event, store.state.scope.ranges[unit].max)"
          />
          <NumericField
            :model-value="store.state.scope.ranges[unit].max"
            label="量程上限"
            :unit="unit"
            :step="unit === 'A' ? 0.001 : 0.5"
            :disabled="store.state.scope.autoRange"
            size="sm"
            @update:model-value="store.setScopeRange(unit, store.state.scope.ranges[unit].min, $event)"
          />
        </div>
        <UiCheckbox
          :model-value="store.state.scope.includeZero"
          label="自动量程包含零线"
          @update:model-value="store.setScopeIncludeZero($event)"
        />

        <div class="cl-divider"></div>

        <div class="cl-field-row">
          <label>触发源</label>
          <UiSelect
            :model-value="store.state.scope.triggerSourceId ?? ''"
            :options="triggerOptions"
            size="sm"
            hide-label
            aria-label="触发通道"
            @update:model-value="onTriggerSourceChange"
          />
        </div>
        <div class="cl-field-grid">
          <UiSelect
            :model-value="store.state.scope.triggerEdge"
            :options="edgeOptions"
            label="触发边沿"
            size="sm"
            @update:model-value="store.setScopeTriggerEdge($event as 'rising' | 'falling')"
          />
          <NumericField
            :model-value="store.state.scope.triggerLevel"
            label="触发电平"
            :step="0.1"
            :precision="3"
            size="sm"
            @update:model-value="store.setScopeTriggerLevel($event)"
          />
        </div>
        <p class="cl-hint-text">{{ edgeText }}</p>
        <div class="cl-export-row">
          <UiButton
            variant="secondary"
            size="sm"
            :disabled="recentEdge === null"
            @click="locateEdge"
          >
            标记最近边沿
          </UiButton>
          <UiButton
            v-if="store.state.scope.triggerCursor !== null"
            variant="ghost"
            size="sm"
            @click="store.setScopeTriggerCursor(null)"
          >
            清除标记
          </UiButton>
        </div>
        <p class="cl-hint-text">
          时基与波形缩放由上方“跟随最新”控制；拖动或滚轮缩放波形后进入手动时间窗，可再次点击“跟随最新”恢复。
        </p>
      </div>
    </UiCollapsible>
  </div>
</template>

<style scoped>
.cl-instrument {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: 10px 12px 14px;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.cl-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cl-block-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.cl-block-head strong {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
}

.cl-block-head small {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.cl-field-row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
}

.cl-field-row label {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.cl-field-row :deep(.ui-select-field) {
  margin: 0;
}

.cl-collapse-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cl-field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.cl-field-grid :deep(.ui-field) {
  margin: 0;
}

.cl-divider {
  height: 1px;
  background: var(--ui-color-border-subtle);
}

.cl-hint-text {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.cl-export-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
