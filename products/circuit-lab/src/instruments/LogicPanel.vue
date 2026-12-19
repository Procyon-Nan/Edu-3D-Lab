<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { UiCollapsible, UiSelect } from '@edu/ui'
import LogicPlot from './LogicPlot.vue'
import { useCircuitStore } from '../ui/context'

const store = useCircuitStore()
const channelsOpen = ref(true)
const autoCollapsed = ref(false)

const attachedCount = computed(
  () => store.state.logic.channels.filter((channel) => channel.sourceId !== null).length,
)

const sourceOptions = computed(() => [
  { value: '', label: '未接入' },
  ...store.state.digitalSources.map((source) => ({
    value: source.channelId,
    label: source.label,
  })),
])

watch(
  () => store.state.runState === 'running',
  (running) => {
    if (!running || autoCollapsed.value) return
    autoCollapsed.value = true
    channelsOpen.value = false
  },
  { immediate: true },
)

function onSourceChange(channelId: string, value: string): void {
  store.setLogicSource(channelId, value === '' ? null : value)
}
</script>

<template>
  <div class="cl-instrument">
    <LogicPlot height="clamp(176px, 100vh - 716px, 228px)">
      <template #channels>
        <UiCollapsible v-model="channelsOpen" title="逻辑通道（D0–D7）" dense>
          <template #actions>
            <span class="cl-channel-count">
              已接 {{ attachedCount }}/{{ store.state.logic.channels.length }}
            </span>
          </template>
          <div class="cl-logic-channels">
            <div v-for="channel in store.state.logic.channels" :key="channel.id" class="cl-field-row">
              <label>{{ channel.id }}</label>
              <UiSelect
                :model-value="channel.sourceId ?? ''"
                :options="sourceOptions"
                size="sm"
                hide-label
                :aria-label="`${channel.id} 数字信号源`"
                @update:model-value="onSourceChange(channel.id, $event)"
              />
            </div>
          </div>
        </UiCollapsible>
      </template>
    </LogicPlot>

    <p class="cl-hint-text">
      选择开发板 GPIO 或数字芯片的信号脚，在同一时间轴上比较输入与输出的变化。
    </p>
  </div>
</template>

<style scoped>
.cl-instrument {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: 8px 12px 12px;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.cl-channel-count {
  padding-right: 4px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.cl-logic-channels {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 10px;
  padding: 0 6px 6px;
}

.cl-field-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.cl-field-row label {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.cl-hint-text {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}
</style>
