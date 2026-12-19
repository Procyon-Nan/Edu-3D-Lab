<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Check, Crosshair, Eye, Wrench, X } from 'lucide-vue-next'
import { NumericField, UiButton, UiCollapsible, UiSelect, UiToolButton } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import type { EditCommand, Id, JointSpec } from '@edu/contracts'
import type { AssemblyPreview } from '@edu/workbench'
import type { IndustrialController } from '../shared/controller'
import { behaviorFamily, rootMechanicalPorts } from '../shared/devices'
import {
  definitionKey,
  jointLimitsFromUiUnits,
  jointLimitsInUiUnits,
  listJointConnections,
  planJointEdit,
  planManualJoint,
  type JointConnectionEntry,
} from './assembly'
import type { AxisName } from '../shared/geometry'

const props = defineProps<{ controller: IndustrialController }>()
const c = props.controller
const catalog = c.catalog

const design = computed(() => c.design)
const canEdit = computed(() => c.canEditDesign)
const blockReason = computed(() => c.editBlockReason)
const lastError = computed(() => c.lastError)

const KIND_OPTIONS: UiSelectOption<JointSpec['kind']>[] = [
  { value: 'fixed', label: '固定 fixed' },
  { value: 'revolute', label: '旋转 revolute' },
  { value: 'prismatic', label: '滑动 prismatic' },
]
const AXIS_OPTIONS: UiSelectOption<AxisName>[] = [
  { value: 'z', label: '保持 / Z 轴' },
  { value: 'x', label: '旋转至 X 轴' },
  { value: 'y', label: '旋转至 Y 轴' },
]

const connections = computed(() => listJointConnections(design.value))
const connectionOptions = computed<UiSelectOption<string>[]>(() =>
  connections.value.map((entry) => ({ value: entry.connection.id, label: entry.label })),
)

const selectedConnectionId = ref('')
const selectedEntry = computed<JointConnectionEntry | null>(() => {
  const list = connections.value
  if (selectedConnectionId.value !== '') {
    const found = list.find((entry) => entry.connection.id === selectedConnectionId.value)
    if (found !== undefined) return found
  }
  return list[0] ?? null
})

watch(
  connectionOptions,
  () => {
    if (
      selectedConnectionId.value !== '' &&
      !connections.value.some((entry) => entry.connection.id === selectedConnectionId.value)
    ) {
      selectedConnectionId.value = ''
    }
  },
)

// 预览会话（编辑关节 / 手动关节共用）
const previewOwner = ref<'edit' | 'manual' | null>(null)
const previewSignature = ref('')
const previewCommands = ref<readonly EditCommand[] | null>(null)
const editError = ref<string | null>(null)
const editResult = ref<string | null>(null)
const manualError = ref<string | null>(null)
const manualResult = ref<string | null>(null)

function clearPreview(): void {
  if (previewOwner.value !== null) c.previewAssembly(null)
  previewOwner.value = null
  previewSignature.value = ''
  previewCommands.value = null
}

function startPreview(
  owner: 'edit' | 'manual',
  signature: string,
  commands: readonly EditCommand[],
  preview: AssemblyPreview,
): void {
  if (previewOwner.value !== null) c.previewAssembly(null)
  c.previewAssembly(preview)
  previewOwner.value = owner
  previewSignature.value = signature
  previewCommands.value = commands
}

// 编辑已有连接
const editKind = ref<JointSpec['kind']>('fixed')
const editAxis = ref<AxisName>('z')
const editLimitA = ref(0)
const editLimitB = ref(0)

function loadEditFromEntry(entry: JointConnectionEntry | null): void {
  if (entry === null) {
    editKind.value = 'fixed'
    editAxis.value = 'z'
    editLimitA.value = 0
    editLimitB.value = 0
    return
  }
  const ui = jointLimitsInUiUnits(entry.connection.joint)
  editKind.value = ui.kind
  editAxis.value = 'z'
  editLimitA.value = ui.a ?? 0
  editLimitB.value = ui.b ?? 0
}

watch(
  [selectedEntry, () => design.value],
  () => {
    loadEditFromEntry(selectedEntry.value)
  },
  { immediate: true },
)

const jointUnits = { fixed: '', revolute: '°', prismatic: 'mm' }
const editUnit = computed(() => jointUnits[editKind.value])
const editKindLabels = computed(() =>
  KIND_OPTIONS.map((option) => ({ ...option })),
)
const editSignature = computed(() =>
  JSON.stringify([
    'edit',
    selectedEntry.value?.connection.id ?? '',
    editKind.value,
    editAxis.value,
    editLimitA.value,
    editLimitB.value,
  ]),
)

