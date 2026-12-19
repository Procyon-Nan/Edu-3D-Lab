<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronRight, Lock, MousePointer2 } from 'lucide-vue-next'
import { UiButton, UiReadonlyHint, UiSelect } from '@edu/ui'
import type { Id } from '@edu/contracts'
import type { RobotLabStore } from '../store'
import {
  isSamePartPath,
  type ResolvedAssemblyPart,
} from '../assembly'
import {
  definitionDescription,
  definitionLabel,
  displayPartKey,
} from '../catalog'
import {
  formatDeviceLabel,
  formatPartPathLabel,
  formatPartTitle,
} from '../selection'
import { formatPosition } from '../format'
import ReplacementSection from './ReplacementSection.vue'
import PoseSection from './PoseSection.vue'
import ParametersSection from './ParametersSection.vue'
import ConnectionsSection from './ConnectionsSection.vue'

const props = defineProps<{ store: RobotLabStore }>()

const selection = computed(() => props.store.selectionContext())
const devices = computed(() => props.store.resolvedDevices())
const policy = computed(() => props.store.policy())
const blockReason = computed(() => props.store.editBlockReason())
const readonlyLabel = computed(() => {
  const snapshot = policy.value
  if (snapshot.readOnly) return '只读'
  if (snapshot.submitted) return '已提交'
  if (snapshot.lockHardware) return '硬件锁定'
  return '暂不可编辑'
})
const activeDeviceId = ref<Id | null>(selection.value.device?.instance.id ?? null)

watch(
  () => selection.value.device?.instance.id ?? null,
  (id) => {
    if (id !== null) activeDeviceId.value = id
  },
)

const deviceOptions = computed(() =>
  devices.value.map((device) => ({
    value: device.instance.id,
    label: `${device.instance.id} · ${definitionLabel(device.root)}`,
  })),
)

const displayDevice = computed(() => {
  if (selection.value.device !== null) return selection.value.device
  const stored = devices.value.find((device) => device.instance.id === activeDeviceId.value)
  if (stored !== undefined) return stored
  const robot = props.store.experiment().robot
  if (robot !== null) return robot
  return devices.value[0] ?? null
})

const treeParts = computed<ResolvedAssemblyPart[]>(() => {
  const device = displayDevice.value
  if (device === null) return []
  return device.parts.filter((part) => !part.encapsulated)
})

const selectedPort = computed(() => {
  const current = selection.value
  if (current.part === null || current.selectedPortId === null) return null
  const port = current.part.definition.ports.find((item) => item.id === current.selectedPortId)
  return port ?? null
})

const selectedDefinition = computed(() => selection.value.part?.definition ?? null)

function accessLabel(part: ResolvedAssemblyPart): string {
  if (part.access === 'root') return '整机'
  if (part.access === 'assembly') return '可拆装'
  if (part.access === 'replaceable') return '可替换'
  return '封装'
}

function accessBadgeClass(part: ResolvedAssemblyPart): string {
  if (part.access === 'assembly') return 'is-accent'
  if (part.access === 'replaceable') return 'is-success'
  if (part.access === 'sealed') return 'is-warning'
  return ''
}

function isPartSelected(part: ResolvedAssemblyPart): boolean {
  const current = selection.value
  if (current.device === null || current.editablePath === null) return false
  if (current.device.instance.id !== part.deviceId) return false
  if (!isSamePartPath(current.editablePath, part.path)) return false
  return current.raw !== null && current.raw.deviceId === part.deviceId
}

function selectPart(part: ResolvedAssemblyPart): void {
  if (!part.editable) return
  props.store.select({ deviceId: part.deviceId, partPath: [...part.path] })
}

function selectDevice(deviceId: Id): void {
  activeDeviceId.value = deviceId
  props.store.select({ deviceId, partPath: [] })
}

function selectRemoved(deviceId: Id, path: readonly string[]): void {
  props.store.select({ deviceId, partPath: [...path] })
}

function isRemovedSelected(deviceId: Id, path: readonly string[]): boolean {
  const removed = selection.value.removedPath
  if (removed === null) return false
  return selection.value.device?.instance.id === deviceId && isSamePartPath(removed, path)
}

function pathKey(part: ResolvedAssemblyPart): string {
  return [part.deviceId, ...part.path].join('.')
}

