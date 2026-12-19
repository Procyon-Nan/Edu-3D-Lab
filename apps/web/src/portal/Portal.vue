<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { LogOut } from 'lucide-vue-next'
import { UiButton, UiDialog } from '@edu/ui'
import Brand from '../components/Brand.vue'
import ThemeToggle from '../components/ThemeToggle.vue'
import { useSessionStore } from '../stores/session'
import AccountsView from './AccountsView.vue'
import AssignmentsView from './AssignmentsView.vue'
import ClassesView from './ClassesView.vue'
import CoursesView from './CoursesView.vue'
import EntitlementsView from './EntitlementsView.vue'
import GradingView from './GradingView.vue'
import HomeView from './HomeView.vue'
import ProjectsView from './ProjectsView.vue'
import StatisticsView from './StatisticsView.vue'
import TemplatesView from './TemplatesView.vue'
import {
  avatarChar,
  primaryRoleLabel,
  productLabel,
  reportApiError,
  roleLabel,
} from './lib'
import './portal.css'

interface NavLink {
  section: string
  label: string
  to: string
}

const route = useRoute()
const router = useRouter()
const store = useSessionStore()

const section = computed(() =>
  typeof route.params.section === 'string' ? route.params.section : '',
)

const viewMap: Record<string, Component> = {
  '': HomeView,
  assignments: AssignmentsView,
  courses: CoursesView,
  projects: ProjectsView,
  templates: TemplatesView,
  classes: ClassesView,
  accounts: AccountsView,
  entitlements: EntitlementsView,
  grading: GradingView,
  statistics: StatisticsView,
}

const currentView = computed(() => viewMap[section.value])

const links = computed<NavLink[]>(() => {
  const items: NavLink[] = [
    { section: '', label: '学习首页', to: '/' },
    { section: 'assignments', label: store.teacher ? '班级作业' : '我的作业', to: '/assignments' },
    { section: 'courses', label: '课程中心', to: '/courses' },
    { section: 'projects', label: '个人项目', to: '/projects' },
  ]
  if (store.teacher) {
    items.push(
      { section: 'templates', label: '实验模板', to: '/templates' },
      { section: 'classes', label: '教学班', to: '/classes' },
      { section: 'grading', label: '批阅', to: '/grading' },
    )
  }
  if (store.schoolAdmin) {
    items.push(
      { section: 'accounts', label: '账号', to: '/accounts' },
      { section: 'entitlements', label: '授权', to: '/entitlements' },
      { section: 'statistics', label: '统计', to: '/statistics' },
    )
  }
  return items
})

const roles = computed(() => store.school?.roles ?? [])
const products = computed(() => store.school?.products ?? [])
const roleName = computed(() => primaryRoleLabel(roles.value))
const avatar = computed(() => avatarChar(roles.value))

const sessionOpen = ref(false)
const loggingOut = ref(false)
const sessionError = ref('')

function go(path: string) {
  void router.push(path)
}

function openSession() {
  sessionError.value = ''
  sessionOpen.value = true
}

async function logout() {
  if (loggingOut.value) return
  loggingOut.value = true
  sessionError.value = ''
  try {
    await store.logout(false)
    sessionOpen.value = false
    await router.replace('/login')
  } catch (cause) {
    sessionOpen.value = true
    sessionError.value = reportApiError(cause)
  } finally {
    loggingOut.value = false
  }
}

watch(
  () => route.fullPath,
  () => {
    window.scrollTo({ top: 0 })
  },
)
</script>

<template>
  <main class="portal">
    <header class="mast">
      <div class="wrap mast-row">
        <RouterLink to="/" class="brand-link" aria-label="Edu-3D-Lab 首页">
          <Brand />
        </RouterLink>
        <nav class="portal-links" aria-label="院校门户导航">
          <button
            v-for="link in links"
            :key="link.section"
            type="button"
            :aria-current="section === link.section ? 'page' : undefined"
            @click="go(link.to)"
          >
            {{ link.label }}
          </button>
        </nav>
        <div class="fill" />
        <ThemeToggle />
        <span class="divider" />
        <button
          type="button"
          class="user-chip"
          :title="`${roleName} · 查看当前会话`"
          @click="openSession"
        >
          <span class="avatar">{{ avatar }}</span>
          <span class="student-name">{{ store.school?.loginId }}</span>
        </button>
        <UiButton
          variant="ghost"
          size="sm"
          icon-only
          aria-label="退出登录"
          title="退出登录"
          :loading="loggingOut"
          @click="logout"
        >
          <LogOut :size="16" />
        </UiButton>
      </div>
    </header>

    <div class="wrap portal-body">
      <component :is="currentView" />
    </div>

    <UiDialog
      v-model="sessionOpen"
      title="当前会话"
      :description="`${roleName} · ${store.school?.schoolName ?? ''}`"
      size="sm"
    >
      <div class="p-dialog-form">
        <dl class="p-kv">
          <div><dt>登录账号</dt><dd>{{ store.school?.loginId }}</dd></div>
          <div><dt>所属院校</dt><dd>{{ store.school?.schoolName }}</dd></div>
          <div>
            <dt>角色</dt>
            <dd>{{ roles.length > 0 ? roles.map(roleLabel).join('、') : '暂无角色' }}</dd>
          </div>
          <div>
            <dt>已开通产品</dt>
            <dd>{{ products.length > 0 ? products.map(productLabel).join('、') : '暂无产品授权' }}</dd>
          </div>
        </dl>
        <p v-if="sessionError" class="p-alert is-danger" role="alert">{{ sessionError }}</p>
      </div>
      <template #actions>
        <UiButton variant="secondary" @click="sessionOpen = false">关闭</UiButton>
        <UiButton variant="danger" :loading="loggingOut" @click="logout">
          <LogOut :size="16" />退出登录
        </UiButton>
      </template>
    </UiDialog>
  </main>
</template>
