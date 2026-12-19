<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  Check,
  Magnet,
  Plus,
  Trash2,
  Wrench,
  X,
} from 'lucide-vue-next'
import {
  NumericField,
  UiButton,
  UiCheckbox,
  UiCollapsible,
  UiReadonlyHint,
  UiSelect,
  UiTabs,
} from '@edu/ui'
import type {
  DeviceDefinition,
  JointSpec,
  PortSpec,
  Pose,
  Target,
} from '@edu/contracts'
import type { RobotLabStore } from '../store'
import {
  buildAddDeviceCommands,
  composePose,
  createJointConnection,
  createWireConnection,
  deviceInstance,
  listMechanicalPorts,
  listMountPorts,
  mountAnchorPose,
  poseFromPointAndAxis,
  solveManualAlignment,
  solveMountAlignment,
  uniqueConnectionId,
  uniqueDeviceId,
  type JointConnection,
  type MechanicalPortSpec,
  type PlaneOffset,
  type ResolvedMountTarget,
  type WireConnection,
} from '../assembly'
import {
  CATEGORY_META,
  classifyDefinition,
  definitionLabel,
  displayPartKey,
} from '../catalog'
import { formatPartPathLabel } from '../selection'
import {
  formatJoint,
  formatMount,
  formatNumber,
  formatPosition,
} from '../format'
import { errorMessage } from '../store'

const props = defineProps<{ store: RobotLabStore }>()

interface WireDraft {
  id: number
  sourcePortId: string
  targetPartKey: string
  targetPortId: string
}

interface SolutionResult {
  solution: {
    targetAnchorLocal: Pose
    sourceAnchorLocal: Pose
    sourcePose: Pose
    joint: JointSpec
  }
  connection: JointConnection
  deviceId: string
  targetPortId: string | null
  sourcePortId: string | null
}

interface SolutionState {
  result: SolutionResult | null
  error: string | null
}

const design = computed(() => props.store.design())
const resolvedDevices = computed(() => props.store.resolvedDevices())
const selection = computed(() => props.store.selectionContext())
const blockReason = computed(() => props.store.editBlockReason())
const policy = computed(() => props.store.policy())
const readonlyLabel = computed(() => {
  const snapshot = policy.value
  if (snapshot.readOnly) return '只读'
  if (snapshot.submitted) return '已提交'
  if (snapshot.lockHardware) return '硬件锁定'
  return '暂不可编辑'
})

const mode = ref<'snap' | 'manual'>('snap')
const modeTabs = [
  { id: 'snap', label: '智能吸附', icon: Magnet },
  { id: 'manual', label: '手动装配', icon: Wrench },
]

const sourceKey = ref('')
const sourceOptions = computed(() => {
  const definitions = props.store
    .definitions()
    .filter((definition) => listMechanicalPorts(definition).length > 0)
    .map((definition) => {
      const category = classifyDefinition(definition)
      return {
        definition,
        category,
        key: `${definition.ref.assetId}@${definition.ref.version}`,
        label: `${CATEGORY_META[category].label} · ${definitionLabel(definition)} (${definition.ref.assetId}@${definition.ref.version})`,
      }
    })
  definitions.sort((a, b) => {
    const order = CATEGORY_META[a.category].order - CATEGORY_META[b.category].order
    if (order !== 0) return order
    return a.label.localeCompare(b.label, 'zh-CN')
  })
  return definitions
})

const sourceOptionItems = computed(() =>
  sourceOptions.value.map((item) => ({ value: item.key, label: item.label })),
)

const sourceDefinition = computed<DeviceDefinition | null>(() => {
  const option = sourceOptions.value.find((item) => item.key === sourceKey.value)
  return option?.definition ?? null
})

const sourcePorts = computed<MechanicalPortSpec[]>(() =>
  sourceDefinition.value === null
    ? []
    : listMechanicalPorts(sourceDefinition.value),
)

const sourcePortId = ref('')
const sourcePortOptions = computed(() =>
  sourcePorts.value.map((port) => ({
    value: port.id,
    label:
      port.mount === undefined
        ? `${displayPartKey(port.id)} · 机械接口`
        : `${displayPartKey(port.id)} · ${formatMount(port.mount)}`,
  })),
)

const sourceElectricalPorts = computed<PortSpec[]>(() =>
  sourceDefinition.value === null
    ? []
    : sourceDefinition.value.ports.filter((port) => port.kind === 'electrical'),
)

