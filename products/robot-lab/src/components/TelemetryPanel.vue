<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  Activity,
  Move3d,
  Play,
  RefreshCw,
} from 'lucide-vue-next'
import {
  NumericField,
  SignalPlot,
  SignalReadout,
  UiButton,
  UiEmptyState,
  UiReadonlyHint,
  UiSelect,
} from '@edu/ui'
import type { Target } from '@edu/contracts'
import type { SignalSeries, SignalTimeWindow } from '@edu/ui'
import type { RobotLabStore } from '../store'
import {
  buildObstaclePositionInteraction,
  OBSTACLE_POSITION_INPUT,
} from '../experiments/observation'
import {
  channelMatchesDevice,
  channelMatchesPart,
  quantityLabel,
  type KnownQuantity,
  type ParsedSignalChannel,
} from '../control/channels'
import { definitionLabel } from '../catalog'
import { formatPartPath } from '../control/mapping'
import {
  formatNumber,
  formatPosition,
  languageLabel,
  runStateLabel,
} from '../format'
import { radToDeg, yawFromQuat } from '../assembly'

const props = defineProps<{ store: RobotLabStore }>()

const state = props.store.state
const policy = computed(() => props.store.policy())
const guide = computed(() => props.store.observationGuide())
const controlMap = computed(() => props.store.controlMap())
const experiment = computed(() => props.store.experiment())

const runActive = computed(
  () => state.runState === 'running' || state.runState === 'paused',
)

const robotPose = computed(() => {
  const robot = experiment.value.robot
  if (robot === null) return null
  const target: Target = { deviceId: robot.instance.id, partPath: [] }
  return props.store.poseForTarget(target, robot.instance.transform)
})

const robotPoseYaw = computed(() => {
  const info = robotPose.value
  if (info?.pose == null) return null
  return radToDeg(yawFromQuat(info.pose.rotation))
})

const standardProbeReadouts = computed(() => {
  return controlMap.value.probes.map((probe, index) => {
    const channels = props.store.channels().filter(
      (channel) =>
        channelMatchesPart(channel, probe.target.deviceId, probe.target.partPath) &&
        channel.quantity !== null,
    )
    const failed = channels.filter((channel) => {
      const sample = props.store.latestSample(channel.channelId)
      return sample !== null && !sample.valid
    })
    const items = channels.slice(0, 4).map((channel) => {
      const sample = props.store.latestSample(channel.channelId)
      return {
        channelId: channel.channelId,
        label: quantityLabel(channel.quantity),
        value: sample !== null && sample.valid ? sample.value : null,
        unit: props.store.unitFor(channel.channelId) || channel.unit,
      }
    })
    return {
      target: probe.target,
      label: probe.label,
      index,
      pin: probe.outputLinks[0]?.pinLabel ?? '未连接',
      items,
      invalidCount: failed.length,
    }
  })
})

const basicReadouts = computed(() => {
  const robot = experiment.value.robot
  if (robot === null) return []
  const probeTargets = controlMap.value.probes.map((probe) => probe.target)
  const channels = props.store.channels().filter((channel) => {
    if (!channelMatchesDevice(channel, robot.instance.id)) return false
    if (channel.quantity === null) return false
    if (
      probeTargets.some((target) =>
        channelMatchesPart(channel, target.deviceId, target.partPath),
      )
    ) {
      return false
    }
    return ['angle', 'shaftSpeed', 'displacement', 'voltage', 'digital'].includes(
      channel.quantity,
    )
  })
  return channels.slice(0, 4).map((channel, index) => {
    const sample = props.store.latestSample(channel.channelId)
    return {
      channelId: channel.channelId,
      label: channel.label,
      value: sample !== null && sample.valid ? sample.value : null,
      unit: props.store.unitFor(channel.channelId) || channel.unit,
      channel: index,
    }
  })
})

const diagnostics = computed(() => state.frameDiagnostics.slice(-6))

const motors = computed(() => controlMap.value.motors)

function probeColorIndex(index: number): number {
  return index % 8
}

interface QuantityPlot {
  key: KnownQuantity
  title: string
  unit: string
  series: SignalSeries[]
}

const QUANTITY_PLOTS: Array<{ quantity: KnownQuantity; title: string; unit: string }> = [
  { quantity: 'current', title: '绕组电流', unit: 'A' },
  { quantity: 'shaftSpeed', title: '实际轴转速', unit: 'rad/s' },
  { quantity: 'torque', title: '轴转矩', unit: 'N·m' },
]

