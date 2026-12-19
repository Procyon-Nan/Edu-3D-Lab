<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowRight, BookOpen, Bot, ChevronRight, Cpu, GraduationCap, Microchip } from 'lucide-vue-next'
import { UiEmptyState } from '@edu/ui'
import type {
  ProductId,
  ProjectSummary,
  ResourceSummary,
  SchoolEntitlements,
  TeachingClass,
} from '@edu/contracts'
import { requestWithAccess } from '../api'
import { useSessionStore } from '../stores/session'
import GateStates from './GateStates.vue'
import SceneStarterDialog from './SceneStarterDialog.vue'
import {
  ART,
  PRODUCT_META,
  PRODUCT_ORDER,
  collectAll,
  courseCover,
  earliestAccess,
  formatDateTime,
  useAccessData,
  type AssignmentRow,
  type CourseRow,
  type ProductMeta,
} from './lib'

interface HomeData {
  latestSummary: ProjectSummary | null
  assignments: AssignmentRow[]
  classes: TeachingClass[]
  courses: CourseRow[]
  templates: ResourceSummary[]
  accountsCount: number
  entitlements: SchoolEntitlements | null
}

const store = useSessionStore()
const router = useRouter()
const workspace = computed<'admin' | 'teacher' | 'student'>(() => {
  if (store.schoolAdmin) return 'admin'
  if (store.teacher) return 'teacher'
  return 'student'
})

const taskIcons = [Bot, Microchip, Cpu]
const starterOpen = ref(false)
const starterId = ref('')
const starterProductId = ref('')

async function loadHome() {
  if (workspace.value === 'student') {
    const [projectsRes, assignmentsRes, classesRes, coursesRes] = await Promise.all([
      requestWithAccess('GET /projects', { status: 'editable', limit: 1 }),
      collectAll((query) => requestWithAccess('GET /assignments', query)),
      collectAll((query) => requestWithAccess('GET /classes', query)),
      requestWithAccess('GET /courses', { limit: 50 }),
    ])
    const accessUntil = earliestAccess(
      projectsRes.accessUntil,
      assignmentsRes.accessUntil,
      classesRes.accessUntil,
      coursesRes.accessUntil,
    )
    const latestSummary = projectsRes.data.items[0] ?? null
    const data: HomeData = {
      latestSummary,
      assignments: assignmentsRes.items,
      classes: classesRes.items,
      courses: coursesRes.data.items,
      templates: [],
      accountsCount: 0,
      entitlements: null,
    }
    return { data, accessUntil }
  }

  const [assignmentsRes, classesRes, coursesRes, templatesRes] = await Promise.all([
    collectAll((query) => requestWithAccess('GET /assignments', query)),
    collectAll((query) => requestWithAccess('GET /classes', query)),
    requestWithAccess('GET /courses', { limit: 50 }),
    collectAll((query) => requestWithAccess('GET /templates', query)),
  ])
  let accessUntil = earliestAccess(
    assignmentsRes.accessUntil,
    classesRes.accessUntil,
    coursesRes.accessUntil,
    templatesRes.accessUntil,
  )
  let accountsCount = 0
  let entitlements: SchoolEntitlements | null = null
  if (workspace.value === 'admin') {
    const [accountsRes, entitlementsRes] = await Promise.all([
      collectAll((query) => requestWithAccess('GET /accounts', query)),
      requestWithAccess('GET /entitlements'),
    ])
    accountsCount = accountsRes.items.length
    entitlements = entitlementsRes.data
    accessUntil = earliestAccess(
      accessUntil,
      accountsRes.accessUntil,
      entitlementsRes.accessUntil,
    )
  }
  const data: HomeData = {
    latestSummary: null,
    assignments: assignmentsRes.items,
    classes: classesRes.items,
    courses: coursesRes.data.items,
    templates: templatesRes.items,
    accountsCount,
    entitlements,
  }
  return { data, accessUntil }
}

const { data, loading, error, expired, load } = useAccessData<HomeData>(loadHome)
void load()

const classNames = computed(
  () => new Map((data.value?.classes ?? []).map((item) => [item.classId, item.name])),
)

function className(classId: string) {
  return classNames.value.get(classId) ?? '教学班'
}

