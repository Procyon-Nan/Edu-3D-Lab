<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RefreshCw, Unlink, Wrench } from 'lucide-vue-next'
import { UiButton, UiSelect } from '@edu/ui'
import type { Connection, DeviceDefinition, EditCommand } from '@edu/contracts'
import type { RobotLabStore } from '../store'
import {
  classifyDefinition,
  definitionLabel,
} from '../catalog'
import {
  jointKindLabel,
  previewPartChange,
  previewPartPoseChange,
  type PartChangeAction,
  type PartChangePreview,
} from '../assembly'
import {
  formatEndpoint,
  formatPartPath,
} from '../control/mapping'
import { errorMessage } from '../store'

const props = defineProps<{ store: RobotLabStore }>()

const selection = computed(() => props.store.selectionContext())
const part = computed(() => selection.value.part)
const removedPath = computed(() => selection.value.removedPath)
const blockReason = computed(() => props.store.editBlockReason())
const candidateKey = ref('')
const preview = ref<PartChangePreview | null>(null)
const overrideCommands = ref<EditCommand[] | null>(null)
const error = ref<string | null>(null)
const feedback = ref<string | null>(null)

const candidates = computed<DeviceDefinition[]>(() => {
  const current = part.value
  if (current === null) return []
  const category = classifyDefinition(current.definition)
  const currentKey = `${current.definition.ref.assetId}@${current.definition.ref.version}`
  return props.store
    .definitions()
    .filter((definition) => {
      if (classifyDefinition(definition) !== category) return false
      return `${definition.ref.assetId}@${definition.ref.version}` !== currentKey
    })
    .sort((a, b) => definitionLabel(a).localeCompare(definitionLabel(b), 'zh-CN'))
})

const candidateOptions = computed(() =>
  candidates.value.map((definition) => ({
    value: `${definition.ref.assetId}@${definition.ref.version}`,
    label: `${definitionLabel(definition)} · ${definition.ref.assetId}@${definition.ref.version}`,
  })),
)

const canOperate = computed(() => {
  if (removedPath.value !== null) return blockReason.value === null
  const current = part.value
  if (current === null) return false
  if (current.path.length === 0) return false
  if (!current.editable || current.access === 'sealed') return false
  return blockReason.value === null
})

const hasOriginalOverride = computed(() => part.value?.override != null)

function resetPreviewState(): void {
  candidateKey.value = ''
  preview.value = null
  overrideCommands.value = null
  error.value = null
}

watch(
  () => [
    selection.value.device?.instance.id ?? '',
    removedPath.value?.join('.') ?? '',
    part.value?.path.join('.') ?? '',
  ].join('|'),
  () => {
    resetPreviewState()
    feedback.value = null
  },
)

watch(
  () => {
    const current = part.value
    if (current === null) return ''
    return `${current.definition.ref.assetId}@${current.definition.ref.version}`
  },
  () => {
    resetPreviewState()
  },
)

function connectionLabel(connection: Connection): string {
  if (connection.kind === 'wire') {
    return `导线 ${connection.id} · ${formatEndpoint(connection.a)} → ${formatEndpoint(connection.b)}`
  }
  return `关节 ${connection.id} · ${formatJointAnchor(connection.a)} ↔ ${formatJointAnchor(connection.b)} · ${jointKindLabel(connection.joint)}`
}

function formatJointAnchor(anchor: {
  deviceId: string
  partPath: string[]
  portId?: string
  local: unknown
}): string {
  const port = anchor.portId !== undefined ? `.${anchor.portId}` : ''
  return `${anchor.deviceId}${anchor.partPath.length > 0 ? ` › ${formatPartPath(anchor.partPath)}` : ''}${port}`
}

function openPreview(action: PartChangeAction): void {
  const currentDevice = selection.value.device
  const currentPart = part.value
  const currentPath = removedPath.value ?? currentPart?.path ?? null
  if (currentDevice === null || currentPath === null || currentPath.length === 0) return
  error.value = null
  feedback.value = null
  overrideCommands.value = null
  try {
    preview.value = previewPartChange(
      props.store.design(),
      props.store.definitions(),
      currentDevice.instance.id,
      currentPath,
      action,
    )
    if (
      action.kind === 'restore' &&
      currentPart !== null &&
      currentPart.originalDefinition !== null &&
      currentPart.originalLocal !== null
    ) {
      const posePreview = previewPartPoseChange(
        props.store.design(),
        props.store.definitions(),
        currentPart.deviceId,
        currentPart.path,
        currentPart.originalLocal,
        { definition: currentPart.originalDefinition, parameters: {} },
      )
      overrideCommands.value = posePreview.commands
    }
  } catch (caught) {
    preview.value = null
    overrideCommands.value = null
    error.value = errorMessage(caught)
  }
}

