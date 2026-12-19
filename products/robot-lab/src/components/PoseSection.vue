<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Move3d, Ruler } from 'lucide-vue-next'
import { NumericField, UiButton } from '@edu/ui'
import type { Connection, EditCommand, Pose } from '@edu/contracts'
import type { RobotLabStore } from '../store'
import {
  composePose,
  eulerXYZToQuat,
  findResolvedPart,
  invertPose,
  isSamePartPath,
  mountAnchorPose,
  previewDeviceMove,
  previewPartPoseChange,
  quatToEulerXYZ,
  type ResolvedMountTarget,
} from '../assembly'
import {
  findMechanicalPort,
  listMountPorts,
} from '../assembly'
import {
  eulerDegToRad,
  formatEulerDegFromPose,
  formatNumber,
  formatPosition,
} from '../format'
import { errorMessage } from '../store'
import { formatPartPath } from '../control/mapping'

const props = defineProps<{ store: RobotLabStore }>()

const selection = computed(() => props.store.selectionContext())
const part = computed(() => selection.value.part)
const device = computed(() => selection.value.device)
const isRoot = computed(() => selection.value.isRoot)
const blockReason = computed(() => props.store.editBlockReason())

const posX = ref(0)
const posY = ref(0)
const posZ = ref(0)
const rotX = ref(0)
const rotY = ref(0)
const rotZ = ref(0)
const planeU = ref(0)
const planeV = ref(0)
const planeNote = ref<string | null>(null)
const feedback = ref<{ ok: boolean; text: string } | null>(null)

interface PlaneInfo {
  parentPartLabel: string
  portLocal: Pose
  mount: Extract<NonNullable<ResolvedMountTarget['mount']>, { shape: 'plane' }>
  childAnchorLocal: Pose
}

const planeInfo = computed<PlaneInfo | null>(() => {
  const current = part.value
  const currentDevice = device.value
  const currentSelection = selection.value
  if (current === null || currentDevice === null) return null
  if (current.path.length === 0 || current.parentPath === null) return null
  if (currentSelection.isRoot) return null
  const design = props.store.design()
  for (const connection of design.connections) {
    if (connection.kind !== 'joint') continue
    const aInside =
      connection.a.deviceId === current.deviceId &&
      isSamePartPath(connection.a.partPath, current.path)
    const bInside =
      connection.b.deviceId === current.deviceId &&
      isSamePartPath(connection.b.partPath, current.path)
    if (aInside === bInside) continue
    const inside = aInside ? connection.a : connection.b
    const outside = aInside ? connection.b : connection.a
    if (outside.deviceId !== current.deviceId) continue
    if (!isSamePartPath(outside.partPath, current.parentPath)) continue
    if (outside.portId === undefined) continue
    const parentPart = findResolvedPart(currentDevice, current.parentPath)
    if (parentPart === undefined) continue
    const port = findMechanicalPort(parentPart.definition, outside.portId)
    if (port === undefined || port.mount === undefined) continue
    if (port.mount.shape !== 'plane') continue
    let childAnchorLocal: Pose | null = null
    if (inside.portId !== undefined) {
      const childPort = findMechanicalPort(current.definition, inside.portId)
      if (childPort !== undefined) childAnchorLocal = childPort.local
    }
    if (childAnchorLocal === null) {
      const mountPort = listMountPorts(current.definition)[0]
      if (mountPort !== undefined) childAnchorLocal = mountPort.local
    }
    if (childAnchorLocal === null) continue
    return {
      parentPartLabel: formatPartPath(current.parentPath),
      portLocal: port.local,
      mount: port.mount,
      childAnchorLocal,
    }
  }
  return null
})

function setDraftsFromPose(pose: Pose): void {
  posX.value = pose.position[0]
  posY.value = pose.position[1]
  posZ.value = pose.position[2]
  const euler = formatEulerDegFromPose(pose)
  rotX.value = euler[0]
  rotY.value = euler[1]
  rotZ.value = euler[2]
}

function syncFromDesign(): void {
  const current = part.value
  if (current === undefined || current === null) return
  if (isRoot.value && device.value !== null) {
    setDraftsFromPose(device.value.instance.transform)
  } else {
    setDraftsFromPose(current.local)
  }
}

const resetSignature = computed(() => {
  const current = part.value
  const currentDevice = device.value
  if (current === undefined || current === null) return ''
  return JSON.stringify([
    props.store.design().devices.length,
    current.deviceId,
    current.path,
    current.local,
    current.definition.ref,
    current.override?.part?.parameters ?? null,
    currentDevice?.instance.transform ?? null,
  ])
})

watch(resetSignature, syncFromDesign, { immediate: true })

