<script setup lang="ts">
import { computed } from 'vue'
import { Activity, Cable, Cpu, TriangleAlert, Zap } from 'lucide-vue-next'
import { UiEmptyState, UiSelect } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import { DIAGNOSTIC_DOMAIN_LABELS, RUN_STATE_LABELS } from '../labels'
import {
  collectBoardChannels,
  formatChannelValue,
  formatPinPrimaryValue,
  type BoardChannel,
} from '../board/channels'
import { boardBusGroups } from '../board/pins'
import {
  diagnosticLocation,
  isDiagnosticRecordStale,
  type DiagnosticRecord,
} from '../editor/diagnostics'
import type { LabStore } from '../store'

const props = defineProps<{ store: LabStore }>()
const store = props.store
const design = store.design
const boards = store.boards
const board = store.selectedBoard
const state = store.state

const boardOptions = computed<UiSelectOption<string>[]>(() =>
  boards.value.map((item) => ({
    value: item.boardId,
    label: `${item.deviceId} · ${item.name}`,
  })),
)

const runStateLabel = computed(() => RUN_STATE_LABELS[state.runState])
const timeText = computed(() =>
  (state.lastRun ? state.lastRunTime : state.time).toFixed(2),
)

const boardChannels = computed<BoardChannel[]>(() => {
  const current = board.value
  if (!current) return []
  return collectBoardChannels(
    current,
    state.channelOrder,
    state.channelSamples,
    state.channelUnits,
  )
})

const pinChannels = computed(() => {
  const map = new Map<string, BoardChannel[]>()
  for (const channel of boardChannels.value) {
    if (!channel.pin) continue
    const list = map.get(channel.pin.id)
    if (list) list.push(channel)
    else map.set(channel.pin.id, [channel])
  }
  return map
})

const busGroups = computed(() => {
  const current = board.value
  if (!current) return []
  return boardBusGroups(current.pins)
})

const boardLevelChannels = computed(() =>
  boardChannels.value.filter((channel) => channel.parsed !== null && channel.boardLevel),
)

const diagViews = computed(() =>
  state.diagnostics.map((record) => ({
    record,
    stale: isDiagnosticRecordStale(record, design.value),
    location: diagnosticLocation(record.diagnostic),
    domainLabel: DIAGNOSTIC_DOMAIN_LABELS[record.diagnostic.domain],
    timeText: record.time.toFixed(2),
  })),
)

function onBoardChange(value: string): void {
  store.selectBoard(value, true)
}

function channelsForPin(pinId: string): BoardChannel[] {
  return pinChannels.value.get(pinId) ?? []
}

function pinValueText(pinId: string): string {
  return formatPinPrimaryValue(channelsForPin(pinId))
}

function pinValueTone(pinId: string): string {
  const first = channelsForPin(pinId)[0]
  if (!first) return 'is-idle'
  if (!first.sample.valid) return 'is-invalid'
  if (first.category === 'digital') {
    return first.sample.value !== 0 ? 'is-digital is-high' : 'is-digital is-low'
  }
  return `is-${first.category}`
}

function openDiagnostic(record: DiagnosticRecord): void {
  store.requestDiagnostic(record)
}
</script>

