<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Activity,
  CircuitBoard,
  Cog,
  Lock,
  Map as MapIcon,
  RadioTower,
  RotateCcw,
} from 'lucide-vue-next'
import { SignalReadout, UiButton } from '@edu/ui'
import type { Id, Target } from '@edu/contracts'
import type { RobotLabStore } from '../store'
import {
  channelMatchesPart,
  quantityLabel,
  type KnownQuantity,
  type ParsedSignalChannel,
} from '../control/channels'
import {
  formatEndpoint,
  formatPartPath,
  pinChannelLabel,
  type MotorMap,
  type ProbeMap,
} from '../control/mapping'
import {
  CATEGORY_META,
  classifyDefinition,
  definitionLabel,
} from '../catalog'
import {
  previewDeviceMove,
  yawFromQuat,
  radToDeg,
} from '../assembly'
import {
  formatEulerDegFromPose,
  formatJoint,
  formatNumber,
  formatPosition,
  languageLabel,
} from '../format'
import { errorMessage } from '../store'

const props = defineProps<{ store: RobotLabStore }>()

interface ReadoutItem {
  channelId: Id
  label: string
  unit: string
  value: number | null
  valid: boolean
  channel: number
}

const policy = computed(() => props.store.policy())
const controlMap = computed(() => props.store.controlMap())
const experiment = computed(() => props.store.experiment())
const blockReason = computed(() => props.store.editBlockReason())
const trackFeedback = ref<{ ok: boolean; text: string } | null>(null)
const trackError = ref<string | null>(null)

const motors = computed(() => controlMap.value.motors)
const probes = computed(() => controlMap.value.probes)
const controllers = computed(() => controlMap.value.controllers)

const QUANTITY_ORDER: Record<KnownQuantity, number> = {
  current: 1,
  shaftSpeed: 2,
  torque: 3,
  voltage: 4,
  angle: 5,
  displacement: 6,
  reflectance: 7,
  brightness: 8,
  digital: 9,
  resistance: 10,
}

function readoutsFor(
  target: Target,
  channelIndex: number,
  allowed?: readonly KnownQuantity[],
): ReadoutItem[] {
  const all = props.store.channels()
  const items: Array<{ channel: ParsedSignalChannel; order: number }> = []
  all.forEach((channel, index) => {
    if (!channelMatchesPart(channel, target.deviceId, target.partPath)) return
    if (channel.quantity === null) return
    if (allowed !== undefined && !allowed.includes(channel.quantity)) return
    items.push({ channel, order: channel.quantity === null ? 99 : QUANTITY_ORDER[channel.quantity] + index * 0.001 })
  })
  items.sort((a, b) => a.order - b.order)
  return items.map(({ channel }) => {
    const sample = props.store.latestSample(channel.channelId)
    const unit = props.store.unitFor(channel.channelId) || channel.unit
    return {
      channelId: channel.channelId,
      label: quantityLabel(channel.quantity),
      unit,
      value: sample !== null && sample.valid ? sample.value : null,
      valid: sample === null ? false : sample.valid,
      channel: channelIndex,
    }
  })
}

function readoutsForMotor(motor: MotorMap, index: number): ReadoutItem[] {
  return readoutsFor(motor.target, index)
}

function readoutsForProbe(probe: ProbeMap, index: number): ReadoutItem[] {
  const preferred: KnownQuantity[] = [
    'voltage',
    'reflectance',
    'brightness',
    'digital',
  ]
  const all = readoutsFor(probe.target, index)
  return [...all].sort((a, b) => {
    const rankA = preferred.findIndex((item) => quantityLabel(item) === a.label)
    const rankB = preferred.findIndex((item) => quantityLabel(item) === b.label)
    return (rankA === -1 ? 99 : rankA) - (rankB === -1 ? 99 : rankB)
  })
}

function motorPathLabel(motor: MotorMap): string {
  return `${motor.target.partPath.length > 0 ? formatPartPath(motor.target.partPath) : '整机'}`
}

function definitionRefText(definition: { ref: { assetId: string; version: string } }): string {
  return `${definition.ref.assetId}@${definition.ref.version}`
}