function findMotorChannel(
  motorTarget: Target,
  quantity: KnownQuantity,
): ParsedSignalChannel | null {
  const channels = props.store.channels().filter(
    (channel) =>
      channelMatchesPart(channel, motorTarget.deviceId, motorTarget.partPath) &&
      channel.quantity === quantity,
  )
  return channels[0] ?? null
}

const quantityPlots = computed<QuantityPlot[]>(() => {
  const allMotors = motors.value
  return QUANTITY_PLOTS.map((def) => {
    const series: SignalSeries[] = []
    allMotors.forEach((motor) => {
      const channel = findMotorChannel(motor.target, def.quantity)
      if (channel === null) return
      const samples = props.store.samplesFor(channel.channelId)
      const unit = props.store.unitFor(channel.channelId) || channel.unit || def.unit
      const label = `${motor.label} · ${motor.target.partPath.join('.') || '根'}`
      series.push({
        id: channel.channelId,
        label,
        unit,
        samples,
      })
    })
    return {
      key: def.quantity,
      title: def.title,
      unit: def.unit,
      series,
    }
  })
})

const hasCurveData = computed(() =>
  quantityPlots.value.some((plot) => plot.series.some((item) => item.samples.length > 0)),
)

function latestMotorReadout(motorTarget: Target, quantity: KnownQuantity): {
  value: number | null
  unit: string
} {
  const channel = findMotorChannel(motorTarget, quantity)
  if (channel === null) return { value: null, unit: QUANTITY_PLOTS.find((item) => item.quantity === quantity)?.unit ?? '' }
  const sample = props.store.latestSample(channel.channelId)
  return {
    value: sample !== null && sample.valid ? sample.value : null,
    unit: props.store.unitFor(channel.channelId) || channel.unit || QUANTITY_PLOTS.find((item) => item.quantity === quantity)?.unit || '',
  }
}

const sharedView = ref<SignalTimeWindow | null>(null)
watch(
  () => state.runId,
  () => {
    sharedView.value = null
  },
)

const defaultPlotView = computed<SignalTimeWindow>(() => {
  let start = Number.POSITIVE_INFINITY
  let end = Number.NEGATIVE_INFINITY
  let found = false
  for (const plot of quantityPlots.value) {
    for (const series of plot.series) {
      if (series.samples.length === 0) continue
      const first = series.samples[0]
      const last = series.samples[series.samples.length - 1]
      if (first === undefined || last === undefined) continue
      start = Math.min(start, first.time)
      end = Math.max(end, last.time)
      found = true
    }
  }
  if (!found) return { start: 0, end: 1 }
  if (end > start) return { start, end }
  if (start === 0) return { start: 0, end: 1 }
  return { start: start - 0.5, end: end + 0.5 }
})

const effectiveView = computed<SignalTimeWindow>(
  () => sharedView.value ?? defaultPlotView.value,
)

function updateSharedView(view: SignalTimeWindow): void {
  sharedView.value = view
}

function resetPlotView(): void {
  sharedView.value = null
}

const measurementRefreshing = computed(() => state.measurementLoading)

async function refreshCurves(): Promise<void> {
  await props.store.refreshMeasurements()
}

const obstacleOptions = computed(() =>
  props.store.obstacleCandidates().map((device) => ({
    value: device.instance.id,
    label: `${device.instance.id} · ${definitionLabel(device.root)}`,
  })),
)

const obstacleDeviceId = ref('')
const obstacleX = ref(0)
const obstacleY = ref(0)
const obstacleZ = ref(0)

const selectedObstacle = computed(() => {
  const list = props.store.obstacleCandidates()
  return list.find((device) => device.instance.id === obstacleDeviceId.value) ?? null
})

const obstacleTransform = computed(() => selectedObstacle.value?.instance.transform ?? null)

watch(
  obstacleOptions,
  () => {
    const options = obstacleOptions.value
    if (!options.some((option) => option.value === obstacleDeviceId.value)) {
      obstacleDeviceId.value = options[0]?.value ?? ''
    }
  },
  { immediate: true },
)

function syncObstacleInputs(): void {
  const transform = obstacleTransform.value
  if (transform === null) return
  obstacleX.value = transform.position[0]
  obstacleY.value = transform.position[1]
  obstacleZ.value = transform.position[2]
}

watch(
  () => [obstacleDeviceId.value, obstacleTransform.value] as const,
  () => {
    syncObstacleInputs()
  },
  { immediate: true },
)

