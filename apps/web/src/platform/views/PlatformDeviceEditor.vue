<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import type {
  AssemblyConnection,
  AssetRef,
  ColliderSpec,
  Connection,
  Depth,
  DeviceAsset,
  DeviceDefinition,
  DeviceDraft,
  DevicePublication,
  JointSpec,
  PartSpec,
  PortSpec,
  Pose,
  RunFrame,
  Target,
} from '@edu/contracts'
import { DEPTHS, deviceElectricalIssue } from '@edu/contracts'
import {
  assetRef as officialAssetRef,
  behaviors,
  definitions,
  electricals,
  electricalParameterKeys,
  libraries,
  mechanicals,
} from '@edu/assets'
import {
  ArrowLeft,
  CircleCheck,
  CloudUpload,
  Crosshair,
  FileUp,
  Plus,
  Rocket,
  Trash2,
} from 'lucide-vue-next'
import {
  NumericField,
  UiButton,
  UiBusyState,
  UiCheckbox,
  UiErrorState,
  UiInput,
  UiSaveStatus,
  UiSelect,
  UiTabs,
  UiTextarea,
} from '@edu/ui'
import type { SaveStatus, UiSelectOption, UiTabItem } from '@edu/ui'
import { errorMessage, request } from '../../api'
import { createPlatformAssetCatalog, listPlatformAssets, type PlatformAssetCatalog } from '../asset-catalog'
import DeviceViewport from '../components/DeviceViewport.vue'
import DeviceTestBench from '../components/DeviceTestBench.vue'
import DeviceAssemblyEditor from '../components/DeviceAssemblyEditor.vue'
import DeviceColliderEditor from '../components/DeviceColliderEditor.vue'
import DeviceParametersEditor from '../components/DeviceParametersEditor.vue'
import JointEditor from '../components/JointEditor.vue'
import PoseEditor from '../components/PoseEditor.vue'
import { clonePose, identityPose } from '../pose'
import {
  DRAFT_DEVICE_ID,
  buildDraftDefinition,
  buildDraftDesign,
} from '../device-scene'
import {
  assetRefKey,
  cloneValue,
  makeRequestId,
  parseAssetRefKey,
} from '../shared'

type RightTab = 'ports' | 'parts' | 'models' | 'params' | 'notes'
type Selection =
  | { kind: 'device' }
  | { kind: 'port'; portId: string }
  | { kind: 'part'; partKey: string }
type ModelField = 'behavior' | 'electrical' | 'mechanical'
type MechanicalPort = Extract<PortSpec, { kind: 'mechanical' }>
type Mount = NonNullable<MechanicalPort['mount']>

const props = defineProps<{
  id: string
}>()

const router = useRouter()

const DEPTH_LABELS: Record<Depth, string> = {
  basic: '基础',
  standard: '标准',
  advanced: '进阶',
}
const depthOptions: readonly UiSelectOption<Depth>[] = DEPTHS.map((depth) => ({
  value: depth,
  label: DEPTH_LABELS[depth],
}))

const ACCESS_LABELS: Record<PartSpec['access'], string> = {
  assembly: '可拆装',
  replaceable: '可替换',
  sealed: '封装',
}
const accessOptions: readonly UiSelectOption<PartSpec['access']>[] = [
  { value: 'assembly', label: ACCESS_LABELS.assembly },
  { value: 'replaceable', label: ACCESS_LABELS.replaceable },
  { value: 'sealed', label: ACCESS_LABELS.sealed },
]
const portKindOptions: readonly UiSelectOption<'electrical' | 'mechanical'>[] = [
  { value: 'electrical', label: '电气端口' },
  { value: 'mechanical', label: '机械端口' },
]
const directionOptions: readonly UiSelectOption<PortSpec['direction']>[] = [
  { value: 'in', label: '输入' },
  { value: 'out', label: '输出' },
  { value: 'both', label: '双向' },
  { value: 'passive', label: '无源' },
]
const mountShapeOptions: readonly UiSelectOption<'point' | 'plane'>[] = [
  { value: 'point', label: '安装点' },
  { value: 'plane', label: '安装面' },
]

const catalog = shallowRef<PlatformAssetCatalog | null>(null)

/* ------------------------------- 草稿数据 ------------------------------- */

const loading = ref(true)
const loadError = ref('')
const draft = ref<DeviceDraft | null>(null)
const revision = ref(0)
const savedJson = ref('')
const published = ref<AssetRef | null>(null)
const saving = ref(false)
const saveError = ref('')
const publishing = ref(false)
const publishError = ref('')
const publishRequestId = ref(makeRequestId('device-publish'))
const publication = ref<DevicePublication | null>(null)

let pollToken = 0
let pollTimer: number | undefined
let pollResolve: (() => void) | null = null

const dirty = computed(() => draft.value !== null && JSON.stringify(draft.value) !== savedJson.value)
const saveStatus = computed<SaveStatus>(() => {
  if (saving.value) return 'saving'
  if (saveError.value) return 'error'
  return dirty.value ? 'unsaved' : 'saved'
})

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const [result, assets] = await Promise.all([
      request('GET /platform/devices/:id', undefined, { id: props.id }),
      createPlatformAssetCatalog(),
    ])
    await assets.prepareDevices(result.content.definition.parts.map(part => part.definition))
    catalog.value = assets
    newPartDefinitionKey.value = assets.deviceOptions()[0].value
    draft.value = cloneValue(result.content)
    revision.value = result.revision
    savedJson.value = JSON.stringify(result.content)
    published.value = result.published ?? null
    publishRequestId.value = makeRequestId('device-publish')
  } catch (cause) {
    loadError.value = errorMessage(cause)
  } finally {
    loading.value = false
  }
}

async function saveDraft(): Promise<boolean> {
  if (!draft.value || saving.value) return false
  saving.value = true
  saveError.value = ''
  const payload = cloneValue(draft.value)
  try {
    const ack = await request(
      'PUT /platform/devices/:id',
      { expectedRevision: revision.value, content: payload },
      { id: props.id },
    )
    revision.value = ack.revision
    savedJson.value = JSON.stringify(payload)
    publishRequestId.value = makeRequestId('device-publish')
    return true
  } catch (cause) {
    saveError.value = errorMessage(cause)
    return false
  } finally {
    saving.value = false
  }
}

function cancelPolling() {
  pollToken += 1
  if (pollTimer !== undefined) {
    window.clearTimeout(pollTimer)
    pollTimer = undefined
  }
  if (pollResolve) {
    const resolve = pollResolve
    pollResolve = null
    resolve()
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    pollResolve = resolve
    pollTimer = window.setTimeout(() => {
      pollTimer = undefined
      pollResolve = null
      resolve()
    }, ms)
  })
}

