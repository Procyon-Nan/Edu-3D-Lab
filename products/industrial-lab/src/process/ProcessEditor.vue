<script setup lang="ts">
import { computed, reactive } from 'vue'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Crosshair,
  RefreshCw,
  RotateCcw,
  Save,
  Workflow,
} from 'lucide-vue-next'
import {
  NumericField,
  UiButton,
  UiCheckbox,
  UiCollapsible,
  UiReadonlyHint,
  UiSelect,
  UiToolButton,
} from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import type { Id } from '@edu/contracts'
import type { IndustrialController } from '../shared/controller'
import {
  ROLE_LABELS,
  collectDeviceRecords,
  parameterNumber,
  parameterString,
  type IndustrialRole,
} from '../shared/devices'
import {
  COLOR_SENSOR_GAINS,
  DEFAULT_CONVEYOR_SPEED_FRACTION,
  DEFAULT_SENSOR_GAIN,
  DEFAULT_SENSOR_INTEGRATION_MS,
  cloneProcessConfig,
  defaultJointTargets,
  deriveJointLimits,
  deriveProcessConfig,
  type IndustrialProcessConfig,
  type JointTargets,
} from './config'
import { radToDeg } from '../shared/geometry'
import JointTargetsEditor from './JointTargetsEditor.vue'

const props = defineProps<{ controller: IndustrialController }>()
const c = props.controller
const catalog = c.catalog

const config = computed(() => c.draftConfig)
const design = computed(() => c.design)
const validation = computed(() => c.validation)
const canEdit = computed(() => c.canEditDesign)
const blockReason = computed(() => c.editBlockReason)
const lastError = computed(() => c.lastError)
const notice = computed(() => c.notice)
const storedConfigError = computed(() => c.storedConfigError)
const persisted = computed(() => c.persisted)

const sections = reactive({
  materials: true,
  conveyor: true,
  sensor: true,
  arm: true,
  bins: true,
})

function zeroTargets(): JointTargets {
  return { baseRad: 0, shoulderRad: 0, elbowRad: 0, gripperOpeningM: 0 }
}

function colorLabel(color: string): string {
  if (color === 'red') return '红色'
  if (color === 'blue') return '蓝色'
  return color
}

function formatVec(position: readonly [number, number, number]): string {
  return `(${position[0].toFixed(3)}, ${position[1].toFixed(3)}, ${position[2].toFixed(3)}) m`
}

function deviceRecord(id: Id | null) {
  if (id === null) return null
  return collectDeviceRecords(design.value, catalog).get(id) ?? null
}

function roleOptions(role: IndustrialRole, currentId: Id | null): UiSelectOption<string>[] {
  const records = collectDeviceRecords(design.value, catalog)
  const options: UiSelectOption<string>[] = [{ value: '', label: '未选择' }]
  for (const device of design.value.devices) {
    const record = records.get(device.id)
    if (record === undefined) continue
    const compatible = record.role === role
    if (!compatible && device.id !== currentId) continue
    const roleText = compatible
      ? ROLE_LABELS[record.role]
      : `${ROLE_LABELS[record.role]}（不兼容）`
    options.push({
      value: device.id,
      label: `${device.id} · ${roleText}`,
    })
  }
  if (currentId !== null && !design.value.devices.some((device) => device.id === currentId)) {
    options.push({ value: currentId, label: `${currentId}（设备不存在）` })
  }
  return options
}

const conveyorOptions = computed(() =>
  roleOptions('conveyor', config.value.conveyor.deviceId),
)
const sensorOptions = computed(() =>
  roleOptions('color-sensor', config.value.sensor.deviceId),
)
const armOptions = computed(() => roleOptions('robot-arm', config.value.arm.deviceId))

const conveyorRecord = computed(() => deviceRecord(config.value.conveyor.deviceId))
const sensorRecord = computed(() => deviceRecord(config.value.sensor.deviceId))
const armRecord = computed(() => deviceRecord(config.value.arm.deviceId))

