<script setup lang="ts">
import { ref } from 'vue'
import { Boxes, Package, Wrench } from 'lucide-vue-next'
import { UiTabs } from '@edu/ui'
import type { UiTabItem } from '@edu/ui'
import type { IndustrialController } from '../shared/controller'
import MountPanel from './MountPanel.vue'
import JointPanel from './JointPanel.vue'
import MaterialPanel from './MaterialPanel.vue'

defineProps<{ controller: IndustrialController }>()

const activeTab = ref('mount')
const tabs: UiTabItem[] = [
  { id: 'mount', label: '安装', icon: Boxes },
  { id: 'joint', label: '关节', icon: Wrench },
  { id: 'material', label: '物料', icon: Package },
]
</script>

<template>
  <div class="layout-tool">
    <UiTabs
      v-model="activeTab"
      :tabs="tabs"
      variant="underline"
      size="sm"
      aria-label="生产线装配工具"
    />
    <div class="layout-tool-body">
      <MountPanel v-if="activeTab === 'mount'" :controller="controller" />
      <JointPanel v-else-if="activeTab === 'joint'" :controller="controller" />
      <MaterialPanel v-else :controller="controller" />
    </div>
  </div>
</template>

<style scoped>
.layout-tool {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--ui-color-surface);
}

.layout-tool :deep(.ui-tabs) {
  flex: none;
  padding: 0 var(--ui-space-2);
  border-bottom: 1px solid var(--ui-color-border-subtle);
}

.layout-tool-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 0 var(--ui-space-3);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}
</style>