async function pollPublication(jobId: string, token: number) {
  try {
    while (token === pollToken) {
      const result = await request('GET /platform/device-publications/:id', undefined, { id: jobId })
      if (token !== pollToken) return
      publication.value = result
      if (result.status === 'completed') {
        published.value = result.ref
        publishing.value = false
        return
      }
      if (result.status === 'failed') {
        publishError.value = result.message
        publishRequestId.value = makeRequestId('device-publish')
        publishing.value = false
        return
      }
      await wait(1000)
    }
  } catch (cause) {
    if (token !== pollToken) return
    publishError.value = errorMessage(cause)
    publishing.value = false
  }
}

async function publish() {
  if (publishing.value || !draft.value) return
  publishing.value = true
  publishError.value = ''
  publication.value = null
  try {
    if (dirty.value) {
      const saved = await saveDraft()
      if (!saved) {
        publishError.value = '草稿保存失败，未提交发布'
        publishing.value = false
        return
      }
    }
    if (dirty.value) {
      publishError.value = '保存期间草稿发生变化，请确认保存结果后再发布'
      publishing.value = false
      return
    }
    const { jobId } = await request(
      'POST /platform/devices/:id/publish',
      { expectedRevision: revision.value, requestId: publishRequestId.value },
      { id: props.id },
    )
    cancelPolling()
    const token = pollToken
    await pollPublication(jobId, token)
  } catch (cause) {
    publishError.value = errorMessage(cause)
    publishing.value = false
  }
}

function updateTitle(value: string) {
  if (draft.value) draft.value.title = value
}

function updateDescription(value: string) {
  if (draft.value) draft.value.description = value
}

/* ------------------------------- 预览设计 ------------------------------- */

const previewDepth = ref<Depth>('standard')
const testConnections = ref<Connection[]>([])
const latestFrame = ref<RunFrame | null>(null)
const selected = ref<Selection | null>(null)
const pickMode = ref<'select' | 'calibrate'>('select')

const draftDefinition = computed<DeviceDefinition | null>(() =>
  draft.value ? buildDraftDefinition(draft.value, props.id) : null,
)
const sceneDefinitions = computed<DeviceDefinition[]>(() => {
  if (!draftDefinition.value) return []
  return [...catalog.value!.definitions(), draftDefinition.value]
})
const previewDesign = computed(() =>
  draftDefinition.value
    ? buildDraftDesign(draftDefinition.value, previewDepth.value, sceneDefinitions.value, testConnections.value)
    : null,
)
const highlightTarget = computed<Target | null>(() => {
  const current = selected.value
  if (!current) return null
  if (current.kind === 'port') {
    return { deviceId: DRAFT_DEVICE_ID, partPath: [], portId: current.portId }
  }
  if (current.kind === 'part') {
    return { deviceId: DRAFT_DEVICE_ID, partPath: [current.partKey] }
  }
  return { deviceId: DRAFT_DEVICE_ID, partPath: [] }
})
const canCalibrate = computed(
  () => selected.value?.kind === 'port' || selected.value?.kind === 'part',
)
const calibrateHint = computed(() => {
  const current = selected.value
  if (current?.kind === 'port') return `端口 ${current.portId}`
  if (current?.kind === 'part') return `部件 ${current.partKey}`
  return ''
})

function selectPort(portId: string) {
  selected.value = { kind: 'port', portId }
}

function selectPart(partKey: string) {
  selected.value = { kind: 'part', partKey }
}

function toggleCalibrate() {
  if (pickMode.value === 'calibrate') {
    pickMode.value = 'select'
    return
  }
  if (canCalibrate.value) {
    pickMode.value = 'calibrate'
    rightTab.value = selected.value?.kind === 'part' ? 'parts' : 'ports'
  }
}

function applyCalibration(local: Pose) {
  const current = selected.value
  if (!draft.value || !current) return
  if (current.kind === 'port') {
    const index = draft.value.definition.ports.findIndex((port) => port.id === current.portId)
    if (index >= 0) {
      setPortLocal(index, local)
    }
    return
  }
  if (current.kind === 'part') {
    const index = draft.value.definition.parts.findIndex((part) => part.key === current.partKey)
    if (index >= 0) {
      setPartLocal(index, local)
    }
  }
}

function onViewportPick(hit: { target: Target; world: Pose } | null) {
  if (!hit) return
  if (pickMode.value === 'calibrate') {
    // 预览设备固定在世界原点，根端口和直属部件都使用设备坐标。
    applyCalibration(hit.world)
    pickMode.value = 'select'
    return
  }
  if (hit.target.partPath.length === 0 && hit.target.portId) {
    const exists = draft.value?.definition.ports.some((port) => port.id === hit.target.portId)
    if (exists) {
      selectPort(hit.target.portId)
      rightTab.value = 'ports'
      return
    }
  }
  if (hit.target.partPath.length > 0) {
    const key = hit.target.partPath[0]
    if (draft.value?.definition.parts.some((part) => part.key === key)) {
      selectPart(key)
      rightTab.value = 'parts'
      return
    }
  }
  selected.value = { kind: 'device' }
}

function locateTarget(target: Target) {
  if (target.portId) {
    selectPort(target.portId)
    rightTab.value = 'ports'
    return
  }
  if (target.partPath.length > 0) {
    selectPart(target.partPath[0])
    rightTab.value = 'parts'
    return
  }
  selected.value = { kind: 'device' }
}

function locateFailedPart() {
  const result = publication.value
  if (result?.status === 'failed' && result.partPath && result.partPath.length > 0) {
    const key = result.partPath[0]
    selectPart(key)
    rightTab.value = 'parts'
  }
}

/* --------------------------------- 端口 --------------------------------- */

const rightTab = ref<RightTab>('ports')
const rightTabs = computed<UiTabItem[]>(() => [
  { id: 'ports', label: '端口', badge: draft.value?.definition.ports.length ?? 0 },
  { id: 'parts', label: '部件', badge: draft.value?.definition.parts.length ?? 0 },
  { id: 'models', label: '模型' },
  { id: 'params', label: '参数' },
  { id: 'notes', label: '说明' },
])

