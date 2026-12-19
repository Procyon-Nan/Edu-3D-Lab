<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Check, Crosshair, Eye, X } from 'lucide-vue-next'
import { NumericField, UiButton, UiSelect, UiToolButton } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import type { EditCommand, Id } from '@edu/contracts'
import type { IndustrialController } from '../shared/controller'
import { ROLE_LABELS } from '../shared/devices'
import {
  definitionKey,
  listCatalogForHost,
  listCompatibleChildPorts,
  listMountOptionsForHost,
  planAlignExisting,
  planMountNew,
  planeOffsetRange,
  readExistingPlaneOffset,
  type AssemblyPlanResult,
  type MountPortOption,
} from './assembly'

const props = defineProps<{ controller: IndustrialController }>()
const c = props.controller
const catalog = c.catalog

const design = computed(() => c.design)
const canEdit = computed(() => c.canEditDesign)
const blockReason = computed(() => c.editBlockReason)
const lastError = computed(() => c.lastError)

const MODES = [
  { id: 'add' as const, label: '添加到安装位' },
  { id: 'align' as const, label: '对齐现有设备' },
]
const mode = ref<'add' | 'align'>('add')

const mounts = computed(() => listMountOptionsForHost(design.value, catalog))
const mountOptions = computed<UiSelectOption<string>[]>(() =>
  mounts.value.map((option) => ({
    value: mountKeyOf(option),
    label: `${option.deviceId} · ${option.portId}（${ROLE_LABELS[option.role]}）`,
  })),
)

function mountKeyOf(option: MountPortOption): string {
  return JSON.stringify([option.deviceId, option.portId])
}

function parseMountKey(value: string): { deviceId: Id; portId: string } | null {
  if (value === '') return null
  try {
    const parsed = JSON.parse(value) as unknown
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string'
    ) {
      return { deviceId: parsed[0], portId: parsed[1] }
    }
  } catch {
    return null
  }
  return null
}

const defaultMountKey = computed(() => {
  const suggested =
    mounts.value.find((option) => option.role === 'table' && option.portId.includes('conveyor')) ??
    mounts.value.find((option) => option.role === 'table') ??
    mounts.value[0]
  return suggested === undefined ? '' : mountKeyOf(suggested)
})

const hostKey = ref('')
const activeHostKey = computed(() => (hostKey.value !== '' ? hostKey.value : defaultMountKey.value))
const hostSelection = computed(() => {
  const parsed = parseMountKey(activeHostKey.value)
  if (parsed === null) return null
  return (
    mounts.value.find(
      (option) => option.deviceId === parsed.deviceId && option.portId === parsed.portId,
    ) ?? null
  )
})

watch(
  () => defaultMountKey.value,
  (next) => {
    if (hostKey.value === '') hostKey.value = next
  },
  { immediate: true },
)

// 添加模式
const addDefinitionKey = ref('')
const addChildPortId = ref('')

const addCatalogEntries = computed(() => {
  const host = hostSelection.value
  if (host === null) return []
  const entries = catalog
    .list()
    .map((definition) =>
      listCatalogForHost(host.portId, host.port, definition, design.value.depth),
    )
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  const order: Record<string, number> = {
    conveyor: 0,
    'color-sensor': 1,
    'robot-arm': 2,
    'sorting-bin': 3,
    workpiece: 4,
  }
  return entries.sort((left, right) => {
    if (left.suggested !== right.suggested) return left.suggested ? -1 : 1
    return (order[left.role] ?? 9) - (order[right.role] ?? 9)
  })
})

const addDefinitionOptions = computed<UiSelectOption<string>[]>(() =>
  addCatalogEntries.value.map((entry) => ({
    value: definitionKey(entry.definition),
    label: `${entry.definition.ref.assetId} · ${ROLE_LABELS[entry.role]}${entry.suggested ? '（建议）' : ''}`,
  })),
)

const addDefinition = computed(() => {
  const entries = addCatalogEntries.value
  const selected = entries.find(
    (entry) => definitionKey(entry.definition) === addDefinitionKey.value,
  )
  return selected ?? entries[0] ?? null
})

const addChildPorts = computed(() => {
  const definition = addDefinition.value?.definition
  const host = hostSelection.value
  if (definition === undefined || host === null) return []
  return listCompatibleChildPorts(definition, host.port)
})

watch(
  [addDefinition, hostSelection],
  () => {
    const ports = addChildPorts.value
    if (ports.length === 0) {
      addChildPortId.value = ''
      return
    }
    if (!ports.some((port) => port.portId === addChildPortId.value)) {
      addChildPortId.value = addDefinition.value?.childPort.portId ?? ports[0]?.portId ?? ''
    }
  },
  { immediate: true },
)

