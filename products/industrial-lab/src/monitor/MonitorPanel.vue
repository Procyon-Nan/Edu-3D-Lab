<script setup lang="ts">
import { computed } from 'vue'
import {
  AlertTriangle,
  Crosshair,
  Pause,
  Play,
  ScanLine,
  Square,
  StepForward,
} from 'lucide-vue-next'
import {
  SignalReadout,
  UiButton,
  UiToolButton,
} from '@edu/ui'
import type { RunAction, RunState, Target } from '@edu/contracts'
import type { IndustrialController } from '../shared/controller'
import {
  MATERIAL_STAGE_LABELS,
  formatMonitorTime,
  type MaterialMonitorState,
  type MonitorEventKind,
} from './engine'
import { radToDeg } from '../shared/geometry'
import type { JointTargets } from '../process/config'

const props = defineProps<{ controller: IndustrialController }>()
const c = props.controller

const monitor = computed(() => c.monitor)
const plan = computed(() => c.plan)
const design = computed(() => c.design)
const busy = computed(() => c.runBusy)

const RUN_STATE_LABELS: Readonly<Record<RunState, string>> = {
  idle: '待运行',
  preparing: '准备中',
  running: '运行中',
  paused: '已暂停',
  ready: '就绪',
  stopped: '已停止',
  failed: '运行失败',
  disposed: '已关闭',
}

const colorNames: Readonly<Record<string, string>> = {
  red: '红色',
  blue: '蓝色',
}

function colorLabel(color: string): string {
  return colorNames[color] ?? color
}

function formatValue(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  const abs = Math.abs(value)
  if (abs >= 1000) return String(Number(value.toFixed(1)))
  if (abs >= 1) return String(Number(value.toFixed(2)))
  if (abs >= 0.001) return String(Number(value.toFixed(3)))
  return value.toExponential(2)
}

function formatPosition(material: MaterialMonitorState): string {
  if (material.position === null) return '等待位姿'
  return `(${material.position[0].toFixed(3)}, ${material.position[1].toFixed(3)}, ${material.position[2].toFixed(3)}) m`
}

const EVENT_LABELS: Readonly<Record<MonitorEventKind, string>> = {
  start: '启动',
  stop: '停止',
  enter: '进入',
  leave: '离开',
  grasp: '抓取',
  release: '释放',
  place: '放置',
  misplace: '错放',
}

const recentEvents = computed(() => [...monitor.value.events].reverse().slice(0, 12))

const SENSOR_FIELD_LABELS: Readonly<Record<string, string>> = {
  clear: 'Clear C',
  red: 'Red R',
  green: 'Green G',
  blue: 'Blue B',
}

function signalLabel(channelId: string): string {
  if (channelId.startsWith('industrial-sorting:sensor:')) {
    const field = channelId.slice(channelId.lastIndexOf(':') + 1)
    return `颜色传感器 ${SENSOR_FIELD_LABELS[field] ?? field}`
  }
  if (channelId.startsWith('industrial-sorting:held:')) {
    return `${channelId.slice('industrial-sorting:held:'.length)} 夹持`
  }
  if (channelId.startsWith('signal:') && channelId.includes('"displacement"')) {
    return '夹爪开口'
  }
  return channelId
}

const signals = computed(() => {
  const ordered = [...monitor.value.signals].sort((left, right) => {
    const leftPriority = left.channelId.startsWith('industrial-sorting:') ? 0 : 1
    const rightPriority = right.channelId.startsWith('industrial-sorting:') ? 0 : 1
    return leftPriority - rightPriority
  })
  return ordered.slice(0, 10).map((reading) => ({
    channelId: reading.channelId,
    label: signalLabel(reading.channelId),
    unit: monitor.value.channelUnits[reading.channelId] ?? '',
    valid: reading.sample.valid,
    value: reading.sample.valid ? formatValue(reading.sample.value) : '缺测',
    time: reading.sample.time,
  }))
})

const detectedMaterials = computed(() =>
  monitor.value.materials.filter((material) => material.inDetectionZone),
)

const activeGrasps = computed(() =>
  monitor.value.materials.filter((material) => material.graspArmId !== null),
)