const beltLength = computed(() => {
  const record = conveyorRecord.value
  if (record === null) return null
  return parameterNumber(record.device, record.definition, 'beltLengthM')
})
const conveyorMaxSpeed = computed(() => {
  const record = conveyorRecord.value
  if (record === null) return null
  return parameterNumber(record.device, record.definition, 'maxSpeedMps')
})
const sensorMinIntegration = computed(() => {
  const record = sensorRecord.value
  if (record === null) return null
  return parameterNumber(record.device, record.definition, 'integrationTimeMsMin')
})
const sensorMaxIntegration = computed(() => {
  const record = sensorRecord.value
  if (record === null) return null
  return parameterNumber(record.device, record.definition, 'integrationTimeMsMax')
})
const armLimits = computed(() => {
  const record = armRecord.value
  if (record === null) return null
  return deriveJointLimits(record.definition)
})

const gainOptions: UiSelectOption<string>[] = COLOR_SENSOR_GAINS.map((gain) => ({
  value: String(gain),
  label: `${gain}×`,
}))

interface NumericBindings {
  modelValue: number
  label: string
  unit: string
  step: number
  precision: number
  size: 'sm'
  min?: number
  max?: number
  disabled: boolean
}

function numericBindings(
  modelValue: number,
  label: string,
  unit: string,
  step: number,
  precision: number,
  min: number | null | undefined,
  max: number | null | undefined,
): NumericBindings {
  const bindings: NumericBindings = {
    modelValue,
    label,
    unit,
    step,
    precision,
    size: 'sm',
    disabled: !canEdit.value,
  }
  if (typeof min === 'number') bindings.min = min
  if (typeof max === 'number') bindings.max = max
  return bindings
}

const speedBindings = computed(() =>
  numericBindings(
    config.value.conveyor.speedMps,
    '输送速度',
    'm/s',
    0.01,
    3,
    0,
    conveyorMaxSpeed.value,
  ),
)

const zoneCenterBounds = computed((): { min: number | null; max: number | null } => {
  const length = beltLength.value
  const width = config.value.conveyor.detectionWidthM
  if (length === null) return { min: null, max: null }
  if (Number.isFinite(width) && width > 0 && width <= length) {
    return { min: -length / 2 + width / 2, max: length / 2 - width / 2 }
  }
  return { min: -length / 2, max: length / 2 }
})

const zoneCenterBindings = computed(() =>
  numericBindings(
    config.value.conveyor.detectionCenterM,
    '检测区中心（输送段局部 X）',
    'm',
    0.01,
    3,
    zoneCenterBounds.value.min,
    zoneCenterBounds.value.max,
  ),
)

const zoneWidthBindings = computed(() =>
  numericBindings(
    config.value.conveyor.detectionWidthM,
    '检测区宽度',
    'm',
    0.01,
    3,
    0.01,
    beltLength.value,
  ),
)

const zoneSpanText = computed(() => {
  const center = config.value.conveyor.detectionCenterM
  const width = config.value.conveyor.detectionWidthM
  const start = center - width / 2
  const end = center + width / 2
  return `${start.toFixed(3)} ～ ${end.toFixed(3)} m`
})

const integrationBindings = computed(() =>
  numericBindings(
    config.value.sensor.integrationTimeMs,
    '积分时间',
    'ms',
    1,
    1,
    sensorMinIntegration.value,
    sensorMaxIntegration.value,
  ),
)

const materialColorList = computed((): string[] => {
  const records = collectDeviceRecords(design.value, catalog)
  const colors: string[] = []
  for (const id of config.value.materials.deviceIds) {
    const record = records.get(id)
    if (record === undefined) continue
    const color = parameterString(record.device, record.definition, 'opticalColor')
    if (color !== null && !colors.includes(color)) colors.push(color)
  }
  return colors
})

