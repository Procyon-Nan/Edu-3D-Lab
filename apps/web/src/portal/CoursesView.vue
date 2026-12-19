<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, ArrowRight, BookOpen } from 'lucide-vue-next'
import { UiButton, UiEmptyState } from '@edu/ui'
import type { CourseEdition } from '@edu/contracts'
import { request, requestWithAccess } from '../api'
import GateStates from './GateStates.vue'
import {
  DEPTH_LABELS,
  collectAll,
  courseCover,
  earliestAccess,
  reportApiError,
  useAccessData,
  type CourseRow,
} from './lib'

interface CoursesData {
  mode: 'list' | 'detail'
  courses: CourseRow[]
  edition: CourseEdition | null
}

const route = useRoute()
const router = useRouter()

const selectedId = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''))
const actionError = ref('')
const creatingChapterId = ref('')

async function loadCourses() {
  if (!selectedId.value) {
    const result = await collectAll((query) => requestWithAccess('GET /courses', query))
    const data: CoursesData = { mode: 'list', courses: result.items, edition: null }
    return { data, accessUntil: result.accessUntil }
  }
  const id = selectedId.value
  let version = typeof route.query.version === 'string' ? route.query.version : ''
  let accessUntil: number | null = null
  if (!version) {
    const listRes = await requestWithAccess('GET /courses', { limit: 100 })
    accessUntil = earliestAccess(accessUntil, listRes.accessUntil)
    const found = listRes.data.items.find((item) => item.courseId === id)
    if (!found) throw new Error('未找到该课程，或当前账号没有课程访问授权。')
    version = found.version
  }
  const editionRes = await requestWithAccess('GET /courses/:id', { version }, { id })
  accessUntil = earliestAccess(accessUntil, editionRes.accessUntil)
  const data: CoursesData = { mode: 'detail', courses: [], edition: editionRes.data }
  return { data, accessUntil }
}

const courseKey = computed(
  () =>
    `${selectedId.value}::${typeof route.query.version === 'string' ? route.query.version : ''}`,
)

const { data, loading, error, expired, load } = useAccessData<CoursesData>(loadCourses)

watch(
  courseKey,
  () => {
    actionError.value = ''
    creatingChapterId.value = ''
    void load()
  },
  { immediate: true },
)

const edition = computed(() => data.value?.edition ?? null)

function openCourse(course: CourseRow) {
  void router.push({ path: `/courses/${course.courseId}`, query: { version: course.version } })
}

function backToList() {
  void router.push('/courses')
}

async function openChapter(chapter: CourseEdition['chapters'][number]) {
  if (creatingChapterId.value) return
  const current = edition.value
  if (!current) return
  creatingChapterId.value = chapter.id
  actionError.value = ''
  try {
    const view = await request(
      'POST /courses/:id/chapters/:chapterId/open',
      { version: current.version },
      { id: current.courseId, chapterId: chapter.id },
    )
    await router.push(`/projects/${view.project.projectId}`)
  } catch (cause) {
    actionError.value = reportApiError(cause)
  } finally {
    creatingChapterId.value = ''
  }
}
</script>

<template>
  <GateStates :expired="expired" :error="error" :loading="loading" label="正在加载课程…" @refresh="load">
    <template v-if="data">
      <template v-if="data.mode === 'list'">
        <div class="p-head">
          <div>
            <h1 class="p-title">课程中心</h1>
            <p class="p-sub">选择章节开始学习，再次进入时会继续上次保存的实验。</p>
          </div>
          <UiButton variant="secondary" @click="router.push('/projects')">个人项目</UiButton>
        </div>

        <div v-if="data.courses.length === 0" class="panel">
          <UiEmptyState
            title="暂无已授权课程"
            description="院校开通官方课程授权后，课程会显示在这里。"
          >
            <template #actions>
              <UiButton variant="secondary" @click="load">重新加载</UiButton>
            </template>
          </UiEmptyState>
        </div>

        <div v-else class="course-grid">
          <button
            v-for="(course, index) in data.courses"
            :key="`${course.courseId}-${course.version}`"
            type="button"
            class="course-card panel"
            @click="openCourse(course)"
          >
            <span class="cover" :class="`tint-${index % 6}`">
              <img :src="courseCover(course)" alt="" />
            </span>
            <span class="course-body">
              <strong>{{ course.title }}</strong>
              <small>版本 {{ course.version }}</small>
              <span class="p-inline-link">打开课程 <ArrowRight :size="14" /></span>
            </span>
          </button>
        </div>
      </template>

      <template v-else-if="edition">
        <div class="p-head">
          <button type="button" class="p-back" @click="backToList">
            <ArrowLeft :size="16" />返回课程中心
          </button>
        </div>

        <section class="panel p-detail-panel">
          <div class="p-course-hero">
            <span class="p-course-cover"><img :src="courseCover(edition)" alt="" /></span>
            <div>
              <div class="p-badge-row">
                <span class="p-badge is-accent">版本 {{ edition.version }}</span>
                <span class="p-badge is-neutral">{{ edition.chapters.length }} 个章节</span>
              </div>
              <h1 class="p-title">{{ edition.title }}</h1>
              <p class="p-sub">选择章节开始学习，再次进入时会继续上次保存的实验。</p>
            </div>
          </div>
          <p v-if="actionError" class="p-alert is-danger" role="alert">{{ actionError }}</p>
        </section>

        <div v-if="edition.chapters.length === 0" class="panel p-section-gap">
          <UiEmptyState title="课程暂无章节" description="该课程版本尚未包含可学习的章节。" />
        </div>

        <div v-else class="p-section-stack">
          <article
            v-for="(chapter, chapterIndex) in edition.chapters"
            :key="chapter.id"
            class="panel p-chapter"
          >
            <div class="p-chapter-head">
              <div>
                <span class="p-eyebrow">第 {{ chapterIndex + 1 }} 章</span>
                <h2>{{ chapter.title }}</h2>
              </div>
              <span class="p-badge is-neutral">{{ DEPTH_LABELS[chapter.design.depth] }}</span>
            </div>

            <p v-if="chapter.steps.length > 0" class="p-chapter-lead">
              <BookOpen :size="16" />包含 {{ chapter.steps.length }} 个学习步骤
            </p>
            <ol v-if="chapter.steps.length > 0" class="p-step-list">
              <li v-for="step in chapter.steps" :key="step.id">{{ step.text }}</li>
            </ol>
            <p v-else class="p-hint">本章节暂无步骤说明。</p>

            <div class="p-chapter-design">
              <span>实验器材 {{ chapter.design.devices.length }} 个</span>
              <span>连接 {{ chapter.design.connections.length }} 条</span>
            </div>

            <div class="p-actions">
              <UiButton
                variant="primary"
                :loading="creatingChapterId === chapter.id"
                :disabled="creatingChapterId !== ''"
                @click="openChapter(chapter)"
              >
                进入实验 <ArrowRight :size="16" />
              </UiButton>
            </div>
          </article>
        </div>
      </template>
    </template>
  </GateStates>
</template>
