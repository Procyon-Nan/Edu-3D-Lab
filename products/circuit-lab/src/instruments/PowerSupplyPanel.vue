<script setup lang="ts">
import { computed } from 'vue'
import { BatteryCharging } from 'lucide-vue-next'
import {
  NumericField,
  UiEmptyState,
  UiReadonlyHint,
  UiSlider,
  UiSwitch,
} from '@edu/ui'
import { formatValue } from './sampling'
import type { PowerSupplyDevice } from '../store'
import { useCircuitStore } from '../ui/context'
import StoreNotice from '../ui/StoreNotice.vue'

const store = useCircuitStore()

const supplies = computed<PowerSupplyDevice[]>(() => {
  void store.state.design
  return store.powerSupplies()
})

const runtimeActive = computed(() => {
  void store.state.runState
  return store.isRuntimeActive()
})

const controlsDisabled = computed(() => {
  void store.state.design
  void store.state.runState
  if (store.isRuntimeActive()) return false
  return !store.canEditDesign()
})

const blockedReason = computed(() => {
  void store.state.design
  void store.state.runState
  if (runtimeActive.value) return null
  return store.designBlockedReason()
})

function voltageFormat(value: number): string {
  return `${value.toFixed(2)} V`
}

function currentFormat(value: number): string {
  return `${value.toFixed(2)} A`
}

function setVoltage(psu: PowerSupplyDevice, value: number, throttleMs: number): void {
  store.setPowerSupplyParameter(psu.deviceId, psu.voltageKey, value, throttleMs)
}

function setCurrent(psu: PowerSupplyDevice, value: number, throttleMs: number): void {
  store.setPowerSupplyParameter(psu.deviceId, psu.currentKey, value, throttleMs)
}
</script>

<template>
  <div class="cl-instrument">
    <UiReadonlyHint v-if="blockedReason" label="电源设定锁定" :message="blockedReason" />
    <StoreNotice />

    <UiEmptyState
      v-if="supplies.length === 0"
      title="当前设计没有可调直流电源"
      description="在器材库添加可调直流电源（bench-power-supply-30v-3a）后，可在这里调节设定电压、限流和输出开关。"
      :icon="BatteryCharging"
    />

    <template v-else>
      <p class="cl-hint-text">
        {{
          runtimeActive
            ? '仿真运行或暂停中：调整通过运行时交互（setVoltageV / setCurrentLimitA / outputEnabled）写入当前电源。'
            : '仿真未运行：调整写入设备参数与 initial.deviceState，下次启动时生效。'
        }}
      </p>
      <section v-for="psu in supplies" :key="psu.deviceId" class="cl-psu-card">
        <header class="cl-psu-head">
          <div>
            <strong>{{ psu.label }}</strong>
            <small v-if="!psu.outputConfigured">initial.deviceState 未设置 outputEnabled，当前按关闭显示</small>
          </div>
          <UiSwitch
            :model-value="psu.outputEnabled"
            label="输出"
            :disabled="controlsDisabled"
            @update:model-value="store.setPowerSupplyOutput(psu.deviceId, $event)"
          />
        </header>

        <div class="cl-psu-control">
          <UiSlider
            :model-value="psu.voltage"
            label="设定电压"
            unit="V"
            :min="psu.minVoltage"
            :max="psu.maxVoltage"
            :step="0.1"
            :disabled="controlsDisabled"
            :format="voltageFormat"
            @update:model-value="setVoltage(psu, $event, 80)"
          />
          <NumericField
            :model-value="psu.voltage"
            unit="V"
            :min="psu.minVoltage"
            :max="psu.maxVoltage"
            :step="0.1"
            :precision="2"
            :disabled="controlsDisabled"
            size="sm"
            label="精确设定电压"
            @update:model-value="setVoltage(psu, $event, 0)"
          />
        </div>

        <div class="cl-psu-control">
          <UiSlider
            :model-value="psu.currentLimit"
            label="限流值"
            unit="A"
            :min="psu.minCurrent"
            :max="psu.maxCurrent"
            :step="0.05"
            :disabled="controlsDisabled"
            :format="currentFormat"
            @update:model-value="setCurrent(psu, $event, 80)"
          />
          <NumericField
            :model-value="psu.currentLimit"
            unit="A"
            :min="psu.minCurrent"
            :max="psu.maxCurrent"
            :step="0.05"
            :precision="2"
            :disabled="controlsDisabled"
            size="sm"
            label="精确限流值"
            @update:model-value="setCurrent(psu, $event, 0)"
          />
        </div>

        <p class="cl-hint-text">{{ psu.description }}</p>
        <p class="cl-hint-text">
          当前输出：
          <strong>{{ psu.outputEnabled ? '开启' : '关闭' }}</strong>
          · 设定 {{ formatValue(psu.voltage) }} V · 限流 {{ formatValue(psu.currentLimit) }} A
        </p>
      </section>
    </template>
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

.cl-psu-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
}

.cl-psu-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.cl-psu-head > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cl-psu-head strong {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
}

.cl-psu-head small {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.35;
}

.cl-psu-control {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 104px;
  align-items: end;
  gap: 8px;
}

.cl-psu-control :deep(.ui-field) {
  margin: 0;
}

.cl-hint-text {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.cl-hint-text strong {
  color: var(--ui-color-text-strong);
}
</style>
