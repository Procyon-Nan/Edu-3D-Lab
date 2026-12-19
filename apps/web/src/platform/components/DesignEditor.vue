<script setup lang="ts">
import { computed, ref } from 'vue'
import type {
  AssetRef,
  BoardProgram,
  Connection,
  Depth,
  DeviceDefinition,
  DeviceInstance,
  EditCommand,
  Endpoint,
  ExperimentDesign,
  JointAnchor,
  JointSpec,
  Language,
  ParametersMap,
  Pose,
  ProductId,
  Sources,
} from '@edu/contracts'
import { DEPTHS, LANGUAGES, PRODUCT_IDS } from '@edu/contracts'
import { dedupeRefs } from '@edu/assets'
import { Plus, Trash2 } from 'lucide-vue-next'
import {
  UiButton,
  UiCheckbox,
  UiInput,
  UiSelect,
  UiTabs,
} from '@edu/ui'
import type { UiSelectOption, UiTabItem } from '@edu/ui'
import type { CourseSession } from '@edu/course'
import type { PlatformAssetCatalog } from '../asset-catalog'
import PoseEditor from './PoseEditor.vue'
import JointEditor from './JointEditor.vue'
import ParameterMapEditor from '../components/ParameterMapEditor.vue'
import ProgramEditor from '../components/ProgramEditor.vue'
import { clonePose, identityPose } from '../pose'
import {
  PRODUCT_LABELS,
  PRODUCT_OPTIONS,
  assetRefKey,
  cloneValue,
  nextLocalId,
  parseAssetRefKey,
} from '../shared'

type DesignTab = 'devices' | 'connections' | 'programs' | 'initial'

const props = defineProps<{
  session: CourseSession
  catalog: PlatformAssetCatalog
}>()

const emit = defineEmits<{
  'replace-design': [design: ExperimentDesign]
}>()

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const design = computed(() => props.session.ctx.design.read())
const tab = ref<DesignTab>('devices')
const actionError = ref('')
const tabs = computed<UiTabItem[]>(() => [
  { id: 'devices', label: '设备', badge: design.value.devices.length },
  { id: 'connections', label: '连接', badge: design.value.connections.length },
  { id: 'programs', label: '程序', badge: design.value.programs.length },
  { id: 'initial', label: '初始条件' },
])

const DEPTH_LABELS: Record<Depth, string> = {
  basic: '基础',
  standard: '标准',
  advanced: '进阶',
}
const depthOptions: readonly UiSelectOption<Depth>[] = DEPTHS.map((depth) => ({
  value: depth,
  label: DEPTH_LABELS[depth],
}))

const LANGUAGE_LABELS: Record<Language, string> = {
  blocks: 'MicroBlocks 积木',
  micropython: 'MicroPython',
  arduino: 'Arduino C++',
}
const languageOptions: readonly UiSelectOption<Language>[] = LANGUAGES.map((language) => ({
  value: language,
  label: LANGUAGE_LABELS[language],
}))

const productLabels: Record<ProductId, string> = PRODUCT_LABELS

function dispatch(command: EditCommand): boolean {
  actionError.value = ''
  try {
    props.session.ctx.design.dispatch(command)
    return true
  } catch (error) {
    actionError.value = errorText(error)
    return false
  }
}

function dispatchBatch(commands: readonly EditCommand[]): boolean {
  actionError.value = ''
  try {
    props.session.ctx.design.dispatchBatch(commands)
    return true
  } catch (error) {
    actionError.value = errorText(error)
    return false
  }
}

function replaceDesign(next: ExperimentDesign): void {
  actionError.value = ''
  emit('replace-design', cloneValue(next))
}

function defaultParameters(definition: DeviceDefinition): ParametersMap {
  return Object.fromEntries(
    Object.entries(definition.parameters).map(([key, declaration]) => [
      key,
      declaration.value,
    ]),
  )
}

function deviceDefinition(device: DeviceInstance): DeviceDefinition | null {
  return props.catalog.definition(device.definition)
}

function setDepth(depth: Depth): void {
  if (design.value.depth === depth) return
  const next = cloneValue(design.value)
  next.depth = depth
  replaceDesign(next)
}

function toggleProduct(product: ProductId, checked: boolean): void {
  const selected = new Set<ProductId>(design.value.products)
  if (checked) selected.add(product)
  else selected.delete(product)
  const next = cloneValue(design.value)
  next.products = PRODUCT_IDS.filter((id) => selected.has(id))
  replaceDesign(next)
}

