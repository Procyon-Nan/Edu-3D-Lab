<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import {
  Box,
  Boxes,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Eye,
  EyeOff,
  Search,
} from 'lucide-vue-next'
import { UiInput, UiToolButton } from '@edu/ui'
import type { WorkbenchInstance } from '../state'
import type { SceneTreeNode } from '../tree'
import { countSceneNodes, locationKey } from '../tree'
import { errorMessage } from '../format'

const props = defineProps<{ instance: WorkbenchInstance }>()
const state = props.instance.state

interface FlatNode {
  node: SceneTreeNode
  depth: number
  hasChildren: boolean
  expanded: boolean
  hidden: boolean
}

const query = ref('')
const rootExpanded = ref(true)
const collapsed = reactive(new Set<string>())
const hidden = reactive(new Set<string>())

function matches(node: SceneTreeNode, needle: string): boolean {
  return (
    node.label.toLowerCase().includes(needle) ||
    node.annotation.toLowerCase().includes(needle) ||
    node.target.deviceId.toLowerCase().includes(needle) ||
    node.target.partPath.join('.').toLowerCase().includes(needle)
  )
}

function subtreeMatches(node: SceneTreeNode, needle: string): boolean {
  if (matches(node, needle)) return true
  return node.children.some((child) => subtreeMatches(child, needle))
}

function collectFiltered(
  nodes: readonly SceneTreeNode[],
  needle: string,
  depth: number,
  rows: FlatNode[],
): void {
  for (const node of nodes) {
    if (!subtreeMatches(node, needle)) continue
    rows.push({
      node,
      depth,
      hasChildren: node.children.length > 0,
      expanded: true,
      hidden: hidden.has(node.key),
    })
    collectFiltered(node.children, needle, depth + 1, rows)
  }
}

function collect(
  nodes: readonly SceneTreeNode[],
  needle: string,
  depth: number,
  rows: FlatNode[],
): void {
  if (needle.length > 0) {
    collectFiltered(nodes, needle, depth, rows)
    return
  }
  for (const node of nodes) {
    const expanded = !collapsed.has(node.key)
    rows.push({
      node,
      depth,
      hasChildren: node.children.length > 0,
      expanded,
      hidden: hidden.has(node.key),
    })
    if (expanded) collect(node.children, needle, depth + 1, rows)
  }
}

const rows = computed(() => {
  const list: FlatNode[] = []
  collect(props.instance.state.tree, query.value.trim().toLowerCase(), 0, list)
  return list
})

const total = computed(() => countSceneNodes(props.instance.state.tree))
const selectedLocation = computed(() => {
  const target = props.instance.state.selection
  return target ? locationKey(target) : null
})

function toggleExpand(node: SceneTreeNode): void {
  if (collapsed.has(node.key)) collapsed.delete(node.key)
  else collapsed.add(node.key)
}

function toggleVisible(node: SceneTreeNode): void {
  const nextHidden = !hidden.has(node.key)
  if (nextHidden) hidden.add(node.key)
  else hidden.delete(node.key)
  try {
    props.instance.setVisible(node.target, !nextHidden)
  } catch (error) {
    if (nextHidden) hidden.delete(node.key)
    else hidden.add(node.key)
    props.instance.notify(errorMessage(error), 'error')
  }
}

function collectKeys(nodes: readonly SceneTreeNode[], keys: Set<string>): void {
  for (const node of nodes) {
    keys.add(node.key)
    collectKeys(node.children, keys)
  }
}

function findNodeByKey(nodes: readonly SceneTreeNode[], key: string): SceneTreeNode | null {
  for (const node of nodes) {
    if (node.key === key) return node
    const child = findNodeByKey(node.children, key)
    if (child) return child
  }
  return null
}

let syncingVisibility = false
watch(
  () => props.instance.state.tree,
  (tree) => {
    if (syncingVisibility) return
    syncingVisibility = true
    try {
      const keys = new Set<string>()
      collectKeys(tree, keys)
      for (const key of [...collapsed]) {
        if (!keys.has(key)) collapsed.delete(key)
      }
      for (const key of [...hidden]) {
        if (!keys.has(key)) hidden.delete(key)
      }
      for (const key of hidden) {
        const node = findNodeByKey(tree, key)
        if (!node) continue
        try {
          props.instance.setVisible(node.target, false)
        } catch (error) {
          props.instance.notify(errorMessage(error), 'error')
        }
      }
    } finally {
      syncingVisibility = false
    }
  },
)
</script>

