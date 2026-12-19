<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type {
  Connection,
  ExperimentDesign,
  DeviceDefinition,
  Diagnostic,
  MeasurementWindow,
  RunAction,
  RunFrame,
  RunState,
  SimEvent,
  Target,
} from '@edu/contracts'
import { buildChannelCatalog, recommendDefaultChannels } from '@edu/workbench'
import { Pause, Play, Plus, SkipForward, Square, Trash2 } from 'lucide-vue-next'
import {
  SignalPlot,
  SignalReadout,
  UiButton,
  UiCheckbox,
  UiEmptyState,
  UiSelect,
  UiTabs,
} from '@edu/ui'
import type { SignalSeries, UiSelectOption, UiTabItem } from '@edu/ui'
import { errorMessage } from '../../api'
import { createSimulation } from '../runtime'
import { DRAFT_DEVICE_ID } from '../device-scene'

const props = defineProps<{
  design: ExperimentDesign
  definitions: DeviceDefinition[]
  definition?: DeviceDefinition
  testConnections?: Connection[]
}>()

const emit = defineEmits<{
  'update:connections': [value: Connection[]]
  frame: [frame: RunFrame | null]
  locate: [target: Target]
}>()

const RUN_STATE_LABELS: Record<RunState, string> = {
  idle: '未运行',
  preparing: '准备中',
  ready: '已就绪',
  running: '运行中',
  paused: '已暂停',
  stopped: '已停止',
  failed: '运行失败',
  disposed: '已释放',
}

const testConnections = computed(() => props.testConnections ?? [])
const tab = ref<'readings' | 'diagnostics' | 'wiring'>('readings')
const tabs = computed<UiTabItem[]>(() => [
  { id: 'readings', label: '试运行读数', badge: channels.value.length },
  { id: 'diagnostics', label: '诊断与日志', badge: diagnostics.value.length + logs.value.length },
  ...(props.definition ? [{ id: 'wiring', label: '测试接线', badge: testConnections.value.length }] : []),
])

let client: ReturnType<typeof createSimulation> | null = null
let unsubscribe: (() => void) | null = null
let measureTimer: number | undefined
let measuring = false
let disposed = false

const busy = ref(false)
const error = ref('')
const runState = ref<RunState>('idle')
const runTime = ref(0)
const runTick = ref(0)
const activeRunId = ref<string | null>(null)
const values = shallowRef(new Map<string, number | null>())
const diagnostics = ref<Diagnostic[]>([])
const logs = ref<{ time: number; boardId: string; text: string }[]>([])
const units = new Map<string, string>()
const channels = shallowRef<ReturnType<typeof buildChannelCatalog>>([])
const windows = shallowRef<MeasurementWindow[]>([])
const selectedChannels = ref<string[]>([])

const running = computed(() => runState.value === 'running')
const paused = computed(() => runState.value === 'paused')
const canStart = computed(() =>
  ['idle', 'ready', 'stopped', 'failed'].includes(runState.value),
)
const stateTone = computed(() => {
  if (runState.value === 'failed') return 'plat-chip--danger'
  if (runState.value === 'running') return 'plat-chip--success'
  if (runState.value === 'paused') return 'plat-chip--warning'
  return ''
})

const series = computed<SignalSeries[]>(() => {
  const samples = new Map(windows.value.map(item => [item.channelId, item.samples]))
  return channels.value.map(channel => ({
    id: channel.id,
    label: channel.label,
    unit: channel.displayUnit,
    samples: samples.get(channel.id) ?? [],
  }))
})

function applyAck(value: { state: RunState; runId: string | null; tick: number; time: number }) {
  runState.value = value.state
  runTime.value = value.time
  runTick.value = value.tick
  if (value.runId) {
    activeRunId.value = value.runId
  }
}

function mergeDiagnostic(item: Diagnostic) {
  if (diagnostics.value.some((existing) => existing.id === item.id)) return
  diagnostics.value = [...diagnostics.value, item]
}

function resetRunData() {
  values.value = new Map()
  emit('frame', null)
  diagnostics.value = []
  logs.value = []
  units.clear()
  channels.value = []
  windows.value = []
  selectedChannels.value = []
  runTime.value = 0
  runTick.value = 0
  activeRunId.value = null
}

function collectChannels(frame: RunFrame) {
  const readings = new Map(values.value)
  for (const { channelId, sample } of frame.signals) {
    readings.set(channelId, sample.valid ? sample.value : null)
  }
  values.value = readings
  if (units.size < readings.size) void refreshMeasurements()
}