/* ------------------------------- 设备 ------------------------------- */

const newDeviceId = ref('')
const newDeviceOptions = computed(() => props.catalog.deviceOptions())
const newDeviceRefKey = ref(newDeviceOptions.value[0].value)
const deviceError = ref('')

function addDevice(): void {
  const id = newDeviceId.value.trim()
  if (!id) {
    deviceError.value = '请输入设备实例 ID'
    return
  }
  if (design.value.devices.some((device) => device.id === id)) {
    deviceError.value = `设备实例 ID ${id} 已存在`
    return
  }
  const ref = parseAssetRefKey(newDeviceRefKey.value)
  const definition = ref === null ? null : props.catalog.definition(ref)
  if (ref === null || definition === null) {
    deviceError.value = '请选择可用设备定义'
    return
  }
  deviceError.value = ''
  const added = dispatch({
    kind: 'device.add',
    device: {
      id,
      definition: { assetId: ref.assetId, version: ref.version },
      transform: identityPose(),
      parameters: defaultParameters(definition),
    },
  })
  if (added) {
    newDeviceId.value = ''
  }
}

function changeDeviceDefinition(device: DeviceInstance, key: string): void {
  const ref = parseAssetRefKey(key)
  if (ref === null) return
  if (assetRefKey(ref) === assetRefKey(device.definition)) return
  const definition = props.catalog.definition(ref)
  if (definition === null) {
    deviceError.value = `未加载设备定义 ${assetRefKey(ref)}`
    return
  }
  const next = cloneValue(design.value)
  const target = next.devices.find((item) => item.id === device.id)
  if (target === undefined) return
  target.definition = { assetId: ref.assetId, version: ref.version }
  target.parameters = defaultParameters(definition)
  delete target.partOverrides
  next.assets = dedupeRefs([...next.assets, ...props.catalog.closure([ref])])
  deviceError.value = ''
  replaceDesign(next)
}

function removeDevice(deviceId: string): void {
  if (!dispatch({ kind: 'device.remove', deviceId })) return
  if (wireDeviceA.value === deviceId) {
    wireDeviceA.value = ''
    wirePortA.value = ''
  }
  if (wireDeviceB.value === deviceId) {
    wireDeviceB.value = ''
    wirePortB.value = ''
  }
  if (jointDeviceA.value === deviceId) {
    jointDeviceA.value = ''
    jointPortA.value = ''
  }
  if (jointDeviceB.value === deviceId) {
    jointDeviceB.value = ''
    jointPortB.value = ''
  }
  if (newProgramBoard.value === deviceId) newProgramBoard.value = ''
}

function moveDevice(deviceId: string, pose: Pose): void {
  dispatch({ kind: 'device.move', deviceId, pose: clonePose(pose) })
}

function setDeviceParameters(deviceId: string, values: ParametersMap): void {
  const device = design.value.devices.find((item) => item.id === deviceId)
  if (device === undefined) return
  const removedKey = Object.keys(device.parameters).some(
    (key) => !Object.prototype.hasOwnProperty.call(values, key),
  )
  if (removedKey) {
    const next = cloneValue(design.value)
    const target = next.devices.find((item) => item.id === deviceId)
    if (target !== undefined) target.parameters = cloneValue(values)
    replaceDesign(next)
    return
  }
  dispatch({ kind: 'device.parameters', deviceId, values: cloneValue(values) })
}

/* ------------------------------- 连接 ------------------------------- */

const deviceOptions = computed<UiSelectOption<string>[]>(() =>
  design.value.devices.map((device) => ({
    value: device.id,
    label: `${device.id}（${props.catalog.label(device.definition)}）`,
  })),
)

function rootPorts(deviceId: string, kind: 'electrical' | 'mechanical') {
  const device = design.value.devices.find((item) => item.id === deviceId)
  if (device === undefined) return []
  const definition = deviceDefinition(device)
  return definition === null ? [] : definition.ports.filter((port) => port.kind === kind)
}

function electricalPortOptions(deviceId: string): UiSelectOption<string>[] {
  return rootPorts(deviceId, 'electrical').map((port) => ({
    value: port.id,
    label: `${port.id}（${port.direction}${port.unit ? ` · ${port.unit}` : ''}）`,
  }))
}

