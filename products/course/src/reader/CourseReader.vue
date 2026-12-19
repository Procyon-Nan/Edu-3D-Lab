<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import type { CourseStep, Vec3 } from '@edu/contracts'
import {
  UiButton,
  UiCollapsible,
  UiEmptyState,
  UiReadonlyHint,
  UiToolButton,
} from '@edu/ui'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Eye,
  EyeOff,
  ExternalLink,
  Focus,
  RotateCcw,
} from 'lucide-vue-next'
import type { CourseSession } from '../session'
import { inspectStepLinks } from '../links/validation'
import {
  cloneTarget,
  formatOffset,
  resolveDeviceTarget,
  sameTarget,
} from '../links/targets'

const props = defineProps<{ session: CourseSession }>()
const state = props.session.state

const chapter = computed(() => props.session.getActiveChapter())
const design = computed(() => props.session.ctx.design.read())
const steps = computed(() => chapter.value.steps)
const activeIndex = computed(() =>
  steps.value.findIndex((step) => step.id === state.activeStepId),
)

interface StepOffsetRow {
  label: string | null
  issue: string | null
  offset: Vec3
}

interface StepRow {
  step: CourseStep
  index: number
  targetLabel: string | null
  targetDetail: string | null
  targetInvalid: string | null
  offsets: StepOffsetRow[]
  experimentError: string | null
  viewIssue: string | null
}

const rows = computed<StepRow[]>(() =>
  steps.value.map((step, index) => {
    const report = inspectStepLinks(step, design.value, props.session.definitions)
    const targetResolution = report.target
    const targetInvalid =
      targetResolution && !targetResolution.ok ? targetResolution.message : null
    const targetLabel =
      targetResolution && targetResolution.ok
        ? `${targetResolution.label}（${targetResolution.target.deviceId} · ${targetResolution.pathLabel}）`
        : null
    const targetDetail =
      targetResolution && targetResolution.ok ? targetResolution.description : null
    const offsets: StepOffsetRow[] = report.offsets.map((resolution, offsetIndex) => {
      const entryOffset = step.offsets?.[offsetIndex]?.offset ?? [0, 0, 0]
      if (resolution.ok) {
        return {
          label: `${resolution.label}（${resolution.target.deviceId}）`,
          issue: null,
          offset: entryOffset,
        }
      }
      return {
        label: null,
        issue: `偏移 ${offsetIndex + 1}：${resolution.message}`,
        offset: entryOffset,
      }
    })
    const firstOffsetIssue = offsets.find((entry) => entry.issue !== null)?.issue ?? null
    const viewIssue =
      targetInvalid !== null
        ? `观察目标失效：${targetInvalid}`
        : firstOffsetIssue
    return {
      step,
      index,
      targetLabel,
      targetDetail,
      targetInvalid,
      offsets,
      experimentError: report.experimentError,
      viewIssue,
    }
  }),
)

function isExpanded(stepId: string): boolean {
  return state.activeStepId === stepId
}

function toggleStep(stepId: string, open: boolean): void {
  if (open) {
    props.session.presentStep(stepId, 'reader')
  } else if (state.activeStepId === stepId) {
    props.session.clearStepPreview()
  }
}

function goRelative(delta: -1 | 1): void {
  const current = activeIndex.value
  const next = current < 0 ? 0 : current + delta
  const step = steps.value[next]
  if (!step) return
  props.session.presentStep(step.id, 'reader')
}

function restoreView(): void {
  props.session.clearStepPreview()
}

function toggleHighlight(step: CourseStep): void {
  if (!step.target) return
  const target = { deviceId: step.target.deviceId, partPath: step.target.partPath }
  const resolution = resolveDeviceTarget(design.value, target, props.session.definitions)
  if (!resolution.ok) return
  props.session.toggleHighlight(cloneTarget(resolution.target), 'reader')
}

function isHighlighted(step: CourseStep): boolean {
  if (!step.target || !state.highlightedTarget) return false
  return sameTarget(state.highlightedTarget, {
    deviceId: step.target.deviceId,
    partPath: step.target.partPath,
  })
}

function focusTarget(step: CourseStep): void {
  if (!step.target) return
  const target = { deviceId: step.target.deviceId, partPath: step.target.partPath }
  const resolution = resolveDeviceTarget(design.value, target, props.session.definitions)
  if (!resolution.ok) return
  props.session.selectTarget(resolution.target)
}

