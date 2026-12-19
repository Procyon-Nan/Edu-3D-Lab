<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, toRaw } from 'vue'
import { Play, RotateCcw, Square } from 'lucide-vue-next'
import { UiBusyState, UiButton } from '@edu/ui'
import {
  describeMeasurementIssue,
  formatMetricValue,
  type AssessmentSummary,
  type ProjectView,
} from '@edu/contracts'
import { runAssessment, type AssessmentResult } from '../session/assessment'
import { createAssetResolver, designRefs } from '../session/assets'
import { computeDesignDigest } from '../session/digest'
import type { SessionIssue } from '../session/errors'
import { reportApiError } from './lib'

type Measurement = AssessmentSummary['measurements'][number]

const props = defineProps<{ view: ProjectView }>()
const emit = defineEmits<{ 'access-until': [until: number | null] }>()
const plan = computed(() => props.view.assessmentPlan!)
const submission = computed(() => {
  const { project } = props.view
  return project.status === 'submitted' ? project.assessment : undefined
})
const progress = ref('')
const error = ref('')
const result = shallowRef<AssessmentResult>()
const issues = ref<SessionIssue[]>([])
const controller = shallowRef<AbortController>()
const sameDesign = computed(() => submission.value?.designDigest === result.value?.designDigest)

function formatReading(metric: string, measurement?: Measurement): string {
  if (!measurement) return '无记录'
  if (!measurement.valid) return describeMeasurementIssue(measurement.diagnosticId)
  return formatMetricValue(metric, measurement.value, measurement.unit)
}

function compare(original?: Measurement, replay?: Measurement) {
  if (!result.value) return { label: '待复跑', tone: 'is-neutral' }
  if (!sameDesign.value || !original?.valid || !replay?.valid) {
    return { label: '待核验', tone: 'is-warning' }
  }
  if (original.unit !== replay.unit || original.value !== replay.value) {
    return { label: '有差异', tone: 'is-warning' }
  }
  return { label: '一致', tone: 'is-success' }
}

const rows = computed(() => {
  const titles = new Map(
    props.view.grading!.map(({ criterion }) => [criterion.id, criterion.description]),
  )
  return plan.value.map(({ criterionId, measurement }) => {
    const original = submission.value?.measurements.find(item => item.criterionId === criterionId)
    const replay = result.value?.measurements.find(item => item.criterionId === criterionId)
    return {
      id: criterionId,
      title: titles.get(criterionId),
      original: formatReading(measurement.metricId, original),
      replay: result.value ? formatReading(measurement.metricId, replay) : '—',
      comparison: compare(original, replay),
    }
  })
})

function cancelReplay() {
  controller.value?.abort()
  controller.value = undefined
  issues.value = []
}

onBeforeUnmount(cancelReplay)

async function startReplay() {
  const { project, assets, policy } = props.view
  if (project.status !== 'submitted') return
  const run = new AbortController()
  controller.value = run
  const { signal } = run
  result.value = undefined
  error.value = ''
  issues.value = []
  progress.value = '正在读取已提交的作品…'
  try {
    const design = structuredClone(toRaw(project.design))
    const digest = await computeDesignDigest(design)
    if (signal.aborted) return
    const resolver = createAssetResolver({
      onAccessUntil: until => {
        if (!signal.aborted) emit('access-until', until)
      },
      onIssue: issue => {
        if (!signal.aborted) issues.value.push(issue)
      },
    })
    progress.value = '正在加载设备与测评场景…'
    await resolver.resolveRefs(design.assets, assets, [
      ...designRefs(design),
      ...assets.map(entry => entry.ref),
      ...plan.value.map(item => item.scenario),
    ])
    if (signal.aborted) return
    const summary = await runAssessment({
      assignmentId: project.assignmentId,
      design,
      designDigest: digest,
      plan: plan.value,
      seconds: policy.assignment!.assessmentSeconds,
      definitions: () => resolver.definitions(),
      resolveScenario: ref => resolver.resolveContent(ref),
      onProgress: text => {
        if (!signal.aborted) progress.value = text
      },
      signal,
    })
    if (!signal.aborted) result.value = summary
  } catch (cause) {
    if (!signal.aborted) error.value = reportApiError(cause)
  } finally {
    if (controller.value === run) controller.value = undefined
  }
}
</script>

<template>
  <section class="panel p-form-panel">
    <div class="p-section-head">
      <div>
        <h2>仿真复核</h2>
        <p class="p-hint">
          使用提交的作品在本机复跑，完成首圈即结束，时限 {{ view.policy.assignment!.assessmentSeconds }} 秒。复核结果仅供本次评分参考。
        </p>
      </div>
      <div class="replay-actions">
        <UiButton v-if="controller" variant="secondary" @click="cancelReplay">
          <Square :size="15" />取消复跑
        </UiButton>
        <UiButton v-else variant="primary" @click="startReplay">
          <RotateCcw v-if="result" :size="16" />
          <Play v-else :size="16" />
          {{ result ? '再次复跑' : '开始复跑' }}
        </UiButton>
      </div>
    </div>
    <UiBusyState v-if="controller" compact :label="progress" />
    <p v-if="error" class="p-alert is-danger" role="alert">复核失败，{{ error }}</p>
    <p v-if="!submission" class="p-alert is-warning">学生提交时缺少测评记录，请依据复跑结果核验。</p>
    <p v-else-if="result && !sameDesign" class="p-alert is-warning">
      本次复跑的设计与提交时的测评记录不一致，请核验作品。
    </p>
    <p v-for="issue in issues" :key="issue.id" class="p-alert is-warning">{{ issue.title }} · {{ issue.detail }}</p>
    <div class="replay-table-wrap">
      <table class="replay-table" aria-label="学生提交与教师复跑结果对照">
        <thead>
          <tr><th>评分项</th><th>学生提交</th><th>教师复跑</th><th>对照结果</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <th scope="row">{{ row.title }}</th>
            <td>{{ row.original }}</td>
            <td>{{ row.replay }}</td>
            <td><span class="p-badge" :class="row.comparison.tone">{{ row.comparison.label }}</span></td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.replay-actions {
  flex: none;
}

.replay-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-lg);
}

.replay-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--ui-font-size-md);
  line-height: var(--ui-line-height-normal);
}

.replay-table th,
.replay-table td {
  padding: var(--ui-space-2) var(--ui-space-3);
  text-align: left;
  vertical-align: top;
}

.replay-table thead th {
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
  white-space: nowrap;
}

.replay-table tbody tr + tr th,
.replay-table tbody tr + tr td {
  border-top: 1px solid var(--ui-color-border-subtle);
}
</style>