watch(
  () => state.runState,
  (next, previous) => {
    if (next === 'stopped' || next === 'idle') {
      syncObstacleInputs()
    }
    if (next === 'running' && previous !== 'paused') {
      syncObstacleInputs()
    }
  },
)

const inputBusy = ref(false)

async function submitObstaclePosition(): Promise<void> {
  const device = selectedObstacle.value
  if (device === null) return
  inputBusy.value = true
  try {
    await props.store.interact(
      buildObstaclePositionInteraction(device.instance.id, [
        obstacleX.value,
        obstacleY.value,
        obstacleZ.value,
      ]),
    )
  } finally {
    inputBusy.value = false
  }
}

async function resetObstaclePosition(): Promise<void> {
  const device = selectedObstacle.value
  if (device === null) return
  syncObstacleInputs()
  if (!runActive.value) return
  inputBusy.value = true
  try {
    await props.store.interact(
      buildObstaclePositionInteraction(device.instance.id, [
        device.instance.transform.position[0],
        device.instance.transform.position[1],
        device.instance.transform.position[2],
      ]),
    )
  } finally {
    inputBusy.value = false
  }
}

const inputDisabled = computed(() => !runActive.value || selectedObstacle.value === null || inputBusy.value)

function motorPath(motorTarget: Target): string {
  return motorTarget.partPath.length > 0
    ? `${motorTarget.deviceId} › ${formatPartPath(motorTarget.partPath)}`
    : motorTarget.deviceId
}

function probeLabel(probe: { target: Target; label: string }): string {
  return `${probe.label} · ${probe.target.partPath.join('.') || '根'}`
}
</script>

