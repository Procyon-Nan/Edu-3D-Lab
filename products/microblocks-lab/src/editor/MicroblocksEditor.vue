<script setup lang="ts">
import { ref } from 'vue'
import {
  CircleAlert,
  Cpu,
  Download,
  Expand,
  Minimize2,
  RotateCcw,
  Upload,
  X,
} from 'lucide-vue-next'
import {
  UiBusyState,
  UiButton,
  UiEmptyState,
  UiErrorState,
  UiReadonlyHint,
  UiSelect,
  UiToolButton,
} from '@edu/ui'
import type { WorkbenchContext } from '@edu/workbench'
import { EDITOR_URL } from './asset'
import { useMicroblocksEditor } from './useMicroblocksEditor'

const props = defineProps<{
  ctx: WorkbenchContext
}>()

const frameEl = ref<HTMLIFrameElement | null>(null)
const editor = useMicroblocksEditor({ ctx: props.ctx, frameEl })
const {
  activeBoardId,
  boardOptions,
  bridgeReady,
  canRestore,
  compileIssues,
  errorMessage,
  expanded,
  exportBusy,
  fileInputEl,
  frameFatal,
  frameGeneration,
  frameLoading,
  handleFileInputChange,
  hasBoard,
  importBusy,
  isReadOnly,
  loadError,
  loadingProgram,
  readOnlyLabel,
  readOnlyReason,
  requestImport,
  retryFrame,
  retrySync,
  selectBoard,
  statusNotice,
  toggleExpanded,
  exportProgram,
  restoreInitialProgram,
  writeError,
} = editor

const importDisabled = () =>
  !bridgeReady.value || isReadOnly.value || importBusy.value || !hasBoard.value
const exportDisabled = () =>
  !bridgeReady.value || exportBusy.value || loadingProgram.value || !hasBoard.value

function onBoardSelect(value: string): void {
  if (value.length > 0) selectBoard(value)
}

function dismissError(): void {
  writeError.value = null
  loadError.value = null
}

function loadingLabel(): string {
  return frameLoading.value ? '正在加载 MicroBlocks 编辑器…' : '正在载入积木工程…'
}

function issueText(issue: { message: string; line?: number }): string {
  return issue.line === undefined ? issue.message : `第 ${issue.line} 行：${issue.message}`
}
</script>