function canHighlight(step: CourseStep): boolean {
  if (!step.target) return false
  return resolveDeviceTarget(
    design.value,
    { deviceId: step.target.deviceId, partPath: step.target.partPath },
    props.session.definitions,
  ).ok
}

const experimentError = computed(() =>
  state.experimentError ? state.experimentError.message : null,
)

const readonlyMessage = computed(() => {
  const policy = props.session.ctx.policy
  if (policy.assignment !== undefined) {
    return '当前作业受硬件与程序限制，教材阅读只调整视图，不写入设计或程序。'
  }
  if (policy.readOnly) {
    return '当前项目处于只读状态，教材阅读只调整视图并在离开步骤时恢复。'
  }
  return '当前章节以只读方式阅读，三维动作会临时调整视图并在离开步骤时恢复。'
})

function openExperiment(step: CourseStep): void {
  if (!step.experiment) return
  void props.session.openExperiment(step.id, step.experiment)
}

onMounted(() => {
  const [first] = steps.value
  if (!props.session.editable && first) props.session.presentStep(first.id, 'reader')
})

onBeforeUnmount(() => {
  props.session.releaseView('reader')
})
</script>

<template>
  <div class="course-reader">
    <header class="course-reader-head">
      <div class="course-reader-title">
        <BookOpen :size="15" aria-hidden="true" />
        <span>{{ chapter.title || '未命名章节' }}</span>
      </div>
      <div class="course-reader-tools">
        <span v-if="steps.length > 0" class="course-reader-progress">
          {{ activeIndex >= 0 ? activeIndex + 1 : '–' }} / {{ steps.length }}
        </span>
        <UiToolButton
          v-if="state.activeStepId"
          label="恢复基准视图"
          size="sm"
          @click="restoreView"
        >
          <RotateCcw :size="14" aria-hidden="true" />
        </UiToolButton>
      </div>
    </header>

    <UiReadonlyHint
      v-if="!session.editable"
      class="course-reader-readonly"
      label="只读"
      :message="readonlyMessage"
    />

    <p v-if="state.previewError" class="course-reader-alert" role="alert">
      {{ state.previewError }}
    </p>

    <div v-if="steps.length === 0" class="course-reader-empty">
      <UiEmptyState
        title="本章节暂无教学步骤"
        description="教材编排者可添加步骤、观察目标与三维动作。"
        :icon="BookOpen"
      />
    </div>

    <div v-else class="course-reader-steps">
      <UiCollapsible
        v-for="row in rows"
        :key="row.step.id"
        :model-value="isExpanded(row.step.id)"
        dense
        @update:model-value="toggleStep(row.step.id, $event)"
      >
        <template #title>
          <span class="course-reader-step-title">
            <i class="course-reader-step-index" :class="{ 'is-active': isExpanded(row.step.id) }">
              {{ row.index + 1 }}
            </i>
            <span class="course-reader-step-text">{{ row.step.text || '未填写正文' }}</span>
          </span>
        </template>
        <div class="course-reader-detail">
          <p class="course-reader-body">{{ row.step.text || '未填写步骤正文。' }}</p>

          <div v-if="row.viewIssue" class="course-reader-link-error" role="alert">
            {{ row.viewIssue }}
          </div>

          <p v-if="row.targetDetail" class="course-reader-note">{{ row.targetDetail }}</p>

          <dl class="course-reader-meta">
            <template v-if="row.step.target">
              <dt>观察目标</dt>
              <dd :class="{ 'is-invalid': row.targetInvalid }">
                {{ row.targetLabel ?? (row.targetInvalid ? `已失效：${row.targetInvalid}` : '—') }}
              </dd>
            </template>
            <template v-if="row.offsets.length > 0">
              <dt>拆解偏移</dt>
              <dd>
                <template v-for="(entry, offsetIndex) in row.offsets" :key="offsetIndex">
                  <span v-if="entry.label" class="course-reader-chip">
                    {{ entry.label }} · [{{ formatOffset(entry.offset) }}]
                  </span>
                  <span v-else class="course-reader-chip is-invalid">
                    {{ entry.issue }}
                  </span>
                </template>
              </dd>
            </template>
            <template v-if="row.step.experiment">
              <dt>关联实验</dt>
              <dd>
                <code>{{ row.step.experiment.assetId }}@{{ row.step.experiment.version }}</code>
                <span v-if="row.experimentError" class="course-reader-link-error">{{ row.experimentError }}</span>
              </dd>
            </template>
          </dl>

          <div v-if="state.experimentError?.stepId === row.step.id" class="course-reader-link-error" role="alert">
            {{ experimentError }}
          </div>

          <div class="course-reader-actions">
            <UiButton
              v-if="row.step.target"
              variant="secondary"
              size="sm"
              :disabled="!canHighlight(row.step)"
              @click="focusTarget(row.step)"
            >
              <Focus :size="14" aria-hidden="true" />
              定位目标
            </UiButton>
            <UiButton
              v-if="row.step.target"
              variant="secondary"
              size="sm"
              :disabled="!canHighlight(row.step)"
              :pressed="isHighlighted(row.step)"
              @click="toggleHighlight(row.step)"
            >
              <component :is="isHighlighted(row.step) ? EyeOff : Eye" :size="14" aria-hidden="true" />
              {{ isHighlighted(row.step) ? '取消高亮' : '高亮部件' }}
            </UiButton>
            <UiButton
              v-if="row.step.experiment"
              variant="secondary"
              size="sm"
              :loading="state.openingStepId === row.step.id"
              :disabled="state.openingStepId !== null && state.openingStepId !== row.step.id"
              @click="openExperiment(row.step)"
            >
              <ExternalLink :size="14" aria-hidden="true" />
              打开关联实验
            </UiButton>
          </div>
        </div>
      </UiCollapsible>
    </div>

    <footer v-if="steps.length > 0" class="course-reader-nav">
      <UiButton
        variant="ghost"
        size="sm"
        :disabled="activeIndex <= 0"
        @click="goRelative(-1)"
      >
        <ArrowLeft :size="14" aria-hidden="true" />
        上一步
      </UiButton>
      <UiButton
        variant="ghost"
        size="sm"
        :disabled="activeIndex >= steps.length - 1"
        @click="goRelative(1)"
      >
        下一步
        <ArrowRight :size="14" aria-hidden="true" />
      </UiButton>
    </footer>
  </div>
