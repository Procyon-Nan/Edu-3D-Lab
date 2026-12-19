<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NumericField, UiButton, UiSelect } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import type { EditCommand, Vec3 } from '@edu/contracts'
import type { IndustrialController } from '../shared/controller'
import { collectDeviceRecords } from '../shared/devices'
import { beltFeedPose, readDeviceColor } from './assembly'

const props = defineProps<{ controller: IndustrialController }>()
const c = props.controller
const catalog = c.catalog

const design = computed(() => c.design)
const config = computed(() => c.draftConfig)
const canEdit = computed(() => c.canEditDesign)
const blockReason = computed(() => c.editBlockReason)

const conveyorId = computed(() => config.value.conveyor.deviceId)

const materialDevices = computed(() => {
  const records = collectDeviceRecords(design.value, catalog)
  return design.value.devices.filter((device) => records.get(device.id)?.role === 'workpiece')
})

const materialOptions = computed<UiSelectOption<string>[]>(() =>
  materialDevices.value.map((device) => ({
    value: device.id,
    label: `${device.id} · ${readDeviceColor(device, catalog) || '物料'}`,
  })),
)

const selectedMaterialId = ref('')
const selectedMaterial = computed(() => {
  const list = materialDevices.value
  return list.find((device) => device.id === selectedMaterialId.value) ?? list[0] ?? null
})

watch(
  materialOptions,
  () => {
    if (
      selectedMaterialId.value !== '' &&
      !materialDevices.value.some((device) => device.id === selectedMaterialId.value)
    ) {
      selectedMaterialId.value = ''
    }
  },
  { immediate: true },
)

const materialRecord = computed(() => {
  const device = selectedMaterial.value
  if (device === null) return null
  return collectDeviceRecords(design.value, catalog).get(device.id) ?? null
})

const materialMeta = computed(() => {
  const device = selectedMaterial.value
  const record = materialRecord.value
  if (device === null || record === null) return ''
  const color = readDeviceColor(device, catalog)
  const size = record.device.parameters.sizeM ?? record.definition.parameters.sizeM?.value
  const sizeText = typeof size === 'number' ? `${(size * 1000).toFixed(0)} mm` : '尺寸未知'
  return `${color || '颜色未知'} · ${sizeText}`
})

const errorText = ref<string | null>(null)
const resultText = ref<string | null>(null)

watch(
  () => selectedMaterial.value?.id ?? '',
  () => {
    errorText.value = null
    resultText.value = null
  },
)

function currentPosition(): Vec3 {
  const device = selectedMaterial.value
  if (device === null) return [0, 0, 0]
  return [
    device.transform.position[0],
    device.transform.position[1],
    device.transform.position[2],
  ]
}

function moveMaterial(axis: 0 | 1 | 2, value: number): void {
  const device = selectedMaterial.value
  if (device === null) return
  const position: Vec3 = [
    device.transform.position[0],
    device.transform.position[1],
    device.transform.position[2],
  ]
  position[axis] = value
  const pose = {
    position,
    rotation: [
      device.transform.rotation[0],
      device.transform.rotation[1],
      device.transform.rotation[2],
      device.transform.rotation[3],
    ] as [number, number, number, number],
  }
  const command: EditCommand = { kind: 'device.move', deviceId: device.id, pose }
  const ok = c.dispatchCommands([command])
  if (!ok) {
    errorText.value = c.lastError ?? '物料起点更新失败'
    return
  }
  errorText.value = null
  resultText.value = `已更新 ${device.id} 的起点坐标`
}

function placeAtFeed(): void {
  const material = selectedMaterial.value
  const conveyor = conveyorId.value
  if (material === null) {
    errorText.value = '请选择物料设备'
    return
  }
  if (conveyor === null) {
    errorText.value = '尚未配置输送段，无法计算进料端'
    return
  }
  const computed = beltFeedPose(
    design.value,
    catalog,
    conveyor,
    material.id,
    config.value.conveyor.direction,
  )
  if (computed.pose === null) {
    errorText.value = computed.error ?? '无法计算进料端位置'
    return
  }
  const command: EditCommand = {
    kind: 'device.move',
    deviceId: material.id,
    pose: computed.pose,
  }
  const ok = c.dispatchCommands([command])
  if (!ok) {
    errorText.value = c.lastError ?? '物料起点更新失败'
    return
  }
  errorText.value = null
  resultText.value = `已将 ${material.id} 置于输送带进料端（${config.value.conveyor.direction === 1 ? '+X' : '-X'} 上游）`
}

const position = computed(() => currentPosition())

function selectMaterial(value: string): void {
  selectedMaterialId.value = value
  errorText.value = null
  resultText.value = null
}

const directionLabel = computed(() =>
  config.value.conveyor.direction === 1 ? '+X 正向' : '-X 反向',
)
</script>

<template>
  <div class="material-panel">
    <p v-if="!canEdit && blockReason !== null" class="mt-hint">{{ blockReason }}</p>
    <p v-if="conveyorId === null" class="mt-hint">
      尚未配置输送段。请先在“工艺编排”中选择输送段，或通过“安装”添加输送段设备。
    </p>
    <p v-else-if="materialDevices.length === 0" class="mt-hint">
      场景中没有工件设备。请先在“安装”中添加物料工件。
    </p>
    <template v-else>
      <UiSelect
        :model-value="selectedMaterial?.id ?? ''"
        label="物料设备"
        size="sm"
        :options="materialOptions"
        :disabled="!canEdit"
        @update:model-value="selectMaterial"
      />
      <p v-if="materialMeta !== ''" class="mt-hint">
        {{ materialMeta }} · 输送方向 {{ directionLabel }}
      </p>
      <div class="mt-grid">
        <NumericField
          :model-value="position[0]"
          label="起点 X"
          unit="m"
          :step="0.01"
          :precision="3"
          size="sm"
          :disabled="!canEdit"
          @update:model-value="moveMaterial(0, $event)"
        />
        <NumericField
          :model-value="position[1]"
          label="起点 Y"
          unit="m"
          :step="0.01"
          :precision="3"
          size="sm"
          :disabled="!canEdit"
          @update:model-value="moveMaterial(1, $event)"
        />
        <NumericField
          :model-value="position[2]"
          label="起点 Z"
          unit="m"
          :step="0.01"
          :precision="3"
          size="sm"
          :disabled="!canEdit"
          @update:model-value="moveMaterial(2, $event)"
        />
      </div>
      <UiButton
        variant="secondary"
        size="sm"
        block
        :disabled="!canEdit"
        @click="placeAtFeed"
      >
        置于输送带进料端
      </UiButton>
      <p class="mt-hint">
        物料起点保存为设备实例位姿，运行时从该初始位置随输送带进入分拣区。
      </p>
      <p v-if="errorText !== null" class="mt-error" role="alert">{{ errorText }}</p>
      <p v-if="resultText !== null" class="mt-ok" role="status">{{ resultText }}</p>
    </template>
  </div>
</template>

<style scoped>
.material-panel {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  padding: var(--ui-space-1) 0 var(--ui-space-2);
}

.mt-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--ui-space-2);
}

.mt-hint {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: var(--ui-line-height-normal);
}

.mt-error {
  margin: 0;
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-xs);
}

.mt-ok {
  margin: 0;
  color: var(--ui-color-success);
  font-size: var(--ui-font-size-xs);
}
</style>