const primaryAction = computed((): { action: RunAction; label: string; icon: typeof Play; disabled: boolean } => {
  const state = monitor.value.runState
  if (state === 'running') {
    return { action: 'pause', label: '暂停', icon: Pause, disabled: busy.value }
  }
  if (state === 'paused') {
    return { action: 'resume', label: '继续', icon: Play, disabled: busy.value }
  }
  if (state === 'preparing') {
    return { action: 'start', label: '准备中…', icon: Play, disabled: true }
  }
  if (state === 'failed') {
    return { action: 'start', label: '运行失败', icon: Play, disabled: true }
  }
  if (state === 'disposed') {
    return { action: 'start', label: '已关闭', icon: Play, disabled: true }
  }
  return { action: 'start', label: '运行', icon: Play, disabled: busy.value }
})

const canStep = computed(() => monitor.value.runState === 'paused' && !busy.value)
const canStop = computed(
  () =>
    !busy.value &&
    (monitor.value.runState === 'running' ||
      monitor.value.runState === 'paused' ||
      monitor.value.runState === 'failed'),
)

function control(action: RunAction): void {
  void c.control(action)
}

function formatJoints(target: JointTargets): string {
  return `底座 ${radToDeg(target.baseRad).toFixed(0)}° · 肩部 ${radToDeg(target.shoulderRad).toFixed(0)}° · 肘部 ${radToDeg(target.elbowRad).toFixed(0)}° · 夹爪 ${(target.gripperOpeningM * 1000).toFixed(0)} mm`
}

interface StepView {
  id: string
  title: string
  detail: string
  live: string
  target: Target | null
}

const activeStepIndex = computed(() => {
  const state = monitor.value.runState
  if (state !== 'running' && state !== 'paused') return -1
  const materials = monitor.value.materials
  if (detectedMaterials.value.length > 0) return 1
  if (activeGrasps.value.length > 0) return 2
  if (
    materials.length > 0 &&
    materials.every((material) => material.stage === 'placed' || material.stage === 'misplaced')
  ) {
    return 4
  }
  return 0
})

function deviceTarget(deviceId: string | null): Target | null {
  return deviceId === null ? null : { deviceId, partPath: [] }
}

const steps = computed<StepView[]>(() => {
  const conveyor = plan.value.conveyor
  const sensor = plan.value.sensor
  const arm = plan.value.arm
  const config = plan.value.config
  const counts = monitor.value.counts
  const firstMaterial = plan.value.materials[0]?.device.id ?? null
  const firstColor = plan.value.colors[0] ?? null
  const firstBin = plan.value.bins.find((bin) => bin.color === firstColor)?.device.id ?? plan.value.bins[0]?.device.id ?? null
  const placeEntries = plan.value.colors
    .map((color) => {
      const target = config.arm.place[color]
      return target === undefined ? null : `${colorLabel(color)}：${formatJoints(target)}`
    })
    .filter((line): line is string => line !== null)

  return [
    {
      id: 'feed',
      title: '上料与输送',
      detail:
        conveyor === null
          ? '未配置输送段'
          : `${conveyor.device.id} · ${config.conveyor.direction === 1 ? '+X' : '-X'} · ${config.conveyor.speedMps.toFixed(2)} m/s · ${plan.value.materials.length} 件物料`,
      live: `进入 ${counts.entered}`,
      target: deviceTarget(conveyor?.device.id ?? firstMaterial),
    },
    {
      id: 'detect',
      title: '视觉检测',
      detail:
        sensor === null || conveyor === null
          ? '未配置颜色传感器或输送段'
          : `${sensor.device.id} · 积分 ${config.sensor.integrationTimeMs.toFixed(1)} ms · 分区 ${(config.conveyor.detectionCenterM).toFixed(3)} ± ${(config.conveyor.detectionWidthM / 2).toFixed(3)} m`,
      live: `区内 ${detectedMaterials.value.length} · 进入 ${counts.entered}`,
      target: sensor === null ? null : { deviceId: sensor.device.id, partPath: [] },
    },
    {
      id: 'pick',
      title: '抓取定位',
      detail:
        arm === null
          ? '未配置机械臂'
          : `${arm.device.id} · 抓取 ${formatJoints(config.arm.pick)}`,
      live: `抓取 ${counts.grasped} · 持有 ${activeGrasps.value.length}`,
      target: arm === null ? null : { deviceId: arm.device.id, partPath: [] },
    },
    {
      id: 'place',
      title: '分拣放置',
      detail:
        placeEntries.length === 0
          ? '尚未配置放置关节目标与料盒'
          : placeEntries.join(' ｜ '),
      live: `放置 ${counts.placed} · 错放 ${counts.misplaced}`,
      target: deviceTarget(firstBin ?? arm?.device.id ?? null),
    },
    {
      id: 'home',
      title: '复位',
      detail:
        arm === null
          ? '未配置机械臂'
          : `${arm.device.id} · 原点 ${formatJoints(config.arm.home)}`,
      live: `抓取关系 ${activeGrasps.value.length}`,
      target: arm === null ? null : { deviceId: arm.device.id, partPath: [] },
    },
  ]
})