</template>

<style scoped>
.course-reader {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  height: 100%;
  min-height: 0;
  padding: var(--ui-space-2) var(--ui-space-3) var(--ui-space-3);
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
}

.course-reader-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ui-space-2);
  flex: none;
}

.course-reader-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-md);
  font-weight: 650;
}

.course-reader-title span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.course-reader-title svg {
  flex: none;
  color: var(--ui-color-accent);
}

.course-reader-tools {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}

.course-reader-progress {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
}

.course-reader-readonly {
  flex: none;
}

.course-reader-alert,
.course-reader-link-error {
  margin: 0;
  padding: 6px 8px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-xs);
  line-height: 1.45;
}

.course-reader-empty {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  place-items: center;
}

.course-reader-steps {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.course-reader-steps :deep(.ui-collapsible) {
  border-bottom: 1px solid var(--ui-color-border-subtle);
}

.course-reader-step-title {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  width: 100%;
}

.course-reader-step-index {
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex: none;
  border-radius: 50%;
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-style: normal;
  font-weight: 650;
  transition:
    background-color var(--ui-duration-fast) var(--ui-ease-standard),
    color var(--ui-duration-fast) var(--ui-ease-standard);
}

.course-reader-step-index.is-active {
  background: var(--ui-color-accent-solid);
  color: var(--ui-color-text-on-accent);
}

.course-reader-step-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  font-weight: 560;
}

.course-reader-detail {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  padding: 2px 0 10px 26px;
}

.course-reader-body {
  margin: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  line-height: var(--ui-line-height-relaxed);
  white-space: pre-wrap;
}

.course-reader-note {
  margin: 0;
  padding: 6px 8px;
  border-left: 2px solid var(--ui-color-accent);
  border-radius: 0 var(--ui-radius-sm) var(--ui-radius-sm) 0;
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.6;
}

.course-reader-meta {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 4px 8px;
  margin: 0;
  font-size: var(--ui-font-size-xs);
}

.course-reader-meta dt {
  color: var(--ui-color-text-muted);
}

.course-reader-meta dd {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
  margin: 0;
  color: var(--ui-color-text);
  overflow-wrap: anywhere;
}

.course-reader-meta dd.is-invalid {
  color: var(--ui-color-danger);
}

.course-reader-meta code {
  font-family: var(--ui-font-mono);
}

.course-reader-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
}

.course-reader-chip.is-invalid {
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
}

.course-reader-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.course-reader-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: none;
  padding-top: var(--ui-space-2);
  border-top: 1px solid var(--ui-color-border-subtle);
}
</style>