function mechanicalPortOptions(deviceId: string): UiSelectOption<string>[] {
  return [
    { value: '', label: '不指定端口' },
    ...rootPorts(deviceId, 'mechanical').map((port) => ({
      value: port.id,
      label: `${port.id}（${port.direction}）`,
    })),
  ]
}

function endpointLabel(endpoint: Endpoint): string {
  return `${endpoint.deviceId}${endpoint.partPath.length ? `/${endpoint.partPath.join('/')}` : ''}.${endpoint.portId}`
}

function anchorLabel(anchor: JointAnchor): string {
  const port = anchor.portId ? `.${anchor.portId}` : ''
  const path = anchor.partPath.length ? `/${anchor.partPath.join('/')}` : ''
  return `${anchor.deviceId}${path}${port}`
}

function describeConnection(connection: Connection): string {
  if (connection.kind === 'wire') {
    return `导线 · ${endpointLabel(connection.a)} ↔ ${endpointLabel(connection.b)}`
  }
  const jointLabel = { fixed: '固定', revolute: '旋转', prismatic: '滑动' }[connection.joint.kind]
  return `关节（${jointLabel}） · ${anchorLabel(connection.a)} ↔ ${anchorLabel(connection.b)}`
}

const wireDeviceA = ref('')
const wirePortA = ref('')
const wireDeviceB = ref('')
const wirePortB = ref('')
const wireError = ref('')
const wirePortsA = computed(() => electricalPortOptions(wireDeviceA.value))
const wirePortsB = computed(() => electricalPortOptions(wireDeviceB.value))

function changeWireDevice(side: 'a' | 'b', deviceId: string) {
  const ports = electricalPortOptions(deviceId)
  if (side === 'a') {
    wireDeviceA.value = deviceId
    wirePortA.value = ports[0]?.value ?? ''
  } else {
    wireDeviceB.value = deviceId
    wirePortB.value = ports[0]?.value ?? ''
  }
}

function addWire() {
  if (!wireDeviceA.value || !wirePortA.value || !wireDeviceB.value || !wirePortB.value) {
    wireError.value = '请选择导线两端的设备和电气端口'
    return
  }
  const id = nextLocalId(
    'wire',
    design.value.connections.map((connection) => connection.id),
  )
  const connection: Connection = {
    id,
    kind: 'wire',
    parameters: {},
    a: { deviceId: wireDeviceA.value, partPath: [], portId: wirePortA.value },
    b: { deviceId: wireDeviceB.value, partPath: [], portId: wirePortB.value },
  }
  if (!dispatch({ kind: 'connect', connection })) return
  wireError.value = ''
}

const jointDeviceA = ref('')
const jointPortA = ref('')
const jointLocalA = ref<Pose>(identityPose())
const jointDeviceB = ref('')
const jointPortB = ref('')
const jointLocalB = ref<Pose>(identityPose())
const joint = ref<JointSpec>({ kind: 'fixed' })
const jointError = ref('')
const jointPortsA = computed(() => mechanicalPortOptions(jointDeviceA.value))
const jointPortsB = computed(() => mechanicalPortOptions(jointDeviceB.value))

function buildAnchor(deviceId: string, portId: string, local: Pose): JointAnchor {
  const anchor: JointAnchor = { deviceId, partPath: [], local: clonePose(local) }
  if (portId) {
    anchor.portId = portId
  }
  return anchor
}

function addJoint() {
  if (!jointDeviceA.value || !jointDeviceB.value) {
    jointError.value = '请选择关节连接两端的设备'
    return
  }
  const id = nextLocalId(
    'joint',
    design.value.connections.map((connection) => connection.id),
  )
  const connection: Connection = {
    id,
    kind: 'joint',
    parameters: {},
    a: buildAnchor(jointDeviceA.value, jointPortA.value, jointLocalA.value),
    b: buildAnchor(jointDeviceB.value, jointPortB.value, jointLocalB.value),
    joint: cloneValue(joint.value),
  }
  if (!dispatch({ kind: 'connect', connection })) return
  jointError.value = ''
}

function removeConnection(connectionId: string) {
  dispatch({ kind: 'disconnect', connectionId })
}

/* ------------------------------- 程序 ------------------------------- */

const newProgramBoard = ref('')
const newProgramLanguage = ref<Language>('micropython')
const programError = ref('')

const availableBoards = computed(() =>
  design.value.devices.filter(
    (device) => !design.value.programs.some((program) => program.boardId === device.id),
  ),
)