watch(
  () =>
    [
      selection.value.raw?.deviceId ?? '',
      selection.value.editablePath?.join('.') ?? '',
      selection.value.isRoot ? 'root' : 'part',
    ].join('|'),
  () => {
    feedback.value = null
    planeNote.value = null
    planeU.value = 0
    planeV.value = 0
    syncFromDesign()
  },
  { immediate: true },
)

const draftPose = computed<Pose>(() => {
  const rotation = eulerXYZToQuat(
    eulerDegToRad([rotX.value, rotY.value, rotZ.value]),
  )
  return {
    position: [posX.value, posY.value, posZ.value],
    rotation,
  }
})

interface PosePreview {
  commands: EditCommand[]
  updatedConnections: Connection[]
  worldPose: Pose
  error: string | null
}

const preview = computed<PosePreview | null>(() => {
  const current = part.value
  if (current === undefined || current === null) return null
  if (!canEditTarget.value) return null
  try {
    const design = props.store.design()
    const definitions = props.store.definitions()
    if (isRoot.value) {
      const result = previewDeviceMove(
        design,
        definitions,
        current.deviceId,
        draftPose.value,
      )
      return {
        commands: result.commands,
        updatedConnections: result.updatedConnections,
        worldPose: result.transform,
        error: null,
      }
    }
    if (current.path.length === 0) return null
    const result = previewPartPoseChange(
      design,
      definitions,
      current.deviceId,
      current.path,
      draftPose.value,
    )
    return {
      commands: result.commands,
      updatedConnections: result.updatedConnections,
      worldPose: result.worldPose,
      error: null,
    }
  } catch (caught) {
    return {
      commands: [],
      updatedConnections: [],
      worldPose: current.world,
      error: errorMessage(caught),
    }
  }
})

const canEditTarget = computed(() => {
  const current = part.value
  if (current === undefined || current === null) return false
  if (blockReason.value !== null) return false
  if (isRoot.value) return true
  if (current.path.length === 0) return false
  return current.editable && current.access !== 'sealed'
})

const disabled = computed(() => !canEditTarget.value)

const currentWorld = computed<Pose | null>(() => {
  const current = part.value
  if (current === undefined || current === null) return null
  if (isRoot.value) return device.value?.instance.transform ?? null
  return current.world
})

function locateOnPlane(): void {
  const info = planeInfo.value
  if (info === null) return
  try {
    const anchor = mountAnchorPose(info.portLocal, info.mount, {
      u: planeU.value,
      v: planeV.value,
    })
    const local = composePose(anchor, invertPose(info.childAnchorLocal))
    setDraftsFromPose(local)
    planeNote.value = `已按安装面偏移 (${formatNumber(planeU.value, 4)}, ${formatNumber(planeV.value, 4)}) m 更新局部位姿草稿`
  } catch (caught) {
    planeNote.value = null
    feedback.value = { ok: false, text: errorMessage(caught) }
  }
}

function resetDrafts(): void {
  planeNote.value = null
  planeU.value = 0
  planeV.value = 0
  feedback.value = null
  syncFromDesign()
}

function applyPose(): void {
  const currentPreview = preview.value
  if (currentPreview === null || currentPreview.commands.length === 0) return
  const outcome = props.store.runCommands(currentPreview.commands)
  if (!outcome.ok) {
    feedback.value = { ok: false, text: outcome.error ?? '位姿提交失败' }
    return
  }
  const count = currentPreview.updatedConnections.length
  feedback.value = {
    ok: true,
    text:
      count > 0
        ? `位姿已更新，并同步调整 ${count} 条关节锚点；${outcome.message ?? ''}`
        : `位姿已更新；${outcome.message ?? ''}`,
  }
  planeNote.value = null
  planeU.value = 0
  planeV.value = 0
}

function eulerLabel(name: string): string {
  return `${name} (°)`
}

function formatDraftWorld(): string {
  const world = preview.value?.worldPose ?? currentWorld.value
  return world === null ? '—' : formatPosition(world, 4)
}

function formatDraftQuat(): string {
  const rotation = preview.value?.worldPose.rotation ?? currentWorld.value?.rotation
  if (rotation === undefined) return '—'
  const euler = quatToEulerXYZ(rotation)
  return `${formatNumber((euler[0] * 180) / Math.PI, 1)}°, ${formatNumber((euler[1] * 180) / Math.PI, 1)}°, ${formatNumber((euler[2] * 180) / Math.PI, 1)}°`
}

function targetTitle(): string {
  const current = part.value
  if (current === undefined || current === null) return ''
  if (isRoot.value) return '整机位姿（世界坐标）'
  return `相对父级位姿 · ${formatPartPath(current.path)}`
}

function currentAxes(): string {
  const world = currentWorld.value
  if (world === null) return '—'
  const euler = formatEulerDegFromPose(world)
  return `${formatNumber(euler[0], 1)}°, ${formatNumber(euler[1], 1)}°, ${formatNumber(euler[2], 1)}°`
}