// 对齐模式
const alignChildId = ref('')
const offsetXmm = ref(0)
const offsetYmm = ref(0)

const mountableDeviceIds = computed(() => {
  const ids = new Set<string>()
  for (const device of design.value.devices) {
    const definition = catalog.get(device.definition)
    if (definition === undefined) continue
    const mountable = definition.ports.some(
      (port) =>
        port.kind === 'mechanical' &&
        port.mount !== undefined &&
        (port.id === 'base-mount' || port.id === 'mount'),
    )
    if (mountable) ids.add(device.id)
  }
  return ids
})

const alignChildOptions = computed<UiSelectOption<string>[]>(() =>
  design.value.devices
    .filter((device) => mountableDeviceIds.value.has(device.id))
    .map((device) => ({
      value: device.id,
      label: `${device.id} · ${device.definition.assetId}`,
    })),
)

watch(alignChildOptions, (options) => {
  if (
    alignChildId.value !== '' &&
    !options.some((option) => option.value === alignChildId.value)
  ) {
    alignChildId.value = ''
  }
})

const alignChild = computed(
  () => design.value.devices.find((device) => device.id === alignChildId.value) ?? null,
)

watch(
  () => design.value.devices.map((device) => device.id).join('|'),
  () => {
    if (
      alignChildId.value !== '' &&
      !design.value.devices.some((device) => device.id === alignChildId.value)
    ) {
      alignChildId.value = ''
    }
  },
)

const alignOffsetRange = computed(() => {
  const host = hostSelection.value
  if (host === null || alignChildId.value === '') {
    return { maxX: 0, maxY: 0, hostShape: 'none' as const, childShape: 'none' as const }
  }
  return planeOffsetRange(
    design.value,
    catalog,
    alignChildId.value,
    null,
    host.deviceId,
    host.portId,
  )
})

const addOffsetRange = computed(() => {
  const host = hostSelection.value
  const definition = addDefinition.value?.definition
  if (host === null || definition === undefined) {
    return { maxX: 0, maxY: 0, hostShape: 'none' as const, childShape: 'none' as const }
  }
  return planeOffsetRange(
    design.value,
    catalog,
    null,
    definitionKey(definition),
    host.deviceId,
    host.portId,
  )
})

const offsetRange = computed(() =>
  mode.value === 'add' ? addOffsetRange.value : alignOffsetRange.value,
)
const showOffsetFields = computed(
  () => offsetRange.value.hostShape === 'plane' && offsetRange.value.childShape === 'plane',
)

const activeSignature = computed(() => {
  if (mode.value === 'add') {
    return JSON.stringify([
      'add',
      activeHostKey.value,
      addDefinition.value === null ? '' : definitionKey(addDefinition.value.definition),
      addChildPortId.value,
      offsetXmm.value,
      offsetYmm.value,
    ])
  }
  return JSON.stringify([
    'align',
    activeHostKey.value,
    alignChildId.value,
    offsetXmm.value,
    offsetYmm.value,
  ])
})

const candidateResult = computed<AssemblyPlanResult>(() => {
  const host = hostSelection.value
  if (host === null) {
    return { candidate: null, error: '请选择安装位' }
  }
  const offsetM: [number, number] = [offsetXmm.value / 1000, offsetYmm.value / 1000]
  if (mode.value === 'add') {
    const definition = addDefinition.value?.definition
    if (definition === undefined) {
      return { candidate: null, error: '没有与当前安装位兼容的设备定义' }
    }
    if (addChildPortId.value === '') {
      return { candidate: null, error: '未选择子设备安装端口' }
    }
    return planMountNew(design.value, catalog, {
      definitionKey: definitionKey(definition),
      childPortId: addChildPortId.value,
      hostDeviceId: host.deviceId,
      hostPortId: host.portId,
      offsetM,
    })
  }
  if (alignChildId.value === '') {
    return { candidate: null, error: '请选择要移动的设备' }
  }
  return planAlignExisting(design.value, catalog, {
    childDeviceId: alignChildId.value,
    hostDeviceId: host.deviceId,
    hostPortId: host.portId,
    offsetM,
  })
})

const candidate = computed(() => candidateResult.value.candidate)

const previewActive = ref(false)
const previewSignature = ref<string | null>(null)
const previewCommands = ref<readonly EditCommand[] | null>(null)
const errorText = ref<string | null>(null)
const resultText = ref<string | null>(null)

function clearPreview(): void {
  if (previewActive.value) c.previewAssembly(null)
  previewActive.value = false
  previewSignature.value = null
  previewCommands.value = null
}

watch(activeSignature, () => {
  clearPreview()
  resultText.value = null
})

