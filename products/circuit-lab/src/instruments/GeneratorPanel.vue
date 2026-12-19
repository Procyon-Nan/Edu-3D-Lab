<script setup lang="ts">
import { computed } from 'vue'
import { Waves } from 'lucide-vue-next'
import { NumericField, UiEmptyState, UiReadonlyHint, UiSelect, UiSwitch } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import type { SignalWaveform } from '@edu/contracts'
import { useCircuitStore } from '../ui/context'
import StoreNotice from '../ui/StoreNotice.vue'

const store = useCircuitStore()

const waveformOptions: readonly UiSelectOption<SignalWaveform>[] = [
  { value: 'sine', label: '正弦波' },
  { value: 'square', label: '方波' },
  { value: 'triangle', label: '三角波' },
]

const generators = computed(store.signalGenerators)
const runtimeActive = computed(store.isRuntimeActive)
const blockedReason = computed(() => runtimeActive.value ? null : store.designBlockedReason())
</script>

<template>
  <div class="cl-instrument">
    <UiReadonlyHint v-if="blockedReason" label="信号发生器设定锁定" :message="blockedReason" />
    <StoreNotice />

    <UiEmptyState
      v-if="generators.length === 0"
      title="当前设计没有信号发生器"
      description="从器材库添加信号发生器，即可设置波形、频率、幅值和直流偏置。"
      :icon="Waves"
    />

    <template v-else>
      <p class="cl-hint-text">连接 OUT 和 GND，在示波器选择输出节点。</p>
      <p class="cl-hint-text">
        {{
          runtimeActive
            ? '调节从下一仿真步生效，停止后恢复设计参数。'
            : '调整会写入设计，下次运行生效。'
        }}
      </p>

      <section v-for="generator in generators" :key="generator.key" class="cl-generator-card">
        <header class="cl-generator-head">
          <div>
            <strong>{{ generator.label }}</strong>
            <small>{{ generator.description }}</small>
          </div>
          <UiSwitch
            :model-value="generator.settings.outputEnabled"
            label="输出"
            :disabled="blockedReason !== null"
            @update:model-value="
              store.setSignalGeneratorParameter(generator.target, 'outputEnabled', $event)
            "
          />
        </header>

        <UiSelect
          :model-value="generator.settings.waveform"
          :options="waveformOptions"
          label="波形"
          size="sm"
          :disabled="blockedReason !== null"
          @update:model-value="store.setSignalGeneratorParameter(generator.target, 'waveform', $event)"
        />

        <div class="cl-field-grid">
          <NumericField
            :model-value="generator.settings.frequencyHz"
            label="频率"
            unit="Hz"
            :min="0.001"
            :max="10000"
            :step="1"
            :precision="3"
            size="sm"
            :disabled="blockedReason !== null"
            @update:model-value="
              store.setSignalGeneratorParameter(generator.target, 'frequencyHz', $event)
            "
          />
          <NumericField
            :model-value="generator.settings.amplitudeV"
            label="幅值（峰值）"
            unit="V"
            :min="0"
            :max="30"
            :step="0.1"
            :precision="3"
            size="sm"
            :disabled="blockedReason !== null"
            @update:model-value="
              store.setSignalGeneratorParameter(generator.target, 'amplitudeV', $event)
            "
          />
          <NumericField
            :model-value="generator.settings.offsetV"
            label="直流偏置"
            unit="V"
            :min="-30"
            :max="30"
            :step="0.1"
            :precision="3"
            size="sm"
            :disabled="blockedReason !== null"
            @update:model-value="
              store.setSignalGeneratorParameter(generator.target, 'offsetV', $event)
            "
          />
        </div>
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

.cl-hint-text {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.cl-generator-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
}

.cl-generator-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.cl-generator-head > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.cl-generator-head strong {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
}

.cl-generator-head small {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.35;
}

.cl-field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
</style>