function planeBoundText(): string {
  const info = planeInfo.value
  if (info === null) return ''
  return `±${formatNumber(info.mount.width / 2, 4)} m × ±${formatNumber(info.mount.height / 2, 4)} m`
}
</script>

<template>
  <div class="rl-card">
    <div class="rl-card-title">
      <h4><Move3d :size="14" aria-hidden="true" /> {{ targetTitle() }}</h4>
      <span v-if="!canEditTarget && part && !blockReason" class="rl-badge">仅展示</span>
    </div>

    <template v-if="part && part.path.length > 0 || isRoot">
      <p v-if="blockReason" class="rl-muted">{{ blockReason }}</p>
      <template v-if="planeInfo && !isRoot">
        <div class="rl-plane-box">
          <span class="rl-section-title">
            <Ruler :size="13" aria-hidden="true" /> 安装面内定位（{{ planeInfo.parentPartLabel }}）
          </span>
          <p class="rl-muted">
            安装面 {{ formatNumber(planeInfo.mount.width * 1000, 1) }} ×
            {{ formatNumber(planeInfo.mount.height * 1000, 1) }} mm，可偏移
            {{ planeBoundText() }}。
          </p>
          <div class="rl-field-grid">
            <NumericField
              v-model="planeU"
              label="U 偏移 (m)"
              size="sm"
              :precision="4"
              :step="0.001"
              :min="-planeInfo.mount.width / 2"
              :max="planeInfo.mount.width / 2"
              :disabled="disabled"
            />
            <NumericField
              v-model="planeV"
              label="V 偏移 (m)"
              size="sm"
              :precision="4"
              :step="0.001"
              :min="-planeInfo.mount.height / 2"
              :max="planeInfo.mount.height / 2"
              :disabled="disabled"
            />
          </div>
          <UiButton
            size="sm"
            variant="secondary"
            :disabled="disabled"
            @click="locateOnPlane"
          >
            按安装面定位到草稿
          </UiButton>
          <p v-if="planeNote" class="rl-muted" role="status">{{ planeNote }}</p>
        </div>
      </template>

      <div class="rl-field-grid rl-field-grid--three">
        <NumericField
          v-model="posX"
          label="X (m)"
          size="sm"
          :precision="4"
          :step="0.001"
          :disabled="disabled"
        />
        <NumericField
          v-model="posY"
          label="Y (m)"
          size="sm"
          :precision="4"
          :step="0.001"
          :disabled="disabled"
        />
        <NumericField
          v-model="posZ"
          label="Z (m)"
          size="sm"
          :precision="4"
          :step="0.001"
          :disabled="disabled"
        />
        <NumericField
          v-model="rotX"
          :label="eulerLabel('RX')"
          size="sm"
          :precision="2"
          :step="1"
          :disabled="disabled"
        />
        <NumericField
          v-model="rotY"
          :label="eulerLabel('RY')"
          size="sm"
          :precision="2"
          :step="1"
          :disabled="disabled"
        />
        <NumericField
          v-model="rotZ"
          :label="eulerLabel('RZ')"
          size="sm"
          :precision="2"
          :step="1"
          :disabled="disabled"
        />
      </div>

      <dl class="rl-kv">
        <dt>当前世界位姿</dt>
        <dd>{{ currentWorld ? formatPosition(currentWorld, 4) : '—' }} · {{ currentAxes() }}</dd>
        <dt>草稿世界位姿</dt>
        <dd>
          {{ formatDraftWorld() }} · {{ formatDraftQuat() }}
          <span v-if="preview && preview.updatedConnections.length > 0" class="rl-badge">
            联动 {{ preview.updatedConnections.length }} 条关节锚点
          </span>
        </dd>
        <dt v-if="part && part.path.length > 0">局部坐标草稿</dt>
        <dd v-if="part && part.path.length > 0" class="rl-quat-readout">
          {{ formatPosition(draftPose, 4) }}
        </dd>
      </dl>

      <p v-if="preview && preview.error" class="rl-feedback is-error" role="alert">
        {{ preview.error }}
      </p>

      <div class="rl-action-row">
        <UiButton
          size="sm"
          variant="primary"
          :disabled="disabled || preview === null || preview.error !== null || preview.commands.length === 0"
          @click="applyPose"
        >
          应用位姿
        </UiButton>
        <UiButton size="sm" variant="ghost" :disabled="disabled" @click="resetDrafts">
          重置草稿
        </UiButton>
      </div>

      <p v-if="feedback" class="rl-feedback" :class="feedback.ok ? 'is-success' : 'is-error'" :role="feedback.ok ? 'status' : 'alert'">
        {{ feedback.text }}
      </p>
    </template>
    <p v-else class="rl-muted">选择设备或部件后可调整位姿与朝向。</p>
  </div>
</template>

<style scoped>
.rl-plane-box {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px;
  border: 1px dashed var(--ui-color-border);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
}
</style>