function emptySources(language: Language): Sources {
  if (language === 'blocks') {
    return { blocks: { ubp: '' } }
  }
  if (language === 'micropython') {
    return { micropython: { entry: 'main.py', files: { 'main.py': '' } } }
  }
  return { arduino: { entry: 'sketch.ino', files: { 'sketch.ino': '' } } }
}

function addProgram() {
  const boardId = newProgramBoard.value || availableBoards.value[0]?.id || ''
  if (!boardId) {
    programError.value = '请先添加设备，或所有设备已有程序'
    return
  }
  if (design.value.programs.some((program) => program.boardId === boardId)) {
    programError.value = `设备 ${boardId} 已有程序`
    return
  }
  const language = newProgramLanguage.value
  if (!dispatch({
    kind: 'program.write',
    boardId,
    language,
    sources: emptySources(language),
  })) {
    return
  }
  programError.value = ''
  newProgramBoard.value = ''
}

function boardOptionsFor(program: BoardProgram): UiSelectOption<string>[] {
  return design.value.devices
    .filter(
      (device) =>
        device.id === program.boardId ||
        !design.value.programs.some((item) => item.boardId === device.id),
    )
    .map((device) => ({
      value: device.id,
      label: `${device.id}（${props.catalog.label(device.definition)}）`,
    }))
}

function replaceProgramAt(index: number, nextProgram: BoardProgram): void {
  const next = cloneValue(design.value)
  next.programs[index] = cloneValue(nextProgram)
  replaceDesign(next)
}

function updateProgram(index: number, nextProgram: BoardProgram): void {
  const current = design.value.programs[index]
  if (current === undefined) return
  const next = cloneValue(nextProgram)
  if (current.boardId !== next.boardId) {
    if (
      design.value.programs.some(
        (program, programIndex) =>
          programIndex !== index && program.boardId === next.boardId,
      )
    ) {
      programError.value = `设备 ${next.boardId} 已有程序`
      return
    }
    programError.value = ''
    replaceProgramAt(index, next)
    return
  }
  const removedLanguage = Object.keys(current.sources).some(
    (key) => !Object.prototype.hasOwnProperty.call(next.sources, key),
  )
  if (removedLanguage) {
    programError.value = ''
    replaceProgramAt(index, next)
    return
  }
  const language = next.activeLanguage
  const source = next.sources[language]
  if (source === undefined) {
    programError.value = `缺少 ${LANGUAGE_LABELS[language]} 来源`
    return
  }
  const commands: EditCommand[] = []
  if (JSON.stringify(current.sources[language]) !== JSON.stringify(source)) {
    commands.push({
      kind: 'program.write',
      boardId: next.boardId,
      language,
      sources: cloneValue(next.sources),
    })
  }
  if (current.activeLanguage !== language) {
    commands.push({ kind: 'program.select', boardId: next.boardId, language })
  }
  if (commands.length === 0) return
  const updated = commands.length === 1 ? dispatch(commands[0]!) : dispatchBatch(commands)
  if (updated) programError.value = ''
}

function removeProgram(index: number) {
  const next = cloneValue(design.value)
  next.programs.splice(index, 1)
  replaceDesign(next)
}

/* ------------------------------ 初始条件 ------------------------------ */

const initialDeviceIds = computed(() => [
  ...new Set([
    ...design.value.devices.map((device) => device.id),
    ...Object.keys(design.value.initial.deviceState),
  ]),
])

function replaceInitial(next: ExperimentDesign['initial']): void {
  dispatch({ kind: 'initial.set', initial: cloneValue(next) })
}

function setEnvironment(value: ParametersMap): void {
  const next = cloneValue(design.value.initial)
  next.environment = cloneValue(value)
  replaceInitial(next)
}

function ensureDeviceState(deviceId: string) {
  if (design.value.initial.deviceState[deviceId]) return
  const next = cloneValue(design.value.initial)
  next.deviceState = { ...next.deviceState, [deviceId]: {} }
  replaceInitial(next)
}

function removeDeviceState(deviceId: string) {
  const next = cloneValue(design.value.initial)
  delete next.deviceState[deviceId]
  replaceInitial(next)
}

function setDeviceState(deviceId: string, value: ParametersMap) {
  const next = cloneValue(design.value.initial)
  next.deviceState = { ...next.deviceState, [deviceId]: cloneValue(value) }
  replaceInitial(next)
}

