<script setup lang="ts">
import { computed, ref } from 'vue'
import { UiCollapsible, UiTabs } from '@edu/ui'
import type { UiTabItem } from '@edu/ui'
import { useCircuitStore } from '../ui/context'
import ScopePlot from '../instruments/ScopePlot.vue'
import LogicPlot from '../instruments/LogicPlot.vue'

const store = useCircuitStore()
const activeTab = ref('scope')
const buffersOpen = ref(false)

const tabs: UiTabItem[] = [
  { id: 'scope', label: '示波器波形' },
  { id: 'logic', label: '逻辑时序' },
]

const runStateLabel = computed(() => {
  switch (store.state.runState) {
    case 'running':
      return '运行中'
    case 'paused':
      return '已暂停'
    case 'stopped':
      return '已停止'
    case 'preparing':
      return '准备中'
    case 'ready':
      return '就绪'
    case 'failed':
      return '运行失败'
    case 'disposed':
      return '已释放'
    case 'idle':
      return '未开始'
  }
})

interface BufferRow {
  channelId: string
  name: string
  unit: string
  count: number
  overwritten: number
  invalid: number
  range: string
}

const bufferRows = computed<BufferRow[]>(() => {
  void store.state.dataVersion
  const invalidCounts = new Map(
    store.invalidSummary().map((entry) => [entry.channelId, entry.count]),
  )
  const columns = [...store.scopeColumns(), ...store.logicColumns()]
  const seen = new Set<string>()
  const rows: BufferRow[] = []
  for (const column of columns) {
    if (seen.has(column.channelId)) continue
    seen.add(column.channelId)
    const buffer = store.getBuffer(column.channelId)
    const samples = buffer?.samples ?? []
    const first = samples[0]
    const last = samples[samples.length - 1]
    rows.push({
      channelId: column.channelId,
      name: column.label,
      unit: buffer?.unit || column.unit,
      count: samples.length,
      overwritten: buffer?.overwritten ?? 0,
      invalid: invalidCounts.get(column.channelId) ?? 0,
      range:
        first !== undefined && last !== undefined
          ? `${first.time.toFixed(3)}–${last.time.toFixed(3)} s`
          : '—',
    })
  }
  return rows
})
</script>

<template>
  <div class="cl-measurements">
    <header class="cl-measurements-head">
      <UiTabs
        :tabs="tabs"
        :model-value="activeTab"
        variant="underline"
        size="sm"
        aria-label="采样数据显示"
        @update:model-value="activeTab = $event"
      />
      <div class="cl-run-meta">
        <span v-if="store.state.lastRun" class="cl-last-run">上次运行</span>
        <span>{{ runStateLabel }}</span>
        <span v-if="store.state.runId">运行 {{ store.state.runId }}</span>
      </div>
    </header>

    <div class="cl-measurements-body">
      <ScopePlot v-if="activeTab === 'scope'" :height="206" :show-controls="true" />
      <LogicPlot v-else :height="206" />
    </div>

    <UiCollapsible v-model="buffersOpen" title="采样缓冲区与覆盖统计" dense>
      <div v-if="bufferRows.length === 0" class="cl-empty-hint">
        在虚拟仪器中接入示波器或逻辑分析仪通道后，这里显示每个通道的保留样本、覆盖点数和无效点数。
      </div>
      <div v-else class="cl-buffer-table">
        <div class="cl-buffer-row is-head">
          <span>通道</span>
          <span>保留区间</span>
          <span>点数</span>
          <span>覆盖</span>
          <span>无效</span>
        </div>
        <div v-for="row in bufferRows" :key="row.channelId" class="cl-buffer-row">
          <span class="cl-buffer-name" :title="row.channelId">
            {{ row.name }}<small v-if="row.unit">（{{ row.unit }}）</small>
          </span>
          <span>{{ row.range }}</span>
          <span>{{ row.count }}</span>
          <span>{{ row.overwritten }}</span>
          <span :class="{ 'is-invalid': row.invalid > 0 }">{{ row.invalid }}</span>
        </div>
      </div>
    </UiCollapsible>
  </div>
</template>

<style scoped>
.cl-measurements {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: 8px 14px 12px;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.cl-measurements-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex: none;
}

.cl-run-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
}

.cl-last-run {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-warning-soft);
  color: var(--ui-color-warning);
  font-weight: 600;
}

.cl-measurements-body {
  flex: none;
  min-width: 0;
}

.cl-empty-hint {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.cl-buffer-table {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: var(--ui-font-size-xs);
}

.cl-buffer-row {
  display: grid;
  grid-template-columns: minmax(120px, 1.6fr) minmax(110px, 1.2fr) 56px 56px 56px;
  align-items: center;
  gap: 8px;
  padding: 4px 6px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
}

.cl-buffer-row.is-head {
  background: transparent;
  color: var(--ui-color-text-muted);
  font-weight: 600;
}

.cl-buffer-name {
  overflow: hidden;
  color: var(--ui-color-text-strong);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cl-buffer-name small {
  color: var(--ui-color-text-muted);
}

.cl-buffer-row .is-invalid {
  color: var(--ui-color-danger);
  font-weight: 600;
}
</style>