async function refreshMeasurements() {
  if (!client || measuring || disposed) return
  // 新通道首次读取时取得单位，之后只取勾选曲线的采样窗口。
  const ids = new Set(selectedChannels.value)
  for (const channel of values.value.keys()) {
    if (!units.has(channel)) ids.add(channel)
  }
  if (ids.size === 0) {
    windows.value = []
    return
  }
  measuring = true
  try {
    const result = await client.readMeasurements([...ids])
    if (disposed) return
    const previousSize = units.size
    for (const item of result) units.set(item.channelId, item.unit)
    if (units.size !== previousSize) {
      const catalog = buildChannelCatalog([...units.keys()], Object.fromEntries(units), {
        design: props.design,
        definitions: props.definitions,
      })
      if (previousSize === 0) {
        selectedChannels.value = recommendDefaultChannels(catalog, { max: 2 })
      }
      const selected = new Set(selectedChannels.value)
      channels.value = catalog.sort((a, b) => Number(selected.has(b.id)) - Number(selected.has(a.id)))
    }
    windows.value = result.filter(item => selectedChannels.value.includes(item.channelId))
  } catch (cause) {
    if (!disposed) error.value = errorMessage(cause)
  } finally {
    measuring = false
  }
}

function onSimEvent(event: SimEvent) {
  if (event.kind === 'frame') {
    if (activeRunId.value && event.value.runId !== activeRunId.value) return
    runTime.value = event.value.time
    runTick.value = event.value.tick
    collectChannels(event.value)
    emit('frame', event.value)
    return
  }
  if (event.kind === 'state') {
    applyAck(event.value)
    return
  }
  if (event.kind === 'log') {
    logs.value = [...logs.value.slice(-199), { time: event.time, boardId: event.boardId, text: event.text }]
    return
  }
  if (event.kind === 'diagnostic') {
    mergeDiagnostic(event.value)
  }
}

async function startRun() {
  if (!client || busy.value) return
  busy.value = true
  error.value = ''
  resetRunData()
  try {
    const prepared = await client.prepare(props.design, props.definitions)
    applyAck(prepared)
    const ack = await client.control('start')
    applyAck(ack)
    if (!ack.runId) {
      activeRunId.value = null
    }
  } catch (cause) {
    error.value = errorMessage(cause)
  } finally {
    busy.value = false
  }
}

async function control(action: RunAction) {
  if (!client || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const ack = await client.control(action)
    applyAck(ack)
    if (action === 'stop') {
      activeRunId.value = null
      emit('frame', null)
      await refreshMeasurements()
    } else if (action === 'pause' || action === 'step') {
      await refreshMeasurements()
    }
  } catch (cause) {
    error.value = errorMessage(cause)
  } finally {
    busy.value = false
  }
}

function toggleChannel(id: string, visible: boolean) {
  if (visible) selectedChannels.value.push(id)
  else selectedChannels.value = selectedChannels.value.filter(item => item !== id)
  void refreshMeasurements()
}

/* ------------------------------ 测试接线 ------------------------------ */

const electricalPorts = computed(() =>
  props.definition?.ports.filter(port => port.kind === 'electrical') ?? [],
)
const portOptions = computed<UiSelectOption<string>[]>(() =>
  electricalPorts.value.map((port) => ({
    value: port.id,
    label: `${port.id}（${port.direction}${port.unit ? ` · ${port.unit}` : ''}）`,
  })),
)
const wirePortA = ref('')
const wirePortB = ref('')
const wiringError = ref('')

function addTestWire() {
  if (!wirePortA.value || !wirePortB.value) {
    wiringError.value = '请选择测试接线两端的端口'
    return
  }
  const used = new Set(testConnections.value.map((connection) => connection.id))
  let index = used.size + 1
  while (used.has(`test-wire-${index}`)) index += 1
  const connection: Connection = {
    id: `test-wire-${index}`,
    kind: 'wire',
    parameters: {},
    a: { deviceId: DRAFT_DEVICE_ID, partPath: [], portId: wirePortA.value },
    b: { deviceId: DRAFT_DEVICE_ID, partPath: [], portId: wirePortB.value },
  }
  emit('update:connections', [...testConnections.value, connection])
  wiringError.value = ''
}

function removeTestWire(connectionId: string) {
  emit(
    'update:connections',
    testConnections.value.filter((connection) => connection.id !== connectionId),
  )
}

function testWireLabel(connection: Connection): string {
  if (connection.kind === 'wire') {
    return `${connection.a.portId} ↔ ${connection.b.portId}`
  }
  return connection.id
}

