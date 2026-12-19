<script setup lang="ts">
import { computed } from 'vue'
import { Cable, Cpu, LockKeyhole } from 'lucide-vue-next'
import { UiEmptyState, UiReadonlyHint, UiSelect } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import type { Endpoint } from '@edu/contracts'
import { DEPTH_LABELS, LANGUAGE_LABELS, RUN_STATE_LABELS } from '../labels'
import { boardConnections, samePartPath, type PinConnection } from '../board/discover'
import {
  collectBoardChannels,
  formatChannelValue,
  formatPinPrimaryValue,
  type BoardChannel,
} from '../board/channels'
import { pinFullTags, pinShortTags, type BoardPin } from '../board/pins'
import type { LabStore } from '../store'

interface PinRow {
  pin: BoardPin
  shortTags: string[]
  fullTags: string[]
  links: PinConnection[]
  channels: BoardChannel[]
  valueText: string
  valueTone: string
}

const props = defineProps<{ store: LabStore }>()
const store = props.store
const design = store.design
const boards = store.boards
const board = store.selectedBoard
const state = store.state
const policy = store.ctx.policy
const assignment = policy.assignment

const boardOptions = computed<UiSelectOption<string>[]>(() =>
  boards.value.map((item) => ({
    value: item.boardId,
    label: `${item.deviceId} · ${item.name}`,
  })),
)

const runStateLabel = computed(() => RUN_STATE_LABELS[state.runState])
const showTime = computed(() => state.runState !== 'idle' || state.lastRun)
const timeText = computed(() =>
  (state.lastRun ? state.lastRunTime : state.time).toFixed(2),
)
const readonlyHint = computed(() => {
  if (state.projectStatus === 'submitted') {
    return { label: '已提交', message: '项目已提交，程序与硬件编辑已锁定。' }
  }
  if (policy.readOnly) {
    return { label: '只读', message: '当前项目只读，程序与硬件编辑已锁定。' }
  }
  return null
})
const assignmentText = computed(() => {
  if (!assignment) return null
  const language = assignment.language === 'free'
    ? '自由选择'
    : LANGUAGE_LABELS[assignment.language]
  return `编程方式：${language}`
})

const allChannels = computed<BoardChannel[]>(() => {
  const current = board.value
  if (!current) return []
  return collectBoardChannels(
    current,
    state.channelOrder,
    state.channelSamples,
    state.channelUnits,
  )
})

const pinRows = computed<PinRow[]>(() => {
  const current = board.value
  if (!current) return []
  const links = boardConnections(design.value, current)
  const byPin = new Map<string, BoardChannel[]>()
  for (const channel of allChannels.value) {
    if (!channel.pin) continue
    const list = byPin.get(channel.pin.id)
    if (list) list.push(channel)
    else byPin.set(channel.pin.id, [channel])
  }
  return current.pins.map((pin) => {
    const channels = byPin.get(pin.id) ?? []
    const first = channels[0]
    let valueTone = 'is-idle'
    if (first) {
      if (!first.sample.valid) {
        valueTone = 'is-invalid'
      } else if (first.category === 'digital') {
        valueTone = first.sample.value !== 0 ? 'is-digital is-high' : 'is-digital is-low'
      } else {
        valueTone = `is-${first.category}`
      }
    }
    return {
      pin,
      shortTags: pinShortTags(pin.meta),
      fullTags: pinFullTags(pin.meta),
      links: links.get(pin.id) ?? [],
      channels,
      valueText: formatPinPrimaryValue(channels),
      valueTone,
    }
  })
})

const activePinId = computed<string | null>(() => {
  const current = board.value
  const selection = state.selection
  if (!current || !selection) return null
  if (selection.deviceId !== current.deviceId) return null
  if (!samePartPath(selection.partPath, current.partPath)) return null
  if (!selection.portId) return null
  return current.pins.some((pin) => pin.id === selection.portId) ? selection.portId : null
})

function onBoardChange(value: string): void {
  store.selectBoard(value, true)
}

function selectPin(pin: BoardPin): void {
  const current = board.value
  if (!current) return
  store.ctx.view.select({
    deviceId: current.deviceId,
    partPath: [...current.partPath],
    portId: pin.id,
  })
}

function selectPeer(peer: Endpoint): void {
  store.ctx.view.select({
    deviceId: peer.deviceId,
    partPath: [...peer.partPath],
    portId: peer.portId,
  })
}
</script>

