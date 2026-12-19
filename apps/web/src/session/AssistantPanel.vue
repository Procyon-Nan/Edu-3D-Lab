<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  Bot,
  CheckCircle2,
  CircleAlert,
  Plus,
  Send,
  Square,
  Trash2,
} from 'lucide-vue-next'
import {
  UiButton,
  UiDialog,
  UiSelect,
  UiSpinner,
  UiTextarea,
  UiToolButton,
} from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import {
  knowledgeToolLabel,
  stepLabel,
  toolLabel,
  type AssistantController,
  type AssistantMode,
  type AssistantPermission,
} from './assistant'

const props = defineProps<{
  controller: AssistantController
  permission: AssistantPermission
  expired: boolean
}>()

const draft = ref('')
const mode = ref<AssistantMode>('guide')
const deleteOpen = ref(false)
const messagesEl = ref<HTMLElement | null>(null)

const modeOptions: readonly UiSelectOption<AssistantMode>[] = [
  { value: 'guide', label: '指导模式' },
  { value: 'operate', label: '操作模式' },
]

const conversationOptions = computed<UiSelectOption<string>[]>(() =>
  props.controller.conversations.map((item) => ({
    value: item.conversationId,
    label: item.title || '新对话',
  })),
)

const currentId = computed(() => props.controller.currentConversationId ?? '')
const disabled = computed(() => props.permission === 'off' || props.expired)
const sending = computed(() => props.controller.sending)

const modeHint = computed(() => {
  if (mode.value === 'operate') {
    return '操作模式：助手可修改设计、程序并控制仿真，同一轮修改可整组撤销。'
  }
  return '指导模式：助手读取现场并高亮部件，由你自行修改和验证。'
})

function scrollToBottom(): void {
  void nextTick(() => {
    const el = messagesEl.value
    if (el !== null) el.scrollTop = el.scrollHeight
  })
}

watch(
  () => props.permission,
  (permission) => {
    if (permission !== 'full') mode.value = 'guide'
  },
  { immediate: true },
)

watch(
  () => props.expired,
  (expired) => {
    if (expired) void props.controller.closeActiveTurn()
  },
)

watch(
  () => props.controller.currentConversationId,
  () => {
    scrollToBottom()
  },
)

watch(
  () => props.controller.turns.length,
  () => {
    scrollToBottom()
  },
)

watch(
  () => props.controller.liveTurn,
  () => {
    scrollToBottom()
  },
  { deep: true },
)

function onSelectConversation(conversationId: string): void {
  if (conversationId.length === 0) return
  void props.controller.selectConversation(conversationId)
}

function newConversation(): void {
  void props.controller.createConversation()
}

function confirmDelete(): void {
  void props.controller.deleteCurrentConversation().finally(() => {
    deleteOpen.value = false
  })
}

function submit(): void {
  if (disabled.value || sending.value) return
  const text = draft.value.trim()
  if (text.length === 0) return
  draft.value = ''
  void props.controller.send(text, mode.value)
}

function stop(): void {
  void props.controller.stopActiveTurn()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.isComposing) return
  if (!event.ctrlKey && !event.metaKey) return
  event.preventDefault()
  submit()
}

function completedLabel(callId: string): string {
  const live = props.controller.liveTurn
  const tool = live?.tools.find((item) => item.callId === callId)
  if (tool === undefined) return callId
  return `${toolLabel(tool.tool)}（${tool.summary}）`
}

const HISTORY_STATUS_LABELS = {
  running: '执行中',
  complete: '已完成',
  cancelled: '已取消',
  failed: '失败',
} as const
</script>

