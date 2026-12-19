<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  FileText,
  Lock,
  RefreshCw,
  Send,
  UserRound,
} from 'lucide-vue-next'
import {
  NumericField,
  UiButton,
  UiBusyState,
  UiEmptyState,
  UiTextarea,
} from '@edu/ui'
import type {
  GradeView,
  GradingItem,
  ProjectView,
  ReviewDraft,
  ReviewItem,
  TeachingClass,
} from '@edu/contracts'
import { ApiError, request, requestWithAccess } from '../api'
import { useSessionStore } from '../stores/session'
import GateStates from './GateStates.vue'
import GradingItemCard from './GradingItemCard.vue'
import GradingReplayPanel from './GradingReplayPanel.vue'
import {
  DEPTH_LABELS,
  collectAll,
  earliestAccess,
  formatDateTime,
  newId,
  productNames,
  reportApiError,
  useAccessData,
  type AssignmentProjectRow,
  type AssignmentRow,
} from './lib'

interface AssignmentsContext {
  assignments: AssignmentRow[]
  classes: TeachingClass[]
}

interface SubmissionsData {
  items: AssignmentProjectRow[]
}

interface GradeContext {
  view: ProjectView
  grade: GradeView | null
}

const store = useSessionStore()
const route = useRoute()
const router = useRouter()

const selectedAssignmentId = computed(() =>
  typeof route.params.id === 'string' ? route.params.id : '',
)
const selectedProjectId = ref('')
const filterClassId = computed(() =>
  typeof route.query.classId === 'string' ? route.query.classId : '',
)

async function loadContext() {
  const [assignmentsRes, classesRes] = await Promise.all([
    collectAll((query) => requestWithAccess('GET /assignments', query)),
    collectAll((query) => requestWithAccess('GET /classes', query)),
  ])
  return {
    data: { assignments: assignmentsRes.items, classes: classesRes.items },
    accessUntil: earliestAccess(assignmentsRes.accessUntil, classesRes.accessUntil),
  }
}

const {
  data: contextData,
  loading: contextLoading,
  error: contextError,
  expired: contextExpired,
  load: loadContextData,
} = useAccessData<AssignmentsContext>(loadContext)
if (store.teacher) void loadContextData()

const {
  data: submissionsData,
  loading: submissionsLoading,
  error: submissionsError,
  expired: submissionsExpired,
  load: loadSubmissions,
} = useAccessData<SubmissionsData>(async () => {
  const id = selectedAssignmentId.value
  if (!id) return { data: { items: [] }, accessUntil: null }
  const result = await collectAll((query) =>
    requestWithAccess('GET /assignments/:id/projects', query, { id }),
  )
  return { data: { items: result.items }, accessUntil: result.accessUntil }
})

const {
  data: projectData,
  loading: projectLoading,
  error: projectError,
  expired: projectExpired,
  noteAccessUntil,
  load: loadProject,
} = useAccessData<GradeContext>(async () => {
  const id = selectedProjectId.value
  if (!id) throw new Error('未选择学生作品')
  const viewRes = await requestWithAccess('GET /projects/:id', undefined, { id })
  let accessUntil = viewRes.accessUntil
  let grade: GradeView | null = null
  try {
    const gradeRes = await requestWithAccess('GET /projects/:id/grade', undefined, { id })
    grade = gradeRes.data
    accessUntil = earliestAccess(accessUntil, gradeRes.accessUntil)
  } catch (cause) {
    if (!(cause instanceof ApiError && cause.status === 404)) throw cause
  }
  return { data: { view: viewRes.data, grade }, accessUntil }
})

const classNames = computed(
  () => new Map((contextData.value?.classes ?? []).map((item) => [item.classId, item.name])),
)
const assignment = computed(
  () =>
    contextData.value?.assignments.find(
      (item) => item.assignmentId === selectedAssignmentId.value,
    ) ?? null,
)
const submissions = computed(() => submissionsData.value?.items ?? [])
const visibleAssignments = computed(() => {
  const all = contextData.value?.assignments ?? []
  if (!filterClassId.value) return all
  return all.filter((item) => item.classId === filterClassId.value)
})
const filteredClassName = computed(() =>
  filterClassId.value ? className(filterClassId.value) : '',
)
const selectedSubmission = computed(
  () => submissions.value.find((item) => item.projectId === selectedProjectId.value) ?? null,
)
const view = computed(() => projectData.value?.view ?? null)
const gradingItems = computed<GradingItem[]>(() => view.value?.grading ?? [])
const totalPoints = computed(() =>
  gradingItems.value.reduce((sum, item) => sum + item.criterion.points, 0),
)
const manualItems = computed(() => gradingItems.value.filter((item) => item.status === 'manual'))
const hasReplay = computed(
  () =>
    view.value?.project.status === 'submitted' &&
    (view.value.assessmentPlan?.length ?? 0) > 0,
)

