<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { GitBranch } from 'lucide-vue-next'
import { UiButton, UiCheckbox, NumericField } from '@edu/ui'
import type { Connection, Id, JointAnchor, JointSpec } from '@edu/contracts'
import type { RobotLabStore } from '../store'
import {
  isPrefixPath,
  jointKindLabel,
  previewConnectionChange,
} from '../assembly'
import {
  formatEndpoint,
  formatPartPath,
} from '../control/mapping'
import {
  formatJoint,
  formatPosition,
} from '../format'
import { errorMessage } from '../store'

const props = defineProps<{ store: RobotLabStore }>()

interface JointDraft {
  enabled: boolean
  min: number
  max: number
}

const selection = computed(() => props.store.selectionContext())
const part = computed(() => selection.value.part)
const blockReason = computed(() => props.store.editBlockReason())
const feedback = ref<{ ok: boolean; text: string } | null>(null)
const error = ref<string | null>(null)
const jointDrafts = reactive<Record<Id, JointDraft>>({})

function endpointTouches(
  endpoint: { deviceId: Id; partPath: string[] },
  deviceId: Id,
  path: readonly string[],
): boolean {
  return endpoint.deviceId === deviceId && isPrefixPath(path, endpoint.partPath)
}

const touchingConnections = computed<Connection[]>(() => {
  const current = part.value
  if (current === undefined || current === null) return []
  return props.store.design().connections.filter(
    (connection) =>
      endpointTouches(connection.a, current.deviceId, current.path) ||
      endpointTouches(connection.b, current.deviceId, current.path),
  )
})

function formatAnchor(anchor: JointAnchor): string {
  const port = anchor.portId ?? '自由锚点'
  return `${formatEndpoint({ deviceId: anchor.deviceId, partPath: anchor.partPath, portId: port })} @ ${formatPosition(anchor.local, 3)}`
}

function connectionText(connection: Connection): string {
  if (connection.kind === 'wire') {
    return `导线 · ${formatEndpoint(connection.a)} → ${formatEndpoint(connection.b)}`
  }
  return `关节 · ${formatAnchor(connection.a)} ↔ ${formatAnchor(connection.b)} · ${formatJoint(connection.joint)}`
}

const syncSignature = computed(() => {
  const current = part.value
  if (current === undefined || current === null) return ''
  return JSON.stringify([
    current.deviceId,
    current.path,
    props.store.design().connections.map((connection) =>
      connection.kind === 'joint'
        ? [connection.id, connection.joint]
        : [connection.id, connection.a, connection.b],
    ),
  ])
})

watch(
  syncSignature,
  () => {
    const design = props.store.design()
    for (const connection of design.connections) {
      if (connection.kind !== 'joint') continue
      if (connection.joint.kind === 'fixed') {
        delete jointDrafts[connection.id]
        continue
      }
      const limits = connection.joint.limits
      const unitValue = connection.joint.kind === 'revolute' ? 0.5 : 0.05
      jointDrafts[connection.id] = {
        enabled: limits !== undefined,
        min: limits?.min ?? -unitValue,
        max: limits?.max ?? unitValue,
      }
    }
  },
  { immediate: true },
)

watch(
  () => [part.value?.deviceId ?? '', part.value?.path.join('.') ?? ''].join('|'),
  () => {
    error.value = null
    feedback.value = null
  },
)

function draftFor(id: Id): JointDraft | undefined {
  return jointDrafts[id]
}

function setDraftEnabled(id: Id, enabled: boolean): void {
  const draft = jointDrafts[id]
  if (draft !== undefined) draft.enabled = enabled
}

function setDraftMin(id: Id, value: number): void {
  const draft = jointDrafts[id]
  if (draft !== undefined) draft.min = value
}

function setDraftMax(id: Id, value: number): void {
  const draft = jointDrafts[id]
  if (draft !== undefined) draft.max = value
}