const sourceElectricalOptions = computed(() =>
  sourceElectricalPorts.value.map((port) => ({
    value: port.id,
    label: `${port.id} · ${port.direction}`,
  })),
)

const sourcePort = computed<PortSpec | null>(
  () => sourcePorts.value.find((port) => port.id === sourcePortId.value) ?? null,
)

function defaultSourcePort(definition: DeviceDefinition): string {
  const ports = listMechanicalPorts(definition)
  const mountDefault = ports.find((port) => port.id === 'mount' && port.mount !== undefined)
  if (mountDefault !== undefined) return mountDefault.id
  const withMount = ports.find((port) => port.mount !== undefined)
  if (withMount !== undefined) return withMount.id
  return ports[0]?.id ?? ''
}

watch(
  sourceDefinition,
  (definition) => {
    sourcePortId.value = definition === null ? '' : defaultSourcePort(definition)
    wires.value = []
  },
  { immediate: true },
)

watch(
  () => props.store.state.libraryRef,
  (refValue) => {
    if (refValue === null) return
    const key = `${refValue.assetId}@${refValue.version}`
    if (sourceOptions.value.some((item) => item.key === key)) {
      sourceKey.value = key
    }
  },
  { immediate: true },
)

const targetDeviceId = ref('')
const deviceOptions = computed(() =>
  resolvedDevices.value.map((device) => ({
    value: device.instance.id,
    label: `${device.instance.id} · ${definitionLabel(device.root)}`,
  })),
)

const targetDevice = computed(() => {
  const found = resolvedDevices.value.find(
    (device) => device.instance.id === targetDeviceId.value,
  )
  return found ?? resolvedDevices.value[0] ?? null
})

const targetPartKey = ref('[]')

function pathToKey(path: readonly string[]): string {
  return JSON.stringify(path)
}

function keyToPath(key: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(key)
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) {
      return parsed
    }
  } catch {
    return null
  }
  return null
}

const targetParts = computed(() => {
  const device = targetDevice.value
  if (device === null) return []
  return device.parts.filter((part) => part.editable && !part.encapsulated)
})

const targetPartOptions = computed(() =>
  targetParts.value.map((part) => ({
    value: pathToKey(part.path),
    label:
      part.path.length === 0
        ? `整机根部件 · ${definitionLabel(part.definition)}`
        : `${formatPartPathLabel(part.path)} (${part.path.join('.')})`,
  })),
)

const targetPart = computed(() => {
  const device = targetDevice.value
  if (device === null) return null
  const path = keyToPath(targetPartKey.value)
  if (path === null) return null
  return (
    targetParts.value.find((part) => pathToKey(part.path) === pathToKey(path)) ?? null
  )
})

const targetMountPorts = computed(() =>
  targetPart.value === null ? [] : listMountPorts(targetPart.value.definition),
)

const targetMountOptions = computed(() =>
  targetMountPorts.value.map((port) => ({
    value: port.portId,
    label: `${port.portId} · ${formatMount(port.mount)}`,
  })),
)

const targetPortId = ref('')
const pendingTargetPort = ref<string | null>(null)

const targetMountPort = computed(
  () => targetMountPorts.value.find((port) => port.portId === targetPortId.value) ?? null,
)

const targetMount = computed<ResolvedMountTarget | null>(() => {
  const device = targetDevice.value
  const part = targetPart.value
  const mountPort = targetMountPort.value
  if (device === null || part === null || mountPort === null) return null
  return {
    deviceId: device.instance.id,
    partPath: [...part.path],
    partWorld: part.world,
    definition: part.definition,
    portId: mountPort.portId,
    local: mountPort.local,
    world: composePose(part.world, mountPort.local),
    mount: mountPort.mount,
  }
})

watch(
  () => [
    targetDevice.value?.instance.id ?? null,
    targetParts.value.map((part) => pathToKey(part.path)).join('|'),
  ] as const,
  () => {
    const device = targetDevice.value
    if (device === null) {
      targetPartKey.value = '[]'
      return
    }
    const options = targetParts.value.map((part) => pathToKey(part.path))
    if (!options.includes(targetPartKey.value)) {
      targetPartKey.value = options.includes('[]') ? '[]' : options[0] ?? '[]'
    }
  },
)