function clonePort(port: PortSpec): PortSpec {
  if (port.kind === 'electrical') {
    const next: PortSpec = {
      id: port.id,
      local: clonePose(port.local),
      direction: port.direction,
      kind: 'electrical',
    }
    if (port.unit !== undefined) next.unit = port.unit
    return next
  }
  const next: PortSpec = {
    id: port.id,
    local: clonePose(port.local),
    direction: port.direction,
    kind: 'mechanical',
  }
  if (port.unit !== undefined) next.unit = port.unit
  if (port.mount) next.mount = cloneValue(port.mount)
  return next
}

function mutatePort(index: number, updater: (port: PortSpec) => void) {
  if (!draft.value) return
  const ports = [...draft.value.definition.ports]
  const next = clonePort(ports[index])
  updater(next)
  ports[index] = next
  draft.value.definition.ports = ports
}

function setAssemblyConnections(connections: AssemblyConnection[]) {
  const definition = draft.value!.definition
  if (connections.length) definition.assemblyConnections = connections
  else delete definition.assemblyConnections
}

function setPortId(index: number, value: string) {
  const port = draft.value?.definition.ports[index]
  if (!port) return
  const previous = port.id
  mutatePort(index, (next) => {
    next.id = value
  })
  if (selected.value?.kind === 'port' && selected.value.portId === previous) {
    selected.value = { kind: 'port', portId: value }
  }
  for (const connection of [...draft.value!.definition.assemblyConnections ?? [], ...testConnections.value]) {
    for (const endpoint of [connection.a, connection.b]) {
      if (endpoint.partPath.length === 0 && endpoint.portId === previous) endpoint.portId = value
    }
  }
}

function changePortKind(index: number, kind: 'electrical' | 'mechanical') {
  if (!draft.value) return
  const ports = [...draft.value.definition.ports]
  const current = ports[index]
  if (current.kind === kind) return
  const next: PortSpec = { id: current.id, local: current.local, direction: current.direction, kind }
  if (current.unit !== undefined) next.unit = current.unit
  ports[index] = next
  draft.value.definition.ports = ports
  removePortConnections(current.id)
}

function setPortDirection(index: number, direction: PortSpec['direction']) {
  mutatePort(index, (port) => {
    port.direction = direction
  })
}

function setPortUnit(index: number, value: string) {
  mutatePort(index, (port) => {
    if (value.trim()) port.unit = value.trim()
    else delete port.unit
  })
}

function setPortLocal(index: number, pose: Pose) {
  mutatePort(index, (port) => {
    port.local = clonePose(pose)
  })
}

function setPortMount(index: number, mount: Mount | null) {
  mutatePort(index, (port) => {
    if (port.kind !== 'mechanical') return
    if (mount) port.mount = mount
    else delete port.mount
  })
}

function togglePortMount(index: number, enabled: boolean) {
  setPortMount(
    index,
    enabled
      ? { shape: 'point', joint: { kind: 'fixed' } }
      : null,
  )
}

function setMountShape(index: number, shape: 'point' | 'plane') {
  const port = draft.value?.definition.ports[index]
  if (!port || port.kind !== 'mechanical' || !port.mount) return
  if (port.mount.shape === shape) return
  const joint = cloneValue(port.mount.joint)
  if (shape === 'plane') {
    setPortMount(index, { shape: 'plane', width: 0.02, height: 0.02, joint })
  } else {
    setPortMount(index, { shape: 'point', joint })
  }
}

function mutateMount(index: number, updater: (mount: Mount) => void) {
  mutatePort(index, (port) => {
    if (port.kind !== 'mechanical' || !port.mount) return
    const mount = cloneValue(port.mount)
    updater(mount as Mount)
    port.mount = mount
  })
}

function updatePlaneSize(index: number, side: 'width' | 'height', value: number) {
  const port = draft.value?.definition.ports[index]
  if (!port || port.kind !== 'mechanical' || !port.mount || port.mount.shape !== 'plane') return
  const width = side === 'width' ? value : port.mount.width
  const height = side === 'height' ? value : port.mount.height
  setPortMount(index, {
    shape: 'plane',
    width,
    height,
    joint: cloneValue(port.mount.joint),
  })
}

function setMountJoint(index: number, joint: JointSpec) {
  mutateMount(index, (mount) => {
    mount.joint = joint
  })
}

function removePort(index: number) {
  if (!draft.value) return
  const port = draft.value.definition.ports[index]
  draft.value.definition.ports = draft.value.definition.ports.filter((_, itemIndex) => itemIndex !== index)
  if (selected.value?.kind === 'port' && selected.value.portId === port.id) {
    selected.value = null
  }
  removePortConnections(port.id)
}

function removePortConnections(portId: string) {
  const keep = ({ a, b }: AssemblyConnection) =>
    ![a, b].some(endpoint => endpoint.partPath.length === 0 && endpoint.portId === portId)
  const { assemblyConnections } = draft.value!.definition
  if (assemblyConnections) setAssemblyConnections(assemblyConnections.filter(keep))
  testConnections.value = testConnections.value.filter(keep)
}

const newPortId = ref('')
const newPortKind = ref<'electrical' | 'mechanical'>('electrical')
const portError = ref('')

function addPort() {
  if (!draft.value) return
  const id = newPortId.value.trim()
  if (!id) {
    portError.value = '请输入端口 ID'
    return
  }
  if (draft.value.definition.ports.some((port) => port.id === id)) {
    portError.value = `端口 ${id} 已存在`
    return
  }
  const port: PortSpec =
    newPortKind.value === 'electrical'
      ? { id, local: identityPose(), direction: 'passive', kind: 'electrical' }
      : { id, local: identityPose(), direction: 'passive', kind: 'mechanical' }
  draft.value.definition.ports = [...draft.value.definition.ports, port]
  selected.value = { kind: 'port', portId: id }
  newPortId.value = ''
  portError.value = ''
}

/* --------------------------------- 部件 --------------------------------- */

function setPartLocal(index: number, pose: Pose) {
  if (!draft.value) return
  const parts = [...draft.value.definition.parts]
  const next = cloneValue(parts[index])
  next.local = clonePose(pose)
  parts[index] = next
  draft.value.definition.parts = parts
}

function setPartDefinition(index: number, key: string) {
  if (!draft.value) return
  const ref = parseAssetRefKey(key)
  if (!ref) return
  const parts = [...draft.value.definition.parts]
  const next = cloneValue(parts[index])
  next.definition = ref
  parts[index] = next
  draft.value.definition.parts = parts
}

function setPartAccess(index: number, access: PartSpec['access']) {
  if (!draft.value) return
  const parts = [...draft.value.definition.parts]
  const next = cloneValue(parts[index])
  next.access = access
  parts[index] = next
  draft.value.definition.parts = parts
}