<template>
  <div class="rl-panel rl-telemetry">
    <div class="rl-tel-head">
      <div class="rl-chip-row">
        <span class="rl-badge is-accent">{{ policy.depthLabel }}</span>
        <span class="rl-badge">{{ runStateLabel(state.runState) }}</span>
        <span class="rl-badge">t = {{ formatNumber(state.time, 3) }} s · tick {{ state.tick }}</span>
        <span v-if="policy.lockHardware" class="rl-badge is-warning">硬件锁定</span>
      </div>
      <div class="rl-action-row">
        <UiButton
          size="sm"
          variant="secondary"
          :loading="measurementRefreshing"
          @click="refreshCurves"
        >
          <RefreshCw :size="13" aria-hidden="true" />
          读取采样
        </UiButton>
      </div>
    </div>

    <div class="rl-tel-grid">
      <div class="rl-tel-left">
        <div class="rl-card">
          <div class="rl-card-title">
            <h4><Activity :size="14" aria-hidden="true" /> {{ guide.label }}观察</h4>
            <span v-if="robotPose" class="rl-badge" :class="robotPose.live ? 'is-accent' : ''">
              {{ robotPose.live ? '运行姿态' : '设计起始位姿' }}
            </span>
          </div>
          <p class="rl-muted">{{ guide.summary }}</p>

          <template v-if="experiment.robot">
            <dl class="rl-kv">
              <dt>机器人</dt>
              <dd>{{ experiment.robot.instance.id }} · {{ definitionLabel(experiment.robot.root) }}</dd>
              <dt>当前位置</dt>
              <dd>
                <template v-if="robotPose?.pose">
                  {{ formatPosition(robotPose.pose, 4) }} · 航向
                  {{ robotPoseYaw === null ? '—' : `${formatNumber(robotPoseYaw, 1)}°` }}
                </template>
                <template v-else>—</template>
              </dd>
              <dt v-if="experiment.program">程序</dt>
              <dd v-if="experiment.program">
                {{ languageLabel(experiment.program.language) }} · {{ experiment.program.entry }}
              </dd>
            </dl>
          </template>
          <p v-else class="rl-muted">当前设计未识别到机器人设备。</p>

          <template v-if="state.runState === 'paused' || state.runState === 'stopped'">
            <p v-if="state.measurementError" class="rl-feedback is-error" role="alert">
              测量数据读取失败：{{ state.measurementError }}
            </p>
            <p v-else-if="state.measurementLoading" class="rl-muted">正在读取调度器测量通道…</p>
          </template>

          <template v-if="policy.depth === 'basic'">
            <div v-if="basicReadouts.length > 0" class="rl-readout-grid">
              <SignalReadout
                v-for="item in basicReadouts"
                :key="item.channelId"
                :label="item.label"
                :value="item.value"
                :unit="item.unit"
                :channel="item.channel"
              />
            </div>
            <p v-else class="rl-muted">
              运行程序后显示左右轮驱动与小车运动通道。基础档观察控制信号与运动的对应关系。
            </p>
            <div v-if="controlMap.motors.length > 0" class="rl-chip-row">
              <span
                v-for="(motor, index) in controlMap.motors"
                :key="`${motor.target.deviceId}|${motor.target.partPath.join('.')}`"
                class="rl-badge"
              >
                <i class="rl-dot" :style="{ background: `var(--ui-channel-${(index % 8) + 1})` }" aria-hidden="true" />
                {{ motor.label }} · {{ motor.channelLetter ? `${motor.channelLetter} 通道` : '未接驱动' }} ·
                {{ motor.wheel ? `${motor.wheel.label} 固定` : '无车轮' }}
              </span>
            </div>
          </template>

          <template v-else-if="policy.depth === 'standard'">
            <div v-if="standardProbeReadouts.length > 0" class="rl-probe-grid">
              <div
                v-for="probe in standardProbeReadouts"
                :key="`${probe.target.deviceId}|${probe.target.partPath.join('.')}`"
                class="rl-probe-box"
              >
                <div class="rl-card-title">
                  <span class="rl-section-title">
                    <i class="rl-dot" :style="{ background: `var(--ui-channel-${probeColorIndex(probe.index) + 1})` }" aria-hidden="true" />
                    {{ probeLabel(probe) }}
                  </span>
                  <span class="rl-badge">{{ probe.pin }}</span>
                </div>
                <div v-if="probe.items.length > 0" class="rl-readout-grid">
                  <SignalReadout
                    v-for="item in probe.items"
                    :key="item.channelId"
                    :label="item.label"
                    :value="item.value"
                    :unit="item.unit"
                    :channel="probeColorIndex(probe.index)"
                  />
                </div>
                <p v-else class="rl-muted">运行后显示该探头读数（随反射率与安装位置变化）。</p>
                <p v-if="probe.invalidCount > 0" class="rl-badge is-danger">
                  {{ probe.invalidCount }} 个通道无效
                </p>
              </div>
            </div>
            <p v-else class="rl-muted">当前设计未识别到反射式探头。</p>

            <div v-if="basicReadouts.length > 0" class="rl-subsection">
              <span class="rl-section-title">运动与状态通道</span>
              <div class="rl-readout-grid">
                <SignalReadout
                  v-for="item in basicReadouts"
                  :key="item.channelId"
                  :label="item.label"
                  :value="item.value"
                  :unit="item.unit"
                  :channel="item.channel"
                />
              </div>
            </div>

            <div class="rl-subsection">
              <span class="rl-section-title">碰撞与受阻诊断</span>
              <ul v-if="diagnostics.length > 0" class="rl-list">
                <li v-for="(item, index) in diagnostics" :key="`${item.id}-${index}`" class="rl-list-row">
                  <span><strong>{{ item.domain }}</strong> · {{ item.message }}</span>
                </li>
              </ul>
              <p v-else class="rl-muted">
                {{ runActive ? '当前运行尚未报告碰撞或受阻诊断。' : '运行中或暂停后显示碰撞、受阻与求解诊断。' }}
              </p>
            </div>
          </template>

          <template v-else>
            <div v-if="motors.length > 0" class="rl-motor-live">
              <div
                v-for="motor in motors"
                :key="`${motor.target.deviceId}|${motor.target.partPath.join('.')}`"
                class="rl-motor-row"
              >
                <span class="rl-motor-name">{{ motor.label }} · {{ motorPath(motor.target) }}</span>
                <div class="rl-readout-grid">
                  <SignalReadout
                    label="绕组电流"
                    :value="latestMotorReadout(motor.target, 'current').value"
                    :unit="latestMotorReadout(motor.target, 'current').unit"
                    :channel="0"
                  />
                  <SignalReadout
                    label="轴转矩"
                    :value="latestMotorReadout(motor.target, 'torque').value"
                    :unit="latestMotorReadout(motor.target, 'torque').unit"
                    :channel="1"
                  />
                  <SignalReadout
                    label="实际轴转速"
                    :value="latestMotorReadout(motor.target, 'shaftSpeed').value"
                    :unit="latestMotorReadout(motor.target, 'shaftSpeed').unit"
                    :channel="2"
                  />
                </div>
              </div>
            </div>
            <p v-else class="rl-muted">当前设计未识别到直流电机部件。</p>

            <div class="rl-plot-head">
              <span class="rl-section-title">同一时间轴机电对比</span>
              <UiButton size="sm" variant="ghost" @click="resetPlotView">重置时间轴</UiButton>
            </div>
            <p v-if="state.measurementError" class="rl-feedback is-error" role="alert">
              测量数据读取失败：{{ state.measurementError }}
            </p>
            <template v-if="motors.length > 0">
              <div
                v-for="plot in quantityPlots"
                :key="plot.key"
                class="rl-plot-box"
              >
                <SignalPlot
                  :view="effectiveView"
                  :series="plot.series"
                  :title="`${plot.title} (${plot.unit})`"
                  :height="66"
                  :show-legend="true"
                  :aria-label="`${plot.title}曲线`"
                  @update:view="updateSharedView"
                />
              </div>
              <UiEmptyState
                v-if="!hasCurveData && !state.measurementLoading"
                title="暂无进阶电机曲线"
                description="启动仿真后暂停或停止，点击“读取采样”读取调度器中的绕组电流、轴转矩与实际轴转速通道。"
                :icon="Activity"
              />
            </template>
          </template>
        </div>
      </div>

      <aside class="rl-tel-right">
        <div class="rl-card">
          <div class="rl-card-title">
            <h4><Move3d :size="14" aria-hidden="true" /> 运行输入</h4>
            <span class="rl-badge" :class="runActive ? 'is-success' : ''">
              {{ runActive ? '可交互' : runStateLabel(state.runState) }}
            </span>
          </div>
          <p class="rl-muted">
            运行中移动独立对象，输入名 <code>{{ OBSTACLE_POSITION_INPUT }}</code>（世界坐标，m）；停止仿真后恢复设计起点。
          </p>

          <template v-if="obstacleOptions.length > 0">
            <UiSelect
              v-model="obstacleDeviceId"
              label="移动对象"
              size="sm"
              :options="obstacleOptions"
            />
            <div class="rl-field-grid rl-field-grid--three">
              <NumericField v-model="obstacleX" label="X (m)" size="sm" :precision="4" :step="0.01" />
              <NumericField v-model="obstacleY" label="Y (m)" size="sm" :precision="4" :step="0.01" />
              <NumericField v-model="obstacleZ" label="Z (m)" size="sm" :precision="4" :step="0.01" />
            </div>
            <p v-if="obstacleTransform" class="rl-muted">
              设计起点：{{ formatPosition(obstacleTransform, 4) }}
            </p>
            <div class="rl-action-row">
              <UiButton
                size="sm"
                variant="primary"
                :disabled="inputDisabled"
                :loading="inputBusy"
                @click="submitObstaclePosition"
              >
                <Play :size="13" aria-hidden="true" />
                移动到位置
              </UiButton>
              <UiButton
                size="sm"
                variant="secondary"
                :disabled="inputDisabled"
                @click="resetObstaclePosition"
              >
                复位起点
              </UiButton>
            </div>
            <UiReadonlyHint
              v-if="!runActive"
              label="运行输入待命"
              message="启动或暂停仿真后可移动障碍物；停止仿真自动恢复起点。"
            />
          </template>
          <UiEmptyState
            v-else
            title="暂无运行输入对象"
            description="当前场景除机器人与赛道外没有可移动对象。可在零件库加入部件，或由实验模板提供障碍物。"
            :icon="Move3d"
          />

          <p v-if="state.interactionError" class="rl-feedback is-error" role="alert">
            {{ state.interactionError }}
          </p>
          <p v-if="state.interactionMessage" class="rl-feedback is-success" role="status">
            {{ state.interactionMessage }}
          </p>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.rl-telemetry {
  gap: 6px;
}

.rl-tel-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.rl-tel-grid {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 248px;
  grid-template-rows: minmax(0, 1fr);
  gap: 8px;
}

.rl-tel-left,
.rl-tel-right {
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-right: 2px;
  scrollbar-width: thin;
}

.rl-probe-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 6px;
}

.rl-probe-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
}

.rl-readout-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 4px 6px;
}

.rl-subsection {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.rl-motor-live {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.rl-motor-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 5px 6px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
}

.rl-motor-name {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.rl-plot-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.rl-plot-box {
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
  padding: 4px 6px 6px;
}

@media (max-width: 900px) {
  .rl-tel-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