watch(
  () => [targetPartKey.value, targetMountPorts.value.map((port) => port.portId).join('|')] as const,
  () => {
    const ports = targetMountPorts.value
    if (pendingTargetPort.value !== null) {
      const pending = pendingTargetPort.value
      pendingTargetPort.value = null
      if (ports.some((port) => port.portId === pending)) {
        targetPortId.value = pending
        return
      }
    }
    if (!ports.some((port) => port.portId === targetPortId.value)) {
      const preferred = ports.find((port) => port.portId === 'mount') ?? ports[0]
      targetPortId.value = preferred?.portId ?? ''
    }
  },
  { immediate: true },
)

const selectionSyncKey = computed(() => {
  const raw = selection.value.raw
  if (raw === null) return ''
  return JSON.stringify([
    raw.deviceId,
    raw.partPath,
    raw.portId ?? null,
    selection.value.editablePath,
  ])
})

watch(
  () => [
    resolvedDevices.value.map((device) => device.instance.id).join('|'),
    props.store.experiment().robot?.instance.id ?? '',
  ] as const,
  () => {
    const ids = resolvedDevices.value.map((device) => device.instance.id)
    if (ids.includes(targetDeviceId.value)) return
    const robotId = props.store.experiment().robot?.instance.id
    if (robotId !== undefined && ids.includes(robotId)) {
      targetDeviceId.value = robotId
      return
    }
    const withParts = resolvedDevices.value.find((device) => device.root.parts.length > 0)
    targetDeviceId.value = withParts?.instance.id ?? ids[0] ?? ''
  },
  { immediate: true },
)

watch(
  selectionSyncKey,
  () => {
    const current = selection.value
    if (current.device === null || current.part === null) return
    targetDeviceId.value = current.device.instance.id
    targetPartKey.value = pathToKey(current.part.path)
    if (current.selectedPortId !== null) {
      pendingTargetPort.value = current.selectedPortId
    }
  },
  { immediate: true },
)

const planeU = ref(0)
const planeV = ref(0)
const planeKey = computed(() => {
  const mount = targetMount.value
  if (mount === null) return ''
  return `${mount.deviceId}|${mount.partPath.join('.')}|${mount.portId}`
})

watch(planeKey, () => {
  planeU.value = 0
  planeV.value = 0
})

const targetAnchorMode = ref<'port' | 'free'>('port')
const sourceAnchorMode = ref<'port' | 'free'>('port')
const targetFreeX = ref(0)
const targetFreeY = ref(0)
const targetFreeZ = ref(0)
const targetAxisX = ref(0)
const targetAxisY = ref(0)
const targetAxisZ = ref(1)
const sourceFreeX = ref(0)
const sourceFreeY = ref(0)
const sourceFreeZ = ref(0)
const sourceAxisX = ref(0)
const sourceAxisY = ref(0)
const sourceAxisZ = ref(1)
const manualJointKind = ref<'fixed' | 'revolute' | 'prismatic'>('fixed')
const limitsEnabled = ref(false)
const limitMin = ref(0)
const limitMax = ref(0)

const jointKindOptions = [
  { value: 'fixed', label: '固定关节' },
  { value: 'revolute', label: '旋转关节' },
  { value: 'prismatic', label: '滑动关节' },
]

function manualJointSpec(): JointSpec {
  if (manualJointKind.value === 'fixed') return { kind: 'fixed' }
  if (limitsEnabled.value) {
    return {
      kind: manualJointKind.value,
      limits: { min: limitMin.value, max: limitMax.value },
    }
  }
  return { kind: manualJointKind.value }
}