onMounted(() => {
  try {
    client = createSimulation()
    unsubscribe = client.subscribe(onSimEvent)
  } catch (cause) {
    error.value = errorMessage(cause)
    return
  }
  measureTimer = window.setInterval(() => {
    if (runState.value === 'running') {
      void refreshMeasurements()
    }
  }, 600)
})

onBeforeUnmount(() => {
  disposed = true
  if (measureTimer !== undefined) {
    window.clearInterval(measureTimer)
    measureTimer = undefined
  }
  unsubscribe?.()
  unsubscribe = null
  if (client) {
    void client.dispose()
    client = null
  }
})
</script>

<template>
  <section class="test-bench">

    <div class="test-bench__bar">
      <div class="plat-row plat-row--wrap">
        <UiButton
          v-if="canStart"
          variant="primary"
          size="sm"
          :loading="busy"
          @click="startRun"
        >
          <Play :size="14" aria-hidden="true" />
          {{ runState === 'stopped' || runState === 'failed' ? '重新启动试运行' : '启动试运行' }}
        </UiButton>
        <UiButton
          v-if="running"
          variant="secondary"
          size="sm"
          :disabled="busy"
          @click="control('pause')"
        >
          <Pause :size="14" aria-hidden="true" />
          暂停
        </UiButton>
        <template v-if="paused">
          <UiButton variant="primary" size="sm" :loading="busy" @click="control('resume')">
            <Play :size="14" aria-hidden="true" />
            继续
          </UiButton>
          <UiButton variant="secondary" size="sm" :disabled="busy" @click="control('step')">
            <SkipForward :size="14" aria-hidden="true" />
            单步
          </UiButton>
        </template>
        <UiButton
          v-if="running || paused"
          variant="secondary"
          size="sm"
          :disabled="busy"
          @click="control('stop')"
        >
          <Square :size="14" aria-hidden="true" />
          停止
        </UiButton>
        <span class="plat-chip" :class="stateTone">{{ RUN_STATE_LABELS[runState] }}</span>
        <span class="plat-caption test-bench__clock">
          仿真时间 {{ runTime.toFixed(3) }} s · 步 {{ runTick }}
        </span>
      </div>
      <UiTabs v-model="tab" :tabs="tabs" size="sm" aria-label="试运行面板" />
    </div>

    <p v-if="error" class="plat-alert plat-alert--error test-bench__error" role="alert">{{ error }}</p>

    <div class="test-bench__body">
      <template v-if="tab === 'readings'">
        <UiEmptyState
          v-if="series.length === 0"
          title="尚无试运行读数"
          description="启动试运行后，可勾选信号通道查看采样曲线。"
        />
        <div v-else class="readings-grid">
          <div class="readings-values">
            <div v-for="(item, index) in channels" :key="item.id" class="reading-row">
              <UiCheckbox
                :model-value="selectedChannels.includes(item.id)"
                @change="toggleChannel(item.id, $event)"
              >
                <span class="ui-visually-hidden">显示{{ item.label }}曲线</span>
              </UiCheckbox>
              <SignalReadout
                :label="item.label"
                :value="values.get(item.id) ?? null"
                :unit="item.displayUnit"
                :channel="index"
                stacked
              />
            </div>
          </div>
          <div class="readings-plot">
            <SignalPlot
              :series="series"
              :selected="selectedChannels"
              :height="132"
              :show-legend="false"
            />
          </div>
        </div>
      </template>

      <template v-else-if="tab === 'diagnostics'">
        <div class="diag-grid">
          <div class="plat-stack plat-stack--sm">
            <span class="plat-label">诊断（{{ diagnostics.length }}）</span>
            <div v-if="diagnostics.length === 0" class="plat-muted">本轮运行暂无诊断。</div>
            <div v-else class="diag-list">
              <button
                v-for="item in diagnostics"
                :key="item.id"
                type="button"
                class="diag-item"
                :disabled="!item.target"
                @click="item.target && emit('locate', item.target)"
              >
                <span class="plat-chip plat-chip--danger">{{ item.domain }}</span>
                <span class="diag-item__text">{{ item.message }}</span>
                <span v-if="item.target" class="plat-caption">
                  定位：{{ item.target.deviceId }}{{ item.target.partPath.length ? ` / ${item.target.partPath.join(' / ')}` : '' }}{{ item.target.portId ? ` · ${item.target.portId}` : '' }}
                </span>
              </button>
            </div>
          </div>
          <div class="plat-stack plat-stack--sm">
            <span class="plat-label">日志（{{ logs.length }}）</span>
            <div v-if="logs.length === 0" class="plat-muted">本轮运行暂无日志输出。</div>
            <div v-else class="log-list">
              <div v-for="(line, index) in logs" :key="index" class="log-line">
                <span class="plat-caption">{{ line.time.toFixed(3) }}s</span>
                <span class="plat-mono">{{ line.boardId }}</span>
                <span>{{ line.text }}</span>
              </div>
            </div>
          </div>
        </div>
      </template>

      <template v-else>
        <div class="wiring-grid">
          <div class="plat-stack plat-stack--sm">
            <span class="plat-label">测试接线（{{ testConnections.length }}）</span>
            <div v-if="testConnections.length === 0" class="plat-muted">
              在设备端口之间添加测试接线，启动试运行时会装入临时实验设计。
            </div>
            <div v-else class="plat-stack plat-stack--sm">
              <div v-for="connection in testConnections" :key="connection.id" class="wiring-row">
                <span class="plat-mono">{{ connection.id }}</span>
                <span class="wiring-row__label">{{ testWireLabel(connection) }}</span>
                <UiButton
                  variant="ghost"
                  size="sm"
                  icon-only
                  aria-label="移除测试接线"
                  title="移除测试接线"
                  @click="removeTestWire(connection.id)"
                >
                  <Trash2 :size="14" aria-hidden="true" />
                </UiButton>
              </div>
            </div>
          </div>
          <div class="plat-stack plat-stack--sm">
            <span class="plat-label">添加测试导线</span>
            <div class="wiring-form">
              <UiSelect
                v-model="wirePortA"
                label="端口 A"
                :options="portOptions"
                placeholder="选择电气端口"
                size="sm"
                :disabled="portOptions.length === 0"
              />
              <UiSelect
                v-model="wirePortB"
                label="端口 B"
                :options="portOptions"
                placeholder="选择电气端口"
                size="sm"
                :disabled="portOptions.length === 0"
              />
              <UiButton
                variant="secondary"
                size="sm"
                :disabled="portOptions.length === 0"
                @click="addTestWire"
              >
                <Plus :size="14" aria-hidden="true" />
                添加接线
              </UiButton>
            </div>
            <p v-if="portOptions.length === 0" class="plat-caption">
              当前设备尚未定义电气端口，请先在右侧「端口」标签添加端口。
            </p>
            <p v-if="wiringError" class="plat-field-error" role="alert">{{ wiringError }}</p>
          </div>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.test-bench {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  padding: 10px 14px;
  background: var(--ui-color-surface);
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-xl);
  box-shadow: var(--ui-shadow-sm);
}