watch(
  () => design.value,
  () => {
    clearPreview()
  },
)

watch(mode, () => {
  clearPreview()
  errorText.value = null
  resultText.value = null
  if (mode.value === 'add') {
    offsetXmm.value = 0
    offsetYmm.value = 0
  }
})

watch(
  [() => activeHostKey.value, alignChildId, mode],
  () => {
    if (mode.value !== 'align') return
    const host = hostSelection.value
    if (host === null || alignChildId.value === '') {
      offsetXmm.value = 0
      offsetYmm.value = 0
      return
    }
    const offset = readExistingPlaneOffset(
      design.value,
      catalog,
      alignChildId.value,
      host.deviceId,
      host.portId,
    )
    offsetXmm.value = Number((offset[0] * 1000).toFixed(2))
    offsetYmm.value = Number((offset[1] * 1000).toFixed(2))
  },
  { immediate: true },
)

function onHostChange(value: string): void {
  hostKey.value = value
  errorText.value = null
  resultText.value = null
}

function onAddDefinitionChange(value: string): void {
  addDefinitionKey.value = value
  const entry = addCatalogEntries.value.find(
    (item) => definitionKey(item.definition) === value,
  )
  addChildPortId.value = entry?.childPort.portId ?? ''
  offsetXmm.value = 0
  offsetYmm.value = 0
  errorText.value = null
  resultText.value = null
}

function onChildPortChange(value: string): void {
  addChildPortId.value = value
  errorText.value = null
}

function onAlignChildChange(value: string): void {
  alignChildId.value = value
  errorText.value = null
  resultText.value = null
}

function preview(): void {
  const result = candidateResult.value
  if (result.candidate === null) {
    errorText.value = result.error ?? '无法生成装配候选'
    return
  }
  errorText.value = null
  resultText.value = null
  c.previewAssembly(result.candidate.preview)
  previewActive.value = true
  previewSignature.value = activeSignature.value
  previewCommands.value = result.candidate.commands
}

function confirm(): void {
  if (
    previewCommands.value === null ||
    previewSignature.value !== activeSignature.value
  ) {
    errorText.value = '装配输入已变化，请重新预览'
    return
  }
  const commands = previewCommands.value
  const ok = c.dispatchCommands(commands)
  if (!ok) {
    errorText.value = c.lastError ?? '装配提交失败'
    return
  }
  clearPreview()
  errorText.value = null
  resultText.value =
    mode.value === 'add'
      ? `已添加并安装到 ${hostSelection.value?.deviceId ?? ''}:${hostSelection.value?.portId ?? ''}`
      : `已对齐 ${alignChildId.value} 并更新安装连接`
}

function cancel(): void {
  clearPreview()
  errorText.value = null
}

function locateCandidate(): void {
  const current = candidate.value
  if (current === null) return
  c.selectTarget({ deviceId: current.childDeviceId, partPath: [] })
}

const description = computed(() => {
  const current = candidate.value
  if (current === null) return null
  if (mode.value === 'add') {
    return `将新建 ${current.childDeviceId}（${current.childDefinition.ref.assetId}），关节 ${current.connection.joint.kind}，安装端口 ${current.childPortId} → ${current.hostDeviceId}:${current.hostPortId}`
  }
  const moved = current.descendantMoves.length
  return `将移动 ${current.childDeviceId}（连同 ${moved} 个下级设备），${current.replacedConnectionId !== null ? `更新连接 ${current.replacedConnectionId}` : `新建连接 ${current.connection.id}`}`
})

onBeforeUnmount(() => {
  clearPreview()
})

const modeButtons = computed(() =>
  MODES.map((item) => ({
    ...item,
    pressed: mode.value === item.id,
  })),
)
</script>