function rawPathLabel(): string {
  const raw = selection.value.raw
  if (raw === null) return ''
  const segments = [raw.deviceId, ...raw.partPath.map((segment) => displayPartKey(segment))]
  if (raw.portId !== undefined) segments.push(raw.portId)
  return segments.join(' › ')
}

function portKindLabel(kind: string): string {
  return kind === 'electrical' ? '电气端口' : '机械端口'
}

function portDirectionLabel(direction: string): string {
  if (direction === 'in') return '输入'
  if (direction === 'out') return '输出'
  if (direction === 'both') return '双向'
  return '无源'
}
</script>

<template>
  <div class="rl-panel">
    <div class="rl-card">
      <div class="rl-card-title">
        <h4>当前选择</h4>
        <span v-if="selection.device" class="rl-badge is-accent">
          {{ formatDeviceLabel(selection.device) }}
        </span>
      </div>

      <template v-if="selection.raw">
        <p class="rl-muted">选中对象：{{ rawPathLabel() }}</p>
        <dl v-if="selection.part && selection.device" class="rl-kv">
          <dt>操作对象</dt>
          <dd>
            {{ formatPartTitle(selection.part) }}
            <span class="rl-muted">
              ({{ selection.part.path.length > 0 ? formatPartPathLabel(selection.part.path) : '整机' }})
            </span>
          </dd>
          <dt>设备定义</dt>
          <dd>
            {{ definitionLabel(selection.part.definition) }}
            <span class="rl-muted">
              {{ selection.part.definition.ref.assetId }}@{{ selection.part.definition.ref.version }}
            </span>
          </dd>
          <dt>拆装层级</dt>
          <dd>
            <span class="rl-badge" :class="accessBadgeClass(selection.part)">
              {{ accessLabel(selection.part) }}
            </span>
            <span v-if="selection.part.override" class="rl-badge is-accent">已改动</span>
          </dd>
          <template v-if="selectedPort">
            <dt>公开端口</dt>
            <dd>
              {{ selectedPort.id }} ·
              {{ portKindLabel(selectedPort.kind) }} · {{ portDirectionLabel(selectedPort.direction) }}
              <span class="rl-muted">
                @ {{ formatPosition(selectedPort.local, 4) }}
              </span>
            </dd>
          </template>
        </dl>
        <p v-if="selection.accessNote" class="rl-muted">{{ selection.accessNote }}</p>
        <dl v-if="selection.removedPath && selection.device" class="rl-kv">
          <dt>安装位</dt>
          <dd>{{ formatPartPathLabel(selection.removedPath) }}</dd>
          <dt>状态</dt>
          <dd><span class="rl-badge is-warning">已拆空</span> 可在下方预览恢复原装</dd>
        </dl>
        <p v-if="selectedDefinition" class="rl-muted">
          {{ definitionDescription(selectedDefinition) }}
        </p>
      </template>
      <p v-else class="rl-muted">
        在场景中选中设备或部件后，可更换、拆装或调整位置。
      </p>

      <UiReadonlyHint
        v-if="blockReason"
        :label="readonlyLabel"
        :message="blockReason"
      />
    </div>

    <div class="rl-card">
      <div class="rl-card-title">
        <h4>拆装层级</h4>
        <span v-if="displayDevice" class="rl-badge">
          {{ displayDevice.instance.id }}
        </span>
      </div>
      <UiSelect
        v-if="devices.length > 1"
        :model-value="displayDevice?.instance.id ?? ''"
        label="查看设备"
        size="sm"
        :options="deviceOptions"
        @update:model-value="selectDevice"
      />
      <div v-if="treeParts.length > 0" class="rl-tree" role="tree" aria-label="开放拆装层级">
        <button
          v-for="part in treeParts"
          :key="pathKey(part)"
          type="button"
          class="rl-tree-row"
          :class="{
            'is-selected': isPartSelected(part),
            'is-locked': !part.editable,
          }"
          :style="{ paddingLeft: `${6 + Math.max(0, part.path.length) * 10}px` }"
          :disabled="!part.editable"
          role="treeitem"
          :aria-selected="isPartSelected(part)"
          @click="selectPart(part)"
        >
          <ChevronRight
            v-if="part.path.length > 0"
            :size="12"
            class="rl-tree-chevron"
            aria-hidden="true"
          />
          <MousePointer2
            v-else
            :size="12"
            class="rl-tree-chevron"
            aria-hidden="true"
          />
          <span class="rl-tree-label">{{ formatPartTitle(part) }}</span>
          <span class="rl-tree-path">{{ part.path.join('.') || '设备根' }}</span>
          <Lock v-if="part.access === 'sealed'" :size="11" aria-hidden="true" />
          <span class="rl-badge" :class="accessBadgeClass(part)">
            {{ accessLabel(part) }}
          </span>
        </button>
        <button
          v-for="removed in displayDevice?.removedPaths ?? []"
          :key="`removed:${removed.join('.')}`"
          type="button"
          class="rl-tree-row is-removed"
          :class="{ 'is-selected': displayDevice ? isRemovedSelected(displayDevice.instance.id, removed) : false }"
          :style="{ paddingLeft: `${6 + Math.max(0, removed.length) * 10}px` }"
          role="treeitem"
          :aria-selected="displayDevice ? isRemovedSelected(displayDevice.instance.id, removed) : false"
          @click="displayDevice ? selectRemoved(displayDevice.instance.id, removed) : undefined"
        >
          <ChevronRight :size="12" class="rl-tree-chevron" aria-hidden="true" />
          <span class="rl-tree-label">{{ formatPartPathLabel(removed) }}</span>
          <span class="rl-tree-path">{{ removed.join('.') }}</span>
          <span class="rl-badge is-warning">已拆空</span>
        </button>
      </div>
      <p v-else class="rl-muted">当前场景没有可展示的设备。</p>
      <p v-if="displayDevice && displayDevice.root.parts.length > 0" class="rl-muted">
        仅 assembly 层级可进入下一层；replaceable 与 sealed 内部随整件管理。
      </p>
    </div>

    <div class="rl-scroll">
      <template v-if="selection.removedPath && selection.device">
        <ReplacementSection :store="store" />
      </template>
      <template v-else-if="selection.part && selection.device">
        <ReplacementSection :store="store" />
        <PoseSection :store="store" />
        <ParametersSection :store="store" />
        <ConnectionsSection :store="store" />
        <div v-if="selection.isRoot && displayDevice" class="rl-card">
          <div class="rl-card-title">
            <h4>整机部件概览</h4>
            <span class="rl-badge">{{ displayDevice.root.parts.length }} 个安装位</span>
          </div>
          <ul class="rl-list">
            <li
              v-for="spec in displayDevice.root.parts"
              :key="spec.key"
              class="rl-list-row"
            >
              <span>{{ displayPartKey(spec.key) }} · {{ spec.key }}</span>
              <span class="rl-badge">{{ spec.access }}</span>
            </li>
          </ul>
        </div>
      </template>
      <div v-else-if="devices.length > 0" class="rl-card">
        <h4 class="rl-section-title">快速选择设备</h4>
        <div class="rl-chip-row">
          <UiButton
            v-for="device in devices"
            :key="device.instance.id"
            size="sm"
            variant="secondary"
            @click="selectDevice(device.instance.id)"
          >
            {{ device.instance.id }} · {{ definitionLabel(device.root) }}
          </UiButton>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rl-tree {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.rl-tree-row {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: var(--ui-radius-sm);
  background: transparent;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  text-align: left;
  transition:
    background-color var(--ui-duration-fast) var(--ui-ease-standard),
    border-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.rl-tree-row:hover:not(:disabled) {
  background: var(--ui-color-hover);
}

.rl-tree-row:focus-visible {
  outline: 2px solid var(--ui-color-focus);
  outline-offset: -2px;
}

.rl-tree-row.is-selected {
  border-color: var(--ui-color-accent);
  background: var(--ui-color-accent-soft);
}

.rl-tree-row.is-locked {
  opacity: 0.7;
}

.rl-tree-row.is-removed {
  border-style: dashed;
  border-color: var(--ui-color-border);
  color: var(--ui-color-text-muted);
}

.rl-tree-chevron {
  flex: none;
  color: var(--ui-color-text-muted);
}

.rl-tree-label {
  color: var(--ui-color-text-strong);
  font-weight: 600;
  white-space: nowrap;
}

.rl-tree-path {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--ui-color-text-muted);
  font-family: var(--ui-font-mono);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rl-tree-row .rl-badge {
  margin-left: auto;
}
</style>