.test-bench__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex: none;
}

.test-bench__clock {
  white-space: nowrap;
}

.test-bench__error {
  margin-top: 6px;
  padding: 6px 10px;
  font-size: var(--ui-font-size-sm);
}

.test-bench__body {
  flex: 1;
  min-height: 0;
  margin-top: 8px;
  overflow: auto;
}

.readings-grid {
  display: grid;
  grid-template-columns: minmax(230px, 0.8fr) minmax(0, 1.4fr);
  gap: 16px;
  grid-template-rows: minmax(0, 1fr);
  height: 100%;
}

.readings-values {
  display: grid;
  align-content: start;
  overflow-y: auto;
  gap: 8px;
}

.reading-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 4px;
}

.readings-plot {
  min-width: 0;
}

.diag-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
}

.diag-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.diag-item {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 4px 8px;
  align-items: center;
  width: 100%;
  padding: 7px 10px;
  text-align: left;
  background: var(--ui-color-surface-subtle);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  color: var(--ui-color-text);
  transition: border-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.diag-item:not(:disabled):hover {
  border-color: var(--ui-color-border-hover);
}

.diag-item:disabled {
  cursor: default;
}

.diag-item__text {
  font-size: var(--ui-font-size-sm);
  line-height: 1.5;
}

.diag-item .plat-caption {
  grid-column: 1 / -1;
}

.log-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 132px;
  overflow: auto;
  padding: 8px 10px;
  background: var(--ui-color-surface-subtle);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
}

.log-line {
  display: flex;
  gap: 8px;
  align-items: baseline;
  font-size: var(--ui-font-size-sm);
  line-height: 1.5;
}

.wiring-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
  gap: 20px;
}

.wiring-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  padding: 5px 8px;
  background: var(--ui-color-surface-subtle);
  border-radius: var(--ui-radius-md);
}

.wiring-row__label {
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
}

.wiring-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  gap: 8px;
  align-items: end;
}
</style>