<template>
  <div class="esp32-debug">
    <div class="esp32-debug__bar">
      <span class="esp32-debug__title">
        <Activity :size="14" aria-hidden="true" />
        引脚监测
      </span>
      <template v-if="board">
        <div v-if="boards.length > 1" class="esp32-debug__board-select">
          <UiSelect
            :model-value="board.boardId"
            :options="boardOptions"
            label="开发板"
            hide-label
            size="sm"
            @update:model-value="onBoardChange"
          />
        </div>
        <span v-else class="esp32-debug__board-name">
          {{ board.deviceId }} · {{ board.name }}
        </span>
        <span class="esp32-pill" :class="`is-${state.runState}`">
          <span class="esp32-pill__dot" aria-hidden="true"></span>
          {{ runStateLabel }}
        </span>
        <span class="esp32-debug__time">t = {{ timeText }} s</span>
        <span v-if="state.lastRun" class="esp32-debug__last">上次运行</span>
      </template>
      <span v-if="state.measurementError" class="esp32-debug__error" role="alert">
        采样读取失败：{{ state.measurementError }}
      </span>
    </div>

    <div v-if="board" class="esp32-debug__body">
      <section class="esp32-debug__card">
        <header class="esp32-debug__card-head">
          <h4>
            <Zap :size="13" aria-hidden="true" />
            运行通道
          </h4>
          <small>模拟输入 · 数字电平 · PWM</small>
        </header>
        <div v-if="boardChannels.length > 0" class="esp32-channels">
          <article
            v-for="channel in boardChannels"
            :key="channel.channelId"
            class="esp32-channel"
            :class="`is-${channel.category}`"
            :title="channel.channelId"
          >
            <div class="esp32-channel__top">
              <span class="esp32-channel__category">{{ channel.categoryLabel }}</span>
              <strong class="esp32-channel__label">{{ channel.label }}</strong>
            </div>
            <div class="esp32-channel__value" :class="{ 'is-invalid': !channel.sample.valid }">
              {{ formatChannelValue(channel) }}
            </div>
            <div class="esp32-channel__meta">
              <code v-if="channel.pin">{{ channel.pin.port.id }}</code>
              <span v-if="!channel.sample.valid">
                无效样本 {{ channel.sample.diagnosticId }}
              </span>
              <span>t={{ channel.sample.time.toFixed(3) }}s</span>
            </div>
          </article>
        </div>
        <p v-else class="esp32-debug__hint">
          暂无运行通道。运行程序后显示虚拟引脚的模拟输入、数字电平与 PWM 状态。
        </p>
      </section>

      <section class="esp32-debug__card">
        <header class="esp32-debug__card-head">
          <h4>
            <Cable :size="13" aria-hidden="true" />
            总线状态
          </h4>
        </header>
        <div v-if="busGroups.length > 0" class="esp32-buses">
          <div v-for="group in busGroups" :key="group.id" class="esp32-bus">
            <span class="esp32-bus__name">{{ group.name }}</span>
            <div class="esp32-bus__pins">
              <span
                v-for="entry in group.pins"
                :key="`${entry.role}-${entry.pin.id}`"
                class="esp32-bus__pin"
                :title="`${entry.pin.meta.displayName} · ${entry.pin.meta.note}`"
              >
                <span class="esp32-bus__role">{{ entry.role }}</span>
                <span class="esp32-bus__port">{{ entry.pin.meta.displayName }}</span>
                <span class="esp32-bus__value" :class="pinValueTone(entry.pin.id)">
                  {{ pinValueText(entry.pin.id) }}
                </span>
              </span>
            </div>
          </div>
        </div>
        <p v-else class="esp32-debug__hint">当前开发板没有常用总线引脚。</p>
        <div v-if="boardLevelChannels.length > 0" class="esp32-bus-extra">
          <span class="esp32-debug__sublabel">总线 / 板级通道</span>
          <span
            v-for="channel in boardLevelChannels"
            :key="channel.channelId"
            class="esp32-bus__channel"
          >
            <strong>{{ channel.label }}</strong>
            <span>{{ formatChannelValue(channel) }}</span>
          </span>
        </div>
      </section>

      <section class="esp32-debug__card">
        <header class="esp32-debug__card-head">
          <h4>
            <TriangleAlert :size="13" aria-hidden="true" />
            运行诊断
          </h4>
          <small>{{ diagViews.length }} 条</small>
        </header>
        <p v-if="diagViews.length === 0" class="esp32-debug__hint">本次运行暂无诊断。</p>
        <ul v-else class="esp32-diag-list">
          <li v-for="item in diagViews" :key="item.record.diagnostic.id">
            <button
              type="button"
              class="esp32-diag"
              :class="{ 'is-stale': item.stale }"
              :title="item.stale ? '源版本已变化，点击查看原始位置说明' : '点击定位到源码位置'"
              @click="openDiagnostic(item.record)"
            >
              <span class="esp32-diag__meta">
                <span class="esp32-diag__domain">{{ item.domainLabel }}</span>
                <span class="esp32-diag__time">{{ item.timeText }} s</span>
                <span v-if="item.location" class="esp32-diag__loc">{{ item.location }}</span>
                <span v-if="item.stale" class="esp32-diag__stale">源版本已变化</span>
              </span>
              <span class="esp32-diag__message">{{ item.record.diagnostic.message }}</span>
            </button>
          </li>
        </ul>
      </section>
    </div>

    <UiEmptyState
      v-else
      title="没有可调试的开发板"
      description="当前设计的设备定义中没有 ESP32 开发板。"
      :icon="Cpu"
    />
  </div>
</template>

<style scoped>
.esp32-debug {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-width: 0;
  min-height: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
}

.esp32-debug__bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  flex: none;
  min-width: 0;
}

.esp32-debug__title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ui-color-text-strong);
  font-weight: 640;
  white-space: nowrap;
}

.esp32-debug__board-select {
  flex: 0 1 220px;
  min-width: 130px;
}

.esp32-debug__board-name {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 240px;
}

.esp32-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  padding: 2px 7px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 550;
  white-space: nowrap;
}

.esp32-pill__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.esp32-pill.is-running {
  background: var(--ui-color-success-soft);
  color: var(--ui-color-success);
}

.esp32-pill.is-paused {
  background: var(--ui-color-warning-soft);
  color: var(--ui-color-warning);
}

.esp32-pill.is-failed {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}

.esp32-pill.is-preparing {
  background: var(--ui-color-accent-soft);
  color: var(--ui-color-accent);
}