function removePart(index: number) {
  if (!draft.value) return
  const part = draft.value.definition.parts[index]
  draft.value.definition.parts = draft.value.definition.parts.filter(
    (_, itemIndex) => itemIndex !== index,
  )
  draft.value.definition.annotations = draft.value.definition.annotations.filter(
    (annotation) => annotation.partPath[0] !== part.key,
  )
  const { assemblyConnections } = draft.value.definition
  if (assemblyConnections) {
    setAssemblyConnections(assemblyConnections.filter(({ a, b }) =>
      a.partPath[0] !== part.key && b.partPath[0] !== part.key,
    ))
  }
  if (selected.value?.kind === 'part' && selected.value.partKey === part.key) {
    selected.value = null
  }
}

const newPartKey = ref('')
const newPartDefinitionKey = ref('')
const partError = ref('')

function addPart() {
  if (!draft.value) return
  const key = newPartKey.value.trim()
  if (!key) {
    partError.value = '请输入部件键'
    return
  }
  if (draft.value.definition.parts.some((part) => part.key === key)) {
    partError.value = `部件键 ${key} 已存在`
    return
  }
  const ref = parseAssetRefKey(newPartDefinitionKey.value)
  if (!ref) {
    partError.value = '请选择部件定义'
    return
  }
  draft.value.definition.parts = [
    ...draft.value.definition.parts,
    { key, definition: ref, local: identityPose(), access: 'replaceable' },
  ]
  selected.value = { kind: 'part', partKey: key }
  newPartKey.value = ''
  partError.value = ''
}

/* --------------------------------- 模型 --------------------------------- */

const modelOptions = {
  behavior: behaviors,
  electrical: electricals,
  mechanical: mechanicals,
}

function optionsFor(field: ModelField, depth: Depth): UiSelectOption<string>[] {
  const labels = { behavior: '行为', electrical: '电气', mechanical: '机械' }
  return [
    { value: '', label: `不设置${labels[field]}模型` },
    ...modelOptions[field]
      .filter(item => item.depth === depth)
      .map(item => ({
        value: assetRefKey(officialAssetRef(item.assetId)),
        label: `${item.payload.name}（${item.family}）`,
      })),
  ]
}

function electricalTemplate(depth: Depth, ref: AssetRef) {
  return definitions.find(item => item.models[depth]?.electrical?.assetId === ref.assetId)!
}

const electricalIssues = computed(() => {
  const issues: Partial<Record<Depth, string | undefined>> = {}
  if (draft.value) {
    for (const depth of DEPTHS) issues[depth] = deviceElectricalIssue(draft.value.definition, depth)
  }
  return issues
})

function missingTerminals(depth: Depth): string[] {
  const definition = draft.value!.definition
  const ref = definition.models[depth]?.electrical
  if (!ref) return []
  const { terminals } = electricals.find(item => item.assetId === ref.assetId)!.payload
  const ports = new Set(definition.ports.filter(port => port.kind === 'electrical').map(port => port.id))
  return terminals.map(item => item.portId).filter(id => !ports.has(id))
}

function addTerminals(depth: Depth) {
  const definition = draft.value!.definition
  const ref = definition.models[depth]!.electrical!
  const template = electricalTemplate(depth, ref)
  const missing = new Set(missingTerminals(depth))
  const ports = template.ports.filter(port => missing.has(port.id))
  definition.ports.push(...cloneValue(ports))
  rightTab.value = 'ports'
}

const libraryChoices = computed(() =>
  libraries.map((library) => ({
    ref: officialAssetRef(library.assetId),
    label: `${library.name}（${library.runtime}）`,
  })),
)

function modelRefValue(depth: Depth, field: ModelField): string {
  const ref = draft.value?.definition.models[depth]?.[field]
  return ref ? assetRefKey(ref) : ''
}

function writeModelEntry(
  depth: Depth,
  entry: NonNullable<DeviceDefinition['models'][Depth]>,
) {
  if (!draft.value) return
  const models = { ...draft.value.definition.models }
  if (!entry.behavior && !entry.electrical && !entry.mechanical && entry.libraries.length === 0) {
    delete models[depth]
  } else {
    models[depth] = entry
  }
  draft.value.definition.models = models
}

function setModelRef(depth: Depth, field: ModelField, key: string) {
  const definition = draft.value!.definition
  const current = definition.models[depth]
  const entry: NonNullable<DeviceDefinition['models'][Depth]> = { libraries: [], ...current }
  if (field === 'mechanical') delete entry.colliders
  if (key) {
    const ref = parseAssetRefKey(key)!
    entry[field] = ref
    if (field === 'electrical') {
      const template = electricalTemplate(depth, ref)
      const { family } = electricals.find(item => item.assetId === ref.assetId)!
      entry.behavior ??= template.models[depth]!.behavior!
      for (const name of electricalParameterKeys[family]) {
        definition.parameters[name] ??= cloneValue(template.parameters[name])
      }
    }
  } else {
    delete entry[field]
  }
  writeModelEntry(depth, entry)
}

function mechanicalModel(depth: Depth) {
  const ref = draft.value!.definition.models[depth]!.mechanical!
  return mechanicals.find(item => item.assetId === ref.assetId)!.payload
}

function setColliders(depth: Depth, colliders: ColliderSpec[] | undefined) {
  const model = draft.value!.definition.models[depth]!
  if (colliders) model.colliders = colliders
  else delete model.colliders
}

const showColliders = ref(false)
const previewColliders = computed<readonly ColliderSpec[]>(() => {
  const depth = previewDepth.value
  const model = draftDefinition.value?.models[depth]
  if (!showColliders.value || !model?.mechanical) return []
  return model.colliders ?? mechanicalModel(depth).colliders
})

function togglePreview(depth: Depth, enabled: boolean) {
  if (enabled) previewDepth.value = depth
  showColliders.value = enabled
}

function isLibrarySelected(depth: Depth, ref: AssetRef): boolean {
  const list = draft.value?.definition.models[depth]?.libraries ?? []
  return list.some(item => assetRefKey(item) === assetRefKey(ref))
}

function toggleLibrary(depth: Depth, ref: AssetRef, checked: boolean) {
  const current = draft.value!.definition.models[depth]
  const list = current?.libraries ?? []
  const libraries = checked
    ? [...list, ref]
    : list.filter(item => assetRefKey(item) !== assetRefKey(ref))
  writeModelEntry(depth, { ...current, libraries })
}