const reviewState = ref<'idle' | 'running' | 'completed' | 'failed'>('idle')
const reviewDraft = ref<ReviewDraft | null>(null)
const reviewError = ref('')
let reviewToken = 0
let reviewTimer: ReturnType<typeof setTimeout> | undefined

const suggestionMap = computed(
  () => new Map((reviewDraft.value?.items ?? []).map((item) => [item.criterionId, item])),
)

function suggestionFor(criterionId: string): ReviewItem | null {
  return suggestionMap.value.get(criterionId) ?? null
}

const reviewButtonLabel = computed(() => {
  if (reviewState.value === 'running') return '正在生成建议…'
  if (reviewState.value === 'completed') return '重新生成建议'
  if (reviewState.value === 'failed') return '重新尝试生成建议'
  return '生成 AI 建议'
})

function stopReview() {
  reviewToken += 1
  if (reviewTimer !== undefined) {
    clearTimeout(reviewTimer)
    reviewTimer = undefined
  }
}

async function pollReview(projectId: string, jobId: string, token: number) {
  try {
    const status = await request('GET /reviews/:id', undefined, { id: jobId })
    if (token !== reviewToken || selectedProjectId.value !== projectId) return
    if (status.status === 'completed') {
      reviewState.value = 'completed'
      reviewDraft.value = status.draft
      return
    }
    if (status.status === 'failed') {
      reviewState.value = 'failed'
      reviewError.value = status.message
      return
    }
    reviewTimer = setTimeout(() => {
      void pollReview(projectId, jobId, token)
    }, 1500)
  } catch (cause) {
    if (token !== reviewToken || selectedProjectId.value !== projectId) return
    reviewState.value = 'failed'
    reviewError.value = reportApiError(cause)
  }
}

async function requestReview() {
  const id = selectedProjectId.value
  if (!id || reviewState.value === 'running' || manualItems.value.length === 0) return
  stopReview()
  const token = reviewToken
  reviewState.value = 'running'
  reviewDraft.value = null
  reviewError.value = ''
  try {
    const job = await request('POST /projects/:id/review', { requestId: newId('review') }, { id })
    if (token !== reviewToken || selectedProjectId.value !== id) return
    await pollReview(id, job.jobId, token)
  } catch (cause) {
    if (token !== reviewToken || selectedProjectId.value !== id) return
    reviewState.value = 'failed'
    reviewError.value = reportApiError(cause)
  }
}

const gradeScore = ref(0)
const gradeComment = ref('')
const gradeRevision = ref(0)
const gradePublished = ref(false)
const savingGrade = ref(false)
const saveTarget = ref<'draft' | 'publish' | null>(null)
const saveError = ref('')
const saveNotice = ref('')
const actionError = ref('')
const openingReport = ref(false)

async function saveGrade(publish: boolean) {
  const id = selectedProjectId.value
  if (!id || savingGrade.value) return
  savingGrade.value = true
  saveTarget.value = publish ? 'publish' : 'draft'
  saveError.value = ''
  saveNotice.value = ''
  try {
    const result = await request(
      'PUT /projects/:id/grade',
      {
        expectedRevision: gradeRevision.value,
        score: gradeScore.value,
        comment: gradeComment.value,
        publish,
      },
      { id },
    )
    if (selectedProjectId.value !== id) return
    gradeRevision.value = result.revision
    gradePublished.value = result.published
    gradeScore.value = result.score
    gradeComment.value = result.comment
    saveNotice.value = result.published
      ? '成绩已发布，学生可查看正式成绩。'
      : '成绩草稿已保存，尚未发布。'
  } catch (cause) {
    if (selectedProjectId.value !== id) return
    saveError.value = reportApiError(cause)
  } finally {
    savingGrade.value = false
    saveTarget.value = null
  }
}

async function openReport() {
  const id = selectedProjectId.value
  const report = view.value?.project.report
  if (!id || !report) return
  openingReport.value = true
  actionError.value = ''
  try {
    const result = await request('GET /projects/:id/report', report, { id })
    window.open(result.url, '_blank', 'noopener,noreferrer')
  } catch (cause) {
    actionError.value = reportApiError(cause)
  } finally {
    openingReport.value = false
  }
}