<template>
  <section class="mb-tool" :class="{ 'is-expanded': expanded }" aria-label="MicroBlocks 积木编辑器">
    <div class="mb-toolbar">
      <UiSelect
        v-if="boardOptions.length > 0"
        class="mb-board-select"
        :model-value="activeBoardId ?? ''"
        :options="boardOptions"
        label="开发板"
        hide-label
        size="sm"
        :disabled="!hasBoard || loadingProgram"
        aria-label="选择开发板"
        @update:model-value="onBoardSelect"
      />
      <span v-else class="mb-board-empty">未选择开发板</span>
      <div class="mb-actions">
        <UiToolButton
          label="导入 .ubp"
          size="sm"
          :disabled="importDisabled()"
          @click="requestImport()"
        >
          <Upload :size="15" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton
          label="导出 .ubp"
          size="sm"
          :disabled="exportDisabled()"
          @click="exportProgram()"
        >
          <Download :size="15" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton
          label="恢复起始程序"
          size="sm"
          :disabled="!canRestore"
          @click="restoreInitialProgram()"
        >
          <RotateCcw :size="15" aria-hidden="true" />
        </UiToolButton>
        <UiToolButton
          :label="expanded ? '退出展开编辑' : '展开编辑'"
          size="sm"
          :pressed="expanded"
          @click="toggleExpanded()"
        >
          <Minimize2 v-if="expanded" :size="15" aria-hidden="true" />
          <Expand v-else :size="15" aria-hidden="true" />
        </UiToolButton>
      </div>
    </div>

    <UiReadonlyHint
      v-if="hasBoard && readOnlyReason"
      class="mb-hint"
      :label="readOnlyLabel"
      :message="readOnlyReason"
    />

    <div v-if="errorMessage" class="mb-banner is-error" role="alert">
      <CircleAlert class="mb-banner__icon" :size="15" aria-hidden="true" />
      <span class="mb-banner__text">{{ errorMessage }}</span>
      <UiButton
        v-if="loadError"
        variant="secondary"
        size="sm"
        @click="retrySync()"
      >
        重试
      </UiButton>
      <UiToolButton label="关闭提示" size="sm" @click="dismissError()">
        <X :size="14" aria-hidden="true" />
      </UiToolButton>
    </div>

    <div v-if="compileIssues.length > 0" class="mb-banner is-warning" role="alert">
      <CircleAlert class="mb-banner__icon" :size="15" aria-hidden="true" />
      <div class="mb-banner__text mb-issues">
        <div v-for="(issue, index) in compileIssues" :key="index">{{ issueText(issue) }}</div>
      </div>
    </div>

    <div v-if="statusNotice && !errorMessage" class="mb-status" role="status">
      {{ statusNotice }}
    </div>

    <div class="mb-stage">
      <template v-if="hasBoard">
        <iframe
          v-if="!frameFatal"
          :key="frameGeneration"
          ref="frameEl"
          class="mb-frame"
          :src="EDITOR_URL"
          title="MicroBlocks 积木编辑器"
        />
        <UiErrorState
          v-if="frameFatal"
          class="mb-state"
          title="编辑器加载失败"
          :message="frameFatal"
          retry-label="重试"
          @retry="retryFrame()"
        />
        <div v-if="!frameFatal && (frameLoading || loadingProgram)" class="mb-loading">
          <UiBusyState compact :label="loadingLabel()" />
        </div>
      </template>
      <UiEmptyState
        v-else
        class="mb-state"
        title="没有可编辑的开发板"
        description="在场景中添加开发板后即可在此编辑 MicroBlocks 程序。"
        :icon="Cpu"
      />
    </div>

    <input
      ref="fileInputEl"
      class="ui-visually-hidden"
      type="file"
      accept=".ubp,.ubp.txt,text/plain"
      aria-label="导入 .ubp 文件"
      @change="handleFileInputChange"
    />
  </section>
</template>

<style scoped>
.mb-tool {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--ui-color-surface);
}

.mb-tool.is-expanded {
  position: fixed;
  inset: 0;
  z-index: 1200;
  height: 100vh;
  width: 100vw;
  box-shadow: var(--ui-shadow-lg, 0 18px 48px rgb(15 23 42 / 28%));
}

.mb-toolbar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 6px 8px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
  background: var(--ui-color-surface);
}

.mb-board-select {
  flex: 1 1 auto;
  min-width: 0;
}

.mb-board-select :deep(.ui-select) {
  height: var(--ui-control-height-sm);
  border-radius: var(--ui-radius-sm);
}

.mb-board-empty {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
}

.mb-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
}

.mb-hint {
  flex: none;
  margin: 6px 8px 0;
  padding: 6px 8px;
  font-size: var(--ui-font-size-xs);
}

.mb-banner {
  display: flex;
  flex: none;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  padding: 6px 8px;
  border-bottom: 1px solid transparent;
  font-size: var(--ui-font-size-xs);
  line-height: 1.45;
}

.mb-banner.is-error {
  border-bottom-color: color-mix(in srgb, var(--ui-color-danger) 26%, transparent);
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}

.mb-banner.is-warning {
  border-bottom-color: color-mix(in srgb, var(--ui-color-warning, #b45309) 26%, transparent);
  background: var(--ui-color-warning-soft, #fff7e6);
  color: var(--ui-color-warning, #92400e);
}

.mb-banner__icon {
  flex: none;
  margin-top: 1px;
}

.mb-banner__text {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}

.mb-issues {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mb-status {
  flex: none;
  padding: 5px 8px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.mb-stage {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: #2d3143;
}

.mb-frame {
  display: block;
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-height: 0;
  border: 0;
  background: #2d3143;
}

.mb-state {
  flex: 1 1 auto;
  background: var(--ui-color-surface);
}

.mb-loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: color-mix(in srgb, #2d3143 78%, transparent);
  color: var(--ui-color-text-on-accent);
  pointer-events: auto;
}

.mb-loading :deep(.ui-busy-state) {
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface);
  box-shadow: var(--ui-shadow-md, 0 8px 24px rgb(15 23 42 / 24%));
}
</style>