function colorListForNext(next: IndustrialProcessConfig): string[] {
  const records = collectDeviceRecords(design.value, catalog)
  const colors: string[] = []
  for (const id of next.materials.deviceIds) {
    const record = records.get(id)
    if (record === undefined) continue
    const color = parameterString(record.device, record.definition, 'opticalColor')
    if (color !== null && !colors.includes(color)) colors.push(color)
  }
  return colors
}

function defaultBinForColor(color: string): Id | null {
  const records = collectDeviceRecords(design.value, catalog)
  for (const device of design.value.devices) {
    const record = records.get(device.id)
    if (record?.role !== 'sorting-bin') continue
    const accepted = parameterString(device, record.definition, 'acceptedColor')
    if (accepted === color) return device.id
  }
  return null
}

function reconcileColors(next: IndustrialProcessConfig): void {
  const colors = colorListForNext(next)
  const armDef = (() => {
    if (next.arm.deviceId === null) return undefined
    const device = design.value.devices.find((item) => item.id === next.arm.deviceId)
    return device === undefined ? undefined : catalog.get(device.definition)
  })()
  const limits = armDef === undefined ? null : deriveJointLimits(armDef)
  for (const color of colors) {
    if (next.arm.place[color] === undefined) {
      next.arm.place[color] = limits === null ? zeroTargets() : defaultJointTargets(limits, 'place')
    }
    if (!next.bins.some((entry) => entry.color === color)) {
      const binId = defaultBinForColor(color)
      if (binId !== null) next.bins.push({ color, deviceId: binId })
    }
  }
  for (const color of Object.keys(next.arm.place)) {
    if (!colors.includes(color)) delete next.arm.place[color]
  }
  next.bins = next.bins.filter((entry) => colors.includes(entry.color))
}

function commit(updater: (draft: IndustrialProcessConfig) => void): void {
  const next = cloneProcessConfig(config.value)
  updater(next)
  c.setDraftConfig(next)
}

const selectedMaterials = computed(() => {
  const records = collectDeviceRecords(design.value, catalog)
  return config.value.materials.deviceIds.map((id, index) => {
    const device = design.value.devices.find((item) => item.id === id)
    const record = records.get(id)
    return {
      id,
      index,
      exists: device !== undefined && record !== undefined,
      color: record ? parameterString(record.device, record.definition, 'opticalColor') ?? '' : '',
      start: device ? formatVec(device.transform.position) : '设备不存在',
    }
  })
})

const availableMaterials = computed(() => {
  const records = collectDeviceRecords(design.value, catalog)
  return design.value.devices
    .map((device) => ({ device, record: records.get(device.id) }))
    .filter(
      (entry): entry is { device: (typeof entry)['device']; record: NonNullable<typeof entry.record> } =>
        entry.record?.role === 'workpiece' &&
        !config.value.materials.deviceIds.includes(entry.device.id),
    )
    .map((entry) => ({
      id: entry.device.id,
      color: parameterString(entry.device, entry.record.definition, 'opticalColor') ?? '',
      start: formatVec(entry.device.transform.position),
    }))
})

function toggleMaterial(id: Id, checked: boolean): void {
  commit((next) => {
    if (checked) {
      if (!next.materials.deviceIds.includes(id)) next.materials.deviceIds.push(id)
    } else {
      next.materials.deviceIds = next.materials.deviceIds.filter((item) => item !== id)
    }
    reconcileColors(next)
  })
}

function moveMaterial(index: number, delta: number): void {
  commit((next) => {
    const target = index + delta
    if (target < 0 || target >= next.materials.deviceIds.length) return
    const ids = [...next.materials.deviceIds]
    const current = ids[index]
    const other = ids[target]
    if (current === undefined || other === undefined) return
    ids[index] = other
    ids[target] = current
    next.materials.deviceIds = ids
  })
}

function onFeedInterval(value: number): void {
  commit((next) => {
    next.materials.feedIntervalS = value
  })
}