<template>
  <div class="esp32-board">
    <template v-if="board">
      <div class="esp32-board__top">
        <div v-if="boards.length > 1" class="esp32-board__select">
          <UiSelect
            :model-value="board.boardId"
            :options="boardOptions"
            label="开发板"
            hide-label
            size="sm"
            @update:model-value="onBoardChange"
          />
        </div>
        <div v-else class="esp32-board__title" :title="board.annotation ?? board.name">
          <Cpu :size="15" aria-hidden="true" />
          <strong>{{ board.deviceId }}</strong>
          <span>{{ board.name }}</span>
        </div>
        <span class="esp32-pill" :class="`is-${state.runState}`">
          <span class="esp32-pill__dot" aria-hidden="true"></span>
          {{ runStateLabel }}
        </span>
      </div>

      <div class="esp32-board__sub">
        <span class="esp32-board__name" :title="board.annotation ?? board.name">
          {{ board.name }} · {{ DEPTH_LABELS[design.depth] }}
        </span>
        <span v-if="showTime" class="esp32-board__time">t={{ timeText }}s</span>
        <span v-if="state.lastRun" class="esp32-tag">上次运行</span>
        <span v-if="assignmentText" class="esp32-tag" :title="assignmentText">
          {{ assignmentText }}
        </span>
        <span
          v-if="assignment && assignment.lockHardware"
          class="esp32-tag esp32-tag--lock"
          title="作业已固定硬件和场景"
        >
          <LockKeyhole :size="11" aria-hidden="true" />
          硬件锁定
        </span>
      </div>

      <div class="esp32-board__scroll">
        <UiReadonlyHint
          v-if="readonlyHint"
          :label="readonlyHint.label"
          :message="readonlyHint.message"
        />

        <div class="esp32-pin-list" role="list" aria-label="引脚映射与外设连接">
          <div
            v-for="row in pinRows"
            :key="row.pin.id"
            class="esp32-pin"
            :class="{ 'is-open': activePinId === row.pin.id }"
            role="listitem"
          >
            <button
              type="button"
              class="esp32-pin__row"
              :aria-expanded="activePinId === row.pin.id"
              @click="selectPin(row.pin)"
            >
              <span class="esp32-pin__id">{{ row.pin.meta.displayName }}</span>
              <span class="esp32-pin__tags">
                <span
                  v-for="tag in row.shortTags.slice(0, 2)"
                  :key="tag"
                  class="esp32-tag"
                >
                  {{ tag }}
                </span>
                <span v-if="row.shortTags.length > 2" class="esp32-tag">
                  +{{ row.shortTags.length - 2 }}
                </span>
              </span>
              <span
                class="esp32-pin__links"
                :title="row.links.length > 0 ? `${row.links.length} 条导线连接` : '未连接导线'"
              >
                <Cable v-if="row.links.length > 0" :size="12" aria-hidden="true" />
                <span v-if="row.links.length > 0">{{ row.links.length }}</span>
              </span>
              <span class="esp32-pin__value" :class="row.valueTone">
                {{ row.valueText }}
              </span>
            </button>

            <div v-if="activePinId === row.pin.id" class="esp32-pin__detail">
              <p class="esp32-pin__note">
                <code v-if="row.pin.port.id !== row.pin.meta.displayName" class="esp32-pin__portid">
                  {{ row.pin.port.id }}
                </code>
                {{ row.pin.meta.note }}
              </p>
              <div v-if="row.fullTags.length > 0" class="esp32-pin__caps">
                <span v-for="tag in row.fullTags" :key="tag" class="esp32-tag">{{ tag }}</span>
              </div>
              <div class="esp32-pin__section">
                <span class="esp32-pin__section-title">外设连接</span>
                <template v-if="row.links.length > 0">
                  <button
                    v-for="link in row.links"
                    :key="`${link.connectionId}:${link.peer.portId}`"
                    type="button"
                    class="esp32-peer"
                    :title="`在场景中选中 ${link.peerText}`"
                    @click="selectPeer(link.peer)"
                  >
                    <Cable :size="12" aria-hidden="true" />
                    <span>{{ link.peerText }}</span>
                  </button>
                </template>
                <span v-else class="esp32-pin__muted">未连接导线</span>
              </div>
              <div class="esp32-pin__section">
                <span class="esp32-pin__section-title">实时通道</span>
                <template v-if="row.channels.length > 0">
                  <div
                    v-for="channel in row.channels"
                    :key="channel.channelId"
                    class="esp32-pin__channel"
                    :title="channel.sample.valid ? channel.channelId : `无效样本：${channel.sample.diagnosticId}`"
                  >
                    <span class="esp32-tag">{{ channel.categoryLabel }}</span>
                    <span class="esp32-pin__channel-value">
                      {{ formatChannelValue(channel) }}
                    </span>
                    <code>{{ channel.parsed?.quantity ?? channel.channelId }}</code>
                  </div>
                </template>
                <span v-else class="esp32-pin__muted">暂无虚拟硬件读数</span>
              </div>
            </div>
          </div>
        </div>

        <section v-if="board.libraries.length > 0" class="esp32-board__libs">
          <h4>锁定库资源</h4>
          <div class="esp32-board__lib-list">
            <code
              v-for="library in board.libraries"
              :key="`${library.assetId}@${library.version}`"
            >
              {{ library.assetId }}@{{ library.version }}
            </code>
          </div>
        </section>
      </div>
    </template>

    <UiEmptyState
      v-else
      title="没有可编程开发板"
      description="当前设计的设备定义中没有 ESP32 开发板。"
      :icon="Cpu"
    />
  </div>
