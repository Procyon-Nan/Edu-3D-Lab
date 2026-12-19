<script setup lang="ts">
import { computed, ref } from 'vue'
import { UiTabs } from '@edu/ui'
import type { UiTabItem } from '@edu/ui'
import { useCircuitStore } from '../ui/context'
import StoreNotice from '../ui/StoreNotice.vue'
import MultimeterPanel from './MultimeterPanel.vue'
import ScopePanel from './ScopePanel.vue'
import LogicPanel from './LogicPanel.vue'
import GeneratorPanel from './GeneratorPanel.vue'
import PowerSupplyPanel from './PowerSupplyPanel.vue'

const store = useCircuitStore()
const activeTab = ref('dmm')

const tabs: UiTabItem[] = [
  { id: 'dmm', label: '万用表' },
  { id: 'scope', label: '示波器' },
  { id: 'logic', label: '逻辑' },
  { id: 'generator', label: '信号源' },
  { id: 'psu', label: '电源' },
]

const policyChips = computed<string[]>(() => {
  void store.state.design
  void store.state.runState
  const policy = store.policy()
  void store.state.projectStatus
  const chips: string[] = []
  if (policy.readOnly) chips.push('只读')
  if (store.state.projectStatus === 'submitted') chips.push('项目已提交')
  if (policy.assignment !== undefined) {
    chips.push(
      `编程方式：${policy.assignment.language === 'free' ? '自由' : policy.assignment.language}`,
    )
    if (policy.assignment.lockHardware) chips.push('硬件锁定')
    const assistantLabel = { off: '关闭', guide: '仅指导', full: '完整' }[policy.assignment.assistantMode]
    chips.push(`实验助手：${assistantLabel}`)
  } else {
    chips.push('自由实验')
  }
  return chips
})
</script>

<template>
  <div class="cl-instruments">
    <div class="cl-instruments-head">
      <div class="cl-tab-scroll">
        <UiTabs
          :tabs="tabs"
          :model-value="activeTab"
          variant="underline"
          size="sm"
          aria-label="虚拟仪器"
          @update:model-value="activeTab = $event"
        />
      </div>
      <div class="cl-policy-chips">
        <span v-for="chip in policyChips" :key="chip">{{ chip }}</span>
      </div>
      <StoreNotice />
    </div>
    <div class="cl-instruments-body">
      <MultimeterPanel v-if="activeTab === 'dmm'" />
      <ScopePanel v-else-if="activeTab === 'scope'" />
      <LogicPanel v-else-if="activeTab === 'logic'" />
      <GeneratorPanel v-else-if="activeTab === 'generator'" />
      <PowerSupplyPanel v-else />
    </div>
  </div>
</template>

<style scoped>
.cl-instruments {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
}

.cl-instruments-head {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 12px 6px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
}

.cl-tab-scroll {
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.cl-tab-scroll::-webkit-scrollbar {
  display: none;
}

.cl-tab-scroll :deep(.ui-tabs) {
  width: max-content;
}

.cl-policy-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.cl-policy-chips span {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: 10.5px;
  font-weight: 550;
  white-space: nowrap;
}

.cl-instruments-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.cl-instruments-body > * {
  flex: 1 1 auto;
  min-height: 0;
}
</style>