function onConveyorChange(value: string): void {
  const id = value === '' ? null : value
  commit((next) => {
    if (next.conveyor.deviceId === id) return
    next.conveyor.deviceId = id
    if (id === null) return
    const record = deviceRecord(id)
    if (record === null) return
    const maxSpeed = parameterNumber(record.device, record.definition, 'maxSpeedMps') ?? 0
    next.conveyor.direction = 1
    next.conveyor.speedMps = maxSpeed * DEFAULT_CONVEYOR_SPEED_FRACTION
    next.conveyor.detectionCenterM =
      parameterNumber(record.device, record.definition, 'detectionZoneX') ?? 0
    next.conveyor.detectionWidthM =
      parameterNumber(record.device, record.definition, 'detectionZoneWidthM') ?? 0
  })
}

function setDirection(direction: 1 | -1): void {
  commit((next) => {
    next.conveyor.direction = direction
  })
}

function onSpeed(value: number): void {
  commit((next) => {
    next.conveyor.speedMps = value
  })
}

function onZoneCenter(value: number): void {
  commit((next) => {
    next.conveyor.detectionCenterM = value
  })
}

function onZoneWidth(value: number): void {
  commit((next) => {
    next.conveyor.detectionWidthM = value
  })
}

function onSensorChange(value: string): void {
  const id = value === '' ? null : value
  commit((next) => {
    if (next.sensor.deviceId === id) return
    next.sensor.deviceId = id
    if (id === null) return
    const record = deviceRecord(id)
    if (record === null) return
    const min = parameterNumber(record.device, record.definition, 'integrationTimeMsMin')
    const max = parameterNumber(record.device, record.definition, 'integrationTimeMsMax')
    let integration = DEFAULT_SENSOR_INTEGRATION_MS
    if (min !== null && max !== null) {
      integration = Math.min(max, Math.max(min, integration))
    }
    next.sensor.gain = DEFAULT_SENSOR_GAIN
    next.sensor.integrationTimeMs = integration
  })
}

function onGain(value: string): void {
  const gain = Number(value)
  commit((next) => {
    next.sensor.gain = gain
  })
}

function onIntegrationTime(value: number): void {
  commit((next) => {
    next.sensor.integrationTimeMs = value
  })
}

function onArmChange(value: string): void {
  const id = value === '' ? null : value
  commit((next) => {
    if (next.arm.deviceId === id) return
    next.arm.deviceId = id
    if (id === null) return
    const record = deviceRecord(id)
    if (record === null) return
    const limits = deriveJointLimits(record.definition)
    if (limits === null) return
    next.arm.home = defaultJointTargets(limits, 'home')
    next.arm.pick = defaultJointTargets(limits, 'pick')
    const colors = colorListForNext(next)
    next.arm.place = {}
    for (const color of colors) {
      next.arm.place[color] = defaultJointTargets(limits, 'place')
    }
  })
}

function updateHome(target: JointTargets): void {
  commit((next) => {
    next.arm.home = target
  })
}

function updatePick(target: JointTargets): void {
  commit((next) => {
    next.arm.pick = target
  })
}

function updatePlace(color: string, target: JointTargets): void {
  commit((next) => {
    next.arm.place[color] = target
  })
}

function binIdFor(color: string): string {
  return config.value.bins.find((entry) => entry.color === color)?.deviceId ?? ''
}

function binOptionsFor(color: string): UiSelectOption<string>[] {
  const current = binIdFor(color)
  return roleOptions('sorting-bin', current === '' ? null : current)
}

function onBinChange(color: string, value: string): void {
  commit((next) => {
    const index = next.bins.findIndex((entry) => entry.color === color)
    if (value === '') {
      if (index >= 0) next.bins.splice(index, 1)
      return
    }
    if (index >= 0) {
      next.bins[index] = { color, deviceId: value }
    } else {
      next.bins.push({ color, deviceId: value })
    }
  })
}