function locate(target: Target | null): void {
  if (target === null) return
  c.selectTarget({ deviceId: target.deviceId, partPath: [...target.partPath] })
}

function locateDevice(deviceId: string): void {
  c.selectTarget({ deviceId, partPath: [] })
}

const materialRows = computed(() =>
  monitor.value.materials.map((material) => ({
    ...material,
    stageLabel: MATERIAL_STAGE_LABELS[material.stage],
    colorText: colorLabel(material.color),
    positionText: formatPosition(material),
  })),
)

const hasPlanMaterials = computed(() => plan.value.materials.length > 0)

const statusClass = computed(() => `is-${monitor.value.runState}`)

const stopNotice = computed(() => {
  if (monitor.value.notice !== null) return monitor.value.notice
  return null
})

const diagnosticText = computed(() => {
  if (monitor.value.lastDiagnostic !== null) return monitor.value.lastDiagnostic
  return null
})

const designDeviceCount = computed(() => design.value.devices.length)
</script>

<template>
  <div class="monitor-panel">
    <div class="mp-head">
      <div class="mp-head-left">
        <span class="mp-state" :class="statusClass">
          <i aria-hidden="true"></i>
          {{ RUN_STATE_LABELS[monitor.runState] }}
        </span>
        <span class="mp-meta">{{ formatMonitorTime(monitor.time) }} · tick {{ monitor.tick }}</span>
        <span v-if="monitor.runId !== null" class="mp-meta">run {{ monitor.runId }}</span>
        <span class="mp-meta">{{ designDeviceCount }} 个设备</span>
      </div>
      <div class="mp-controls">
        <UiButton
          variant="primary"
          size="sm"
          :loading="busy"
          :disabled="primaryAction.disabled"
          @click="control(primaryAction.action)"
        >
          <component :is="primaryAction.icon" :size="14" aria-hidden="true" />
          {{ primaryAction.label }}
        </UiButton>
        <UiButton
          variant="secondary"
          size="sm"
          :disabled="!canStep"
          title="暂停时单步推进一个同步间隔"
          @click="control('step')"
        >
          <StepForward :size="14" aria-hidden="true" />
          单步
        </UiButton>
        <UiButton
          variant="ghost"
          size="sm"
          :disabled="!canStop"
          @click="control('stop')"
        >
          <Square :size="13" aria-hidden="true" />
          停止
        </UiButton>
      </div>
    </div>

    <div v-if="c.lastError !== null || diagnosticText !== null || stopNotice !== null" class="mp-banners">
      <div v-if="c.lastError !== null" class="mp-banner is-error" role="alert">
        <AlertTriangle :size="13" aria-hidden="true" />
        <span>{{ c.lastError }}</span>
      </div>
      <div v-if="diagnosticText !== null" class="mp-banner is-error" role="alert">
        <AlertTriangle :size="13" aria-hidden="true" />
        <span>{{ diagnosticText }}</span>
      </div>
      <div v-if="stopNotice !== null" class="mp-banner is-info" role="status">
        <span>{{ stopNotice }}</span>
      </div>
    </div>

    <div class="mp-grid">
      <section class="mp-col">
        <div class="mp-counts">
          <SignalReadout stacked label="进入" :value="monitor.counts.entered" unit="件" :channel="0" />
          <SignalReadout stacked label="抓取" :value="monitor.counts.grasped" unit="件" :channel="1" />
          <SignalReadout stacked label="放置" :value="monitor.counts.placed" unit="件" :channel="2" />
          <SignalReadout stacked label="错放" :value="monitor.counts.misplaced" unit="件" :channel="5" />
        </div>

        <div class="mp-sub-head">
          <span>物料分拣监测</span>
          <span class="mp-sub-meta">{{ monitor.materials.length }} 件</span>
        </div>
        <div v-if="materialRows.length === 0" class="mp-hint">
          {{ hasPlanMaterials ? '等待运行帧位姿' : '尚未选择物料源，请在“工艺编排”中配置物料与进料顺序。' }}
        </div>
        <div v-else class="mp-materials">
          <div v-for="material in materialRows" :key="material.deviceId" class="mp-material">
            <div class="mp-material-head">
              <span class="mp-material-name">{{ material.deviceId }}</span>
              <span class="mp-color-chip">{{ material.colorText }}</span>
              <span class="mp-stage" :class="`is-${material.stage}`">{{ material.stageLabel }}</span>
              <UiToolButton
                label="在场景中定位物料"
                size="sm"
                @click="locateDevice(material.deviceId)"
              >
                <Crosshair :size="13" aria-hidden="true" />
              </UiToolButton>
            </div>
            <div class="mp-material-meta">
              <span>入 {{ material.enteredCount }}</span>
              <span>抓 {{ material.graspedCount }}</span>
              <span>放 {{ material.placedCount }}</span>
              <span v-if="material.misplacedCount > 0" class="is-warn">错 {{ material.misplacedCount }}</span>
              <span v-if="material.graspArmId !== null" class="is-accent">夹爪 {{ material.graspArmId }}</span>
              <span v-if="material.binId !== null" class="is-accent">料盒 {{ material.binId }}</span>
            </div>
            <div class="mp-material-pos">
              {{ material.positionText }}
              <span v-if="material.poseTime !== null">· {{ formatMonitorTime(material.poseTime) }}</span>
            </div>
          </div>
        </div>
      </section>

      <section class="mp-col">
        <div class="mp-sub-head">
          <span>工序流程</span>
          <span class="mp-sub-meta">
            {{ activeStepIndex >= 0 ? `当前 ${activeStepIndex + 1}/5` : '等待运行' }}
          </span>
        </div>
        <div class="mp-steps">
          <UiButton
            v-for="(step, index) in steps"
            :key="step.id"
            class="mp-step"
            align="start"
            multiline
            :class="{ 'is-active': activeStepIndex === index }"
            variant="ghost"
            size="sm"
            block
            :pressed="activeStepIndex === index"
            :disabled="step.target === null"
            @click="locate(step.target)"
          >
            <span class="mp-step-index">{{ index + 1 }}</span>
            <span class="mp-step-main">
              <span class="mp-step-title">{{ step.title }}</span>
              <span class="mp-step-detail">{{ step.detail }}</span>
              <span class="mp-step-live">{{ step.live }}</span>
            </span>
          </UiButton>
        </div>
        <div v-if="plan.bins.length === 0" class="mp-hint">
          尚未分配分拣料盒。
        </div>
      </section>

      <section class="mp-col">
        <div class="mp-sub-head">
          <span>检测与信号</span>
          <span class="mp-sub-meta">
            <ScanLine :size="12" aria-hidden="true" />
            区内 {{ detectedMaterials.length }}
          </span>
        </div>
        <div class="mp-zone">
          <span v-if="detectedMaterials.length === 0" class="mp-hint">分拣区无物料</span>
          <span
            v-for="material in detectedMaterials"
            :key="material.deviceId"
            class="mp-detected-chip"
          >
            {{ material.deviceId }} · {{ colorLabel(material.color) }}
          </span>
        </div>
        <div class="mp-signals">
          <div v-if="signals.length === 0" class="mp-hint">等待运行帧信号通道</div>
          <div v-for="signal in signals" :key="signal.channelId" class="mp-signal">
            <span class="mp-signal-id" :title="signal.channelId">{{ signal.label }}</span>
            <span class="mp-signal-value" :class="{ 'is-invalid': !signal.valid }">
              {{ signal.value }}<small v-if="signal.unit !== '' && signal.valid"> {{ signal.unit }}</small>
            </span>
          </div>
          <p v-if="monitor.unitError !== null" class="mp-hint is-warn">{{ monitor.unitError }}</p>
        </div>

        <div class="mp-sub-head">
          <span>事件记录</span>
          <span class="mp-sub-meta">{{ monitor.events.length }} 条</span>
        </div>
        <div class="mp-events">
          <div v-if="recentEvents.length === 0" class="mp-hint">尚无检测、抓取或放置事件</div>
          <div v-for="event in recentEvents" :key="event.id" class="mp-event" :class="`is-${event.kind}`">
            <time>{{ formatMonitorTime(event.time) }}</time>
            <span class="mp-event-kind">{{ EVENT_LABELS[event.kind] }}</span>
            <span class="mp-event-text">{{ event.text }}</span>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.monitor-panel {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: var(--ui-space-2) var(--ui-space-3) var(--ui-space-3);
  background: var(--ui-color-surface);
  color: var(--ui-color-text);
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.mp-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--ui-space-2);
}