const solutionState = computed<SolutionState>(() => {
  const definition = sourceDefinition.value
  const mount = targetMount.value
  if (definition === null) return { result: null, error: null }
  if (mode.value === 'snap') {
    if (mount === null || sourcePort.value === null) return { result: null, error: null }
  }
  const device = targetDevice.value
  const part = targetPart.value
  if (device === null || part === null) return { result: null, error: null }
  try {
    let targetAnchorLocal: Pose
    let sourceAnchorLocal: Pose
    let joint: JointSpec
    let sourcePose: Pose
    let targetPortForConnection: string | null = null
    let sourcePortForConnection: string | null = null
    if (mode.value === 'snap') {
      if (mount === null || sourcePort.value === null) return { result: null, error: null }
      const offset: PlaneOffset | undefined =
        mount.mount.shape === 'plane'
          ? { u: planeU.value, v: planeV.value }
          : undefined
      const solved = solveMountAlignment({
        target: mount,
        sourceDefinition: definition,
        sourcePortId: sourcePort.value.id,
        ...(offset === undefined ? {} : { planeOffset: offset }),
      })
      targetAnchorLocal = solved.targetAnchorLocal
      sourceAnchorLocal = solved.sourceAnchorLocal
      joint = solved.joint
      sourcePose = solved.sourcePose
      targetPortForConnection = mount.portId
      sourcePortForConnection = sourcePort.value.id
    } else {
      if (targetAnchorMode.value === 'port') {
        if (mount === null) return { result: null, error: null }
        targetAnchorLocal = mountAnchorPose(mount.local, mount.mount)
        targetPortForConnection = mount.portId
      } else {
        targetAnchorLocal = poseFromPointAndAxis(
          [targetFreeX.value, targetFreeY.value, targetFreeZ.value],
          [targetAxisX.value, targetAxisY.value, targetAxisZ.value],
        )
      }
      if (sourceAnchorMode.value === 'port') {
        if (sourcePort.value === null) return { result: null, error: null }
        sourceAnchorLocal = sourcePort.value.local
        sourcePortForConnection = sourcePort.value.id
      } else {
        sourceAnchorLocal = poseFromPointAndAxis(
          [sourceFreeX.value, sourceFreeY.value, sourceFreeZ.value],
          [sourceAxisX.value, sourceAxisY.value, sourceAxisZ.value],
        )
      }
      const solved = solveManualAlignment({
        targetPartWorld: part.world,
        targetAnchorLocal,
        sourceAnchorLocal,
        joint: manualJointSpec(),
      })
      joint = solved.joint
      sourcePose = solved.sourcePose
    }
    const newDeviceId = uniqueDeviceId(design.value, definition.ref.assetId)
    const connectionBase = `${newDeviceId}:joint-${mount?.portId ?? 'manual'}`
    const connectionId = uniqueConnectionId(design.value, connectionBase)
    const connection = createJointConnection(
      connectionId,
      {
        deviceId: device.instance.id,
        partPath: [...part.path],
        ...(targetPortForConnection === null ? {} : { portId: targetPortForConnection }),
        local: targetAnchorLocal,
      },
      {
        deviceId: newDeviceId,
        partPath: [],
        ...(sourcePortForConnection === null ? {} : { portId: sourcePortForConnection }),
        local: sourceAnchorLocal,
      },
      joint,
    )
    return {
      result: {
        solution: {
          targetAnchorLocal,
          sourceAnchorLocal,
          sourcePose,
          joint,
        },
        connection,
        deviceId: newDeviceId,
        targetPortId: targetPortForConnection,
        sourcePortId: sourcePortForConnection,
      },
      error: null,
    }
  } catch (caught) {
    return { result: null, error: errorMessage(caught) }
  }
})

const solutionResult = computed(() => solutionState.value.result)
const previewError = computed(() => solutionState.value.error)
const previewSuppressed = ref(false)

const formSignature = computed(() =>
  JSON.stringify([
    sourceKey.value,
    sourcePortId.value,
    targetDeviceId.value,
    targetPartKey.value,
    targetPortId.value,
    mode.value,
    planeU.value,
    planeV.value,
    targetAnchorMode.value,
    sourceAnchorMode.value,
    targetFreeX.value,
    targetFreeY.value,
    targetFreeZ.value,
    targetAxisX.value,
    targetAxisY.value,
    targetAxisZ.value,
    sourceFreeX.value,
    sourceFreeY.value,
    sourceFreeZ.value,
    sourceAxisX.value,
    sourceAxisY.value,
    sourceAxisZ.value,
    manualJointKind.value,
    limitsEnabled.value,
    limitMin.value,
    limitMax.value,
  ]),
)

watch(formSignature, () => {
  previewSuppressed.value = false
  submitError.value = null
})

watch(
  () => [solutionResult.value, previewSuppressed.value] as const,
  ([result, suppressed]) => {
    if (result === null || suppressed) {
      if (props.store.state.previewOwner === 'assembly') {
        props.store.clearPreview('assembly')
      }
      return
    }
    props.store.showPreview('assembly', {
      deviceId: result.deviceId,
      pose: result.solution.sourcePose,
      connection: result.connection,
    })
  },
  { immediate: true },
)

const wiresOpen = ref(false)
const wires = ref<WireDraft[]>([])
let wireCounter = 1
const feedback = ref<{ ok: boolean; text: string } | null>(null)
const submitError = ref<string | null>(null)

function addWire(): void {
  wires.value.push({
    id: wireCounter,
    sourcePortId: sourceElectricalOptions.value[0]?.value ?? '',
    targetPartKey: targetPartKey.value,
    targetPortId: '',
  })
  wireCounter += 1
  wiresOpen.value = true
}