function terminalText(links: ReadoutLink[]): string {
  if (links.length === 0) return '未接线'
  return links
    .map((link) => formatEndpoint(link.peer))
    .join('，')
}

interface ReadoutLink {
  peer: { deviceId: Id; partPath: string[]; portId: string }
}

function probePrimaryOutput(probe: ProbeMap): string {
  if (probe.outputLinks.length === 0) return '未连接控制板'
  return probe.outputLinks
    .map(
      (link) =>
        `${link.portId} → ${link.controllerPartLabel}.${link.controllerPortId}（${link.pinLabel}）`,
    )
    .join('；')
}

function probePortWiring(probe: ProbeMap): string {
  return probe.ports
    .map((port) => {
      const peers = port.links.map((link) => formatEndpoint(link.peer)).join('，')
      return `${port.portId}: ${peers.length > 0 ? peers : '未接线'}`
    })
    .join('；')
}

function probeMountText(probe: ProbeMap): string {
  if (probe.mount === null) return '未声明机械安装位'
  if (probe.mount.mount.shape === 'point') {
    return `${probe.mount.portId} · 点安装 · ${formatJoint(probe.mount.mount.joint)}`
  }
  return `${probe.mount.portId} · 面 ${formatNumber(probe.mount.mount.width * 1000, 1)} × ${formatNumber(probe.mount.mount.height * 1000, 1)} mm`
}

function probeOrientation(probe: ProbeMap): string {
  const euler = formatEulerDegFromPose(probe.localPose)
  return `${formatNumber(euler[0], 1)}°, ${formatNumber(euler[1], 1)}°, ${formatNumber(euler[2], 1)}°`
}

const directionNames = { in: '输入', out: '输出', both: '双向', passive: '无源' }

function controllerProgramText(program: { language: string; entry: string; files: string[] } | null): string {
  if (program === null) return '尚无程序'
  const files = program.files.length > 0 ? ` · 文件 ${program.files.join(', ')}` : ''
  return `${languageLabel(program.language)} · ${program.entry}${files}`
}

const programBoardId = computed(() => {
  const program = experiment.value.program
  if (program !== null) return program.boardId
  const controller = controllers.value[0]
  return controller?.program?.boardId ?? '—'
})

const robotCurrentPose = computed(() => experiment.value.robotStartPose)
const robotYawDeg = computed(() => {
  const pose = robotCurrentPose.value
  return pose === null ? null : radToDeg(yawFromQuat(pose.rotation))
})
const trackYawDeg = computed(() => {
  const pose = experiment.value.trackStartPose
  return pose === null ? null : radToDeg(yawFromQuat(pose.rotation))
})

const trackName = computed(() => {
  const track = experiment.value.track
  if (track === null) return '未发现赛道设备'
  return `${definitionLabel(track.root)}（${track.instance.id}）`
})

const trackSizeText = computed(() => {
  const params = experiment.value.trackParameters
  if (params === null) return '—'
  const length = params.matLengthM
  const width = params.matWidthM
  const line = params.lineWidthM
  const centerline = params.centerlineLengthM
  const parts: string[] = []
  if (typeof length === 'number' && typeof width === 'number') {
    parts.push(`${formatNumber(length, 2)} × ${formatNumber(width, 2)} m`)
  }
  if (typeof line === 'number') parts.push(`线宽 ${formatNumber(line * 1000, 0)} mm`)
  if (typeof centerline === 'number') parts.push(`中心线 ${formatNumber(centerline, 2)} m`)
  return parts.length > 0 ? parts.join(' · ') : '—'
})

function alignRobotToTrack(): void {
  const experimentValue = experiment.value
  if (experimentValue.robot === null || experimentValue.trackStartPose === null) {
    trackError.value = '缺少机器人或赛道起始位姿'
    return
  }
  trackError.value = null
  trackFeedback.value = null
  try {
    const preview = previewDeviceMove(
      props.store.design(),
      props.store.definitions(),
      experimentValue.robot.instance.id,
      experimentValue.trackStartPose,
    )
    const outcome = props.store.runCommands(preview.commands)
    if (!outcome.ok) {
      trackError.value = outcome.error ?? '对齐起点失败'
      return
    }
    trackFeedback.value = {
      ok: true,
      text: `已将 ${experimentValue.robot.instance.id} 对齐到赛道起点；${outcome.message ?? ''}`,
    }
  } catch (caught) {
    trackError.value = errorMessage(caught)
  }
}