/* ----------------------------- 教学说明与外观 ----------------------------- */

function addAnnotation() {
  if (!draft.value) return
  draft.value.definition.annotations = [
    ...draft.value.definition.annotations,
    { partPath: [], text: '' },
  ]
}

function updateAnnotationText(index: number, text: string) {
  if (!draft.value) return
  draft.value.definition.annotations = draft.value.definition.annotations.map((item, itemIndex) =>
    itemIndex === index ? { ...item, text } : item,
  )
}

function updateAnnotationPath(index: number, value: string) {
  if (!draft.value) return
  const partPath = value ? value.split('/') : []
  draft.value.definition.annotations = draft.value.definition.annotations.map((item, itemIndex) =>
    itemIndex === index ? { ...item, partPath } : item,
  )
}

function removeAnnotation(index: number) {
  if (!draft.value) return
  draft.value.definition.annotations = draft.value.definition.annotations.filter(
    (_, itemIndex) => itemIndex !== index,
  )
}

function annotationPathValue(index: number): string {
  return draft.value?.definition.annotations[index]?.partPath.join('/') ?? ''
}

function annotationPathOptions(index: number): UiSelectOption<string>[] {
  const options: UiSelectOption<string>[] = [{ value: '', label: '根部件' }]
  for (const part of draft.value?.definition.parts ?? []) {
    options.push({ value: part.key, label: part.key })
  }
  const current = annotationPathValue(index)
  if (current && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: current })
  }
  return options
}

/* ------------------------------ 外观模型 ------------------------------ */

const uploadedVisuals = ref<DeviceAsset[]>([])
const visualOptions = computed<UiSelectOption<string>[]>(() => {
  const options = uploadedVisuals.value.map(asset => ({
    value: assetRefKey(asset.ref),
    label: `${asset.title} · ${asset.ref.version.slice(0, 8)}`,
  }))
  const current = draft.value?.definition.visuals[0]
  if (current && !options.some(option => option.value === assetRefKey(current))) {
    options.unshift({ value: assetRefKey(current), label: `样板外观 · ${current.assetId}` })
  }
  return [{ value: '', label: '不设置外观' }, ...options]
})

function selectVisual(key: string) {
  const selected = parseAssetRefKey(key)
  draft.value!.definition.visuals = selected ? [selected] : []
  assetNotice.value = ''
}

const assetsLoading = ref(false)
const assetError = ref('')
const assetNotice = ref('')
const uploadTitle = ref('')
const uploadFile = ref<File | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const uploading = ref(false)
const uploadError = ref('')

async function loadUploadedAssets() {
  assetsLoading.value = true
  assetError.value = ''
  try {
    uploadedVisuals.value = await listPlatformAssets('visual')
  } catch (cause) {
    assetError.value = errorMessage(cause)
  } finally {
    assetsLoading.value = false
  }
}

function chooseFile() {
  fileInput.value?.click()
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  uploadFile.value = input.files?.[0] ?? null
  uploadError.value = ''
}

async function uploadVisual() {
  if (!draft.value || uploading.value) return
  const title = uploadTitle.value.trim()
  if (!title) {
    uploadError.value = '请输入外观资产标题'
    return
  }
  if (!uploadFile.value) {
    uploadError.value = '请选择要上传的外观模型文件'
    return
  }
  uploading.value = true
  uploadError.value = ''
  assetNotice.value = ''
  try {
    const created = await request('POST /platform/device-assets', {
      kind: 'visual',
      title,
      file: uploadFile.value,
    })
    const key = assetRefKey(created.ref)
    uploadedVisuals.value = [created, ...uploadedVisuals.value.filter(asset => assetRefKey(asset.ref) !== key)]
    selectVisual(key)
    assetNotice.value = `已上传外观资产「${title}」并应用到当前设备`
    uploadTitle.value = ''
    uploadFile.value = null
    if (fileInput.value) fileInput.value.value = ''
  } catch (cause) {
    uploadError.value = errorMessage(cause)
  } finally {
    uploading.value = false
  }
}

onMounted(() => {
  void load()
  void loadUploadedAssets()
})

onBeforeUnmount(() => {
  cancelPolling()
})
</script>