<template>
  <section class="ai-panel" aria-label="实验助手">
    <header v-if="permission !== 'off'" class="ai-head">
      <UiSelect
        :model-value="currentId"
        :options="conversationOptions"
        label="对话"
        placeholder="暂无对话"
        size="sm"
        :disabled="disabled || controller.conversationsLoading || controller.conversations.length === 0"
        @update:model-value="onSelectConversation"
      />
      <div class="ai-head-actions">
        <UiToolButton
          label="新建对话"
          :disabled="disabled || controller.creating"
          @click="newConversation"
        >
          <Plus :size="15" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton
          label="删除当前对话"
          :disabled="disabled || controller.deleting || currentId.length === 0"
          @click="deleteOpen = true"
        >
          <Trash2 :size="15" aria-hidden="true" />
        </UiToolButton>
      </div>
    </header>

    <p v-if="controller.conversationsError" class="ai-alert" role="alert">
      {{ controller.conversationsError }}
      <UiButton variant="ghost" size="sm" @click="controller.reloadConversations()">
        重试
      </UiButton>
    </p>

    <div v-if="permission === 'off'" class="ai-off">
      <Bot :size="22" aria-hidden="true" />
      <strong>实验助手已关闭</strong>
      <p>当前作业未开放实验助手。你仍可继续编辑、运行与测量实验。</p>
    </div>

    <template v-else>
      <div ref="messagesEl" class="ai-messages">
        <div v-if="controller.conversationsLoading" class="ai-loading">
          <UiSpinner size="sm" label="正在加载对话" />
          <span>正在加载对话…</span>
        </div>
        <template v-else>
          <div v-if="controller.turnsCursor && controller.turns.length > 0" class="ai-more">
            <UiButton
              variant="ghost"
              size="sm"
              :loading="controller.turnsLoadingMore"
              @click="controller.loadOlderTurns()"
            >
              加载更早消息
            </UiButton>
          </div>
          <p v-if="controller.turnsError" class="ai-alert" role="alert">
            {{ controller.turnsError }}
          </p>
          <div v-if="controller.turnsLoading" class="ai-loading">
            <UiSpinner size="sm" label="正在加载历史消息" />
            <span>正在加载历史消息…</span>
          </div>
          <div
            v-else-if="controller.turns.length === 0 && controller.liveTurn === null"
            class="ai-empty"
          >
            <p>向助手描述实验现象、程序报错或需要完成的操作。</p>
            <p class="ai-hint">对话会按当前实验目标保存，可随时切换或新建。</p>
          </div>

          <article
            v-for="turn in controller.turns"
            :key="turn.turnId"
            class="ai-turn"
          >
            <div class="ai-msg is-user">
              <div class="ai-bubble">{{ turn.message }}</div>
            </div>
            <div class="ai-msg is-assistant">
              <div class="ai-bubble">
                <p v-if="turn.reply.length > 0" class="ai-text">{{ turn.reply }}</p>
                <p v-else-if="turn.status === 'running'" class="ai-hint">
                  该轮仍在执行，历史记录仅供查看。
                </p>
                <p v-else class="ai-hint">该轮没有文字回复。</p>
                <div v-if="turn.steps.length > 0" class="ai-steps">
                  <details>
                    <summary>操作步骤（{{ turn.steps.length }}）</summary>
                    <ul>
                      <li v-for="step in turn.steps" :key="step.callId">
                        <span class="ai-step-name">{{ stepLabel(step.tool) }}</span>
                        <span>{{ step.summary }}</span>
                        <code v-if="step.runId" class="ai-code">{{ step.runId }}</code>
                      </li>
                    </ul>
                  </details>
                </div>
                <p
                  v-if="turn.status !== 'complete'"
                  class="ai-turn-status"
                  :class="`is-${turn.status}`"
                >
                  <CircleAlert v-if="turn.status === 'failed'" :size="13" aria-hidden="true" />
                  <CheckCircle2 v-else-if="turn.status === 'cancelled'" :size="13" aria-hidden="true" />
                  <UiSpinner v-else size="sm" label="执行中" />
                  {{ HISTORY_STATUS_LABELS[turn.status] }}
                </p>
              </div>
            </div>
          </article>

          <article v-if="controller.liveTurn" class="ai-turn is-live">
            <div class="ai-msg is-user">
              <div class="ai-bubble">{{ controller.liveTurn.userMessage }}</div>
            </div>
            <div class="ai-msg is-assistant">
              <div class="ai-bubble">
                <p v-if="controller.liveTurn.reply.length > 0" class="ai-text">
                  {{ controller.liveTurn.reply }}
                </p>
                <div
                  v-for="item in controller.liveTurn.knowledge"
                  :key="`k-${item.callId}`"
                  class="ai-step is-knowledge"
                >
                  <span class="ai-step-name">{{ knowledgeToolLabel(item.tool) }}</span>
                  <span>{{ item.summary }}</span>
                </div>
                <div
                  v-for="tool in controller.liveTurn.tools"
                  :key="`t-${tool.callId}`"
                  class="ai-step"
                  :class="`is-${tool.status}`"
                >
                  <span class="ai-step-name">{{ toolLabel(tool.tool) }}</span>
                  <span>{{ tool.summary }}</span>
                </div>
                <p v-if="controller.liveTurn.status === 'streaming'" class="ai-typing">
                  <UiSpinner size="sm" label="助手正在回答" />
                  <span>助手正在处理…</span>
                </p>
                <div
                  v-else-if="controller.liveTurn.status === 'failed'"
                  class="ai-fail"
                  role="alert"
                >
                  <p>{{ controller.liveTurn.failureMessage ?? '本轮执行失败。' }}</p>
                  <p v-if="controller.liveTurn.failureCode" class="ai-code">
                    {{ controller.liveTurn.failureCode }}
                  </p>
                  <p class="ai-hint">已确认的操作：</p>
                  <ul v-if="controller.liveTurn.completedCalls.length > 0">
                    <li
                      v-for="callId in controller.liveTurn.completedCalls"
                      :key="callId"
                    >
                      {{ completedLabel(callId) }}
                    </li>
                  </ul>
                  <p v-else class="ai-hint">无</p>
                </div>
                <div
                  v-else-if="controller.liveTurn.status === 'cancelled'"
                  class="ai-turn-status is-cancelled"
                >
                  <CheckCircle2 :size="13" aria-hidden="true" />
                  已停止本轮操作
                  <span v-if="controller.liveTurn.completedCalls.length > 0">
                    · 已确认 {{ controller.liveTurn.completedCalls.length }} 项
                  </span>
                </div>
                <p
                  v-if="
                    controller.liveTurn.status === 'cancelled' &&
                    controller.liveTurn.failureMessage !== null
                  "
                  class="ai-alert"
                  role="alert"
                >
                  {{ controller.liveTurn.failureMessage }}
                </p>
              </div>
            </div>
          </article>
        </template>
      </div>

      <footer class="ai-composer">
        <p v-if="expired" class="ai-hint">授权已到期，实验助手已停止。</p>
        <div class="ai-mode-row">
          <UiSelect
            v-if="permission === 'full'"
            v-model="mode"
            :options="modeOptions"
            label="本轮模式"
            class="ai-mode-select"
            size="sm"
            :disabled="sending || expired"
          />
          <span v-else class="ai-mode-pill">指导模式</span>
          <span class="ai-mode-hint">{{ modeHint }}</span>
        </div>
        <UiTextarea
          v-model="draft"
          placeholder="描述实验现象、程序报错或需要助手执行的操作…"
          :rows="3"
          resize="none"
          :disabled="sending || expired"
          aria-label="发送给实验助手的消息"
          @keydown="onKeydown"
        />
        <div class="ai-composer-actions">
          <span class="ai-hint">Ctrl + Enter 发送</span>
          <div class="ai-fill"></div>
          <UiButton
            v-if="!sending"
            variant="primary"
            size="sm"
            :disabled="disabled || draft.trim().length === 0 || controller.creating"
            @click="submit"
          >
            <Send :size="14" aria-hidden="true" />
            发送
          </UiButton>
          <UiButton
            v-else
            variant="secondary"
            size="sm"
            @click="stop"
          >
            <Square :size="13" aria-hidden="true" />
            停止
          </UiButton>
        </div>
        <p v-if="controller.actionError" class="ai-alert" role="alert">
          {{ controller.actionError }}
        </p>
      </footer>
    </template>

    <UiDialog
      v-model="deleteOpen"
      title="删除当前对话"
      description="删除后该对话的历史消息与操作记录将移除，已生效的实验修改仍可通过撤销恢复。"
      size="sm"
      :dismissible="!controller.deleting"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          :disabled="controller.deleting"
          @click="deleteOpen = false"
        >
          取消
        </UiButton>
        <UiButton
          variant="danger"
          :loading="controller.deleting"
          @click="confirmDelete"
        >
          删除对话
        </UiButton>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.ai-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  color: var(--ui-color-text);
}