const studentTasks = computed(() => (data.value?.assignments ?? []).slice(0, 3))
const teacherTasks = computed(() => (data.value?.assignments ?? []).slice(0, 3))

function studentTaskStatus(task: AssignmentRow) {
  return task.projectId ? '进入实验' : '准备中'
}

function studentTaskTone(task: AssignmentRow) {
  return task.projectId ? 'blue' : 'orange'
}

function teacherTaskTone(index: number) {
  return ['blue', 'orange', 'green'][index % 3]
}

const latestSummary = computed(() => data.value?.latestSummary ?? null)
const continueTitle = computed(() => latestSummary.value?.title ?? '')
const continueProjectId = computed(() => latestSummary.value?.projectId ?? '')
const continueSavedAt = computed(() => latestSummary.value?.savedAt ?? null)
const continueEyebrow = computed(() =>
  latestSummary.value?.assignmentId ? '班级作业' : '我的实验',
)

const effectiveProducts = computed<readonly ProductId[]>(() => {
  if (workspace.value === 'admin' && data.value?.entitlements) {
    return data.value.entitlements.effective.products
  }
  return store.school?.products ?? []
})

const labs = computed(() =>
  PRODUCT_ORDER.filter((id) => effectiveProducts.value.includes(id)).map((id) => PRODUCT_META[id]),
)

const visibleCourses = computed(() => (data.value?.courses ?? []).slice(0, 6))
const coursesTotal = computed(() => data.value?.courses.length ?? 0)

const teacherHero = computed(() => {
  if (workspace.value === 'admin') {
    return {
      eyebrow: '院校管理员',
      title: '院校管理',
      primaryLabel: '查看全校统计',
      primaryPath: '/statistics',
      secondaryLabel: '管理教学班',
      secondaryPath: '/classes',
    }
  }
  return {
    eyebrow: '教师工作台',
    title: '备课与教学',
    primaryLabel: '新建实验模板',
    primaryPath: '/templates',
    secondaryLabel: '查看批阅',
    secondaryPath: '/grading',
  }
})

function go(path: string) {
  void router.push(path)
}

function openProject(projectId: string) {
  void router.push(`/projects/${projectId}`)
}

function openStudentTask(task: AssignmentRow) {
  if (!task.projectId) return
  openProject(task.projectId)
}

function openCourse(course: CourseRow) {
  void router.push({ path: `/courses/${course.courseId}`, query: { version: course.version } })
}

function openLab(lab: ProductMeta) {
  if (!lab.starterId) {
    go('/courses')
    return
  }
  starterId.value = lab.starterId
  starterProductId.value = lab.id
  starterOpen.value = true
}
</script>