<template>
  <div class="plat-page device-editor-page">
    <UiBusyState v-if="loading" label="加载设备草稿…" />
    <UiErrorState v-else-if="loadError" :message="loadError" title="无法加载设备草稿" retry-label="重试" @retry="load">
      <template #actions>
        <UiButton variant="secondary" @click="router.push('/platform/devices')">返回设备列表</UiButton>
        <UiButton variant="primary" @click="load">重试</UiButton>
      </template>
    </UiErrorState>

    <template v-else-if="draft && draftDefinition && previewDesign && catalog">
      <header class="plat-page__head editor-head">
        <div class="plat-stack plat-stack--sm">
          <UiButton variant="ghost" size="sm" class="back-button" @click="router.push('/platform/devices')">
            <ArrowLeft :size="14" aria-hidden="true" />
            返回设备列表
          </UiButton>
          <h1 class="plat-title">{{ draft.title || '未命名设备' }}</h1>
          <div class="plat-chips">
            <span class="plat-chip">草稿修订 {{ revision }}</span>
            <span v-if="published" class="plat-chip plat-chip--success">已发布</span>
            <span v-else class="plat-chip plat-chip--warning">尚未发布</span>
          </div>
        </div>
        <div class="plat-actions">
          <UiSaveStatus :status="saveStatus" />
          <UiButton variant="secondary" :loading="saving" :disabled="publishing" @click="saveDraft">保存草稿</UiButton>
          <UiButton variant="primary" :loading="publishing" :disabled="saving" @click="publish">
            <Rocket :size="15" aria-hidden="true" />
            发布版本
          </UiButton>
        </div>
      </header>

      <p v-if="saveError" class="plat-alert plat-alert--error" role="alert">{{ saveError }}</p>
      <p v-if="publishError" class="plat-alert plat-alert--error" role="alert">{{ publishError }}</p>
      <div v-if="publication" class="plat-alert" :class="publication.status === 'failed' ? 'plat-alert--error' : publication.status === 'completed' ? 'plat-alert--success' : 'plat-alert--info'" role="status">
        <template v-if="publication.status === 'completed'">
          <CircleCheck :size="14" aria-hidden="true" />
          发布完成（修订 {{ publication.revision }}）
        </template>
        <template v-else-if="publication.status === 'failed'">
          发布任务失败（修订 {{ publication.revision }}）：{{ publication.message }}
          <UiButton
            v-if="publication.partPath && publication.partPath.length > 0"
            variant="secondary"
            size="sm"
            class="publish-locate"
            @click="locateFailedPart"
          >
            定位到部件 {{ publication.partPath.join(' / ') }}
          </UiButton>
        </template>
        <template v-else>
          正在生成设备版本（修订 {{ publication.revision }}）…
        </template>
      </div>

      <div class="editor-shell">
        <div class="editor-workspace">
          <aside class="editor-col editor-col--left">
            <section class="plat-panel editor-panel">
              <h2 class="plat-panel__title">基本信息</h2>
              <UiInput
                :model-value="draft.title"
                label="设备名称"
                size="sm"
                placeholder="输入设备名称"
                @update:model-value="updateTitle"
              />
              <UiTextarea
                :model-value="draft.description"
                label="设备说明"
                :rows="2"
                placeholder="说明设备用途、外观特征或教学重点"
                @update:model-value="updateDescription"
              />
            </section>

            <section class="plat-panel editor-panel">
              <div class="plat-row plat-row--between">
                <h2 class="plat-panel__title">部件（{{ draft.definition.parts.length }}）</h2>
                <UiButton variant="ghost" size="sm" @click="rightTab = 'parts'">编辑部件</UiButton>
              </div>
              <div v-if="draft.definition.parts.length === 0" class="plat-caption">
                尚未声明部件。在「部件」标签中添加可拆装、可替换或封装部件。
              </div>
              <div v-else class="plat-stack plat-stack--sm">
                <button
                  v-for="part in draft.definition.parts"
                  :key="part.key"
                  type="button"
                  class="plat-card plat-card--selectable part-list-item"
                  :class="{ 'plat-card--active': selected?.kind === 'part' && selected.partKey === part.key }"
                  @click="selectPart(part.key); rightTab = 'parts'"
                >
                  <span class="plat-card__title">{{ part.key }}</span>
                  <span class="plat-caption">
                    {{ catalog.label(part.definition) }} · {{ ACCESS_LABELS[part.access] }}
                  </span>
                </button>
              </div>
            </section>

            <section class="plat-panel editor-panel">
              <h2 class="plat-panel__title">三维外观</h2>
              <UiSelect
                label="当前外观"
                size="sm"
                :model-value="draft.definition.visuals.length ? assetRefKey(draft.definition.visuals[0]) : ''"
                :options="visualOptions"
                :disabled="assetsLoading"
                @update:model-value="selectVisual"
              />
              <div class="plat-stack plat-stack--sm">
                <UiInput
                  v-model="uploadTitle"
                  label="外观资产标题"
                  size="sm"
                  placeholder="例如 电机外壳模型"
                  @update:model-value="uploadError = ''"
                />
                <div class="plat-row">
                  <input
                    ref="fileInput"
                    class="hidden-file"
                    type="file"
                    accept=".glb,model/gltf-binary"
                    tabindex="-1"
                    aria-hidden="true"
                    @change="onFileChange"
                  />
                  <UiButton variant="secondary" size="sm" @click="chooseFile">
                    <FileUp :size="14" aria-hidden="true" />
                    选择文件
                  </UiButton>
                  <span class="plat-file-name">
                    {{ uploadFile ? `${uploadFile.name}（${Math.max(1, Math.round(uploadFile.size / 1024))} KB）` : '未选择文件' }}
                  </span>
                </div>
                <p class="plat-caption">上传 GLB 文件后，当前设备会使用新外观。</p>
                <UiButton variant="primary" size="sm" :loading="uploading" @click="uploadVisual">
                  <CloudUpload :size="14" aria-hidden="true" />
                  上传外观资产
                </UiButton>
              </div>
              <p v-if="assetNotice" class="plat-alert plat-alert--success asset-alert" role="status">{{ assetNotice }}</p>
              <p v-if="uploadError" class="plat-alert plat-alert--error asset-alert" role="alert">{{ uploadError }}</p>
              <p v-if="assetError" class="plat-alert plat-alert--error asset-alert" role="alert">{{ assetError }}</p>
            </section>
          </aside>

          <section class="plat-panel editor-center">
            <div class="editor-toolbar">
              <div class="plat-row plat-row--wrap">
                <UiSelect
                  v-model="previewDepth"
                  :options="depthOptions"
                  size="sm"
                  hide-label
                  aria-label="预览深度"
                />
                <span class="plat-chip">{{ DEPTH_LABELS[previewDepth] }}档预览</span>
                <span class="plat-caption">点击视口选择部件或端口</span>
              </div>
              <UiButton
                :variant="pickMode === 'calibrate' ? 'primary' : 'secondary'"
                size="sm"
                :disabled="!canCalibrate && pickMode !== 'calibrate'"
                @click="toggleCalibrate"
              >
                <Crosshair :size="14" aria-hidden="true" />
                {{ pickMode === 'calibrate' ? '取消拾取' : '从视口拾取位置' }}
              </UiButton>
            </div>
            <div class="editor-viewport">
              <DeviceViewport
                :design="previewDesign"
                :definitions="sceneDefinitions"
                :selected="highlightTarget"
                :frame="latestFrame"
                :colliders="previewColliders"
                :calibrating="pickMode === 'calibrate'"
                @pick="onViewportPick"
              >
                <div v-if="pickMode === 'calibrate'" class="viewport-hint" role="status">
                  请在三维视口中点击表面，以拾取「{{ calibrateHint }}」的局部位置
                </div>
              </DeviceViewport>
            </div>
          </section>

          <aside class="plat-panel editor-col editor-col--right">
            <UiTabs v-model="rightTab" :tabs="rightTabs" size="sm" aria-label="设备属性编辑" />
            <div class="editor-tab-body">
              <template v-if="rightTab === 'ports'">
                <div class="plat-stack plat-stack--sm">
                  <div v-if="draft.definition.ports.length === 0" class="plat-muted">
                    尚未定义端口。添加电气引脚或机械安装端口，并在视口中标定局部位置。
                  </div>
                  <article
                    v-for="(port, index) in draft.definition.ports"
                    :key="index"
                    class="port-card"
                    :class="{ 'is-active': selected?.kind === 'port' && selected.portId === port.id }"
                    @focusin="selectPort(port.id)"
                  >
                    <div class="plat-row port-card__head">
                      <UiInput
                        :model-value="port.id"
                        label="端口 ID"
                        size="sm"
                        placeholder="例如 gpio2"
                        @update:model-value="(value) => setPortId(index, value)"
                      />
                      <UiButton
                        variant="ghost"
                        size="sm"
                        icon-only
                        aria-label="移除端口"
                        title="移除端口"
                        @click="removePort(index)"
                      >
                        <Trash2 :size="14" aria-hidden="true" />
                      </UiButton>
                    </div>
                    <div class="plat-form-grid">
                      <UiSelect
                        :model-value="port.kind"
                        label="端口类型"
                        :options="portKindOptions"
                        size="sm"
                        @update:model-value="(kind) => changePortKind(index, kind)"
                      />
                      <UiSelect
                        :model-value="port.direction"
                        label="方向"
                        :options="directionOptions"
                        size="sm"
                        @update:model-value="(value) => setPortDirection(index, value)"
                      />
                    </div>
                    <UiInput
                      :model-value="port.unit ?? ''"
                      label="单位（可选）"
                      size="sm"
                      placeholder="V / A / m"
                      @update:model-value="(value) => setPortUnit(index, value)"
                    />
                    <PoseEditor
                      :model-value="port.local"
                      label="局部坐标（设备坐标系）"
                      @update:model-value="(pose) => setPortLocal(index, pose)"
                    />
                    <div v-if="port.kind === 'mechanical'" class="plat-card plat-card--subtle mount-card">
                      <UiCheckbox
                        :model-value="Boolean(port.mount)"
                        label="提供机械安装接口"
                        @update:model-value="(checked) => togglePortMount(index, checked)"
                      />
                      <template v-if="port.mount">
                        <UiSelect
                          :model-value="port.mount.shape"
                          label="安装形状"
                          :options="mountShapeOptions"
                          size="sm"
                          @update:model-value="setMountShape(index, $event)"
                        />
                        <div v-if="port.mount.shape === 'plane'" class="plat-form-grid">
                          <NumericField
                            label="安装面宽"
                            unit="m"
                            size="sm"
                            :precision="4"
                            :step="0.001"
                            :model-value="port.mount.width"
                            @update:model-value="(value) => updatePlaneSize(index, 'width', value)"
                          />
                          <NumericField
                            label="安装面高"
                            unit="m"
                            size="sm"
                            :precision="4"
                            :step="0.001"
                            :model-value="port.mount.height"
                            @update:model-value="(value) => updatePlaneSize(index, 'height', value)"
                          />
                        </div>
                        <JointEditor
                          label="建议关节"
                          :model-value="port.mount.joint"
                          @update:model-value="setMountJoint(index, $event)"
                        />
                      </template>
                    </div>
                  </article>
                </div>
                <div class="plat-card plat-card--subtle">
                  <span class="plat-label">添加端口</span>
                  <div class="plat-form-grid">
                    <UiInput
                      v-model="newPortId"
                      label="端口 ID"
                      size="sm"
                      placeholder="例如 M+、mount"
                      @update:model-value="portError = ''"
                    />
                    <UiSelect v-model="newPortKind" label="端口类型" :options="portKindOptions" size="sm" />
                  </div>
                  <UiButton variant="secondary" size="sm" @click="addPort">
                    <Plus :size="14" aria-hidden="true" />
                    添加端口
                  </UiButton>
                  <p v-if="portError" class="plat-field-error" role="alert">{{ portError }}</p>
                </div>
              </template>

              <template v-else-if="rightTab === 'parts'">
                <div class="plat-stack plat-stack--sm">
                  <div v-if="draft.definition.parts.length === 0" class="plat-muted">
                    尚未声明部件。为组合设备添加子部件，并设置拆装范围与局部坐标。
                  </div>
                  <article
                    v-for="(part, index) in draft.definition.parts"
                    :key="index"
                    class="port-card"
                    :class="{ 'is-active': selected?.kind === 'part' && selected.partKey === part.key }"
                    @focusin="selectPart(part.key)"
                  >
                    <div class="plat-row plat-row--between">
                      <div class="plat-row plat-row--wrap">
                        <code class="plat-code">{{ part.key }}</code>
                        <span class="plat-chip">{{ ACCESS_LABELS[part.access] }}</span>
                      </div>
                      <UiButton
                        variant="ghost"
                        size="sm"
                        icon-only
                        aria-label="移除部件"
                        title="移除部件"
                        @click="removePart(index)"
                      >
                        <Trash2 :size="14" aria-hidden="true" />
                      </UiButton>
                    </div>
                    <UiSelect
                      :model-value="assetRefKey(part.definition)"
                      label="部件定义"
                      :options="catalog.deviceOptions(part.definition)"
                      size="sm"
                      @update:model-value="(key) => setPartDefinition(index, key)"
                    />
                    <UiSelect
                      :model-value="part.access"
                      label="拆装范围"
                      :options="accessOptions"
                      size="sm"
                      @update:model-value="(access) => setPartAccess(index, access)"
                    />
                    <PoseEditor
                      :model-value="part.local"
                      label="部件局部坐标"
                      @update:model-value="(pose) => setPartLocal(index, pose)"
                    />
                  </article>
                </div>
                <div class="plat-card plat-card--subtle">
                  <span class="plat-label">添加部件</span>
                  <div class="plat-form-grid">
                    <UiInput
                      v-model="newPartKey"
                      label="部件键"
                      size="sm"
                      placeholder="例如 motor-left"
                      @update:model-value="partError = ''"
                    />
                    <UiSelect
                      v-model="newPartDefinitionKey"
                      label="部件定义"
                      :options="catalog.deviceOptions()"
                      size="sm"
                    />
                  </div>
                  <UiButton variant="secondary" size="sm" @click="addPart">
                    <Plus :size="14" aria-hidden="true" />
                    添加部件
                  </UiButton>
                  <p v-if="partError" class="plat-field-error" role="alert">{{ partError }}</p>
                </div>
                <DeviceAssemblyEditor
                  :definition="draftDefinition"
                  :definitions="sceneDefinitions"
                  @update:connections="setAssemblyConnections"
                />
              </template>

              <template v-else-if="rightTab === 'models'">
                <div class="plat-stack plat-stack--sm">
                  <p class="plat-caption">
                    选择电气模型时自动补齐样板中的行为和参数，保留已设置的值。可在「参数」中调整设备规格。
                  </p>
                  <article v-for="depth in DEPTHS" :key="depth" class="plat-card plat-card--subtle model-card">
                    <div class="plat-row plat-row--between">
                      <strong class="plat-section-title">{{ DEPTH_LABELS[depth] }}档</strong>
                      <span class="plat-caption">{{ depth }}</span>
                    </div>
                    <UiSelect
                      :model-value="modelRefValue(depth, 'behavior')"
                      label="行为模型"
                      :options="optionsFor('behavior', depth)"
                      size="sm"
                      @update:model-value="(key) => setModelRef(depth, 'behavior', key)"
                    />
                    <UiSelect
                      :model-value="modelRefValue(depth, 'electrical')"
                      label="电气模型"
                      :options="optionsFor('electrical', depth)"
                      size="sm"
                      @update:model-value="(key) => setModelRef(depth, 'electrical', key)"
                    />
                    <p v-if="electricalIssues[depth]" class="plat-field-error" role="alert">
                      {{ electricalIssues[depth] }}
                    </p>
                    <div v-if="missingTerminals(depth).length" class="plat-stack plat-stack--sm">
                      <p class="plat-caption">缺少电气端口 {{ missingTerminals(depth).join('、') }}</p>
                      <UiButton variant="secondary" size="sm" @click="addTerminals(depth)">
                        从样板补齐端口并标定
                      </UiButton>
                    </div>
                    <UiSelect
                      :model-value="modelRefValue(depth, 'mechanical')"
                      label="机械模型"
                      :options="optionsFor('mechanical', depth)"
                      size="sm"
                      @update:model-value="(key) => setModelRef(depth, 'mechanical', key)"
                    />
                    <DeviceColliderEditor
                      v-if="draft.definition.models[depth]?.mechanical"
                      :key="modelRefValue(depth, 'mechanical')"
                      :defaults="mechanicalModel(depth).colliders"
                      :material="mechanicalModel(depth).materialProperties"
                      :model-value="draft.definition.models[depth]?.colliders"
                      :preview="showColliders && previewDepth === depth"
                      @update:model-value="setColliders(depth, $event)"
                      @update:preview="togglePreview(depth, $event)"
                    />
                    <div class="plat-stack plat-stack--sm">
                      <span class="plat-label">程序库</span>
                      <div class="library-list">
                        <UiCheckbox
                          v-for="item in libraryChoices"
                          :key="item.ref.assetId"
                          :model-value="isLibrarySelected(depth, item.ref)"
                          :label="item.label"
                          @update:model-value="(checked) => toggleLibrary(depth, item.ref, checked)"
                        />
                      </div>
                    </div>
                  </article>
                </div>
              </template>

              <template v-else-if="rightTab === 'params'">
                <DeviceParametersEditor
                  :model-value="draft.definition.parameters"
                  @update:model-value="(value) => (draft!.definition.parameters = value)"
                />
              </template>

              <template v-else>
                <div class="plat-stack">
                  <div class="plat-row plat-row--between">
                    <span class="plat-label">教学标注（{{ draft.definition.annotations.length }}）</span>
                    <UiButton variant="secondary" size="sm" @click="addAnnotation">
                      <Plus :size="14" aria-hidden="true" />
                      添加标注
                    </UiButton>
                  </div>
                  <div v-if="draft.definition.annotations.length === 0" class="plat-muted">
                    添加指向根部件或子部件的教学说明，供学生和实验助手查阅。
                  </div>
                  <article
                    v-for="(annotation, index) in draft.definition.annotations"
                    :key="index"
                    class="plat-card plat-card--subtle"
                  >
                    <div class="plat-row annotation-head">
                      <UiSelect
                        :model-value="annotationPathValue(index)"
                        label="所属部件"
                        :options="annotationPathOptions(index)"
                        size="sm"
                        @update:model-value="(value) => updateAnnotationPath(index, value)"
                      />
                      <UiButton
                        variant="ghost"
                        size="sm"
                        icon-only
                        aria-label="移除标注"
                        title="移除标注"
                        @click="removeAnnotation(index)"
                      >
                        <Trash2 :size="14" aria-hidden="true" />
                      </UiButton>
                    </div>
                    <UiTextarea
                      :model-value="annotation.text"
                      label="标注内容"
                      :rows="2"
                      @update:model-value="(value) => updateAnnotationText(index, value)"
                    />
                  </article>

                </div>
              </template>
            </div>
          </aside>
        </div>

        <div class="editor-bottom">
          <DeviceTestBench
            :design="previewDesign"
            :definition="draftDefinition"
            :test-connections="testConnections"
            :definitions="sceneDefinitions"
            @update:connections="testConnections = $event"
            @frame="(frame) => (latestFrame = frame)"
            @locate="locateTarget"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.back-button {
  align-self: flex-start;
  margin-left: -6px;
}

