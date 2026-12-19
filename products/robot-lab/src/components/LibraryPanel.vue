<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import {
  Battery,
  Box,
  Boxes,
  CircuitBoard,
  Cog,
  Cpu,
  Disc3,
  Map as MapIcon,
  Plus,
  RadioTower,
  Search,
  Wrench,
} from 'lucide-vue-next'
import { UiButton, UiInput, UiReadonlyHint } from '@edu/ui'
import type { AssetRef } from '@edu/contracts'
import type { RobotLabStore } from '../store'
import {
  CATEGORY_META,
  LIBRARY_CATEGORIES,
  classifyDefinition,
  definitionDescription,
  definitionLabel,
  parameterSummary,
  type PartCategory,
} from '../catalog'
import {
  IDENTITY_POSE,
  deviceInstance,
  uniqueDeviceId,
} from '../assembly'

const props = defineProps<{ store: RobotLabStore }>()

interface LibraryItem {
  key: string
  ref: AssetRef
  label: string
  description: string
  category: PartCategory
  categoryLabel: string
  version: string
  assetId: string
  parameters: string[]
}

const query = ref('')
const activeCategory = ref<'all' | PartCategory>('all')
const selectedKey = ref<string | null>(null)
const feedback = ref<{ ok: boolean; text: string } | null>(null)

const CATEGORY_ICONS: Record<PartCategory, Component> = {
  assembly: Boxes,
  motor: Cog,
  wheel: Disc3,
  controller: Cpu,
  driver: CircuitBoard,
  sensor: RadioTower,
  power: Battery,
  mechanical: Wrench,
  track: MapIcon,
  other: Box,
}

function refKey(ref: AssetRef): string {
  return `${ref.assetId}@${ref.version}`
}

const items = computed<LibraryItem[]>(() => {
  const result: LibraryItem[] = []
  for (const definition of props.store.definitions()) {
    const category = classifyDefinition(definition)
    if (!LIBRARY_CATEGORIES.includes(category)) continue
    result.push({
      key: refKey(definition.ref),
      ref: { assetId: definition.ref.assetId, version: definition.ref.version },
      label: definitionLabel(definition),
      description: definitionDescription(definition),
      category,
      categoryLabel: CATEGORY_META[category].label,
      version: definition.ref.version,
      assetId: definition.ref.assetId,
      parameters: parameterSummary(definition, undefined, 4),
    })
  }
  result.sort((a, b) => {
    const order = CATEGORY_META[a.category].order - CATEGORY_META[b.category].order
    if (order !== 0) return order
    return a.label.localeCompare(b.label, 'zh-CN')
  })
  return result
})

const availableCategories = computed<PartCategory[]>(() => {
  const present = new Set(items.value.map((item) => item.category))
  return LIBRARY_CATEGORIES.filter((category) => present.has(category))
})

const filteredItems = computed<LibraryItem[]>(() => {
  const needle = query.value.trim().toLowerCase()
  return items.value.filter((item) => {
    if (activeCategory.value !== 'all' && item.category !== activeCategory.value) {
      return false
    }
    if (needle.length === 0) return true
    return (
      item.label.toLowerCase().includes(needle) ||
      item.assetId.toLowerCase().includes(needle) ||
      item.description.toLowerCase().includes(needle) ||
      item.categoryLabel.toLowerCase().includes(needle)
    )
  })
})

const blockedReason = computed(() => props.store.editBlockReason())
const hintLabel = computed(() => {
  const policy = props.store.policy()
  if (policy.readOnly) return '只读'
  if (policy.submitted) return '已提交'
  if (policy.lockHardware) return '硬件锁定'
  return '暂不可编辑'
})

watch(
  () => props.store.state.libraryRef,
  (ref) => {
    if (ref === null) return
    const key = refKey(ref)
    if (items.value.some((item) => item.key === key)) {
      selectedKey.value = key
    }
  },
  { immediate: true },
)

watch(
  () => props.store.design(),
  () => {
    if (selectedKey.value !== null && !items.value.some((item) => item.key === selectedKey.value)) {
      selectedKey.value = null
    }
  },
)

function selectItem(item: LibraryItem): void {
  selectedKey.value = item.key
  feedback.value = null
}

function addToScene(item: LibraryItem): void {
  const definition = props.store.definitionFor(item.ref)
  if (definition === undefined) {
    feedback.value = { ok: false, text: `缺少设备定义 ${item.assetId}@${item.version}` }
    return
  }
  const design = props.store.design()
  const id = uniqueDeviceId(design, definition.ref.assetId)
  const outcome = props.store.runCommands([
    {
      kind: 'device.add',
      device: deviceInstance(id, definition, IDENTITY_POSE),
    },
  ])
  feedback.value = outcome.ok
    ? { ok: true, text: `已加入场景：${item.label}（${id}），${outcome.message ?? ''}` }
    : { ok: false, text: outcome.error ?? '添加失败' }
  if (outcome.ok) {
    props.store.select({ deviceId: id, partPath: [] })
  }
}