<template>
  <section class="wb-tree-panel">
    <div class="wb-cap">
      <h3>场景树</h3>
      <small>{{ total }} 个部件</small>
    </div>
    <div class="wb-search">
      <UiInput
        v-model="query"
        type="search"
        size="sm"
        placeholder="搜索部件"
        aria-label="搜索部件"
        clearable
      >
        <template #prefix>
          <Search :size="15" aria-hidden="true" />
        </template>
      </UiInput>
    </div>
    <div class="wb-tree" role="tree" aria-label="场景树">
      <div class="wb-tree-row wb-tree-root" :class="{ 'is-picked': state.selection === null }">
        <UiToolButton
          :label="rootExpanded ? '收起场景' : '展开场景'"
          size="sm"
          @click="rootExpanded = !rootExpanded"
        >
          <component :is="rootExpanded ? ChevronDown : ChevronRight" :size="15" aria-hidden="true" />
        </UiToolButton>
        <button type="button" class="wb-tree-name" @click="instance.select(null)">
          <Boxes :size="16" aria-hidden="true" />
          <span class="wb-tree-label" :title="state.projectTitle">{{ state.projectTitle }}</span>
        </button>
      </div>
      <div v-if="rootExpanded || query.trim().length > 0" class="wb-tree-branches">
        <div
          v-for="row in rows"
          :key="row.node.key"
          class="wb-tree-row wb-tree-child"
          :class="{
            'is-picked': selectedLocation === row.node.key,
            'is-hidden': row.hidden,
          }"
          :style="{ paddingLeft: 26 + row.depth * 18 + 'px' }"
          role="treeitem"
          :aria-selected="selectedLocation === row.node.key"
        >
          <UiToolButton
            v-if="row.hasChildren"
            :label="row.expanded ? '收起部件' : '展开部件'"
            size="sm"
            class="wb-tree-toggle"
            @click="toggleExpand(row.node)"
          >
            <component :is="row.expanded ? ChevronDown : ChevronRight" :size="15" aria-hidden="true" />
          </UiToolButton>
          <span v-else class="wb-tree-toggle-spacer" aria-hidden="true"></span>
          <button
            type="button"
            class="wb-tree-name"
            :title="row.node.annotation"
            @click="instance.select(row.node.target)"
          >
            <Box v-if="row.depth === 0" :size="16" aria-hidden="true" />
            <CircleDot v-else :size="15" aria-hidden="true" />
            <span class="wb-tree-label">{{ row.node.label }}</span>
          </button>
          <UiToolButton
            class="wb-tree-visibility"
            :label="row.hidden ? '显示部件' : '隐藏部件'"
            size="sm"
            @click="toggleVisible(row.node)"
          >
            <component :is="row.hidden ? EyeOff : Eye" :size="15" aria-hidden="true" />
          </UiToolButton>
        </div>
        <p v-if="rows.length === 0" class="wb-tree-empty">没有匹配的部件</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.wb-tree-panel {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}

.wb-search {
  padding: 0 14px 12px;
}

.wb-tree {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 0 10px 8px;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.wb-tree-row {
  display: flex;
  align-items: center;
  min-height: 32px;
  border-radius: var(--ui-radius-sm);
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-md);
  transition: background-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.wb-tree-row:hover {
  background: var(--ui-color-hover);
}

.wb-tree-child {
  position: relative;
}

.wb-tree-toggle,
.wb-tree-visibility {
  flex: none;
  color: var(--ui-color-text-muted);
}

.wb-tree-toggle-spacer {
  width: 26px;
  flex: none;
}

.wb-tree-name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  height: 30px;
  padding: 0 4px;
  border: 0;
  border-radius: var(--ui-radius-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 450;
  text-align: left;
  cursor: pointer;
}

.wb-tree-root .wb-tree-name {
  font-weight: 600;
  color: var(--ui-color-text-strong);
}

.wb-tree-name svg {
  flex: none;
  color: var(--ui-color-text-muted);
}

.wb-tree-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wb-tree-row.is-picked,
.wb-tree-row.is-picked:hover {
  background: var(--ui-color-accent-soft);
}

.wb-tree-row.is-picked .wb-tree-name,
.wb-tree-row.is-picked .wb-tree-name svg {
  color: var(--ui-color-accent);
}

.wb-tree-row.is-hidden .wb-tree-name {
  opacity: 0.48;
}

.wb-tree-branches {
  position: relative;
}

.wb-tree-empty {
  margin: 10px 16px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
}
</style>