function refreshAssets() {
  const refs: AssetRef[] = []
  for (const device of design.value.devices) {
    refs.push(device.definition)
    for (const override of device.partOverrides ?? []) {
      if (override.part !== null) refs.push(override.part.definition)
    }
  }
  const next = cloneValue(design.value)
  next.assets = props.catalog.closure(refs)
  replaceDesign(next)
}

function deviceRefLabel(ref: AssetRef): string {
  return `${ref.assetId}@${ref.version}`
}

const definitionsCount = computed(() => props.catalog.deviceOptions().length)
</script>

<template>
  <div class="design-editor">
    <UiTabs v-model="tab" :tabs="tabs" aria-label="实验设计分区" />

    <p v-if="actionError" class="plat-alert plat-alert--error" role="alert">{{ actionError }}</p>

    <section v-if="tab === 'devices'" class="plat-stack">
      <div class="plat-panel">
        <div class="plat-panel__head">
          <div>
            <h3 class="plat-panel__title">实验范围</h3>
            <p class="plat-panel__desc">实验深度决定加载的设备模型档位；产品集合决定实验可使用的专业工具。</p>
          </div>
        </div>
        <div class="plat-stack">
          <div class="design-inline">
            <UiSelect
              :model-value="design.depth"
              label="实验深度"
              :options="depthOptions"
              @update:model-value="setDepth"
            />
          </div>
          <div class="plat-stack plat-stack--sm">
            <span class="plat-label">所需产品</span>
            <div class="design-products">
              <UiCheckbox
                v-for="product in PRODUCT_OPTIONS"
                :key="product.value"
                :model-value="design.products.includes(product.value)"
                :label="productLabels[product.value]"
                @update:model-value="(checked) => toggleProduct(product.value, checked)"
              />
            </div>
          </div>
        </div>
      </div>

      <div class="plat-panel">
        <div class="plat-panel__head">
          <div>
            <h3 class="plat-panel__title">设备（{{ design.devices.length }}）</h3>
            <p class="plat-panel__desc">从官方设备库与平台已发布设备添加实例，设置初始位姿与实例参数。</p>
          </div>
        </div>
        <div v-if="design.devices.length === 0" class="plat-empty-actions">
          <span class="plat-muted">当前实验尚未添加设备，请在下方选择设备定义添加实例。</span>
        </div>
        <div v-else class="plat-stack">
          <article v-for="device in design.devices" :key="device.id" class="design-card">
            <div class="plat-row plat-row--between">
              <div class="plat-row plat-row--wrap">
                <code class="plat-code">{{ device.id }}</code>
                <UiSelect
                  :model-value="assetRefKey(device.definition)"
                  :options="catalog.deviceOptions(device.definition)"
                  size="sm"
                  hide-label
                  aria-label="设备定义"
                  @update:model-value="(key) => changeDeviceDefinition(device, key)"
                />
              </div>
              <UiButton variant="ghost" size="sm" icon-only aria-label="移除设备" title="移除设备" @click="removeDevice(device.id)">
                <Trash2 :size="14" aria-hidden="true" />
              </UiButton>
            </div>
            <PoseEditor
              :model-value="device.transform"
              label="初始位姿（场景坐标）"
              @update:model-value="(pose) => moveDevice(device.id, pose)"
            />
            <div class="plat-stack plat-stack--sm">
              <span class="plat-label">实例参数</span>
              <ParameterMapEditor
                :model-value="device.parameters"
                add-label="添加实例参数"
                @update:model-value="(value) => setDeviceParameters(device.id, value)"
              />
            </div>
          </article>
        </div>

        <hr class="plat-divider" />
        <div class="design-add-grid">
          <UiInput v-model="newDeviceId" label="设备实例 ID" placeholder="例如 board、robot" size="sm" @update:model-value="deviceError = ''" />
          <UiSelect v-model="newDeviceRefKey" label="设备定义" :options="newDeviceOptions" size="sm" />
          <UiButton variant="secondary" size="sm" @click="addDevice">
            <Plus :size="14" aria-hidden="true" />
            添加设备
          </UiButton>
        </div>
        <p v-if="deviceError" class="plat-field-error" role="alert">{{ deviceError }}</p>
        <p class="plat-caption">共 {{ definitionsCount }} 项可用设备定义，添加后会自动锁定定义及其依赖资产版本。</p>
      </div>
    </section>

    <section v-else-if="tab === 'connections'" class="plat-stack">
      <div class="plat-panel">
        <div class="plat-panel__head">
          <div>
            <h3 class="plat-panel__title">连接（{{ design.connections.length }}）</h3>
            <p class="plat-panel__desc">导线连接根部件的电气端口。机械关节在部件局部坐标系中定位。</p>
          </div>
        </div>
        <div v-if="design.connections.length === 0" class="plat-muted">当前实验尚未建立连接。</div>
        <div v-else class="plat-stack">
          <article v-for="connection in design.connections" :key="connection.id" class="design-connection">
            <div class="plat-stack plat-stack--sm">
              <code class="plat-code">{{ connection.id }}</code>
              <span class="plat-card__text">{{ describeConnection(connection) }}</span>
            </div>
            <UiButton variant="ghost" size="sm" icon-only aria-label="移除连接" title="移除连接" @click="removeConnection(connection.id)">
              <Trash2 :size="14" aria-hidden="true" />
            </UiButton>
          </article>
        </div>
      </div>

      <div class="plat-panel">
        <div class="plat-panel__head">
          <div>
            <h3 class="plat-panel__title">添加导线</h3>
            <p class="plat-panel__desc">连接两台设备根部件上的电气端口。</p>
          </div>
        </div>
        <div class="design-form-grid">
          <UiSelect
            :model-value="wireDeviceA"
            label="设备 A"
            :options="deviceOptions"
            placeholder="选择设备"
            @update:model-value="(value) => changeWireDevice('a', value)"
          />
          <UiSelect
            :model-value="wirePortA"
            label="端口 A"
            :options="wirePortsA"
            placeholder="选择电气端口"
            :disabled="wirePortsA.length === 0"
            @update:model-value="(value) => (wirePortA = value)"
          />
          <UiSelect
            :model-value="wireDeviceB"
            label="设备 B"
            :options="deviceOptions"
            placeholder="选择设备"
            @update:model-value="(value) => changeWireDevice('b', value)"
          />
          <UiSelect
            :model-value="wirePortB"
            label="端口 B"
            :options="wirePortsB"
            placeholder="选择电气端口"
            :disabled="wirePortsB.length === 0"
            @update:model-value="(value) => (wirePortB = value)"
          />
        </div>
        <p v-if="wireError" class="plat-field-error" role="alert">{{ wireError }}</p>
        <div class="plat-actions">
          <UiButton variant="secondary" size="sm" @click="addWire">
            <Plus :size="14" aria-hidden="true" />
            添加导线
          </UiButton>
        </div>
      </div>

      <div class="plat-panel">
        <div class="plat-panel__head">
          <div>
            <h3 class="plat-panel__title">添加机械关节</h3>
            <p class="plat-panel__desc">在两端设备根部件（可选机械端口）建立关节锚点与建议关节。</p>
          </div>
        </div>
        <div class="design-form-grid">
          <UiSelect
            :model-value="jointDeviceA"
            label="设备 A"
            :options="deviceOptions"
            placeholder="选择设备"
            @update:model-value="(value) => (jointDeviceA = value)"
          />
          <UiSelect
            v-model="jointPortA"
            label="机械端口 A"
            :options="jointPortsA"
            :disabled="jointDeviceA === ''"
          />
          <UiSelect
            :model-value="jointDeviceB"
            label="设备 B"
            :options="deviceOptions"
            placeholder="选择设备"
            @update:model-value="(value) => (jointDeviceB = value)"
          />
          <UiSelect
            v-model="jointPortB"
            label="机械端口 B"
            :options="jointPortsB"
            :disabled="jointDeviceB === ''"
          />
        </div>
        <div class="design-pose-grid">
          <PoseEditor v-model="jointLocalA" label="锚点 A 局部坐标" />
          <PoseEditor v-model="jointLocalB" label="锚点 B 局部坐标" />
        </div>
        <JointEditor v-model="joint" />
        <p v-if="jointError" class="plat-field-error" role="alert">{{ jointError }}</p>
        <div class="plat-actions">
          <UiButton variant="secondary" size="sm" @click="addJoint">
            <Plus :size="14" aria-hidden="true" />
            添加关节连接
          </UiButton>
        </div>
      </div>
    </section>

    <section v-else-if="tab === 'programs'" class="plat-stack">
      <div class="plat-panel">
        <div class="plat-panel__head">
          <div>
            <h3 class="plat-panel__title">板卡程序（{{ design.programs.length }}）</h3>
            <p class="plat-panel__desc">每块板卡至多一组程序，可包含多种语言来源并选择当前激活语言。</p>
          </div>
        </div>
        <div v-if="design.programs.length === 0" class="plat-muted">当前实验尚未配置程序。</div>
        <div v-else class="plat-stack">
          <ProgramEditor
            v-for="(program, index) in design.programs"
            :key="`${program.boardId}-${index}`"
            :model-value="program"
            :board-options="boardOptionsFor(program)"
            @update:model-value="(next) => updateProgram(index, next)"
            @remove="removeProgram(index)"
          />
        </div>
        <hr class="plat-divider" />
        <div class="design-add-grid">
          <UiSelect
            v-model="newProgramBoard"
            label="板卡"
            :options="availableBoards.map((device) => ({ value: device.id, label: `${device.id}（${catalog.label(device.definition)}）` }))"
            placeholder="选择未被占用的设备"
          />
          <UiSelect v-model="newProgramLanguage" label="激活语言" :options="languageOptions" />
          <UiButton variant="secondary" size="sm" :disabled="availableBoards.length === 0" @click="addProgram">
            <Plus :size="14" aria-hidden="true" />
            添加程序
          </UiButton>
        </div>
        <p v-if="programError" class="plat-field-error" role="alert">{{ programError }}</p>
      </div>
    </section>

    <section v-else class="plat-stack">
      <div class="plat-panel">
        <div class="plat-panel__head">
          <div>
            <h3 class="plat-panel__title">环境输入</h3>
            <p class="plat-panel__desc">实验启动时的环境参数，例如光照强度、温度或重力。</p>
          </div>
        </div>
        <ParameterMapEditor
          :model-value="design.initial.environment"
          add-label="添加环境参数"
          @update:model-value="setEnvironment"
        />
      </div>

      <div class="plat-panel">
        <div class="plat-panel__head">
          <div>
            <h3 class="plat-panel__title">设备初始状态</h3>
            <p class="plat-panel__desc">按设备实例 ID 声明启动时的状态参数，例如关节角度或夹爪开度。</p>
          </div>
        </div>
        <div v-if="initialDeviceIds.length === 0" class="plat-muted">添加设备后可设置对应实例的初始状态。</div>
        <div v-else class="plat-stack">
          <div v-for="deviceId in initialDeviceIds" :key="deviceId" class="design-card">
            <div class="plat-row plat-row--between">
              <code class="plat-code">{{ deviceId }}</code>
              <UiButton
                v-if="design.initial.deviceState[deviceId]"
                variant="ghost"
                size="sm"
                @click="removeDeviceState(deviceId)"
              >
                移除初始状态
              </UiButton>
              <UiButton v-else variant="secondary" size="sm" @click="ensureDeviceState(deviceId)">
                设置初始状态
              </UiButton>
            </div>
            <ParameterMapEditor
              v-if="design.initial.deviceState[deviceId]"
              :model-value="design.initial.deviceState[deviceId]"
              add-label="添加状态参数"
              @update:model-value="(value) => setDeviceState(deviceId, value)"
            />
          </div>
        </div>
      </div>

      <div class="plat-panel">
        <div class="plat-panel__head">
          <div>
            <h3 class="plat-panel__title">锁定资产清单（{{ design.assets.length }}）</h3>
            <p class="plat-panel__desc">保存和发布时随设计冻结的设备、外观、模型与程序库版本。</p>
          </div>
          <UiButton variant="secondary" size="sm" @click="refreshAssets">按当前设备重算</UiButton>
        </div>
        <div v-if="design.assets.length === 0" class="plat-muted">尚未锁定任何资产引用。</div>
        <div v-else class="plat-chips">
          <code v-for="ref in design.assets" :key="deviceRefLabel(ref)" class="plat-code">
            {{ deviceRefLabel(ref) }}
          </code>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.design-editor {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.design-inline {
  max-width: 260px;
}

.design-products {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 8px 14px;
}

.design-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
  background: var(--ui-color-surface-subtle);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-lg);
}

.design-add-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) auto;
  gap: 10px;
  align-items: end;
}

.design-connection {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  background: var(--ui-color-surface-subtle);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
}

.design-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.design-form-grid--3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: end;
}

.design-pose-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 10px;
}

</style>