watch(
  selectedAssignmentId,
  (id) => {
    stopReview()
    reviewState.value = 'idle'
    reviewDraft.value = null
    reviewError.value = ''
    saveError.value = ''
    saveNotice.value = ''
    actionError.value = ''
    const projectId = id && typeof route.query.project === 'string' ? route.query.project : ''
    selectedProjectId.value = projectId
    if (id) void loadSubmissions()
  },
  { immediate: true },
)

watch(
  selectedProjectId,
  (id) => {
    stopReview()
    reviewState.value = 'idle'
    reviewDraft.value = null
    reviewError.value = ''
    saveError.value = ''
    saveNotice.value = ''
    actionError.value = ''
    if (id) void loadProject()
  },
  { immediate: true },
)

watch(
  () => route.query.project,
  (project) => {
    if (!selectedAssignmentId.value) return
    const next = typeof project === 'string' ? project : ''
    if (next !== selectedProjectId.value) selectedProjectId.value = next
  },
)

watch(projectData, (value) => {
  if (!value) return
  gradeScore.value = value.grade?.score ?? 0
  gradeComment.value = value.grade?.comment ?? ''
  gradeRevision.value = value.grade?.revision ?? 0
  gradePublished.value = value.grade?.published ?? false
  saveError.value = ''
  saveNotice.value = ''
})

onBeforeUnmount(stopReview)

const contextDescription = computed(() =>
  store.schoolAdmin
    ? '选择全校任一班级的已发布作业，查看学生提交并按规则评分、填写评语和发布成绩。'
    : '选择任教班级的已发布作业，查看学生提交并按规则评分、填写评语和发布成绩。',
)

function className(classId: string) {
  return classNames.value.get(classId) ?? '教学班'
}

function selectAssignment(assignmentId: string) {
  void router.push(`/grading/${assignmentId}`)
}

function clearClassFilter() {
  void router.replace('/grading')
}

function backToAssignments() {
  void router.push('/grading')
}

function selectProject(projectId: string) {
  const assignmentId = selectedAssignmentId.value
  if (!assignmentId) return
  void router.replace({
    path: `/grading/${assignmentId}`,
    query: projectId ? { project: projectId } : {},
  })
  selectedProjectId.value = projectId
}

function openWork() {
  if (!selectedProjectId.value) return
  void router.push(`/projects/${selectedProjectId.value}`)
}
</script>