const editCandidate = computed(() => {
  const entry = selectedEntry.value
  if (entry === null) return { candidate: null, error: '场景中没有关节连接' }
  const limits = jointLimitsFromUiUnits(editKind.value, editLimitA.value, editLimitB.value)
  const result = planJointEdit(design.value, {
    connectionId: entry.connection.id,
    kind: editKind.value,
    axis: editAxis.value,
    limitA: limits.limitA,
    limitB: limits.limitB,
  })
  return result
})

watch(editSignature, () => {
  if (previewOwner.value === 'edit') clearPreview()
})

// 手动关节
const manualHostId = ref('')
const manualHostPortId = ref('')
const manualChildMode = ref('__new__')
const manualChildDeviceId = ref('')
const manualNewDefinitionKey = ref('')
const manualChildPortId = ref('')
const manualKind = ref<JointSpec['kind']>('fixed')
const manualAxis = ref<AxisName>('z')
const manualLimitA = ref(0)
const manualLimitB = ref(0)

const hostCandidates = computed(() =>
  design.value.devices
    .map((device) => {
      const definition = catalog.get(device.definition)
      if (definition === undefined) return null
      const ports = rootMechanicalPorts(definition)
      if (ports.length === 0) return null
      return { device, definition, ports }
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null),
)

watch(
  hostCandidates,
  (list) => {
    if (list.length === 0) {
      manualHostId.value = ''
      return
    }
    if (!list.some((entry) => entry.device.id === manualHostId.value)) {
      manualHostId.value = list[0]?.device.id ?? ''
    }
  },
  { immediate: true },
)

const manualHost = computed(
  () => hostCandidates.value.find((entry) => entry.device.id === manualHostId.value) ?? null,
)

const manualHostPortOptions = computed<UiSelectOption<string>[]>(() =>
  (manualHost.value?.ports ?? []).map((port) => ({ value: port.id, label: `${port.id}（机械端口）` })),
)

watch(
  () => manualHost.value?.device.id ?? '',
  () => {
    const ports = manualHost.value?.ports ?? []
    if (!ports.some((port) => port.id === manualHostPortId.value)) {
      manualHostPortId.value = ports[0]?.id ?? ''
    }
    manualError.value = null
    manualResult.value = null
  },
  { immediate: true },
)

const manualChildOptions = computed<UiSelectOption<string>[]>(() => [
  ...design.value.devices
    .filter((device) => device.id !== manualHostId.value)
    .map((device) => ({
      value: device.id,
      label: `已有设备 · ${device.id}（${device.definition.assetId}）`,
    })),
  { value: '__new__', label: '新设备定义' },
])

watch(
  manualChildOptions,
  (options) => {
    if (!options.some((option) => option.value === manualChildMode.value)) {
      manualChildMode.value = '__new__'
    }
    if (
      manualChildMode.value !== '__new__' &&
      !design.value.devices.some((device) => device.id === manualChildDeviceId.value)
    ) {
      manualChildDeviceId.value = options[0]?.value ?? ''
    }
  },
  { immediate: true },
)

watch(manualChildMode, (value) => {
  if (value !== '__new__') manualChildDeviceId.value = value
  manualChildPortId.value = ''
  manualError.value = null
  manualResult.value = null
})

const manualDefinitionEntries = computed(() => {
  const entries = catalog
    .list()
    .map((definition) => {
      const ports = rootMechanicalPorts(definition)
      if (ports.length === 0) return null
      const family = behaviorFamily(definition, design.value.depth)
      return {
        definition,
        key: definitionKey(definition),
        label: `${definition.ref.assetId} · ${family ?? '无行为模型'}`,
      }
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  return entries.sort((a, b) => a.label.localeCompare(b.label))
})

const manualDefinitionOptions = computed<UiSelectOption<string>[]>(() =>
  manualDefinitionEntries.value.map((entry) => ({ value: entry.key, label: entry.label })),
)

watch(
  manualDefinitionOptions,
  (options) => {
    if (!options.some((option) => option.value === manualNewDefinitionKey.value)) {
      manualNewDefinitionKey.value = options[0]?.value ?? ''
    }
  },
  { immediate: true },
)

const manualChildDefinition = computed(() => {
  if (manualChildMode.value === '__new__') {
    const entry = manualDefinitionEntries.value.find(
      (item) => item.key === manualNewDefinitionKey.value,
    )
    return entry?.definition ?? null
  }
  const device = design.value.devices.find((item) => item.id === manualChildDeviceId.value)
  return device === undefined ? null : catalog.get(device.definition) ?? null
})

const manualChildPortOptions = computed<UiSelectOption<string>[]>(() => {
  const definition = manualChildDefinition.value
  if (definition === null) return []
  return rootMechanicalPorts(definition).map((port) => ({
    value: port.id,
    label: `${port.id}（机械端口）`,
  }))
})

watch(
  manualChildPortOptions,
  (options) => {
    if (!options.some((option) => option.value === manualChildPortId.value)) {
      manualChildPortId.value = options[0]?.value ?? ''
    }
  },
  { immediate: true },
)

watch(manualDefinitionOptions, () => {
  manualError.value = null
  manualResult.value = null
})

const manualUnit = computed(() => jointUnits[manualKind.value])

const manualSignature = computed(() =>
  JSON.stringify([
    'manual',
    manualHostId.value,
    manualHostPortId.value,
    manualChildMode.value,
    manualChildDeviceId.value,
    manualNewDefinitionKey.value,
    manualChildPortId.value,
    manualKind.value,
    manualAxis.value,
    manualLimitA.value,
    manualLimitB.value,
  ]),
)

const manualCandidate = computed(() => {
  if (manualHostId.value === '' || manualHostPortId.value === '') {
    return { candidate: null, error: '请选择宿主设备与机械端口' }
  }
  if (manualChildPortId.value === '') {
    return { candidate: null, error: '请选择子设备机械端口' }
  }
  const limits = jointLimitsFromUiUnits(manualKind.value, manualLimitA.value, manualLimitB.value)
  return planManualJoint(design.value, catalog, {
    hostDeviceId: manualHostId.value,
    hostPortId: manualHostPortId.value,
    childDeviceId: manualChildMode.value === '__new__' ? null : manualChildDeviceId.value,
    newDefinitionKey: manualChildMode.value === '__new__' ? manualNewDefinitionKey.value : null,
    childPortId: manualChildPortId.value,
    kind: manualKind.value,
    axis: manualAxis.value,
    limitA: limits.limitA,
    limitB: limits.limitB,
  })
})

watch(manualSignature, () => {
  if (previewOwner.value === 'manual') clearPreview()
})

watch(
  () => design.value,
  () => {
    clearPreview()
  },
)

function previewEdit(): void {
  const result = editCandidate.value
  if (result.candidate === null) {
    editError.value = result.error ?? '无法生成关节候选'
    return
  }
  editError.value = null
  editResult.value = null
  startPreview('edit', editSignature.value, result.candidate.commands, result.candidate.preview)
}

function confirmEdit(): void {
  if (
    previewOwner.value !== 'edit' ||
    previewSignature.value !== editSignature.value ||
    previewCommands.value === null
  ) {
    editError.value = '关节参数已变化，请重新预览'
    return
  }
  const ok = c.dispatchCommands(previewCommands.value)
  if (!ok) {
    editError.value = c.lastError ?? '关节更新失败'
    return
  }
  clearPreview()
  editError.value = null
  editResult.value = `已更新关节 ${selectedEntry.value?.connection.id ?? ''}`
}

function previewManual(): void {
  const result = manualCandidate.value
  if (result.candidate === null) {
    manualError.value = result.error ?? '无法生成关节候选'
    return
  }
  manualError.value = null
  manualResult.value = null
  startPreview('manual', manualSignature.value, result.candidate.commands, result.candidate.preview)
}

function confirmManual(): void {
  if (
    previewOwner.value !== 'manual' ||
    previewSignature.value !== manualSignature.value ||
    previewCommands.value === null
  ) {
    manualError.value = '关节参数已变化，请重新预览'
    return
  }
  const ok = c.dispatchCommands(previewCommands.value)
  if (!ok) {
    manualError.value = c.lastError ?? '手动关节创建失败'
    return
  }
  clearPreview()
  manualError.value = null
  manualResult.value = `已创建手动关节并应用装配`
}

function cancelPreview(): void {
  clearPreview()
  editError.value = null
  manualError.value = null
}

function locateJointChild(deviceId: Id | null): void {
  if (deviceId === null) return
  c.selectTarget({ deviceId, partPath: [] })
}

const EDIT_OPEN = ref(true)
const MANUAL_OPEN = ref(false)

onBeforeUnmount(() => {
  clearPreview()
})

const editSummary = computed(() => {
  const current = editCandidate.value.candidate
  if (current === null) return null
  const kind = current.connection.joint.kind
  const label = { fixed: '固定', revolute: '旋转', prismatic: '滑动' }[kind]
  const description = `连接 ${current.connection.id} 将变为${label}关节`
  if (kind === 'fixed') return description
  return `${description}（${editLimitA.value}${editUnit.value}～${editLimitB.value}${editUnit.value}）`
})

const manualSummary = computed(() => {
  const current = manualCandidate.value.candidate
  if (current === null) return null
  return `将为 ${current.childDeviceId} 创建 ${current.connection.joint.kind} 关节 ${current.connection.id}，轴 ${manualAxis.value.toUpperCase()}`
})

const editDisabled = computed(() => !canEdit.value || selectedEntry.value === null)
const manualDisabled = computed(() => !canEdit.value)
</script>

<template>
  <div class="joint-panel">
    <p v-if="!canEdit && blockReason !== null" class="jp-hint">{{ blockReason }}</p>

    <UiCollapsible v-model="EDIT_OPEN" dense>
      <template #title>编辑已有机械关节</template>
      <div class="jp-section">
        <p v-if="connections.length === 0" class="jp-hint">场景中尚无机械连接。</p>
        <template v-else>
          <UiSelect
            :model-value="selectedEntry?.connection.id ?? ''"
            label="关节连接"
            size="sm"
            :options="connectionOptions"
            :disabled="!canEdit"
            @update:model-value="selectedConnectionId = $event"
          />
          <div class="jp-grid">
            <UiSelect
              :model-value="editKind"
              label="约束类型"
              size="sm"
              :options="editKindLabels"
              :disabled="editDisabled"
              @update:model-value="editKind = $event"
            />
            <UiSelect
              :model-value="editAxis"
              label="关节轴调整"
              size="sm"
              :options="AXIS_OPTIONS"
              :disabled="editDisabled"
              @update:model-value="editAxis = $event"
            />
            <NumericField
              :model-value="editLimitA"
              label="下限"
              :unit="editUnit"
              :step="5"
              :precision="1"
              size="sm"
              :disabled="editDisabled || editKind === 'fixed'"
              @update:model-value="editLimitA = $event"
            />
            <NumericField
              :model-value="editLimitB"
              label="上限"
              :unit="editUnit"
              :step="5"
              :precision="1"
              size="sm"
              :disabled="editDisabled || editKind === 'fixed'"
              @update:model-value="editLimitB = $event"
            />
          </div>
          <p class="jp-hint">
            关节局部 +Z 为旋转轴或滑动方向；“保持 / Z 轴”保持当前关节坐标系，“旋转至 X/Y”将关节坐标系相对当前锚点转动 90°。
          </p>
          <p v-if="editSummary !== null" class="jp-desc">{{ editSummary }}</p>
          <p v-if="editError !== null" class="jp-error" role="alert">{{ editError }}</p>
          <p v-else-if="editCandidate.error !== null" class="jp-hint">{{ editCandidate.error }}</p>
          <p v-if="editResult !== null" class="jp-ok" role="status">{{ editResult }}</p>
          <div class="jp-actions">
            <UiButton
              variant="secondary"
              size="sm"
              :disabled="!canEdit || editCandidate.candidate === null"
              @click="previewEdit"
            >
              <Eye :size="14" aria-hidden="true" />
              预览
            </UiButton>
            <UiButton
              variant="primary"
              size="sm"
              :disabled="!canEdit || previewOwner !== 'edit' || previewSignature !== editSignature"
              @click="confirmEdit"
            >
              <Check :size="14" aria-hidden="true" />
              确认
            </UiButton>
            <UiButton
              variant="ghost"
              size="sm"
              :disabled="previewOwner !== 'edit'"
              @click="cancelPreview"
            >
              <X :size="14" aria-hidden="true" />
              取消
            </UiButton>
            <UiToolButton
              label="定位关节子设备"
              size="sm"
              :disabled="selectedEntry === null"
              @click="locateJointChild(selectedEntry?.deviceB ?? null)"
            >
              <Crosshair :size="14" aria-hidden="true" />
            </UiToolButton>
            <UiButton
              variant="ghost"
              size="sm"
              :disabled="manualDisabled"
              @click="MANUAL_OPEN = true"
            >
              <Wrench :size="14" aria-hidden="true" />
              手动关节
            </UiButton>
          </div>
        </template>
      </div>
    </UiCollapsible>

    <UiCollapsible v-model="MANUAL_OPEN" dense>
      <template #title>手动建立关节与限位</template>
      <div class="jp-section">
        <UiSelect
          :model-value="manualHostId"
          label="宿主设备"
          size="sm"
          :options="hostCandidates.map((entry) => ({ value: entry.device.id, label: `${entry.device.id} · ${entry.definition.ref.assetId}` }))"
          :disabled="manualDisabled"
          @update:model-value="manualHostId = $event"
        />
        <UiSelect
          :model-value="manualHostPortId"
          label="宿主机械端口"
          size="sm"
          :options="manualHostPortOptions"
          :disabled="manualDisabled"
          @update:model-value="manualHostPortId = $event"
        />
        <UiSelect
          :model-value="manualChildMode"
          label="子设备来源"
          size="sm"
          :options="manualChildOptions"
          :disabled="manualDisabled"
          @update:model-value="manualChildMode = $event"
        />
        <UiSelect
          v-if="manualChildMode === '__new__'"
          :model-value="manualNewDefinitionKey"
          label="新设备定义"
          size="sm"
          :options="manualDefinitionOptions"
          :disabled="manualDisabled"
          @update:model-value="manualNewDefinitionKey = $event"
        />
        <UiSelect
          :model-value="manualChildPortId"
          label="子设备机械端口"
          size="sm"
          :options="manualChildPortOptions"
          :disabled="manualDisabled"
          @update:model-value="manualChildPortId = $event"
        />
        <div class="jp-grid">
          <UiSelect
            :model-value="manualKind"
            label="约束类型"
            size="sm"
            :options="KIND_OPTIONS"
            :disabled="manualDisabled"
            @update:model-value="manualKind = $event"
          />
          <UiSelect
            :model-value="manualAxis"
            label="关节轴（端口局部）"
            size="sm"
            :options="AXIS_OPTIONS"
            :disabled="manualDisabled"
            @update:model-value="manualAxis = $event"
          />
          <NumericField
            :model-value="manualLimitA"
            label="行程下限"
            :unit="manualUnit"
            :step="5"
            :precision="1"
            size="sm"
            :disabled="manualDisabled || manualKind === 'fixed'"
            @update:model-value="manualLimitA = $event"
          />
          <NumericField
            :model-value="manualLimitB"
            label="行程上限"
            :unit="manualUnit"
            :step="5"
            :precision="1"
            size="sm"
            :disabled="manualDisabled || manualKind === 'fixed'"
            @update:model-value="manualLimitB = $event"
          />
        </div>
        <p v-if="manualSummary !== null" class="jp-desc">{{ manualSummary }}</p>
        <p v-if="manualError !== null" class="jp-error" role="alert">{{ manualError }}</p>
        <p v-else-if="manualCandidate.error !== null" class="jp-hint">{{ manualCandidate.error }}</p>
        <p v-if="manualResult !== null" class="jp-ok" role="status">{{ manualResult }}</p>
        <p v-if="lastError !== null && editError === null && manualError === null" class="jp-error" role="alert">
          {{ lastError }}
        </p>
        <div class="jp-actions">
          <UiButton
            variant="secondary"
            size="sm"
            :disabled="!canEdit || manualCandidate.candidate === null"
            @click="previewManual"
          >
            <Eye :size="14" aria-hidden="true" />
            预览
          </UiButton>
          <UiButton
            variant="primary"
            size="sm"
            :disabled="!canEdit || previewOwner !== 'manual' || previewSignature !== manualSignature"
            @click="confirmManual"
          >
            <Check :size="14" aria-hidden="true" />
            确认
          </UiButton>
          <UiButton
            variant="ghost"
            size="sm"
            :disabled="previewOwner !== 'manual'"
            @click="cancelPreview"
          >
            <X :size="14" aria-hidden="true" />
            取消
          </UiButton>
          <UiToolButton
            label="定位候选子设备"
            size="sm"
            :disabled="manualCandidate.candidate === null"
            @click="locateJointChild(manualCandidate.candidate?.childDeviceId ?? null)"
          >
            <Crosshair :size="14" aria-hidden="true" />
          </UiToolButton>
        </div>
      </div>
    </UiCollapsible>
  </div>
</template>

<style scoped>
.joint-panel {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  padding: var(--ui-space-1) 0 var(--ui-space-2);
}

.jp-section {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  padding: var(--ui-space-1) 0 var(--ui-space-2);
}

.jp-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--ui-space-2);
}

.jp-hint {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: var(--ui-line-height-normal);
}

.jp-desc {
  margin: 0;
  padding: 6px 8px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  line-height: var(--ui-line-height-normal);
}

.jp-error {
  margin: 0;
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-xs);
}

.jp-ok {
  margin: 0;
  color: var(--ui-color-success);
  font-size: var(--ui-font-size-xs);
}

.jp-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
</style>