function binSummary(color: string): string {
  const id = binIdFor(color)
  if (id === '') return '未分配料盒'
  const record = deviceRecord(id)
  if (record === null) return `${id}（缺少设备）`
  const accepted = parameterString(record.device, record.definition, 'acceptedColor')
  const capacity = parameterNumber(record.device, record.definition, 'capacity')
  const parts: string[] = [`接受颜色 ${accepted ?? '未设置'}`]
  if (capacity !== null) parts.push(`容量 ${capacity} 件`)
  return parts.join(' · ')
}

function armLimitsSummary(): string {
  const limits = armLimits.value
  if (limits === null) return '机械臂定义缺少关节范围参数'
  return `范围内：底座 ${radToDeg(limits.baseMinRad).toFixed(0)}°～${radToDeg(limits.baseMaxRad).toFixed(0)}°，肩部 ${radToDeg(limits.shoulderMinRad).toFixed(0)}°～${radToDeg(limits.shoulderMaxRad).toFixed(0)}°，肘部 ${radToDeg(limits.elbowMinRad).toFixed(0)}°～${radToDeg(limits.elbowMaxRad).toFixed(0)}°，夹爪 ${(limits.gripperMinM * 1000).toFixed(0)}～${(limits.gripperMaxM * 1000).toFixed(0)} mm`
}

const currentArmLimits = computed(() => armLimits.value)

function autoMatch(): void {
  const derived = deriveProcessConfig(design.value, catalog)
  c.setDraftConfig(derived)
}

function locateIssue(deviceId: Id | null): void {
  if (deviceId === null) return
  c.selectTarget({ deviceId, partPath: [] })
}

function targetForPlace(color: string): JointTargets {
  return config.value.arm.place[color] ?? zeroTargets()
}

const blockLabel = computed(() => {
  if (blockReason.value === null) return ''
  if (c.ctx.policy.readOnly || c.ctx.project.status.get() === 'submitted') return '只读'
  if (c.ctx.policy.assignment?.lockHardware === true) return '硬件已锁定'
  return '运行中冻结'
})

const statusText = computed(() => {
  if (validation.value.errors.length > 0) return `${validation.value.errors.length} 项错误`
  if (!persisted.value) return '尚未写入项目'
  if (c.draftDirty) return '有未写入修改'
  return '已写入项目初始条件'
})

const appliedHint = computed(() => {
  if (storedConfigError.value !== null) return storedConfigError.value
  if (!validation.value.complete) {
    const warnings = validation.value.warnings.length
    return warnings > 0 ? `工艺尚未完整：${warnings} 项待完善` : '工艺尚未完整'
  }
  return '工艺完整，可写入项目初始条件'
})
</script>