.mp-head-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.mp-state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 9px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.mp-state i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ui-color-text-muted);
}

.mp-state.is-running {
  background: var(--ui-color-success-soft);
  color: var(--ui-color-success);
}

.mp-state.is-running i {
  background: var(--ui-color-success);
}

.mp-state.is-paused {
  background: var(--ui-color-warning-soft);
  color: var(--ui-color-warning);
}

.mp-state.is-paused i {
  background: var(--ui-color-warning);
}

.mp-state.is-failed {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}

.mp-state.is-failed i {
  background: var(--ui-color-danger);
}

.mp-meta {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
}

.mp-controls {
  display: flex;
  align-items: center;
  gap: 4px;
}

.mp-banners {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.mp-banner {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 5px 8px;
  border-radius: var(--ui-radius-sm);
  font-size: var(--ui-font-size-xs);
  line-height: var(--ui-line-height-normal);
}

.mp-banner.is-error {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}

.mp-banner.is-info {
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text-muted);
}

.mp-grid {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1.05fr) minmax(0, 1.05fr);
  gap: var(--ui-space-3);
  align-items: start;
}

@media (max-width: 980px) {
  .mp-grid {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
}

.mp-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.mp-counts {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  padding: 6px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
}

.mp-sub-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-xs);
  font-weight: 640;
}