function useForAssembly(item: LibraryItem): void {
  props.store.setLibraryRef(item.ref)
  feedback.value = {
    ok: true,
    text: `已选为装配源部件：${item.label}，请在左栏“装配”页签设置目标安装位`,
  }
}
</script>

<template>
  <div class="rl-panel rl-library">
    <div class="rl-lib-search">
      <UiInput
        v-model="query"
        type="search"
        size="sm"
        placeholder="搜索电机、车轮、探头、控制板…"
        aria-label="搜索机器人零件"
      >
        <template #prefix>
          <Search :size="14" aria-hidden="true" />
        </template>
      </UiInput>
    </div>

    <div class="rl-chip-row" role="group" aria-label="零件分类">
      <UiButton
        size="sm"
        :variant="activeCategory === 'all' ? 'primary' : 'secondary'"
        :pressed="activeCategory === 'all'"
        @click="activeCategory = 'all'"
      >
        全部 {{ items.length }}
      </UiButton>
      <UiButton
        v-for="category in availableCategories"
        :key="category"
        size="sm"
        :variant="activeCategory === category ? 'primary' : 'secondary'"
        :pressed="activeCategory === category"
        @click="activeCategory = category"
      >
        {{ CATEGORY_META[category].label }}
      </UiButton>
    </div>

    <UiReadonlyHint
      v-if="blockedReason"
      class="rl-hint"
      :label="hintLabel"
      :message="blockedReason"
    />

    <div class="rl-scroll rl-lib-list" role="list" aria-label="机器人零件库">
      <template v-if="filteredItems.length > 0">
        <div
          v-for="item in filteredItems"
          :key="item.key"
          class="rl-card rl-lib-card"
          :class="{ 'is-selected': selectedKey === item.key }"
          role="listitem"
        >
          <button
            type="button"
            class="rl-item-main"
            :aria-expanded="selectedKey === item.key"
            @click="selectItem(item)"
          >
            <span class="rl-item-icon" aria-hidden="true">
              <component :is="CATEGORY_ICONS[item.category]" :size="15" />
            </span>
            <span class="rl-item-body">
              <span class="rl-item-title">{{ item.label }}</span>
              <span class="rl-item-meta">
                {{ item.categoryLabel }} · {{ item.assetId }}@{{ item.version }}
              </span>
            </span>
          </button>
          <div v-if="selectedKey === item.key" class="rl-lib-detail">
            <p class="rl-desc">{{ item.description }}</p>
            <ul v-if="item.parameters.length > 0" class="rl-param-list">
              <li v-for="param in item.parameters" :key="param">{{ param }}</li>
            </ul>
            <div class="rl-action-row">
              <UiButton
                size="sm"
                variant="primary"
                :disabled="blockedReason !== null"
                :title="blockedReason ?? '作为独立设备加入当前场景'"
                @click="addToScene(item)"
              >
                <Plus :size="14" aria-hidden="true" />
                加入场景
              </UiButton>
              <UiButton
                size="sm"
                variant="secondary"
                :title="'设为装配源部件'"
                @click="useForAssembly(item)"
              >
                用于装配
              </UiButton>
            </div>
          </div>
        </div>
      </template>
      <div v-else class="rl-empty-inline">没有匹配的机器人零件</div>
    </div>

    <p
      v-if="feedback"
      class="rl-feedback"
      :class="feedback.ok ? 'is-success' : 'is-error'"
      :role="feedback.ok ? 'status' : 'alert'"
    >
      {{ feedback.text }}
    </p>
  </div>
</template>

<style scoped>
.rl-library {
  gap: 6px;
}

.rl-lib-search {
  flex: none;
}

.rl-chip-row {
  flex: none;
  display: flex;
  gap: 4px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: thin;
}

.rl-chip-row :deep(.ui-button) {
  flex: none;
}

.rl-lib-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.rl-lib-card {
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface);
  transition:
    border-color var(--ui-duration-fast) var(--ui-ease-standard),
    background-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.rl-lib-card:hover {
  border-color: var(--ui-color-border-hover);
}

.rl-lib-card.is-selected {
  border-color: var(--ui-color-accent);
  background: var(--ui-color-surface);
}

.rl-item-main {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 6px 7px;
  border: 0;
  background: transparent;
  text-align: left;
  color: inherit;
  border-radius: var(--ui-radius-md);
}

.rl-item-main:hover {
  background: var(--ui-color-hover);
}

.rl-item-main:focus-visible {
  outline: 2px solid var(--ui-color-focus);
  outline-offset: -2px;
}

.rl-item-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-accent);
}

.rl-item-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.rl-item-title {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-md);
  font-weight: 600;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rl-item-meta {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rl-lib-detail {
  padding: 0 8px 8px 41px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rl-desc {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.rl-param-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 3px 8px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.rl-action-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.rl-empty-inline {
  padding: 18px 8px;
  text-align: center;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
}

.rl-feedback {
  flex: none;
  margin: 0;
  padding: 6px 8px;
  border-radius: var(--ui-radius-sm);
  font-size: var(--ui-font-size-xs);
  line-height: 1.45;
}

.rl-feedback.is-success {
  background: var(--ui-color-success-soft);
  color: var(--ui-color-success);
}

.rl-feedback.is-error {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}
</style>