<template>
  <div class="process-editor">
    <header class="pe-header">
      <div class="pe-title-row">
        <span class="pe-heading">
          <Workflow :size="16" aria-hidden="true" />
          工艺流程编排
        </span>
        <span
          class="pe-badge"
          :class="{
            'is-error': validation.errors.length > 0 || storedConfigError !== null,
            'is-warn': validation.errors.length === 0 && !validation.complete,
            'is-ok': validation.errors.length === 0 && validation.complete && persisted,
          }"
        >
          {{ statusText }}
        </span>
      </div>
      <p class="pe-sub">{{ appliedHint }}</p>
      <UiReadonlyHint
        v-if="blockReason !== null"
        :label="blockLabel"
        :message="blockReason"
      />
    </header>

    <div class="pe-body">
      <div v-if="lastError !== null" class="pe-banner is-error" role="alert">
        <AlertTriangle :size="15" aria-hidden="true" />
        <span>{{ lastError }}</span>
      </div>
      <div v-if="notice !== null && lastError === null" class="pe-banner is-ok" role="status">
        <span>{{ notice }}</span>
      </div>
      <div v-if="storedConfigError !== null" class="pe-banner is-error" role="alert">
        <AlertTriangle :size="15" aria-hidden="true" />
        <span>{{ storedConfigError }}</span>
      </div>

      <UiCollapsible v-model="sections.materials" dense>
        <template #title>1 · 物料源与进料</template>
        <div class="pe-section">
          <p v-if="selectedMaterials.length === 0" class="pe-hint">
            尚未选择物料。勾选下方待选工件作为连续送入的物料源。
          </p>
          <div v-for="entry in selectedMaterials" :key="entry.id" class="pe-material-row">
            <UiCheckbox
              :model-value="true"
              :disabled="!canEdit"
              :label="`${entry.id}${entry.color ? ` · ${colorLabel(entry.color)}` : ''}`"
              @update:model-value="toggleMaterial(entry.id, $event)"
            />
            <span class="pe-material-meta">{{ entry.start }}</span>
            <div class="pe-material-actions">
              <UiToolButton
                label="前移物料"
                size="sm"
                :disabled="!canEdit || entry.index === 0"
                @click="moveMaterial(entry.index, -1)"
              >
                <ArrowUp :size="14" aria-hidden="true" />
              </UiToolButton>
              <UiToolButton
                label="后移物料"
                size="sm"
                :disabled="!canEdit || entry.index === selectedMaterials.length - 1"
                @click="moveMaterial(entry.index, 1)"
              >
                <ArrowDown :size="14" aria-hidden="true" />
              </UiToolButton>
            </div>
          </div>
          <div
            v-for="entry in availableMaterials"
            :key="entry.id"
            class="pe-material-row is-available"
          >
            <UiCheckbox
              :model-value="false"
              :disabled="!canEdit"
              :label="`${entry.id}${entry.color ? ` · ${colorLabel(entry.color)}` : ''}`"
              @update:model-value="toggleMaterial(entry.id, $event)"
            />
            <span class="pe-material-meta">{{ entry.start }}</span>
          </div>
          <NumericField
            :model-value="config.materials.feedIntervalS"
            label="连续进料间隔"
            unit="s"
            :min="0.05"
            :max="60"
            :step="0.1"
            :precision="2"
            size="sm"
            :disabled="!canEdit"
            @update:model-value="onFeedInterval"
          />
        </div>
      </UiCollapsible>

      <UiCollapsible v-model="sections.conveyor" dense>
        <template #title>2 · 输送段与分拣区</template>
        <div class="pe-section">
          <UiSelect
            :model-value="config.conveyor.deviceId ?? ''"
            label="输送段设备"
            size="sm"
            :options="conveyorOptions"
            :disabled="!canEdit"
            @update:model-value="onConveyorChange"
          />
          <div class="pe-direction">
            <span class="pe-label">输送方向（输送段局部 X）</span>
            <div class="pe-segment">
              <UiButton
                size="sm"
                variant="ghost"
                :pressed="config.conveyor.direction === 1"
                :disabled="!canEdit"
                @click="setDirection(1)"
              >
                +X 正向
              </UiButton>
              <UiButton
                size="sm"
                variant="ghost"
                :pressed="config.conveyor.direction === -1"
                :disabled="!canEdit"
                @click="setDirection(-1)"
              >
                -X 反向
              </UiButton>
            </div>
          </div>
          <NumericField
            v-bind="speedBindings"
            @update:model-value="onSpeed"
          />
          <NumericField
            v-bind="zoneCenterBindings"
            @update:model-value="onZoneCenter"
          />
          <NumericField
            v-bind="zoneWidthBindings"
            @update:model-value="onZoneWidth"
          />
          <p class="pe-hint">
            分拣区范围：{{ zoneSpanText }}，速度上限
            {{ conveyorMaxSpeed !== null ? `${conveyorMaxSpeed} m/s` : '未知' }}。
          </p>
        </div>
      </UiCollapsible>

      <UiCollapsible v-model="sections.sensor" dense>
        <template #title>3 · 颜色检测</template>
        <div class="pe-section">
          <UiSelect
            :model-value="config.sensor.deviceId ?? ''"
            label="颜色传感器"
            size="sm"
            :options="sensorOptions"
            :disabled="!canEdit"
            @update:model-value="onSensorChange"
          />
          <UiSelect
            :model-value="String(config.sensor.gain)"
            label="增益"
            size="sm"
            :options="gainOptions"
            :disabled="!canEdit"
            @update:model-value="onGain"
          />
          <NumericField
            v-bind="integrationBindings"
            @update:model-value="onIntegrationTime"
          />
          <p class="pe-hint">
            传感器须安装在输送段 sensor-mount 安装位；检测器位置可在“生产线装配”中沿安装面调整。
          </p>
        </div>
      </UiCollapsible>

      <UiCollapsible v-model="sections.arm" dense>
        <template #title>4 · 机械臂关节目标</template>
        <div class="pe-section">
          <UiSelect
            :model-value="config.arm.deviceId ?? ''"
            label="机械臂设备"
            size="sm"
            :options="armOptions"
            :disabled="!canEdit"
            @update:model-value="onArmChange"
          />
          <p v-if="armRecord !== null" class="pe-hint">{{ armLimitsSummary() }}</p>
          <div class="pe-target-block">
            <h4>原点目标 home</h4>
            <JointTargetsEditor
              label="原点目标"
              :target="config.arm.home"
              :limits="currentArmLimits"
              :disabled="!canEdit"
              @update:target="updateHome"
            />
          </div>
          <div class="pe-target-block">
            <h4>抓取目标 pick</h4>
            <JointTargetsEditor
              label="抓取目标"
              :target="config.arm.pick"
              :limits="currentArmLimits"
              :disabled="!canEdit"
              @update:target="updatePick"
            />
          </div>
          <div
            v-for="color in materialColorList"
            :key="`place-${color}`"
            class="pe-target-block"
          >
            <h4>放置目标 place · {{ colorLabel(color) }}</h4>
            <JointTargetsEditor
              :label="`放置目标 ${color}`"
              :target="targetForPlace(color)"
              :limits="currentArmLimits"
              :disabled="!canEdit"
              @update:target="updatePlace(color, $event)"
            />
          </div>
          <p v-if="materialColorList.length === 0" class="pe-hint">
            选择物料后按物料颜色配置对应放置关节目标。
          </p>
        </div>
      </UiCollapsible>

      <UiCollapsible v-model="sections.bins" dense>
        <template #title>5 · 分拣料盒与放置区</template>
        <div class="pe-section">
          <p v-if="materialColorList.length === 0" class="pe-hint">
            选择物料后为每种颜色分配分拣料盒。
          </p>
          <div v-for="color in materialColorList" :key="`bin-${color}`" class="pe-bin-row">
            <UiSelect
              :model-value="binIdFor(color)"
              :label="`${colorLabel(color)}物料料盒`"
              size="sm"
              :options="binOptionsFor(color)"
              :disabled="!canEdit"
              @update:model-value="onBinChange(color, $event)"
            />
            <span class="pe-hint">{{ binSummary(color) }}</span>
          </div>
        </div>
      </UiCollapsible>

      <section v-if="validation.issues.length > 0" class="pe-issues">
        <h4>校验结果</h4>
        <div
          v-for="(issue, index) in validation.issues"
          :key="`${issue.path}-${index}`"
          class="pe-issue"
          :class="issue.severity === 'error' ? 'is-error' : 'is-warn'"
        >
          <span class="pe-issue-dot" aria-hidden="true"></span>
          <div class="pe-issue-text">
            <span v-if="issue.step !== null" class="pe-issue-step">{{ issue.step }}</span>
            <span>{{ issue.message }}</span>
          </div>
          <UiToolButton
            v-if="issue.deviceId !== null"
            label="在场景中定位设备"
            size="sm"
            @click="locateIssue(issue.deviceId)"
          >
            <Crosshair :size="14" aria-hidden="true" />
          </UiToolButton>
        </div>
      </section>
    </div>

    <footer class="pe-footer">
      <UiButton
        variant="ghost"
        size="sm"
        :disabled="!canEdit"
        title="按当前场景重新匹配输送段、传感器、机械臂、物料与料盒"
        @click="autoMatch"
      >
        <RefreshCw :size="14" aria-hidden="true" />
        按场景匹配
      </UiButton>
      <UiButton variant="ghost" size="sm" @click="c.resetDraft()">
        <RotateCcw :size="14" aria-hidden="true" />
        还原
      </UiButton>
      <span class="pe-footer-fill"></span>
      <UiButton
        variant="primary"
        size="sm"
        :disabled="!canEdit || validation.errors.length > 0"
        @click="c.applyDraft()"
      >
        <Save :size="14" aria-hidden="true" />
        写入初始条件
      </UiButton>
    </footer>
  </div>
