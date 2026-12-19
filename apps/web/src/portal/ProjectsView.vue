<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowRight, BookOpen, FolderOpen, Plus } from 'lucide-vue-next'
import { UiButton, UiEmptyState, UiTabs } from '@edu/ui'
import type { UiTabItem } from '@edu/ui'
import type { PageQuery, ProjectSummary } from '@edu/contracts'
import { requestWithAccess } from '../api'
import { useSessionStore } from '../stores/session'
import GateStates from './GateStates.vue'
import SceneStarterDialog from './SceneStarterDialog.vue'
import {
  PROJECT_STATUS_LABELS,
  formatDateTime,
  useAccessData,
} from './lib'

interface ProjectsData {
  projects: ProjectSummary[]
  nextCursor: string | null
}

const router = useRouter()
const store = useSessionStore()
const products = computed(() => store.school?.products ?? [])
const statusFilter = ref<'all' | 'editable' | 'submitted'>('all')
const pageLimit = ref(50)
const starterOpen = ref(false)

const tabs: UiTabItem[] = [
  { id: 'all', label: '全部' },
  { id: 'editable', label: '可编辑' },
  { id: 'submitted', label: '已提交' },
]

async function loadProjects() {
  const query: PageQuery & { status?: ProjectSummary['status'] } = { limit: pageLimit.value }
  if (statusFilter.value !== 'all') query.status = statusFilter.value
  const projectsRes = await requestWithAccess('GET /projects', query)
  return {
    data: {
      projects: projectsRes.data.items,
      nextCursor: projectsRes.data.nextCursor ?? null,
    },
    accessUntil: projectsRes.accessUntil,
  }
}

const { data, loading, error, expired, load } = useAccessData<ProjectsData>(loadProjects)
void load()

function changeTab(value: string) {
  if (value === 'editable' || value === 'submitted') statusFilter.value = value
  else statusFilter.value = 'all'
  pageLimit.value = 50
  void load()
}

function loadMore() {
  pageLimit.value += 50
  void load()
}

function openProject(projectId: string) {
  void router.push(`/projects/${projectId}`)
}
</script>

<template>
  <GateStates :expired="expired" :error="error" :loading="loading" label="正在加载项目…" @refresh="load">
    <template v-if="data">
      <div class="p-head">
        <div>
          <h1 class="p-title">个人项目</h1>
          <p class="p-sub">从实验场景或课程创建项目；已提交作品保持只读，可继续查看。</p>
        </div>
        <div class="p-head-actions">
          <UiButton variant="secondary" @click="router.push('/courses')">
            <BookOpen :size="16" />从课程创建
          </UiButton>
          <UiButton variant="primary" @click="starterOpen = true">
            <Plus :size="16" />新建项目
          </UiButton>
        </div>
      </div>

      <div class="p-toolbar">
        <UiTabs :model-value="statusFilter" :tabs="tabs" aria-label="项目状态筛选" @update:model-value="changeTab" />
      </div>

      <div v-if="data.projects.length === 0" class="panel">
        <UiEmptyState
          title="暂无项目"
          description="可以从实验场景新建个人项目，或在课程章节中创建个人项目。"
        >
          <template #actions>
            <UiButton variant="primary" @click="starterOpen = true">新建项目</UiButton>
            <UiButton variant="secondary" @click="router.push('/courses')">浏览课程</UiButton>
          </template>
        </UiEmptyState>
      </div>

      <template v-else>
        <div class="p-card-grid">
          <article v-for="item in data.projects" :key="item.projectId" class="p-card panel">
            <div class="p-card-head">
              <span class="p-icon-box is-accent"><FolderOpen :size="20" /></span>
              <div class="p-card-title">
                <h2>{{ item.title }}</h2>
                <p>{{ item.assignmentId ? '班级作业副本' : '个人项目' }}</p>
              </div>
              <span
                class="p-badge"
                :class="item.status === 'submitted' ? 'is-success' : 'is-accent'"
              >
                {{ PROJECT_STATUS_LABELS[item.status] }}
              </span>
            </div>
            <div class="p-card-meta">
              <span>{{ item.savedAt ? `保存于 ${formatDateTime(item.savedAt)}` : '尚未保存' }}</span>
            </div>
            <div class="p-card-actions">
              <UiButton variant="secondary" size="sm" @click="openProject(item.projectId)">
                {{ item.status === 'submitted' ? '查看作品' : '打开实验' }}<ArrowRight :size="15" />
              </UiButton>
            </div>
          </article>
        </div>
        <div v-if="data.nextCursor" class="p-more">
          <UiButton variant="secondary" @click="loadMore">加载更多项目</UiButton>
        </div>
      </template>

      <SceneStarterDialog v-model="starterOpen" :products="products" @created="openProject" />
    </template>
  </GateStates>
</template>
