<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { CourseDraft, PageQuery, ResourceSummary } from '@edu/contracts'
import { courseEditions } from '@edu/assets'
import { BookOpen, ChevronRight, Plus } from 'lucide-vue-next'
import {
  UiButton,
  UiBusyState,
  UiDialog,
  UiEmptyState,
  UiErrorState,
  UiInput,
  UiSelect,
} from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import { errorMessage, request } from '../../api'
import { cloneValue } from '../shared'

const router = useRouter()
const items = ref<ResourceSummary[]>([])
const nextCursor = ref<string | null>(null)
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')

const dialogOpen = ref(false)
const title = ref('')
const templateId = ref(courseEditions[0]?.courseId ?? '')
const formError = ref('')
const creating = ref(false)

const templateOptions = computed<UiSelectOption<string>[]>(() =>
  courseEditions.map((edition) => ({
    value: edition.courseId,
    label: edition.title,
  })),
)

async function load(reset = true) {
  if (reset) {
    loading.value = true
    error.value = ''
  } else {
    loadingMore.value = true
    error.value = ''
  }
  try {
    const query: PageQuery = { limit: 50 }
    if (!reset && nextCursor.value) query.cursor = nextCursor.value
    const page = await request('GET /platform/courses', query)
    items.value = reset ? page.items : [...items.value, ...page.items]
    nextCursor.value = page.nextCursor ?? null
  } catch (cause) {
    error.value = errorMessage(cause)
  } finally {
    loading.value = false
    loadingMore.value = false
  }
}

function openDialog() {
  const initial = courseEditions[0]
  templateId.value = initial?.courseId ?? ''
  title.value = initial?.title ?? ''
  formError.value = ''
  dialogOpen.value = true
}

function changeTemplate(value: string) {
  templateId.value = value
  const edition = courseEditions.find((item) => item.courseId === value)
  if (edition) {
    title.value = edition.title
  }
}

async function createCourse() {
  if (creating.value) return
  const courseTitle = title.value.trim()
  if (!courseTitle) {
    formError.value = '请输入课程标题'
    return
  }
  const edition = courseEditions.find((item) => item.courseId === templateId.value)
  if (!edition) {
    formError.value = '请选择起始课程模板'
    return
  }
  formError.value = ''
  creating.value = true
  try {
    const content: CourseDraft = {
      title: courseTitle,
      chapters: cloneValue(edition.chapters),
    }
    const ack = await request('POST /platform/courses', content)
    dialogOpen.value = false
    await router.push(`/platform/courses/${ack.id}`)
  } catch (cause) {
    formError.value = errorMessage(cause)
  } finally {
    creating.value = false
  }
}

onMounted(() => void load(true))
</script>

<template>
  <div class="plat-page">
    <header class="plat-page__head">
      <div>
        <h1 class="plat-title">课程制作</h1>
        <p class="plat-subtitle">编辑官方课程草稿并发布版本。</p>
      </div>
      <div class="plat-actions">
        <UiButton variant="primary" @click="openDialog">
          <Plus :size="15" aria-hidden="true" />
          新建课程
        </UiButton>
      </div>
    </header>

    <UiBusyState v-if="loading" label="加载课程草稿…" />
    <UiErrorState v-else-if="error && items.length === 0" :message="error" retry-label="重试" @retry="load(true)" />
    <UiEmptyState
      v-else-if="items.length === 0"
      title="尚未创建课程草稿"
      description="选择官方课程模板并命名，即可进入课程编辑器修改章节设计与教学步骤。"
    >
      <template #icon><BookOpen :size="24" /></template>
      <template #actions>
        <UiButton variant="primary" @click="openDialog">新建课程</UiButton>
      </template>
    </UiEmptyState>
    <div v-else class="plat-list">
      <article v-for="course in items" :key="course.id" class="plat-list-row">
        <div class="plat-list-row__main">
          <strong class="plat-card__title">{{ course.title }}</strong>
          <div class="plat-chips">
            <span class="plat-chip">草稿修订 {{ course.revision }}</span>
          </div>
        </div>
        <UiButton variant="secondary" size="sm" @click="router.push(`/platform/courses/${course.id}`)">
          继续编辑
          <ChevronRight :size="14" aria-hidden="true" />
        </UiButton>
      </article>
      <p v-if="error" class="plat-alert plat-alert--error" role="alert">{{ error }}</p>
      <div v-if="nextCursor" class="plat-load-more">
        <UiButton variant="secondary" :loading="loadingMore" @click="load(false)">加载更多</UiButton>
      </div>
    </div>

    <UiDialog
      v-model="dialogOpen"
      title="新建课程"
      description="选择一份官方课程作为起始模板，创建后可在编辑器中继续改编章节、实验设计与教学步骤。"
      size="md"
    >
      <form class="plat-dialog-form" @submit.prevent="createCourse">
        <UiSelect
          :model-value="templateId"
          label="起始课程模板"
          :options="templateOptions"
          @update:model-value="changeTemplate"
        />
        <UiInput v-model="title" label="课程标题" placeholder="输入课程名称" required @update:model-value="formError = ''" />
        <p v-if="formError" class="plat-alert plat-alert--error" role="alert">{{ formError }}</p>
      </form>
      <template #actions>
        <div class="plat-dialog-actions">
          <UiButton variant="secondary" :disabled="creating" @click="dialogOpen = false">取消</UiButton>
          <UiButton variant="primary" :loading="creating" @click="createCourse">创建并进入编辑</UiButton>
        </div>
      </template>
    </UiDialog>
  </div>
</template>