function previewReplace(): void {
  const chosen = candidates.value.find(
    (definition) =>
      `${definition.ref.assetId}@${definition.ref.version}` === candidateKey.value,
  )
  if (chosen === undefined) {
    error.value = '请先选择替换型号'
    return
  }
  openPreview({
    kind: 'replace',
    definition: {
      assetId: chosen.ref.assetId,
      version: chosen.ref.version,
    },
  })
}

function previewRemove(): void {
  openPreview({ kind: 'remove' })
}

function previewRestore(): void {
  openPreview({ kind: 'restore' })
}

function cancelPreview(): void {
  preview.value = null
  overrideCommands.value = null
  error.value = null
}

function previewCommandCount(current: PartChangePreview): number {
  return overrideCommands.value?.length ?? current.commands.length
}

function confirmPreview(): void {
  const currentPreview = preview.value
  if (currentPreview === null) return
  const commands = overrideCommands.value ?? currentPreview.commands
  const outcome = props.store.runCommands(commands)
  if (!outcome.ok) {
    error.value = outcome.error ?? '提交失败'
    return
  }
  const actionText = { replace: '换件', remove: '拆除', restore: '恢复原装' }[currentPreview.action]
  feedback.value = `${actionText}已提交，${outcome.message ?? ''}`
  if (currentPreview.action === 'remove') {
    props.store.select({
      deviceId: currentPreview.deviceId,
      partPath: [...currentPreview.partPath],
    })
  }
  preview.value = null
  overrideCommands.value = null
  error.value = null
}

function previewTitle(current: PartChangePreview): string {
  if (current.action === 'replace') return '换件预览'
  if (current.action === 'remove') return '拆除预览'
  return '恢复原装预览'
}

function previewTarget(current: PartChangePreview): string {
  if (current.action === 'remove') return '拆空该部件位置'
  return current.effectiveDefinition === null
    ? '拆空'
    : `${current.effectiveDefinition.assetId}@${current.effectiveDefinition.version}`
}
</script>