function applyJoint(connection: Extract<Connection, { kind: 'joint' }>): void {
  const draft = jointDrafts[connection.id]
  if (draft === undefined) return
  error.value = null
  feedback.value = null
  try {
    const existing = props.store
      .design()
      .connections.find((item) => item.id === connection.id)
    if (existing === undefined || existing.kind !== 'joint') {
      error.value = `连接 ${connection.id} 已不存在`
      return
    }
    const updated = structuredClone(existing)
    if (updated.joint.kind === 'fixed') return
    const kind = updated.joint.kind
    const nextJoint: JointSpec = draft.enabled
      ? { kind, limits: { min: draft.min, max: draft.max } }
      : { kind }
    updated.joint = nextJoint
    const preview = previewConnectionChange(
      props.store.design(),
      props.store.definitions(),
      updated,
    )
    const outcome = props.store.runCommands(preview.commands)
    if (!outcome.ok) {
      error.value = outcome.error ?? '关节约束提交失败'
      return
    }
    feedback.value = { ok: true, text: `关节约束已更新；${outcome.message ?? ''}` }
  } catch (caught) {
    error.value = errorMessage(caught)
  }
}

function limitUnit(joint: Extract<Connection, { kind: 'joint' }>['joint']): string {
  return joint.kind === 'revolute' ? 'rad' : 'm'
}

function targetLabel(): string {
  const current = part.value
  if (current === undefined || current === null) return ''
  return current.path.length === 0
    ? `${current.deviceId} 整机`
    : `${current.deviceId} › ${formatPartPath(current.path)}`
}
</script>

<template>
  <div class="rl-card">
    <div class="rl-card-title">
      <h4><GitBranch :size="14" aria-hidden="true" /> 连接与关节</h4>
      <span class="rl-badge">{{ touchingConnections.length }} 条</span>
    </div>

    <template v-if="part">
      <p class="rl-muted">当前对象：{{ targetLabel() }}</p>
      <p v-if="blockReason" class="rl-muted">{{ blockReason }}</p>
      <p v-if="touchingConnections.length === 0" class="rl-muted">
        该部件暂无导线或关节连接。
      </p>
      <ul v-else class="rl-list">
        <li
          v-for="connection in touchingConnections"
          :key="connection.id"
          class="rl-conn-item"
        >
          <span class="rl-conn-text">{{ connectionText(connection) }}</span>
          <div
            v-if="connection.kind === 'joint' && connection.joint.kind !== 'fixed' && draftFor(connection.id)"
            class="rl-joint-editor"
          >
            <UiCheckbox
              :model-value="draftFor(connection.id)?.enabled ?? false"
              label="启用限位"
              :disabled="blockReason !== null"
              @update:model-value="setDraftEnabled(connection.id, $event)"
            />
            <div class="rl-field-grid">
              <NumericField
                :model-value="draftFor(connection.id)?.min ?? 0"
                :label="`下限 (${limitUnit(connection.joint)})`"
                size="sm"
                :step="connection.joint.kind === 'revolute' ? 0.1 : 0.01"
                :precision="3"
                :disabled="blockReason !== null || !(draftFor(connection.id)?.enabled ?? false)"
                @update:model-value="setDraftMin(connection.id, $event)"
              />
              <NumericField
                :model-value="draftFor(connection.id)?.max ?? 0"
                :label="`上限 (${limitUnit(connection.joint)})`"
                size="sm"
                :step="connection.joint.kind === 'revolute' ? 0.1 : 0.01"
                :precision="3"
                :disabled="blockReason !== null || !(draftFor(connection.id)?.enabled ?? false)"
                @update:model-value="setDraftMax(connection.id, $event)"
              />
            </div>
            <div class="rl-action-row">
              <UiButton
                size="sm"
                variant="secondary"
                :disabled="blockReason !== null"
                @click="applyJoint(connection)"
              >
                应用关节约束
              </UiButton>
              <span class="rl-muted">
                {{ jointKindLabel(connection.joint) }} · 轴为锚点局部 +Z
              </span>
            </div>
          </div>
        </li>
      </ul>

      <p v-if="error" class="rl-feedback is-error" role="alert">{{ error }}</p>
      <p v-if="feedback" class="rl-feedback is-success" role="status">{{ feedback.text }}</p>
    </template>
    <p v-else class="rl-muted">选择部件后查看关联导线与关节约束。</p>
  </div>
</template>

<style scoped>
.rl-conn-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 5px 6px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
}

.rl-conn-text {
  font-size: var(--ui-font-size-xs);
  overflow-wrap: anywhere;
}

.rl-joint-editor {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 4px;
  border-top: 1px dashed var(--ui-color-border-subtle);
}
</style>