<template>
  <GateStates :expired="expired" :error="error" :loading="loading" label="正在加载门户…" @refresh="load">
    <template v-if="data">
      <div class="lead-grid">
        <section v-if="workspace === 'student'" class="hero">
          <div class="model-grid" />
          <div class="model">
            <div class="orbit" />
            <img :src="ART.rover" alt="搭载 ESP32 与双传感器的循迹小车" />
          </div>
          <div class="hero-copy">
            <template v-if="continueSavedAt && continueProjectId">
              <div class="eyebrow">
                <BookOpen :size="17" /> {{ continueEyebrow }}
              </div>
              <h1>{{ continueTitle }}</h1>
              <div class="resume-info">上次保存于 {{ formatDateTime(continueSavedAt) }}</div>
              <button
                type="button"
                class="continue"
                @click="openProject(continueProjectId)"
              >
                继续实验 <ArrowRight :size="18" />
              </button>
            </template>
            <template v-else>
              <div class="eyebrow"><BookOpen :size="17" /> 学习首页 <span> / </span> 个人项目</div>
              <h1>开始一个实验项目</h1>
              <div class="resume-info">可以新建项目，或者进入老师布置的作业和课程学习。</div>
              <button type="button" class="continue" @click="go('/projects')">
                新建项目 <ArrowRight :size="18" />
              </button>
            </template>
          </div>
        </section>

        <section v-else class="hero">
          <div class="model-grid" />
          <div class="model">
            <div class="orbit" />
            <img :src="ART.rover" alt="搭载 ESP32 与双传感器的循迹小车" />
          </div>
          <div class="hero-copy">
            <div class="eyebrow">
              <GraduationCap :size="17" /> {{ teacherHero.eyebrow }} <span> / </span> 教学管理
            </div>
            <h1>{{ teacherHero.title }}</h1>
            <div class="resume-info">
              <span>实验模板 {{ data.templates.length }}</span>
              <span>教学班 {{ data.classes.length }}</span>
              <span>班级作业 {{ data.assignments.length }}</span>
              <span v-if="workspace === 'admin'">账号 {{ data.accountsCount }}</span>
            </div>
            <div class="hero-actions">
              <button type="button" class="continue" @click="go(teacherHero.primaryPath)">
                {{ teacherHero.primaryLabel }} <ArrowRight :size="18" />
              </button>
              <button type="button" class="continue-ghost" @click="go(teacherHero.secondaryPath)">
                {{ teacherHero.secondaryLabel }}
              </button>
            </div>
          </div>
        </section>

        <aside class="task-panel panel">
          <div class="section-title">
            <h2>班级作业</h2>
            <button type="button" class="more" @click="go('/assignments')">
              查看全部<ChevronRight :size="15" />
            </button>
          </div>

          <template v-if="workspace === 'student'">
            <UiEmptyState
              v-if="studentTasks.length === 0"
              title="暂无班级作业"
              description="任课教师发布作业后，会在这里出现。"
            />
            <button
              v-for="(task, index) in studentTasks"
              :key="task.assignmentId"
              type="button"
              class="task-item"
              :class="studentTaskTone(task)"
              :disabled="!task.projectId"
              @click="openStudentTask(task)"
            >
              <span class="task-icon">
                <component :is="taskIcons[index % taskIcons.length]" :size="21" />
              </span>
              <span class="task-name">
                <strong>{{ task.title }}</strong>
                <small>{{ className(task.classId) }}</small>
              </span>
              <span class="task-status">{{ studentTaskStatus(task) }}</span>
            </button>
          </template>

          <template v-else>
            <UiEmptyState
              v-if="teacherTasks.length === 0"
              title="暂无班级作业"
              description="在实验模板中创建并发布固定快照后，作业会出现在这里。"
            />
            <button
              v-for="(task, index) in teacherTasks"
              :key="task.assignmentId"
              type="button"
              class="task-item"
              :class="teacherTaskTone(index)"
              @click="go(`/grading/${task.assignmentId}`)"
            >
              <span class="task-icon">
                <component :is="taskIcons[index % taskIcons.length]" :size="21" />
              </span>
              <span class="task-name">
                <strong>{{ task.title }}</strong>
                <small>{{ className(task.classId) }}</small>
              </span>
              <span class="task-status">进入批阅</span>
            </button>
          </template>
        </aside>
      </div>

      <div class="portal-section">
        <div class="section-title">
          <h2>实验室与教材</h2>
        </div>
        <div v-if="labs.length > 0" class="lab-grid">
          <button
            v-for="lab in labs"
            :key="lab.id"
            type="button"
            class="lab-tile panel"
            :title="lab.description"
            @click="openLab(lab)"
          >
            <img :src="lab.image" alt="" />
            <strong>{{ lab.label }}</strong>
          </button>
        </div>
        <div v-else class="panel">
          <UiEmptyState
            title="暂无可用实验室"
            description="院校开通产品授权后，实验室与教材入口会显示在这里。"
          />
        </div>
      </div>

      <div class="portal-section">
        <div class="section-title">
          <h2>{{ workspace === 'student' ? '我的课程' : '官方课程' }}</h2>
          <button v-if="coursesTotal > 6" type="button" class="more" @click="go('/courses')">
            查看全部<ChevronRight :size="15" />
          </button>
        </div>
        <div v-if="visibleCourses.length > 0" class="course-grid">
          <button
            v-for="(course, index) in visibleCourses"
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
            </span>
          </button>
        </div>
        <div v-else class="panel">
          <UiEmptyState
            title="暂无已授权课程"
            description="院校开通官方课程授权后，课程会显示在这里。"
          />
        </div>
      </div>

      <SceneStarterDialog
        v-model="starterOpen"
        :products="effectiveProducts"
        :initial-starter-id="starterId"
        :initial-product-id="starterProductId"
        @created="openProject"
      />
    </template>
  </GateStates>
</template>