<template>
  <div class="rl-card rl-replace">
    <div class="rl-card-title">
      <h4><Wrench :size="14" aria-hidden="true" /> 预装件换件</h4>
      <span
        v-if="removedPath || (part && part.path.length > 0)"
        class="rl-badge"
        :class="removedPath ? 'is-warning' : hasOriginalOverride ? 'is-accent' : ''"
      >
        {{ removedPath ? '已拆空' : hasOriginalOverride ? '改动件' : '原装件' }}
      </span>
    </div>

    <template v-if="removedPath || (part && part.path.length > 0)">
      <dl v-if="removedPath" class="rl-kv">
        <dt>安装位路径</dt>
        <dd>{{ formatPartPath(removedPath) }}</dd>
        <dt>状态</dt>
        <dd>该位置已拆空，可恢复原装部件与预装连接。</dd>
      </dl>
      <dl v-else-if="part" class="rl-kv">
        <dt>部件路径</dt>
        <dd>{{ formatPartPath(part.path) }}</dd>
        <dt>当前型号</dt>
        <dd>
          {{ definitionLabel(part.definition) }}
          <span class="rl-muted">({{ part.definition.ref.assetId }}@{{ part.definition.ref.version }})</span>
        </dd>
        <dt v-if="part.originalDefinition">原装型号</dt>
        <dd v-if="part.originalDefinition">
          {{ part.originalDefinition.assetId }}@{{ part.originalDefinition.version }}
        </dd>
      </dl>

      <template v-if="removedPath">
        <div class="rl-action-row">
          <UiButton
            size="sm"
            variant="secondary"
            :disabled="!canOperate"
            @click="previewRestore"
          >
            <RefreshCw :size="13" aria-hidden="true" />
            预览恢复原装
          </UiButton>
        </div>
        <p v-if="blockReason" class="rl-muted">{{ blockReason }}</p>
      </template>
      <p v-else-if="part && part.access === 'sealed'" class="rl-muted">
        该位置为封装部件，独立拆换与内部改造受限，只展示发布结构。
      </p>
      <p v-else-if="part && !part.editable" class="rl-muted">
        该部件位于封装层级内，请选择外层可操作部件。
      </p>
      <template v-else-if="part">
        <div class="rl-field-grid">
          <div class="rl-field-span">
            <UiSelect
              v-model="candidateKey"
              label="替换型号"
              size="sm"
              :options="candidateOptions"
              :disabled="!canOperate || candidates.length === 0"
              :placeholder="candidates.length > 0 ? '选择替换型号…' : '资产库无其他同类型号'"
            />
          </div>
        </div>
        <div class="rl-action-row">
          <UiButton
            size="sm"
            variant="secondary"
            :disabled="!canOperate || candidateKey === ''"
            @click="previewReplace"
          >
            预览换件
          </UiButton>
          <UiButton
            v-if="hasOriginalOverride"
            size="sm"
            variant="secondary"
            :disabled="!canOperate"
            @click="previewRestore"
          >
            <RefreshCw :size="13" aria-hidden="true" />
            恢复原装
          </UiButton>
          <UiButton
            size="sm"
            variant="ghost"
            :disabled="!canOperate"
            @click="previewRemove"
          >
            <Unlink :size="13" aria-hidden="true" />
            预览拆下
          </UiButton>
        </div>
        <p v-if="part.definition.parts.length > 0 && part.access !== 'assembly'" class="rl-muted">
          内部封装 {{ part.definition.parts.length }} 个部件，随整件管理。
        </p>
      </template>

      <p v-if="blockReason" class="rl-muted">{{ blockReason }}</p>

      <div v-if="preview" class="rl-preview-box">
        <div class="rl-card-title">
          <h4>{{ previewTitle(preview) }}</h4>
          <span class="rl-badge is-accent">{{ previewTarget(preview) }}</span>
        </div>
        <dl class="rl-kv">
          <dt>保留连接</dt>
          <dd>{{ preview.retained.length }} 条</dd>
          <dt>断开连接</dt>
          <dd>{{ preview.broken.length }} 条</dd>
          <dt v-if="preview.added.length > 0">带入连接</dt>
          <dd v-if="preview.added.length > 0">{{ preview.added.length }} 条</dd>
          <dt v-if="preview.clearedOverrides.length > 0">清除下级改动</dt>
          <dd v-if="preview.clearedOverrides.length > 0">
            {{ preview.clearedOverrides.length }} 项
          </dd>
        </dl>

        <div v-if="preview.retained.length > 0" class="rl-connection-group">
          <span class="rl-section-title">
            <i class="rl-dot is-ok" aria-hidden="true" /> 保留连接
          </span>
          <ul class="rl-list">
            <li v-for="connection in preview.retained" :key="connection.id" class="rl-list-row">
              <span>{{ connectionLabel(connection) }}</span>
            </li>
          </ul>
        </div>

        <div v-if="preview.broken.length > 0" class="rl-connection-group">
          <span class="rl-section-title">
            <i class="rl-dot is-error" aria-hidden="true" /> 确认后断开
          </span>
          <ul class="rl-list">
            <li v-for="connection in preview.broken" :key="connection.id" class="rl-list-row is-broken">
              <span>{{ connectionLabel(connection) }}</span>
            </li>
          </ul>
        </div>

        <div v-if="preview.added.length > 0" class="rl-connection-group">
          <span class="rl-section-title">
            <i class="rl-dot" aria-hidden="true" /> 随新模块带入
          </span>
          <ul class="rl-list">
            <li v-for="connection in preview.added" :key="connection.id" class="rl-list-row">
              <span>{{ connectionLabel(connection) }}</span>
            </li>
          </ul>
        </div>

        <div class="rl-action-row rl-action-row--end">
          <UiButton size="sm" variant="ghost" @click="cancelPreview">取消</UiButton>
          <UiButton
            size="sm"
            variant="primary"
            :disabled="!canOperate || previewCommandCount(preview) === 0"
            @click="confirmPreview"
          >
            确认提交
          </UiButton>
        </div>
      </div>

      <p v-if="error" class="rl-feedback is-error" role="alert">{{ error }}</p>
      <p v-if="feedback" class="rl-feedback is-success" role="status">{{ feedback }}</p>
    </template>
    <p v-else class="rl-muted">选择预装部件后可预览换件、拆下或恢复原装。</p>
  </div>
</template>

<style scoped>
.rl-preview-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
}

.rl-connection-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.rl-list-row.is-broken {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}
</style>
