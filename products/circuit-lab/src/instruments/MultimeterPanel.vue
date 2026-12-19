<script setup lang="ts">
import { computed } from 'vue'
import { Plug, RefreshCw } from 'lucide-vue-next'
import { SignalReadout, UiButton, UiSelect } from '@edu/ui'
import type { Target } from '@edu/contracts'
import { endpointKey } from '../channels'
import { targetLabel } from '../model'
import { formatValue } from './sampling'
import type { DmmMode, ReadingState } from '../store'
import { useCircuitStore } from '../ui/context'
import StoreNotice from '../ui/StoreNotice.vue'

const store = useCircuitStore()

const modeOptions = [
  { value: 'dcv', label: '直流电压（V）' },
  { value: 'dca', label: '支路电流（A）' },
  { value: 'continuity', label: '通断检查' },
]

const reading = computed<ReadingState>(() => {
  void store.state.dataVersion
  void store.state.topology
  void store.state.design
  return store.dmmReading()
})

const statusLabel = computed(() => {
  switch (reading.value.status) {
    case 'ok':
      return '有效测量'
    case 'invalid':
      return '采样无效'
    case 'unattached':
      return '未接入'
    case 'waiting':
      return '等待采样'
    case 'unavailable':
      return '无法测量'
  }
})

function targetPortKey(target: Target | null): string {
  if (target === null || target.portId === undefined) return ''
  return endpointKey({
    deviceId: target.deviceId,
    partPath: target.partPath,
    portId: target.portId,
  })
}

const portOptions = computed(() => {
  const options = [{ value: '', label: '未接入' }]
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

const branchOptions = computed(() => {
  const options = [{ value: '', label: '未选择支路' }]
  for (const source of store.state.analogSources) {
    if (source.kind !== 'current' || source.branchId === undefined) continue
    options.push({ value: source.branchId, label: source.label })
  }
  return options
})

const redValue = computed(() => targetPortKey(store.state.dmm.red))
const blackValue = computed(() => targetPortKey(store.state.dmm.black))
const branchValue = computed(() => store.state.dmm.branchId ?? '')
const selectionUnavailable = computed(
  () => store.state.selection === null || store.state.selection.portId === undefined,
)

function selectProbe(side: 'red' | 'black', value: string): void {
  if (value === '') {
    store.setDmmProbe(side, null)
    return
  }
  const target = portTargets.value.get(value)
  if (target !== undefined) store.setDmmProbe(side, target)
}

function selectBranch(value: string): void {
  store.setDmmBranch(value === '' ? null : value)
}

function formatSampleTime(time: number | null): string {
  return time === null ? '' : `采样时刻 t = ${formatValue(time)} s`
}
</script>

<template>
  <div class="cl-instrument">
    <section class="cl-block">
      <header class="cl-block-head">
        <strong>数字万用表</strong>
        <small>表笔接入实际电路端点</small>
      </header>
      <UiSelect
        :model-value="store.state.dmm.mode"
        :options="modeOptions"
        label="测量方式"
        size="sm"
        @update:model-value="store.setDmmMode($event as DmmMode)"
      />
    </section>

    <section v-if="store.state.dmm.mode !== 'dca'" class="cl-block">
      <div class="cl-probe-row">
        <span class="cl-probe-tag is-red">红表笔 +</span>
        <UiSelect
          :model-value="redValue"
          :options="portOptions"
          size="sm"
          hide-label
          aria-label="红表笔端点"
          @update:model-value="selectProbe('red', $event)"
        />
        <UiButton
          variant="secondary"
          size="sm"
          :disabled="selectionUnavailable"
          @click="store.attachDmmFromSelection('red')"
        >
          <Plug :size="13" aria-hidden="true" />
          接入所选
        </UiButton>
      </div>
      <div class="cl-probe-row">
        <span class="cl-probe-tag is-black">黑表笔 −</span>
        <UiSelect
          :model-value="blackValue"
          :options="portOptions"
          size="sm"
          hide-label
          aria-label="黑表笔端点"
          @update:model-value="selectProbe('black', $event)"
        />
        <UiButton
          variant="secondary"
          size="sm"
          :disabled="selectionUnavailable"
          @click="store.attachDmmFromSelection('black')"
        >
          <Plug :size="13" aria-hidden="true" />
          接入所选
        </UiButton>
      </div>
    </section>

    <section v-else class="cl-block">
      <div class="cl-probe-row">
        <span class="cl-probe-tag is-red">串联支路</span>
        <UiSelect
          :model-value="branchValue"
          :options="branchOptions"
          size="sm"
          hide-label
          aria-label="被测支路"
          @update:model-value="selectBranch"
        />
        <UiButton
          variant="secondary"
          size="sm"
          :disabled="selectionUnavailable"
          @click="store.attachDmmFromSelection('red')"
        >
          <Plug :size="13" aria-hidden="true" />
          从所选接入
        </UiButton>
      </div>
      <p class="cl-hint-text">电流挡读取所选元件支路的支路电流采样通道，保持与实际网络同一支路标识。</p>
    </section>

    <StoreNotice />

    <section class="cl-reading-card" :class="`is-${reading.status}`">
      <SignalReadout
        v-if="reading.value !== null"
        :label="reading.label"
        :value="reading.value"
        :unit="reading.unit"
        :channel="0"
      />
      <div v-else class="cl-reading-text">
        <strong>{{ reading.text }}</strong>
      </div>
      <div v-if="reading.value !== null && reading.text" class="cl-reading-sub">{{ reading.text }}</div>
      <div class="cl-reading-status-row">
        <span class="cl-status-badge" :class="`is-${reading.status}`">{{ statusLabel }}</span>
        <small v-if="reading.sampleTime !== null">{{ formatSampleTime(reading.sampleTime) }}</small>
      </div>
      <p v-if="reading.detail" class="cl-reading-detail">{{ reading.detail }}</p>
      <UiButton
        v-if="store.state.measurementError"
        variant="ghost"
        size="sm"
        @click="store.refreshMeasurements()"
      >
        <RefreshCw :size="13" aria-hidden="true" />
        重新连接探头
      </UiButton>
    </section>

    <p class="cl-hint-text">
      电压挡读取红、黑表笔所在电气节点的电压差；通断检查依据当前求解器节点判断两表笔是否处于同一节点。
    </p>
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
  gap: 8px;
}

.cl-block :deep(.ui-select-field) {
  margin: 0;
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

.cl-probe-row {
  display: grid;
  grid-template-columns: 58px minmax(0, 1fr) auto;
  align-items: center;
  gap: 5px;
}

.cl-probe-tag {
  font-size: var(--ui-font-size-xs);
  font-weight: 650;
  white-space: nowrap;
}

.cl-probe-tag.is-red {
  color: var(--ui-color-danger);
}

.cl-probe-tag.is-black {
  color: var(--ui-color-text-strong);
}

.cl-reading-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
}

.cl-reading-card.is-invalid {
  border-color: var(--ui-color-danger);
  background: var(--ui-color-danger-soft);
}

.cl-reading-text strong {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-xl);
  font-weight: 650;
}

.cl-reading-sub {
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
}

.cl-reading-status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.cl-status-badge {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: 10.5px;
  font-weight: 600;
}

.cl-status-badge.is-ok {
  background: var(--ui-color-success-soft);
  color: var(--ui-color-success);
}

.cl-status-badge.is-invalid {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}

.cl-reading-status-row small {
  color: var(--ui-color-text-muted);
  font-size: 10.5px;
}

.cl-reading-detail {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
  word-break: break-word;
}

.cl-hint-text {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}
</style>