</template>

<style scoped>
.process-editor {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--ui-color-surface);
  color: var(--ui-color-text);
}

.pe-header {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-1);
  padding: var(--ui-space-3) var(--ui-space-4);
  border-bottom: 1px solid var(--ui-color-border-subtle);
}

.pe-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ui-space-2);
}

.pe-heading {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-base);
  font-weight: 640;
}

.pe-heading svg {
  color: var(--ui-color-accent);
}

.pe-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
}

.pe-badge.is-error {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}

.pe-badge.is-warn {
  background: var(--ui-color-warning-soft);
  color: var(--ui-color-warning);
}

.pe-badge.is-ok {
  background: var(--ui-color-success-soft);
  color: var(--ui-color-success);
}

.pe-sub {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
}

.pe-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: var(--ui-space-2) var(--ui-space-3) var(--ui-space-4);
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.pe-banner {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 7px 9px;
  border-radius: var(--ui-radius-sm);
  font-size: var(--ui-font-size-sm);
  line-height: var(--ui-line-height-normal);
}

.pe-banner.is-error {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}

.pe-banner.is-ok {
  background: var(--ui-color-success-soft);
  color: var(--ui-color-success);
}

.pe-section {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  padding: var(--ui-space-2) 0 var(--ui-space-1);
}