function removeWire(id: number): void {
  wires.value = wires.value.filter((wire) => wire.id !== id)
}

function targetWireParts() {
  const device = targetDevice.value
  if (device === null) return []
  return device.parts.filter((part) => part.editable && !part.encapsulated)
}

function wireTargetPartOptions() {
  return targetWireParts().map((part) => ({
    value: pathToKey(part.path),
    label:
      part.path.length === 0
        ? `整机根部件 · ${definitionLabel(part.definition)}`
        : `${formatPartPathLabel(part.path)} (${part.path.join('.')})`,
  }))
}

function wireTargetPortOptions(partKey: string) {
  const path = keyToPath(partKey)
  if (path === null) return []
  const part = targetWireParts().find(
    (candidate) => pathToKey(candidate.path) === pathToKey(path),
  )
  if (part === undefined) return []
  return part.definition.ports
    .filter((port) => port.kind === 'electrical')
    .map((port) => ({
      value: port.id,
      label: `${port.id} · ${port.direction}`,
    }))
}

function setWireSourcePort(wireId: number, value: string): void {
  const wire = wires.value.find((item) => item.id === wireId)
  if (wire !== undefined) wire.sourcePortId = value
}

function setWireTargetPart(wireId: number, value: string): void {
  const wire = wires.value.find((item) => item.id === wireId)
  if (wire === undefined) return
  wire.targetPartKey = value
  wire.targetPortId = wireTargetPortOptions(value)[0]?.value ?? ''
}

function setWireTargetPort(wireId: number, value: string): void {
  const wire = wires.value.find((item) => item.id === wireId)
  if (wire !== undefined) wire.targetPortId = value
}

function buildWireConnections(
  newDeviceId: string,
  reserved: Set<string>,
): WireConnection[] {
  const result: WireConnection[] = []
  const device = targetDevice.value
  if (device === null) {
    if (wires.value.length > 0) throw new Error('缺少目标设备')
    return result
  }
  for (const wire of wires.value) {
    if (wire.sourcePortId === '' || wire.targetPortId === '') {
      throw new Error('请补全同批接线的源端口与目标端口，或移除该行')
    }
    const path = keyToPath(wire.targetPartKey)
    if (path === null) throw new Error('同批接线的目标部件无效')
    const part = targetWireParts().find(
      (candidate) => pathToKey(candidate.path) === pathToKey(path),
    )
    if (part === undefined) throw new Error('同批接线的目标部件不存在')
    const sourcePort = sourceElectricalPorts.value.find(
      (port) => port.id === wire.sourcePortId,
    )
    if (sourcePort === undefined) throw new Error(`源部件没有电气端口 ${wire.sourcePortId}`)
    const targetPort = part.definition.ports.find(
      (port) => port.id === wire.targetPortId && port.kind === 'electrical',
    )
    if (targetPort === undefined) throw new Error(`目标部件没有电气端口 ${wire.targetPortId}`)
    const base = `w-${newDeviceId}-${wire.sourcePortId}-${device.instance.id}-${path.join('-') || 'root'}-${wire.targetPortId}`
    const connectionId = uniqueConnectionId(design.value, base, reserved)
    reserved.add(connectionId)
    result.push(
      createWireConnection(
        connectionId,
        { deviceId: newDeviceId, partPath: [], portId: wire.sourcePortId },
        {
          deviceId: device.instance.id,
          partPath: [...path],
          portId: wire.targetPortId,
        },
      ),
    )
  }
  return result
}

function confirmAssembly(): void {
  const result = solutionResult.value
  const definition = sourceDefinition.value
  if (result === null || definition === null) {
    submitError.value = previewError.value ?? '请补全装配源与目标安装位'
    return
  }
  submitError.value = null
  feedback.value = null
  try {
    const reserved = new Set<string>([result.connection.id])
    const wireConnections = buildWireConnections(result.deviceId, reserved)
    const device = deviceInstance(
      result.deviceId,
      definition,
      result.solution.sourcePose,
    )
    const commands = buildAddDeviceCommands({
      device,
      joint: result.connection,
      wires: wireConnections,
    })
    const outcome = props.store.runCommands(commands)
    if (!outcome.ok) {
      submitError.value = outcome.error ?? '装配提交失败'
      return
    }
    const addedId = result.deviceId
    feedback.value = {
      ok: true,
      text: `已装配 ${definitionLabel(definition)}（${addedId}），含 ${commands.length} 条编辑命令；${outcome.message ?? ''}`,
    }
    wires.value = []
    previewSuppressed.value = true
    props.store.clearPreview('assembly')
  } catch (caught) {
    submitError.value = errorMessage(caught)
  }
}