.esp32-debug__time {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.esp32-debug__last {
  padding: 1px 6px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
}

.esp32-debug__error {
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-xs);
}

.esp32-debug__body {
  display: grid;
  grid-template-columns: minmax(240px, 1.5fr) minmax(190px, 1fr) minmax(230px, 1.2fr);
  gap: 10px;
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding-right: 2px;
  scrollbar-width: thin;
}

.esp32-debug__card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  min-height: 0;
  padding: 8px 10px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
}

.esp32-debug__card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex: none;
}

.esp32-debug__card-head h4 {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
  font-weight: 620;
}

.esp32-debug__card-head small {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  white-space: nowrap;
}

.esp32-debug__hint {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.esp32-channels {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(136px, 1fr));
  gap: 6px;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
}

.esp32-channel {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--ui-color-border-subtle);
  border-left-width: 3px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface);
}

.esp32-channel.is-analog {
  border-left-color: var(--ui-color-channel-5);
}

.esp32-channel.is-digital {
  border-left-color: var(--ui-color-success);
}

.esp32-channel.is-pwm {
  border-left-color: var(--ui-color-accent);
}

.esp32-channel.is-other {
  border-left-color: var(--ui-color-text-muted);
}

.esp32-channel__top {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.esp32-channel__category {
  flex: none;
  padding: 1px 4px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: 10px;
  line-height: 14px;
  white-space: nowrap;
}

.esp32-channel.is-analog .esp32-channel__category {
  color: var(--ui-color-channel-5);
}

.esp32-channel.is-digital .esp32-channel__category {
  color: var(--ui-color-success);
}

.esp32-channel.is-pwm .esp32-channel__category {
  color: var(--ui-color-accent);
}

.esp32-channel__label {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-color-text-strong);
  font-family: var(--ui-font-mono);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.esp32-channel__value {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-base);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.esp32-channel__value.is-invalid {
  color: var(--ui-color-danger);
}

.esp32-channel__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  color: var(--ui-color-text-muted);
  font-size: 10px;
  line-height: 1.4;
}

.esp32-channel__meta code {
  font-family: var(--ui-font-mono);
}

.esp32-buses {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
}

.esp32-bus {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.esp32-bus__name {
  flex: none;
  min-width: 42px;
  color: var(--ui-color-text-strong);
  font-family: var(--ui-font-mono);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.esp32-bus__pins {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}

.esp32-bus__pin {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  padding: 1px 5px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface);
  font-size: 10px;
  white-space: nowrap;
}

.esp32-bus__role {
  color: var(--ui-color-text-muted);
}

.esp32-bus__port {
  color: var(--ui-color-text-strong);
  font-family: var(--ui-font-mono);
}

.esp32-bus__value {
  color: var(--ui-color-text-muted);
  font-variant-numeric: tabular-nums;
}

.esp32-bus__value.is-high {
  color: var(--ui-color-success);
}

.esp32-bus__value.is-analog {
  color: var(--ui-color-channel-5);
}

.esp32-bus__value.is-pwm {
  color: var(--ui-color-accent);
}

.esp32-bus__value.is-invalid {
  color: var(--ui-color-danger);
}

.esp32-bus-extra {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-top: 5px;
  border-top: 1px solid var(--ui-color-border-subtle);
}

.esp32-debug__sublabel {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.esp32-bus__channel {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--ui-font-size-xs);
}

.esp32-bus__channel strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--ui-font-mono);
  font-weight: 550;
}

.esp32-bus__channel span {
  flex: none;
  color: var(--ui-color-text-muted);
  font-variant-numeric: tabular-nums;
}

.esp32-diag-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 0;
  padding: 0;
  min-height: 0;
  overflow: auto;
  list-style: none;
  scrollbar-width: thin;
}

.esp32-diag {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 5px 7px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface);
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  text-align: left;
  transition:
    background-color var(--ui-duration-fast) var(--ui-ease-standard),
    border-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.esp32-diag:hover {
  background: var(--ui-color-hover);
  border-color: var(--ui-color-border);
}

.esp32-diag:focus-visible {
  outline: 2px solid var(--ui-color-focus);
  outline-offset: 1px;
}

.esp32-diag.is-stale {
  opacity: 0.72;
}

.esp32-diag__meta {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--ui-color-text-muted);
}

.esp32-diag__domain {
  color: var(--ui-color-danger);
  font-weight: 600;
}

.esp32-diag__time {
  font-variant-numeric: tabular-nums;
}

.esp32-diag__loc {
  font-family: var(--ui-font-mono);
  color: var(--ui-color-accent);
}

.esp32-diag__stale {
  color: var(--ui-color-warning);
}

.esp32-diag__message {
  color: var(--ui-color-text);
  line-height: 1.45;
  overflow-wrap: anywhere;
}

@media (max-width: 900px) {
  .esp32-debug__body {
    grid-template-columns: 1fr;
  }
}
</style>