.editor-head {
  flex: none;
}

.publish-locate {
  margin-left: 8px;
}

.editor-shell {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: calc(100dvh - 190px);
  min-height: 580px;
}

.editor-workspace {
  display: grid;
  grid-template-columns: 276px minmax(0, 1fr) 352px;
  gap: 10px;
  flex: 1;
  min-height: 0;
}

.editor-col {
  min-width: 0;
  min-height: 0;
  overflow: auto;
}

.editor-col--left {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.editor-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  flex: none;
}

.editor-center {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
  padding: 10px;
}

.editor-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex: none;
}

.editor-viewport {
  flex: 1;
  min-height: 0;
}

.viewport-hint {
  position: absolute;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  padding: 6px 12px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-accent-solid);
  color: var(--ui-color-text-on-accent);
  font-size: var(--ui-font-size-sm);
  font-weight: 550;
  box-shadow: var(--ui-shadow-md);
  white-space: nowrap;
}

.editor-col--right {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  overflow: hidden;
}

.editor-tab-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-right: 2px;
}

.editor-bottom {
  flex: none;
  height: 218px;
  min-height: 0;
}

.hidden-file {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.asset-alert {
  padding: 7px 9px;
  font-size: var(--ui-font-size-xs);
}

.part-list-item {
  width: 100%;
  gap: 2px;
  padding: 8px 10px;
}

.port-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px;
  background: var(--ui-color-surface-subtle);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  transition: border-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.port-card.is-active {
  border-color: var(--ui-color-accent);
}

.port-card__head {
  align-items: flex-end;
}

.port-card__head > :first-child {
  flex: 1;
  min-width: 0;
}

.mount-card {
  padding: 10px;
  gap: 8px;
}

.model-card {
  padding: 10px;
  gap: 8px;
}

.library-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.annotation-head {
  align-items: flex-end;
}

.annotation-head > :first-child {
  flex: 1;
  min-width: 0;
}

.annotation-add {
  align-items: flex-end;
}

.annotation-add > :first-child {
  flex: 1;
  min-width: 0;
}
</style>