<template>
  <div class="mount-panel">
    <div class="mp-mode">
      <UiButton
        v-for="item in modeButtons"
        :key="item.id"
        variant="ghost"
        size="sm"
        :pressed="item.pressed"
        :disabled="mode !== item.id && previewActive"
        @click="mode = item.id"
      >
        {{ item.label }}
      </UiButton>
    </div>

    <p v-if="!canEdit && blockReason !== null" class="mp-hint">{{ blockReason }}</p>
    <p v-if="mounts.length === 0" class="mp-hint">
      场景中没有可用的机械安装位，请先添加工作台或输送段等设备。
    </p>

    <div v-if="mounts.length > 0" class="mp-form">
      <UiSelect
        :model-value="activeHostKey"
        label="目标安装位"
        size="sm"
        :options="mountOptions"
        :disabled="!canEdit"
        @update:model-value="onHostChange"
      />

      <template v-if="mode === 'add'">
        <UiSelect
          :model-value="addDefinition?.definition ? definitionKey(addDefinition.definition) : ''"
          label="要添加的设备"
          size="sm"
          :options="addDefinitionOptions"
          :disabled="!canEdit || addDefinitionOptions.length === 0"
          @update:model-value="onAddDefinitionChange"
        />
        <UiSelect
          v-if="addChildPorts.length > 1"
          :model-value="addChildPortId"
          label="子设备安装端口"
          size="sm"
          :options="addChildPorts.map((port) => ({ value: port.portId, label: `${port.portId}（${port.shape}）` }))"
          :disabled="!canEdit"
          @update:model-value="onChildPortChange"
        />
        <p v-else-if="addChildPorts.length === 1" class="mp-hint">
          安装端口：{{ addChildPorts[0]?.portId }}（{{ addChildPorts[0]?.shape }} / {{ addChildPorts[0]?.jointKind }}）
        </p>
      </template>

      <template v-else>
        <UiSelect
          :model-value="alignChildId"
          label="要对齐/定位的设备"
          size="sm"
          :options="alignChildOptions"
          :disabled="!canEdit"
          @update:model-value="onAlignChildChange"
        />
        <p v-if="alignChild !== null" class="mp-hint">
          当前位姿 ({{ alignChild.transform.position.map((value) => value.toFixed(3)).join(', ') }}) m
        </p>
      </template>

      <template v-if="showOffsetFields">
        <div class="mp-offset-grid">
          <NumericField
            :model-value="offsetXmm"
            label="面内偏移 X"
            unit="mm"
            :min="-offsetRange.maxX * 1000"
            :max="offsetRange.maxX * 1000"
            :step="1"
            :precision="1"
            size="sm"
            :disabled="!canEdit || offsetRange.maxX <= 0"
            @update:model-value="offsetXmm = $event"
          />
          <NumericField
            :model-value="offsetYmm"
            label="面内偏移 Y"
            unit="mm"
            :min="-offsetRange.maxY * 1000"
            :max="offsetRange.maxY * 1000"
            :step="1"
            :precision="1"
            size="sm"
            :disabled="!canEdit || offsetRange.maxY <= 0"
            @update:model-value="offsetYmm = $event"
          />
        </div>
        <p class="mp-hint">
          允许范围 X ±{{ (offsetRange.maxX * 1000).toFixed(1) }} mm、Y ±{{ (offsetRange.maxY * 1000).toFixed(1) }} mm
        </p>
      </template>

      <p v-if="description !== null" class="mp-desc">{{ description }}</p>
      <p v-if="errorText !== null" class="mp-error" role="alert">{{ errorText }}</p>
      <p v-else-if="candidateResult.error !== null" class="mp-hint">{{ candidateResult.error }}</p>
      <p v-if="resultText !== null" class="mp-ok" role="status">{{ resultText }}</p>
      <p v-if="lastError !== null && errorText === null && resultText === null" class="mp-error" role="alert">
        {{ lastError }}
      </p>

      <div class="mp-actions">
        <UiButton
          variant="secondary"
          size="sm"
          :disabled="!canEdit || candidate === null"
          @click="preview"
        >
          <Eye :size="14" aria-hidden="true" />
          预览候选
        </UiButton>
        <UiButton
          variant="primary"
          size="sm"
          :disabled="!canEdit || !previewActive || previewSignature !== activeSignature"
          @click="confirm"
        >
          <Check :size="14" aria-hidden="true" />
          确认
        </UiButton>
        <UiButton
          variant="ghost"
          size="sm"
          :disabled="!previewActive"
          @click="cancel"
        >
          <X :size="14" aria-hidden="true" />
          取消
        </UiButton>
        <UiToolButton
          label="定位候选设备"
          size="sm"
          :disabled="candidate === null"
          @click="locateCandidate"
        >
          <Crosshair :size="14" aria-hidden="true" />
        </UiToolButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mount-panel {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  padding: var(--ui-space-1) 0 var(--ui-space-2);
}

.mp-mode {
  display: flex;
  gap: 4px;
}

.mp-mode :deep(.ui-button) {
  flex: 1 1 0;
}

.mp-form {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
}

.mp-offset-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--ui-space-2);
}

.mp-hint {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: var(--ui-line-height-normal);
}

.mp-desc {
  margin: 0;
  padding: 6px 8px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  line-height: var(--ui-line-height-normal);
}

.mp-error {
  margin: 0;
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-xs);
  line-height: var(--ui-line-height-normal);
}

.mp-ok {
  margin: 0;
  color: var(--ui-color-success);
  font-size: var(--ui-font-size-xs);
  line-height: var(--ui-line-height-normal);
}

.mp-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
</style>