</template>

<style scoped>
.esp32-board {
  display: flex;
  flex-direction: column;
  gap: 5px;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: 8px 10px 10px;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
}

.esp32-board__top {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
  min-width: 0;
}

.esp32-board__title {
  display: flex;
  align-items: center;
  gap: 5px;
  flex: 1 1 auto;
  min-width: 0;
  color: var(--ui-color-text-strong);
}

.esp32-board__title strong {
  flex: none;
  font-size: var(--ui-font-size-md);
  font-weight: 640;
}

.esp32-board__title span {
  min-width: 0;
  overflow: hidden;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.esp32-board__select {
  flex: 1 1 auto;
  min-width: 0;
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

.esp32-pill.is-stopped,
.esp32-pill.is-ready {
  color: var(--ui-color-text);
}

.esp32-board__sub {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 5px;
  flex: none;
  min-width: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.esp32-board__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.esp32-board__time {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.esp32-tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0 4px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: 10px;
  line-height: 16px;
  white-space: nowrap;
}

.esp32-tag--lock {
  background: var(--ui-color-warning-soft);
  color: var(--ui-color-warning);
}

.esp32-board__scroll {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding-right: 2px;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.esp32-pin-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.esp32-pin {
  border-radius: var(--ui-radius-sm);
  transition: background-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.esp32-pin.is-open {
  background: var(--ui-color-surface-subtle);
  box-shadow: inset 0 0 0 1px var(--ui-color-border-subtle);
}

.esp32-pin__row {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 4px;
  width: 100%;
  min-height: 24px;
  padding: 1px 5px;
  border: 0;
  border-radius: var(--ui-radius-sm);
  background: transparent;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  text-align: left;
  transition:
    background-color var(--ui-duration-fast) var(--ui-ease-standard),
    color var(--ui-duration-fast) var(--ui-ease-standard);
}

.esp32-pin__row:hover {
  background: var(--ui-color-hover);
  color: var(--ui-color-text-strong);
}

.esp32-pin__row:focus-visible {
  outline: 2px solid var(--ui-color-focus);
  outline-offset: -2px;
}

.esp32-pin.is-open .esp32-pin__row {
  color: var(--ui-color-text-strong);
}

.esp32-pin__id {
  font-family: var(--ui-font-mono);
  font-weight: 600;
  white-space: nowrap;
}

.esp32-pin__tags {
  display: flex;
  gap: 2px;
  min-width: 0;
  overflow: hidden;
}

.esp32-pin__links {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  color: var(--ui-color-accent);
  font-size: 10px;
}

.esp32-pin__value {
  justify-self: end;
  max-width: 82px;
  overflow: hidden;
  color: var(--ui-color-text-muted);
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.esp32-pin__value.is-idle {
  opacity: 0.65;
}

.esp32-pin__value.is-invalid {
  color: var(--ui-color-danger);
}

.esp32-pin__value.is-digital.is-high {
  color: var(--ui-color-success);
}

.esp32-pin__value.is-analog {
  color: var(--ui-color-channel-5);
}

.esp32-pin__value.is-pwm {
  color: var(--ui-color-accent);
}

.esp32-pin__detail {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 4px 7px 7px;
  font-size: var(--ui-font-size-xs);
  line-height: 1.45;
}

.esp32-pin__note {
  margin: 0;
  color: var(--ui-color-text-muted);
}

.esp32-pin__portid {
  margin-right: 4px;
  padding: 0 4px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-strong);
  font-family: var(--ui-font-mono);
}

.esp32-pin__caps {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
}

.esp32-pin__section {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
}

.esp32-pin__section-title {
  color: var(--ui-color-text-muted);
  font-weight: 600;
}

.esp32-pin__muted {
  color: var(--ui-color-text-muted);
}

.esp32-peer {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 2px 5px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface);
  color: var(--ui-color-accent);
  font-size: var(--ui-font-size-xs);
  text-align: left;
  transition: background-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.esp32-peer span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.esp32-peer:hover {
  background: var(--ui-color-accent-soft);
}

.esp32-peer:focus-visible {
  outline: 2px solid var(--ui-color-focus);
  outline-offset: 1px;
}

.esp32-pin__channel {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.esp32-pin__channel code {
  color: var(--ui-color-text-muted);
  font-family: var(--ui-font-mono);
  font-size: 10px;
}

.esp32-pin__channel-value {
  font-variant-numeric: tabular-nums;
  font-weight: 550;
}

.esp32-board__libs {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-top: 4px;
  border-top: 1px solid var(--ui-color-border-subtle);
}

.esp32-board__libs h4 {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.esp32-board__lib-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.esp32-board__lib-list code {
  overflow-wrap: anywhere;
  color: var(--ui-color-text-muted);
  font-family: var(--ui-font-mono);
  font-size: 10px;
}
</style>