.mp-sub-meta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--ui-color-text-muted);
  font-weight: 500;
}

.mp-hint {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: var(--ui-line-height-normal);
}

.mp-hint.is-warn {
  color: var(--ui-color-warning);
}

.mp-materials {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.mp-material {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 5px 7px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
}

.mp-material-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.mp-material-name {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-color-chip {
  padding: 0 6px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
}

.mp-stage {
  margin-left: auto;
  padding: 1px 7px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
}

.mp-stage.is-detected {
  background: var(--ui-color-accent-soft);
  color: var(--ui-color-accent);
}

.mp-stage.is-carrying {
  background: var(--ui-color-warning-soft);
  color: var(--ui-color-warning);
}

.mp-stage.is-placed {
  background: var(--ui-color-success-soft);
  color: var(--ui-color-success);
}

.mp-stage.is-misplaced {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}

.mp-material-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 9px;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
}

.mp-material-meta .is-warn {
  color: var(--ui-color-danger);
}

.mp-material-meta .is-accent {
  color: var(--ui-color-accent);
}

.mp-material-pos {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
}

.mp-steps {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.mp-step-index {
  flex: none;
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: 10px;
  font-weight: 600;
  margin-top: 1px;
}

.mp-step.is-active .mp-step-index {
  background: var(--ui-color-accent-solid);
  color: var(--ui-color-text-on-accent);
}

.mp-step-main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1 1 auto;
}

.mp-step-title {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.mp-step-detail,
.mp-step-live {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-step-live {
  color: var(--ui-color-accent);
}

.mp-zone {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-height: 22px;
}

.mp-detected-chip {
  padding: 1px 7px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-accent-soft);
  color: var(--ui-color-accent);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
}

.mp-signals {
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: 92px;
  overflow: auto;
  padding: 5px 7px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.mp-signal {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--ui-font-size-xs);
}

.mp-signal-id {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-color-text-muted);
  font-family: var(--ui-font-mono);
}

.mp-signal-value {
  flex: none;
  color: var(--ui-color-text-strong);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.mp-signal-value.is-invalid {
  color: var(--ui-color-danger);
}

.mp-events {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 104px;
  overflow: auto;
  padding: 4px 6px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.mp-event {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.mp-event time {
  flex: none;
  color: var(--ui-color-text-muted);
  font-variant-numeric: tabular-nums;
}

.mp-event-kind {
  flex: none;
  padding: 0 5px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: 10px;
}

.mp-event.is-enter .mp-event-kind,
.mp-event.is-leave .mp-event-kind {
  color: var(--ui-color-accent);
}

.mp-event.is-grasp .mp-event-kind,
.mp-event.is-release .mp-event-kind {
  color: var(--ui-color-warning);
}

.mp-event.is-place .mp-event-kind {
  color: var(--ui-color-success);
}

.mp-event.is-misplace .mp-event-kind {
  color: var(--ui-color-danger);
}

.mp-event-text {
  min-width: 0;
  color: var(--ui-color-text);
  word-break: break-word;
}
</style>