<template>
  <div v-if="!store.teacher" class="p-state">
    <UiEmptyState
      title="教师工作区"
      description="作业提交与成绩批阅向任课教师及院校管理员开放。"
      :icon="Lock"
    >
      <template #actions>
        <UiButton variant="secondary" @click="router.push('/')">返回首页</UiButton>
      </template>
    </UiEmptyState>
  </div>

  <GateStates
    v-else
    :expired="contextExpired"
    :error="contextError"
    :loading="contextLoading"
    label="正在加载作业…"
    @refresh="loadContextData"
  >
    <template v-if="contextData">
      <template v-if="!selectedAssignmentId">
        <div class="p-head">
          <div>
            <h1 class="p-title">批阅</h1>
            <p class="p-sub">{{ contextDescription }}</p>
            <p v-if="filterClassId" class="p-sub">
              当前筛选教学班：{{ filteredClassName }}
            </p>
          </div>
          <div class="p-head-actions">
            <UiButton v-if="filterClassId" variant="secondary" @click="clearClassFilter">
              查看全部作业
            </UiButton>
            <UiButton variant="secondary" @click="router.push('/templates')">前往实验模板</UiButton>
          </div>
        </div>

        <div v-if="visibleAssignments.length === 0" class="panel">
          <UiEmptyState
            title="暂无已发布作业"
            :description="
              filterClassId
                ? '该教学班暂无已发布作业。可在实验模板中选择此教学班发布固定快照。'
                : '在实验模板中选择教学班发布固定快照后，即可在此批阅学生提交。'
            "
          >
            <template #actions>
              <UiButton v-if="filterClassId" variant="secondary" @click="clearClassFilter">
                查看全部作业
              </UiButton>
              <UiButton variant="primary" @click="router.push('/templates')">前往实验模板</UiButton>
            </template>
          </UiEmptyState>
        </div>

        <div v-else class="p-card-grid">
          <article
            v-for="item in visibleAssignments"
            :key="item.assignmentId"
            class="p-card panel"
          >
            <div class="p-card-head">
              <span class="p-icon-box is-accent"><FileText :size="20" /></span>
              <div class="p-card-title">
                <h2>{{ item.title }}</h2>
                <p>{{ className(item.classId) }}</p>
              </div>
              <span class="p-badge is-neutral">已发布</span>
            </div>
            <div class="p-card-actions">
              <UiButton variant="secondary" size="sm" @click="selectAssignment(item.assignmentId)">
                查看提交与批阅<ArrowRight :size="15" />
              </UiButton>
            </div>
          </article>
        </div>
      </template>

      <template v-else>
        <div class="p-head">
          <div class="p-head-left">
            <button type="button" class="p-back" @click="backToAssignments">
              <ArrowLeft :size="16" />返回作业列表
            </button>
            <template v-if="assignment">
              <h1 class="p-title">{{ assignment.title }}</h1>
              <p class="p-sub">{{ className(assignment.classId) }} · 学生提交与成绩批阅</p>
            </template>
            <template v-else>
              <h1 class="p-title">作业批阅</h1>
              <p class="p-sub">查看学生提交并评阅成绩</p>
            </template>
          </div>
        </div>

        <div v-if="!assignment" class="panel">
          <UiEmptyState
            title="未找到该作业"
            description="该作业不在当前账号可管理的作业列表中。"
          >
            <template #actions>
              <UiButton variant="secondary" @click="backToAssignments">返回作业列表</UiButton>
            </template>
          </UiEmptyState>
        </div>

        <div v-else class="p-grading-layout">
          <aside class="panel p-submissions">
            <div class="p-submissions-head">
              <h2>学生提交</h2>
              <span class="p-badge is-neutral">{{ submissions.length }} 份副本</span>
            </div>
            <GateStates
              :expired="submissionsExpired"
              :error="submissionsError"
              :loading="submissionsLoading"
              label="正在加载提交列表…"
              @refresh="loadSubmissions"
            >
              <UiEmptyState
                v-if="submissions.length === 0"
                title="暂无学生副本"
                description="发布固定快照后，系统会为班级学生创建作业副本。"
              />
              <ul v-else class="p-submission-list">
                <li v-for="submission in submissions" :key="submission.projectId">
                  <button
                    type="button"
                    class="p-submission-item"
                    :class="{ 'is-active': submission.projectId === selectedProjectId }"
                    :disabled="submission.status !== 'submitted'"
                    @click="selectProject(submission.projectId)"
                  >
                    <span class="p-submission-avatar"><UserRound :size="17" /></span>
                    <span class="p-submission-text">
                      <strong class="p-mono">{{ submission.loginId }}</strong>
                      <small v-if="submission.submittedAt">
                        提交于 {{ formatDateTime(submission.submittedAt) }}
                      </small>
                    </span>
                    <span
                      class="p-badge"
                      :class="submission.status === 'submitted' ? 'is-success' : 'is-warning'"
                    >
                      {{ submission.status === 'submitted' ? '已提交' : '编辑中' }}
                    </span>
                  </button>
                </li>
              </ul>
            </GateStates>
          </aside>

          <div class="p-grading-main">
            <div v-if="!selectedProjectId" class="panel">
              <UiEmptyState
                title="选择一份已提交作品"
                description="从左侧学生列表选择已提交作品，查看规则得分、AI 建议并填写成绩与评语。"
              />
            </div>

            <GateStates
              v-else
              :expired="projectExpired"
              :error="projectError"
              :loading="projectLoading"
              label="正在加载学生作品…"
              @refresh="loadProject"
            >
              <template v-if="projectData && view">
                <section class="panel p-form-panel">
                  <div class="p-grading-project-head">
                    <div>
                      <h2>学生提交详情</h2>
                      <p class="p-sub">
                        {{ view.project.title }}
                        <template v-if="selectedSubmission">
                          · 学生 {{ selectedSubmission.loginId }}
                        </template>
                      </p>
                    </div>
                    <div class="p-head-actions">
                      <UiButton variant="secondary" size="sm" @click="openWork">
                        打开作品<ArrowRight :size="15" />
                      </UiButton>
                      <UiButton
                        v-if="view.project.report"
                        variant="secondary"
                        size="sm"
                        :loading="openingReport"
                        @click="openReport"
                      >
                        <FileText :size="15" />查看报告
                      </UiButton>
                    </div>
                  </div>
                  <div class="p-card-meta">
                    <span>
                      状态：{{ view.project.status === 'submitted' ? '已提交' : '编辑中' }}
                    </span>
                    <span>修订 {{ view.project.revision }}</span>
                    <span v-if="view.project.status === 'submitted'">
                      提交于 {{ formatDateTime(view.project.submittedAt) }}
                    </span>
                    <span>设计深度：{{ DEPTH_LABELS[view.project.design.depth] }}</span>
                    <span>产品：{{ productNames(view.project.design.products) }}</span>
                    <span>设备 {{ view.project.design.devices.length }} 个</span>
                  </div>
                  <p v-if="actionError" class="p-alert is-danger" role="alert">{{ actionError }}</p>
                </section>

                <div class="p-section-stack p-section-gap">
                  <section class="panel p-form-panel">
                    <div class="p-section-head">
                      <div>
                        <h2>评分项与依据</h2>
                        <p class="p-hint">
                          自动项显示规则得分或待核验原因，人工评价项旁显示 AI 建议（如有）。
                        </p>
                      </div>
                      <span v-if="totalPoints > 0" class="p-badge is-neutral">
                        满分合计 {{ totalPoints }} 分
                      </span>
                    </div>

                    <div v-if="gradingItems.length === 0" class="p-inline-empty">
                      <p>该作品未返回评分项明细，可直接填写总分与评语。</p>
                    </div>
                    <div v-else class="p-grading-items">
                      <GradingItemCard
                        v-for="item in gradingItems"
                        :key="item.criterion.id"
                        :item="item"
                        :suggestion="item.status === 'manual' ? suggestionFor(item.criterion.id) : null"
                      />
                    </div>
                  </section>

                  <GradingReplayPanel
                    v-if="hasReplay"
                    :key="view.project.projectId"
                    :view="view"
                    @access-until="noteAccessUntil"
                  />

                  <div class="p-grading-bottom-grid">
                    <section class="panel p-form-panel">
                      <h2>AI 辅助批阅</h2>
                      <p v-if="!store.aiReviewEnabled" class="p-hint">本校未开通 AI 辅助批阅。可直接按评分项填写成绩和评语。</p>
                      <template v-else-if="view.policy.assignment?.aiReview">
                        <p class="p-hint">
                          AI 会为人工评价项提供建议。生成期间可继续编辑并发布成绩。
                        </p>
                        <div v-if="manualItems.length === 0" class="p-inline-empty">
                          <p>本作业没有人工评价项，无需生成 AI 建议。</p>
                        </div>
                        <template v-else>
                          <UiButton
                            variant="secondary"
                            block
                            :loading="reviewState === 'running'"
                            @click="requestReview"
                          >
                            <Bot v-if="reviewState !== 'completed'" :size="16" />
                            <RefreshCw v-else :size="16" />
                            {{ reviewButtonLabel }}
                          </UiButton>
                          <UiBusyState
                            v-if="reviewState === 'running'"
                            compact
                            label="AI 正在生成建议，可继续编辑并发布成绩"
                          />
                          <p v-if="reviewState === 'failed'" class="p-alert is-danger" role="alert">
                            {{ reviewError }}
                          </p>
                          <p v-if="reviewState === 'completed'" class="p-alert is-success" role="status">
                            已生成建议，按评分项显示在人工评价项旁。
                          </p>
                        </template>
                      </template>
                      <p v-else class="p-hint">
                        本次作业发布时未开启 AI 辅助批阅，仅支持规则评分、人工评分与成绩发布。
                      </p>
                    </section>

                    <section class="panel p-form-panel">
                      <div class="p-section-head">
                        <h2>成绩与评语</h2>
                        <span class="p-badge" :class="gradePublished ? 'is-success' : 'is-warning'">
                          {{ gradePublished ? '已发布' : '草稿' }}
                        </span>
                      </div>
                      <p class="p-hint">
                        成绩修订 {{ gradeRevision }}
                        <template v-if="totalPoints > 0"> · 评分项满分合计 {{ totalPoints }} 分</template>
                      </p>
                      <NumericField
                        v-model="gradeScore"
                        label="总分"
                        :min="0"
                        :step="1"
                      />
                      <UiTextarea
                        v-model="gradeComment"
                        label="评语"
                        placeholder="填写对本次提交的评语与修改建议"
                        :rows="4"
                      />
                      <p v-if="saveError" class="p-alert is-danger" role="alert">{{ saveError }}</p>
                      <p v-if="saveNotice" class="p-alert is-success" role="status">{{ saveNotice }}</p>
                      <div class="p-grade-actions">
                        <UiButton
                          variant="secondary"
                          :loading="savingGrade && saveTarget === 'draft'"
                          :disabled="savingGrade"
                          @click="saveGrade(false)"
                        >
                          保存草稿
                        </UiButton>
                        <UiButton
                          variant="primary"
                          :loading="savingGrade && saveTarget === 'publish'"
                          :disabled="savingGrade"
                          @click="saveGrade(true)"
                        >
                          <Send :size="15" />发布成绩
                        </UiButton>
                      </div>
                    </section>
                  </div>
                </div>
              </template>
            </GateStates>
          </div>
        </div>
      </template>
    </template>
  </GateStates>
</template>