function guideItems() {
  return props.store.observationGuide().items
}

function motorCategoryLabel(motor: MotorMap): string {
  return CATEGORY_META[classifyDefinition(motor.definition)].label
}

function motorWheelText(motor: MotorMap): string {
  if (motor.wheel === null) return '未连接车轮'
  return `${formatPartPath(motor.wheel.target.partPath)} · ${{ fixed: '固定', revolute: '旋转', prismatic: '滑动' }[motor.wheel.jointKind]}关节 ${motor.wheel.jointId}`
}

function probeLabel(probe: ProbeMap): string {
  return `${probe.label} · ${probe.target.partPath.join('.') || '根'}`
}

function probeChannelText(probe: ProbeMap): string {
  if (probe.outputLinks.length === 0) return '—'
  return probe.outputLinks
    .map((link) => `${link.pinLabel}（${link.controllerPortId}）`)
    .join(' / ')
}

function channelColorIndex(index: number): number {
  return index
}
</script>

<template>
  <div class="rl-panel rl-control">
    <div class="rl-chip-row">
      <span class="rl-badge is-accent">{{ policy.depthLabel }}</span>
      <span class="rl-badge">程序板：{{ programBoardId }}</span>
      <span v-if="policy.language !== 'free'" class="rl-badge is-warning">
        <Lock :size="11" aria-hidden="true" />
        作业限定：{{ languageLabel(policy.language) }}
      </span>
      <span v-if="policy.lockHardware" class="rl-badge is-warning">硬件锁定</span>
      <span v-if="policy.readOnly" class="rl-badge">只读</span>
      <span v-if="policy.submitted" class="rl-badge">已提交</span>
      <span v-if="policy.hasAssignment" class="rl-badge">
        助手：{{ policy.assistantMode === 'off' ? '关闭' : policy.assistantMode === 'guide' ? '指导' : '完整' }}
      </span>
    </div>

    <div class="rl-scroll">
      <div class="rl-card">
        <div class="rl-card-title">
          <h4><CircuitBoard :size="14" aria-hidden="true" /> 控制板与公开引脚</h4>
          <span class="rl-badge">{{ controllers.length }} 块</span>
        </div>
        <template v-if="controllers.length > 0">
          <div v-for="(controller, index) in controllers" :key="`${controller.target.deviceId}|${controller.target.partPath.join('.')}`" class="rl-subcard">
            <div class="rl-card-title">
              <h4>{{ controller.label }}</h4>
              <span class="rl-badge">{{ controller.target.deviceId }} › {{ formatPartPath(controller.target.partPath) }}</span>
            </div>
            <p class="rl-muted">
              {{ definitionLabel(controller.definition) }} · {{ definitionRefText(controller.definition) }}
            </p>
            <p class="rl-muted">
              公开引脚 {{ controller.totalElectricalPorts }} 个，已接线 {{ controller.pins.length }} 个；
              程序：{{ controllerProgramText(controller.program) }}
            </p>
            <p v-if="policy.language !== 'free' && controller.program && controller.program.language !== policy.language" class="rl-feedback is-info" role="status">
              作业限定编程方式为 {{ languageLabel(policy.language) }}，当前程序语言为
              {{ languageLabel(controller.program.language) }}。
            </p>
            <ul v-if="controller.pins.length > 0" class="rl-list">
              <li v-for="pin in controller.pins" :key="pin.portId" class="rl-list-row rl-pin-row">
                <span>
                  <strong>{{ pin.portId }}</strong>
                  <span class="rl-muted"> · {{ pinChannelLabel(pin.portId) }} · {{ directionNames[pin.port.direction] }}</span>
                </span>
                <span class="rl-muted rl-connected">{{ pin.roles.join('、') }}</span>
              </li>
            </ul>
            <p v-else class="rl-muted">该控制板尚无导线连接。</p>
            <span class="rl-sr-only">控制板序号 {{ index + 1 }}</span>
          </div>
        </template>
        <p v-else class="rl-muted">当前设计未识别到控制板部件。</p>
      </div>

      <div class="rl-card">
        <div class="rl-card-title">
          <h4><Cog :size="14" aria-hidden="true" /> 电机与轮轴</h4>
          <span class="rl-badge">{{ motors.length }} 台</span>
        </div>
        <template v-if="motors.length > 0">
          <div v-for="(motor, index) in motors" :key="`${motor.target.deviceId}|${motor.target.partPath.join('.')}`" class="rl-subcard">
            <div class="rl-card-title">
              <h4>{{ motor.label }} · {{ motorPathLabel(motor) }}</h4>
              <span class="rl-badge" :class="motor.missing.length > 0 ? 'is-warning' : 'is-success'">
                {{ motor.missing.length > 0 ? '待接线' : '已接线' }}
              </span>
            </div>
            <p class="rl-muted">
              {{ definitionLabel(motor.definition) }} · {{ motorCategoryLabel(motor) }} ·
              车轮：{{ motorWheelText(motor) }}
            </p>
            <dl class="rl-kv">
              <dt>电机端子</dt>
              <dd>
                <span v-for="(terminal, tIndex) in motor.terminals" :key="terminal.portId">
                  {{ tIndex > 0 ? '；' : '' }}{{ terminal.portId }} → {{ terminalText(terminal.links) }}
                </span>
              </dd>
              <dt>驱动通道</dt>
              <dd>
                {{ motor.driverTarget ? `${motor.driverLabel}（${formatPartPath(motor.driverTarget.partPath)}）${motor.channelLetter ? ` · ${motor.channelLetter} 通道` : ''}` : '未连接驱动模块' }}
              </dd>
              <dt>程序引脚</dt>
              <dd>
                <template v-if="motor.pins.length > 0">
                  <span v-for="(pin, pIndex) in motor.pins" :key="pin.driverPortId">
                    {{ pIndex > 0 ? '；' : '' }}{{ pin.roleLabel }} {{ pin.driverPortId }} →
                    <template v-if="pin.connected && pin.controllerPortId">
                      {{ pin.controllerPartLabel }}.{{ pin.controllerPortId }}（{{ pinChannelLabel(pin.controllerPortId) }}）
                    </template>
                    <template v-else>未连接控制板</template>
                  </span>
                </template>
                <template v-else>—</template>
              </dd>
            </dl>
            <p v-if="motor.missing.length > 0" class="rl-badge is-warning">
              {{ motor.missing.join('；') }}
            </p>
            <div v-if="readoutsForMotor(motor, index).length > 0" class="rl-readout-grid">
              <SignalReadout
                v-for="item in readoutsForMotor(motor, index)"
                :key="item.channelId"
                :label="item.label"
                :value="item.value"
                :unit="item.unit"
                :channel="channelColorIndex(index)"
              />
            </div>
          </div>
        </template>
        <p v-else class="rl-muted">当前设计未识别到直流电机部件。</p>
      </div>

      <div class="rl-card">
        <div class="rl-card-title">
          <h4><RadioTower :size="14" aria-hidden="true" /> 探头与控制通道</h4>
          <span class="rl-badge">{{ probes.length }} 个</span>
        </div>
        <template v-if="probes.length > 0">
          <div v-for="(probe, index) in probes" :key="`${probe.target.deviceId}|${probe.target.partPath.join('.')}`" class="rl-subcard">
            <div class="rl-card-title">
              <h4>
                <i class="rl-dot" :style="{ background: `var(--ui-channel-${(index % 8) + 1})` }" aria-hidden="true" />
                {{ probeLabel(probe) }}
              </h4>
              <span class="rl-badge" :class="probe.outputLinks.length > 0 ? 'is-success' : 'is-warning'">
                {{ probeChannelText(probe) }}
              </span>
            </div>
            <dl class="rl-kv">
              <dt>探头 ID</dt>
              <dd>{{ probe.target.deviceId }} › {{ probe.target.partPath.join('.') || '根' }}</dd>
              <dt>程序通道</dt>
              <dd>
                <template v-if="probe.outputLinks.length > 0">
                  {{ probePrimaryOutput(probe) }}
                </template>
                <template v-else>未连接控制板</template>
              </dd>
              <dt>朝向/位置</dt>
              <dd>
                {{ formatPosition(probe.localPose, 4) }} · {{ probeOrientation(probe) }}
              </dd>
              <dt>安装位</dt>
              <dd>{{ probeMountText(probe) }}</dd>
              <dt>全部引脚</dt>
              <dd>{{ probePortWiring(probe) }}</dd>
            </dl>
            <div v-if="readoutsForProbe(probe, index).length > 0" class="rl-readout-grid">
              <SignalReadout
                v-for="item in readoutsForProbe(probe, index)"
                :key="item.channelId"
                :label="item.label"
                :value="item.value"
                :unit="item.unit"
                :channel="channelColorIndex(index)"
              />
            </div>
            <p v-if="probe.missing.length > 0" class="rl-badge is-warning">{{ probe.missing.join('；') }}</p>
          </div>
        </template>
        <p v-else class="rl-muted">当前设计未识别到反射式探头部件。</p>
      </div>

      <div class="rl-card">
        <div class="rl-card-title">
          <h4><MapIcon :size="14" aria-hidden="true" /> 赛道与起始位姿</h4>
          <span v-if="experiment.alignedWithTrack !== null" class="rl-badge" :class="experiment.alignedWithTrack ? 'is-success' : 'is-warning'">
            {{ experiment.alignedWithTrack ? '已对齐起点' : '偏离起点' }}
          </span>
        </div>
        <template v-if="experiment.track">
          <dl class="rl-kv">
            <dt>赛道设备</dt>
            <dd>{{ trackName }}</dd>
            <dt>场地参数</dt>
            <dd>{{ trackSizeText }}</dd>
            <dt>赛道起点</dt>
            <dd>
              <template v-if="experiment.trackStartPose">
                {{ formatPosition(experiment.trackStartPose, 3) }} · 航向
                {{ trackYawDeg === null ? '—' : `${formatNumber(trackYawDeg, 1)}°` }}
              </template>
              <template v-else>未声明起点参数</template>
            </dd>
            <dt>机器人起点</dt>
            <dd>
              <template v-if="robotCurrentPose">
                {{ formatPosition(robotCurrentPose, 3) }} · 航向
                {{ robotYawDeg === null ? '—' : `${formatNumber(robotYawDeg, 1)}°` }}
              </template>
              <template v-else>缺少机器人设备</template>
            </dd>
          </dl>
          <div class="rl-action-row">
            <UiButton
              size="sm"
              variant="secondary"
              :disabled="blockReason !== null || !experiment.robot || !experiment.trackStartPose || experiment.alignedWithTrack === true"
              :title="blockReason ?? '按赛道定义的起点和航向移动机器人'"
              @click="alignRobotToTrack"
            >
              <RotateCcw :size="13" aria-hidden="true" />
              对齐赛道起点
            </UiButton>
          </div>
          <p v-if="blockReason" class="rl-muted">{{ blockReason }}</p>
          <p v-if="trackError" class="rl-feedback is-error" role="alert">{{ trackError }}</p>
          <p v-if="trackFeedback" class="rl-feedback is-success" role="status">{{ trackFeedback.text }}</p>
        </template>
        <p v-else class="rl-muted">当前设计未包含声明起点参数的赛道设备。</p>
      </div>

      <div class="rl-card">
        <div class="rl-card-title">
          <h4><Activity :size="14" aria-hidden="true" /> {{ policy.depthLabel }}观察项</h4>
        </div>
        <p class="rl-muted">{{ props.store.observationGuide().summary }}</p>
        <ul class="rl-list">
          <li v-for="item in guideItems()" :key="item.id" class="rl-list-row">
            <span>
              <strong>{{ item.title }}</strong>
              <span class="rl-muted"> · {{ item.detail }}</span>
            </span>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rl-pin-row {
  display: grid;
  grid-template-columns: minmax(120px, 1fr) minmax(0, 1.4fr);
  align-items: baseline;
}

.rl-connected {
  text-align: end;
}

.rl-subcard {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-subtle);
}

.rl-readout-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 5px;
}

.rl-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