.pe-hint {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: var(--ui-line-height-normal);
}

.pe-label {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.pe-direction {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pe-segment {
  display: flex;
  gap: 4px;
}

.pe-segment :deep(.ui-button) {
  flex: 1 1 0;
}

.pe-material-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  padding: 5px 6px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
}

.pe-material-row.is-available {
  opacity: 0.86;
}

.pe-material-meta {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  margin-left: auto;
}

.pe-material-actions {
  display: inline-flex;
  gap: 2px;
}

.pe-target-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
}

.pe-target-block h4,
.pe-issues h4 {
  margin: 0;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
  font-weight: 600;
}

.pe-bin-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pe-issues {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 4px 0;
}

.pe-issue {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 6px 8px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
  font-size: var(--ui-font-size-xs);
  line-height: var(--ui-line-height-normal);
}

.pe-issue-dot {
  flex: none;
  width: 7px;
  height: 7px;
  margin-top: 4px;
  border-radius: 50%;
  background: var(--ui-color-warning);
}

.pe-issue.is-error .pe-issue-dot {
  background: var(--ui-color-danger);
}

.pe-issue-text {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--ui-color-text);
  word-break: break-word;
}

.pe-issue-step {
  display: inline-block;
  margin-right: 6px;
  padding: 0 5px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
}

.pe-footer {
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 10px;
  border-top: 1px solid var(--ui-color-border);
  background: var(--ui-color-surface);
}

.pe-footer-fill {
  flex: 1 1 auto;
}
</style>