.ai-head {
  display: flex;
  align-items: flex-end;
  gap: 6px;
  flex: none;
  padding: 12px 14px 8px;
}

.ai-head :deep(.ui-select-field) {
  flex: 1 1 auto;
  min-width: 0;
}

.ai-head-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
  padding-bottom: 1px;
}

.ai-alert {
  margin: 0;
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-sm);
  line-height: 1.5;
}

.ai-head + .ai-alert {
  padding: 0 14px 6px;
}

.ai-off {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  margin: auto 18px;
  padding: 26px 18px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text-muted);
  text-align: center;
}

.ai-off strong {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-base);
}

.ai-off p {
  font-size: var(--ui-font-size-sm);
  line-height: 1.6;
}

.ai-messages {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 14px 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.ai-loading {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 12px 4px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
}

.ai-more {
  display: flex;
  justify-content: center;
}

.ai-empty {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 20px 6px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
  line-height: 1.65;
}

.ai-turn {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ai-msg {
  display: flex;
}

.ai-msg.is-user {
  justify-content: flex-end;
}

.ai-msg.is-assistant {
  justify-content: flex-start;
}

.ai-bubble {
  max-width: 94%;
  min-width: 0;
  padding: 9px 11px;
  border-radius: var(--ui-radius-md);
  font-size: var(--ui-font-size-sm);
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}

.is-user .ai-bubble {
  background: var(--ui-color-accent-soft);
  color: var(--ui-color-text-strong);
  border: 1px solid color-mix(in srgb, var(--ui-color-accent) 24%, transparent);
}

.is-assistant .ai-bubble {
  width: 100%;
  background: var(--ui-color-surface-subtle);
  border: 1px solid var(--ui-color-border-subtle);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.ai-text {
  white-space: pre-wrap;
}

.ai-hint {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.ai-code {
  color: var(--ui-color-text-muted);
  font-family: var(--ui-font-mono);
  font-size: var(--ui-font-size-xs);
  overflow-wrap: anywhere;
}

.ai-steps details {
  font-size: var(--ui-font-size-xs);
  color: var(--ui-color-text-muted);
}

.ai-steps summary {
  cursor: pointer;
  user-select: none;
}

.ai-steps ul,
.ai-fail ul {
  margin: 6px 0 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-step {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 7px;
  padding: 5px 7px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface);
  border: 1px solid var(--ui-color-border-subtle);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.ai-step-name {
  flex: none;
  color: var(--ui-color-accent);
  font-weight: 600;
}

.ai-step.is-error .ai-step-name {
  color: var(--ui-color-danger);
}

.ai-step.is-cancelled {
  opacity: 0.72;
}

.ai-step.is-knowledge .ai-step-name {
  color: var(--ui-color-success);
}

.ai-typing {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.ai-fail {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 7px 8px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-xs);
  line-height: 1.55;
}

.ai-turn-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.ai-turn-status.is-failed {
  color: var(--ui-color-danger);
}

.ai-composer {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px 14px 12px;
  border-top: 1px solid var(--ui-color-border);
  background: var(--ui-color-surface);
}

.ai-mode-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}

.ai-mode-select {
  flex: none;
  width: 112px;
}

.ai-mode-pill {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 8px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-accent-soft);
  color: var(--ui-color-accent);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
  white-space: nowrap;
}

.ai-mode-hint {
  flex: 1 1 140px;
  min-width: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.45;
}

.ai-composer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ai-fill {
  flex: 1 1 auto;
}
</style>
