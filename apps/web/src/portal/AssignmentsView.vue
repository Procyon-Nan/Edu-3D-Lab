<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, ArrowRight, ClipboardList } from 'lucide-vue-next'
import { UiButton, UiEmptyState } from '@edu/ui'
import type { ProjectSummary, TeachingClass } from '@edu/contracts'
import { requestWithAccess } from '../api'
import { useSessionStore } from '../stores/session'
import GateStates from './GateStates.vue'
import { collectAll, earliestAccess, useAccessData, type AssignmentRow } from './lib'

interface AssignmentsData {
  assignments: AssignmentRow[]
  classes: TeachingClass[]
  projects: ProjectSummary[]
}

const store = useSessionStore()
const route = useRoute()
const router = useRouter()

const selectedId = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''))

async function loadAssignments() {
  const [assignmentsRes, classesRes, projectsRes] = await Promise.all([
    collectAll((query) => requestWithAccess('GET /assignments', query)),
    collectAll((query) => requestWithAccess('GET /classes', query)),
    requestWithAccess('GET /projects', { limit: 100 }),
  ])
  return {
    data: {
      assignments: assignmentsRes.items,
      classes: classesRes.items,
      projects: projectsRes.data.items,
    },
    accessUntil: earliestAccess(
      assignmentsRes.accessUntil,
      classesRes.accessUntil,
      projectsRes.accessUntil,
    ),
  }
}

const { data, loading, error, expired, load } = useAccessData<AssignmentsData>(loadAssignments)
void load()

const classNames = computed(
  () => new Map((data.value?.classes ?? []).map((item) => [item.classId, item.name])),
)
const projectStatuses = computed(
  () => new Map((data.value?.projects ?? []).map((item) => [item.projectId, item.status])),
)
const selected = computed(
  () => data.value?.assignments.find((item) => item.assignmentId === selectedId.value) ?? null,
)

const description = computed(() => {
  if (store.schoolAdmin) return '查看全校各班已发布的作业，进入学生提交与成绩批阅。'
  if (store.teacher) return '查看任教班级已发布的作业，进入学生提交与成绩批阅。'
  return '任课教师发布作业后，可从本人副本直接进入实验。'
})

function className(classId: string) {
  return classNames.value.get(classId) ?? '教学班'
}

function statusLabel(task: AssignmentRow) {
  if (!store.teacher) {
    if (!task.projectId) return '待准备'
    const status = projectStatuses.value.get(task.projectId)
    if (status === 'submitted') return '已提交'
    if (status === 'editable') return '进行中'
    return '可进入'
  }
  return '已发布'
}

function statusTone(task: AssignmentRow) {
  if (!store.teacher) {
    if (!task.projectId) return 'is-warning'
    const status = projectStatuses.value.get(task.projectId)
    if (status === 'submitted') return 'is-success'
    if (status === 'editable') return 'is-accent'
    return 'is-neutral'
  }
  return 'is-accent'
}

function openTask(task: AssignmentRow) {
  if (store.teacher) {
    void router.push(`/grading/${task.assignmentId}`)
    return
  }
  if (task.projectId) {
    void router.push(`/projects/${task.projectId}`)
  }
}

function backToList() {
  void router.push('/assignments')
}
</script>

<template>
  <GateStates :expired="expired" :error="error" :loading="loading" label="正在加载作业…" @refresh="load">
    <template v-if="data">
      <template v-if="selectedId">
        <div class="p-head">
          <button type="button" class="p-back" @click="backToList">
            <ArrowLeft :size="16" />返回作业列表
          </button>
        </div>
        <section v-if="selected" class="panel p-detail-panel">
          <div class="p-detail-head">
            <span class="p-icon-box is-accent"><ClipboardList :size="22" /></span>
            <div>
              <h1 class="p-title">{{ selected.title }}</h1>
              <p class="p-sub">{{ className(selected.classId) }} · {{ statusLabel(selected) }}</p>
            </div>
          </div>
          <dl class="p-kv">
            <div><dt>教学班</dt><dd>{{ className(selected.classId) }}</dd></div>
            <div><dt>状态</dt><dd>{{ statusLabel(selected) }}</dd></div>
            <div v-if="store.teacher"><dt>批阅</dt><dd>查看学生提交并评阅成绩</dd></div>
            <div v-else><dt>提示</dt><dd>进入实验后可以继续上次保存的内容</dd></div>
          </dl>
          <div class="p-actions">
            <UiButton
              v-if="store.teacher"
              variant="primary"
              @click="router.push(`/grading/${selected.assignmentId}`)"
            >
              查看提交与批阅<ArrowRight :size="16" />
            </UiButton>
            <template v-else>
              <UiButton
                v-if="selected.projectId"
                variant="primary"
                @click="router.push(`/projects/${selected.projectId}`)"
              >
                进入实验<ArrowRight :size="16" />
              </UiButton>
              <p v-else class="p-hint">老师还未准备好这份作业的实验副本。</p>
            </template>
          </div>
        </section>
        <div v-else class="panel">
          <UiEmptyState
            title="未找到该作业"
            description="该作业不在当前账号可访问的作业列表中。"
          >
            <template #actions>
              <UiButton variant="secondary" @click="backToList">返回作业列表</UiButton>
            </template>
          </UiEmptyState>
        </div>
      </template>

      <template v-else>
        <div class="p-head">
          <div>
            <h1 class="p-title">{{ store.teacher ? '班级作业' : '我的作业' }}</h1>
            <p class="p-sub">{{ description }}</p>
          </div>
          <UiButton
            v-if="store.teacher"
            variant="secondary"
            @click="router.push('/templates')"
          >
            前往实验模板
          </UiButton>
          <UiButton v-else variant="secondary" @click="router.push('/courses')">
            浏览课程
          </UiButton>
        </div>

        <div v-if="data.assignments.length === 0" class="panel">
          <UiEmptyState
            title="暂无班级作业"
            :description="
              store.teacher
                ? '在实验模板中创建并发布固定快照后，作业会出现在这里。'
                : '任课教师发布到所在教学班后，作业会出现在这里。'
            "
          >
            <template #actions>
              <UiButton
                variant="primary"
                @click="router.push(store.teacher ? '/templates' : '/courses')"
              >
                {{ store.teacher ? '前往实验模板' : '浏览课程' }}
              </UiButton>
            </template>
          </UiEmptyState>
        </div>

        <div v-else class="p-card-grid">
          <article v-for="task in data.assignments" :key="task.assignmentId" class="p-card panel">
            <div class="p-card-head">
              <span class="p-icon-box" :class="store.teacher ? 'is-accent' : 'is-tint'">
                <ClipboardList :size="20" />
              </span>
              <div class="p-card-title">
                <h2>{{ task.title }}</h2>
                <p>{{ className(task.classId) }}</p>
              </div>
              <span class="p-badge" :class="statusTone(task)">{{ statusLabel(task) }}</span>
            </div>
            <div class="p-card-actions">
              <UiButton
                v-if="store.teacher"
                variant="secondary"
                size="sm"
                @click="openTask(task)"
              >
                进入批阅<ArrowRight :size="15" />
              </UiButton>
              <UiButton
                v-else
                variant="primary"
                size="sm"
                :disabled="!task.projectId"
                @click="openTask(task)"
              >
                {{ task.projectId ? '进入实验' : '等待准备' }}<ArrowRight v-if="task.projectId" :size="15" />
              </UiButton>
            </div>
          </article>
        </div>
      </template>
    </template>
  </GateStates>
</template>