function cancelPreview(): void {
  previewSuppressed.value = true
  props.store.clearPreview('assembly')
  submitError.value = null
  feedback.value = { ok: true, text: '已取消本地装配预览' }
}

function makeTargetPreview(target: Target): string {
  return `${target.deviceId} › ${formatPartPathLabel(target.partPath)}`
}

const planeMount = computed(() => {
  const mount = targetMount.value?.mount
  return mount !== undefined && mount.shape === 'plane' ? mount : null
})

function wireTargetPortsFor(partKey: string) {
  return wireTargetPortOptions(partKey)
}

onBeforeUnmount(() => {
  props.store.clearPreview('assembly')
})
</script>

<template>
  <div class="rl-panel">
    <UiReadonlyHint
      v-if="blockReason"
      :label="readonlyLabel"
      :message="`${blockReason}；仍可查看安装位与本地预览。`"
    />

    <UiTabs
      :model-value="mode"
      :tabs="modeTabs"
      size="sm"
      aria-label="装配方式"
      @update:model-value="mode = $event === 'manual' ? 'manual' : 'snap'"
    />

    <div class="rl-scroll">
      <div class="rl-card">
        <div class="rl-card-title">
          <h4>装配源部件</h4>
          <span v-if="sourceDefinition" class="rl-badge">
            {{ CATEGORY_META[classifyDefinition(sourceDefinition)].label }}
          </span>
        </div>
        <UiSelect
          v-model="sourceKey"
          label="零件库部件"
          size="sm"
          :options="sourceOptionItems"
          placeholder="选择要装配的部件…"
        />
        <UiSelect
          v-if="sourceDefinition"
          v-model="sourcePortId"
          label="源锚点接口"
          size="sm"
          :options="sourcePortOptions"
          :disabled="sourcePortOptions.length === 0"
        />
        <p v-if="sourceDefinition" class="rl-muted">
          {{ definitionLabel(sourceDefinition) }} ·
          {{ sourceDefinition.ref.assetId }}@{{ sourceDefinition.ref.version }}
        </p>
      </div>

      <div class="rl-card">
        <div class="rl-card-title">
          <h4>目标安装位</h4>
          <span v-if="targetMount" class="rl-badge is-accent">
            {{ targetMount.deviceId }} › {{ targetMount.partPath.length > 0 ? formatPartPathLabel(targetMount.partPath) : '整机' }}.{{ targetMount.portId }}
          </span>
        </div>
        <UiSelect
          :model-value="targetDeviceId || targetDevice?.instance.id || ''"
          label="目标设备"
          size="sm"
          :options="deviceOptions"
          :disabled="deviceOptions.length === 0"
          @update:model-value="targetDeviceId = $event"
        />
        <UiSelect
          v-model="targetPartKey"
          label="目标部件"
          size="sm"
          :options="targetPartOptions"
          :disabled="targetPartOptions.length === 0"
        />
        <UiSelect
          v-model="targetPortId"
          label="目标机械安装位"
          size="sm"
          :options="targetMountOptions"
          :placeholder="targetMountOptions.length === 0 ? '该部件无吸附安装位，可改用手动装配' : '选择安装位…'"
          :disabled="targetMountOptions.length === 0"
        />
        <p v-if="targetPart" class="rl-muted">
          目标定义：{{ definitionLabel(targetPart.definition) }} ·
          {{ targetPart.definition.ref.assetId }}@{{ targetPart.definition.ref.version }}
        </p>
        <p v-if="selection.accessNote" class="rl-muted">{{ selection.accessNote }}</p>
      </div>

      <div class="rl-card">
        <div class="rl-card-title">
          <h4>{{ mode === 'snap' ? '吸附对齐' : '手动锚点与关节' }}</h4>
          <span class="rl-badge">{{ mode === 'snap' ? '吸附' : '手动' }}</span>
        </div>

        <template v-if="mode === 'snap'">
          <p v-if="targetMount === null" class="rl-muted">
            请选择带机械安装位的目标部件与安装位。
          </p>
          <template v-else>
            <p class="rl-muted">
              目标安装位：{{ targetMount.portId }} · {{ formatMount(targetMount.mount) }}。
              按两端锚点坐标系重合求解部件位姿。
            </p>
            <div v-if="planeMount" class="rl-plane-box">
              <span class="rl-section-title">安装面内定位</span>
              <p class="rl-muted">
                面尺寸 {{ formatNumber(planeMount.width * 1000, 1) }} ×
                {{ formatNumber(planeMount.height * 1000, 1) }} mm，偏移范围
                ±{{ formatNumber(planeMount.width / 2, 4) }} m ×
                ±{{ formatNumber(planeMount.height / 2, 4) }} m。
              </p>
              <div class="rl-field-grid">
                <NumericField
                  v-model="planeU"
                  label="U 偏移 (m)"
                  size="sm"
                  :precision="4"
                  :step="0.001"
                  :min="-planeMount.width / 2"
                  :max="planeMount.width / 2"
                />
                <NumericField
                  v-model="planeV"
                  label="V 偏移 (m)"
                  size="sm"
                  :precision="4"
                  :step="0.001"
                  :min="-planeMount.height / 2"
                  :max="planeMount.height / 2"
                />
              </div>
            </div>
          </template>
        </template>

        <template v-else>
          <UiTabs
            :model-value="targetAnchorMode"
            :tabs="[
              { id: 'port', label: '目标端口锚点' },
              { id: 'free', label: '目标自由锚点' },
            ]"
            variant="pill"
            size="sm"
            aria-label="目标锚点方式"
            @update:model-value="targetAnchorMode = $event as 'port' | 'free'"
          />
          <div v-if="targetAnchorMode === 'free'" class="rl-field-grid rl-field-grid--three">
            <NumericField v-model="targetFreeX" label="X (m)" size="sm" :precision="4" :step="0.001" />
            <NumericField v-model="targetFreeY" label="Y (m)" size="sm" :precision="4" :step="0.001" />
            <NumericField v-model="targetFreeZ" label="Z (m)" size="sm" :precision="4" :step="0.001" />
            <NumericField v-model="targetAxisX" label="轴 X" size="sm" :precision="3" :step="0.1" />
            <NumericField v-model="targetAxisY" label="轴 Y" size="sm" :precision="3" :step="0.1" />
            <NumericField v-model="targetAxisZ" label="轴 Z" size="sm" :precision="3" :step="0.1" />
          </div>
          <p v-else class="rl-muted">使用目标机械安装位的端口原点与安装面/点作为锚点。</p>

          <UiTabs
            :model-value="sourceAnchorMode"
            :tabs="[
              { id: 'port', label: '源端口锚点' },
              { id: 'free', label: '源自由锚点' },
            ]"
            variant="pill"
            size="sm"
            aria-label="源锚点方式"
            @update:model-value="sourceAnchorMode = $event as 'port' | 'free'"
          />
          <div v-if="sourceAnchorMode === 'free'" class="rl-field-grid rl-field-grid--three">
            <NumericField v-model="sourceFreeX" label="X (m)" size="sm" :precision="4" :step="0.001" />
            <NumericField v-model="sourceFreeY" label="Y (m)" size="sm" :precision="4" :step="0.001" />
            <NumericField v-model="sourceFreeZ" label="Z (m)" size="sm" :precision="4" :step="0.001" />
            <NumericField v-model="sourceAxisX" label="轴 X" size="sm" :precision="3" :step="0.1" />
            <NumericField v-model="sourceAxisY" label="轴 Y" size="sm" :precision="3" :step="0.1" />
            <NumericField v-model="sourceAxisZ" label="轴 Z" size="sm" :precision="3" :step="0.1" />
          </div>
          <p v-else class="rl-muted">使用源部件的机械端口作为锚点，局部 +Z 对齐选定轴。</p>

          <UiSelect
            :model-value="manualJointKind"
            label="关节类型"
            size="sm"
            :options="jointKindOptions"
            @update:model-value="manualJointKind = $event === 'revolute' ? 'revolute' : $event === 'prismatic' ? 'prismatic' : 'fixed'"
          />
          <template v-if="manualJointKind !== 'fixed'">
            <UiCheckbox v-model="limitsEnabled" label="设置关节限位" />
            <div v-if="limitsEnabled" class="rl-field-grid">
              <NumericField
                v-model="limitMin"
                :label="`下限 (${manualJointKind === 'revolute' ? 'rad' : 'm'})`"
                size="sm"
                :precision="3"
                :step="0.1"
              />
              <NumericField
                v-model="limitMax"
                :label="`上限 (${manualJointKind === 'revolute' ? 'rad' : 'm'})`"
                size="sm"
                :precision="3"
                :step="0.1"
              />
            </div>
          </template>
        </template>
      </div>

      <div class="rl-card">
        <UiCollapsible v-model="wiresOpen" title="同批接线（可选）" dense>
          <div class="rl-wire-stack">
            <UiButton
              size="sm"
              variant="secondary"
              :disabled="sourceElectricalPorts.length === 0"
              @click="addWire"
            >
              <Plus :size="13" aria-hidden="true" />
              添加导线
            </UiButton>
            <p v-if="sourceElectricalPorts.length === 0" class="rl-muted">
              源部件没有电气端口。
            </p>
            <div v-for="wire in wires" :key="wire.id" class="rl-wire-row">
              <UiSelect
                :model-value="wire.sourcePortId"
                label="源电气端口"
                size="sm"
                :options="sourceElectricalOptions"
                @update:model-value="setWireSourcePort(wire.id, $event)"
              />
              <UiSelect
                :model-value="wire.targetPartKey"
                label="目标部件"
                size="sm"
                :options="wireTargetPartOptions()"
                @update:model-value="setWireTargetPart(wire.id, $event)"
              />
              <UiSelect
                :model-value="wire.targetPortId"
                label="目标电气端口"
                size="sm"
                :options="wireTargetPortsFor(wire.targetPartKey)"
                placeholder="选择端口…"
                @update:model-value="setWireTargetPort(wire.id, $event)"
              />
              <UiButton size="sm" variant="ghost" @click="removeWire(wire.id)">
                <Trash2 :size="13" aria-hidden="true" />
                移除
              </UiButton>
            </div>
          </div>
        </UiCollapsible>
      </div>

      <div class="rl-card rl-preview-card">
        <div class="rl-card-title">
          <h4>本地预览</h4>
          <span v-if="solutionResult" class="rl-badge is-accent">
            {{ solutionResult.deviceId }}
          </span>
        </div>
        <template v-if="solutionResult">
          <dl class="rl-kv">
            <dt>新设备 ID</dt>
            <dd>{{ solutionResult.deviceId }}</dd>
            <dt>连接 ID</dt>
            <dd>{{ solutionResult.connection.id }}</dd>
            <dt>目标锚点</dt>
            <dd>
              {{ solutionResult.targetPortId ?? '自由锚点' }} @
              {{ formatPosition(solutionResult.solution.targetAnchorLocal, 4) }}
            </dd>
            <dt>源锚点</dt>
            <dd>
              {{ solutionResult.sourcePortId ?? '自由锚点' }} @
              {{ formatPosition(solutionResult.solution.sourceAnchorLocal, 4) }}
            </dd>
            <dt>求解位姿</dt>
            <dd>{{ formatPosition(solutionResult.solution.sourcePose, 4) }}</dd>
            <dt>关节约束</dt>
            <dd>{{ formatJoint(solutionResult.solution.joint) }}</dd>
            <dt>同批导线</dt>
            <dd>{{ wires.length }} 条</dd>
          </dl>
          <p class="rl-muted">
            目标对象：{{ targetDevice ? makeTargetPreview({ deviceId: targetDevice.instance.id, partPath: targetPart?.path ?? [] }) : '—' }}
          </p>
        </template>
        <p v-else class="rl-muted">
          {{ previewError ?? '选择源部件、目标安装位后显示本地预览与三维候选姿态。' }}
        </p>

        <div class="rl-action-row">
          <UiButton
            size="sm"
            variant="primary"
            :disabled="blockReason !== null || solutionResult === null"
            :title="blockReason ?? '将设备、关节与同批接线一次提交'"
            @click="confirmAssembly"
          >
            <Check :size="14" aria-hidden="true" />
            确认装配
          </UiButton>
          <UiButton size="sm" variant="secondary" @click="cancelPreview">
            <X :size="13" aria-hidden="true" />
            取消预览
          </UiButton>
        </div>
        <p v-if="submitError" class="rl-feedback is-error" role="alert">{{ submitError }}</p>
        <p v-if="feedback" class="rl-feedback" :class="feedback.ok ? 'is-success' : 'is-error'" :role="feedback.ok ? 'status' : 'alert'">
          {{ feedback.text }}
        </p>
      </div>
    </div>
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

.rl-wire-stack {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rl-wire-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
}

.rl-preview-card {
  border-color: var(--ui-color-border);
}
</style>
