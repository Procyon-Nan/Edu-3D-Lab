<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import type { Component } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  BookOpen,
  Bot,
  Boxes,
  Building2,
  CircleUserRound,
  LayoutDashboard,
  Lock,
  LogOut,
  ShieldCheck,
  UsersRound,
} from 'lucide-vue-next'
import { UiButton, UiEmptyState } from '@edu/ui'
import { errorMessage } from '../api'
import { useSessionStore } from '../stores/session'
import Brand from '../components/Brand.vue'
import ThemeToggle from '../components/ThemeToggle.vue'
import { ROLE_LABELS, type PlatformRole } from './shared'
import PlatformOverview from './views/PlatformOverview.vue'
import PlatformTenants from './views/PlatformTenants.vue'
import PlatformGrants from './views/PlatformGrants.vue'
import PlatformAccounts from './views/PlatformAccounts.vue'
import PlatformAi from './views/PlatformAi.vue'
import PlatformCourses from './views/PlatformCourses.vue'
import PlatformDevices from './views/PlatformDevices.vue'
import './platform.css'

const PlatformCourseEditor = defineAsyncComponent(() => import('./views/PlatformCourseEditor.vue'))
const PlatformDeviceEditor = defineAsyncComponent(() => import('./views/PlatformDeviceEditor.vue'))

type SectionId = 'overview' | 'tenants' | 'grants' | 'accounts' | 'ai' | 'courses' | 'devices'

interface NavItem {
  section: SectionId
  label: string
  icon: Component
  role?: PlatformRole
}

const navCatalog: readonly NavItem[] = [
  { section: 'overview', label: '总览', icon: LayoutDashboard },
  { section: 'tenants', label: '院校开通', icon: Building2, role: 'operations' },
  { section: 'grants', label: '权益与授权', icon: ShieldCheck, role: 'operations' },
  { section: 'accounts', label: '平台账号', icon: UsersRound, role: 'operations' },
  { section: 'ai', label: '模型配置', icon: Bot, role: 'operations' },
  { section: 'courses', label: '课程制作', icon: BookOpen, role: 'content-author' },
  { section: 'devices', label: '设备制作', icon: Boxes, role: 'device-author' },
]

const sectionIds = new Set<string>(navCatalog.map((item) => item.section))
const session = useSessionStore()
const route = useRoute()
const router = useRouter()
const loggingOut = ref(false)
const logoutError = ref('')

const section = computed<string>(() => {
  const value = route.params.section
  return typeof value === 'string' && value ? value : 'overview'
})
const idParam = computed(() => {
  const value = route.params.id
  return typeof value === 'string' ? value : ''
})
const roles = computed<PlatformRole[]>(() => session.platform?.roles ?? [])
const roleText = computed(() => roles.value.map((role) => ROLE_LABELS[role]).join(' · '))
const knownSection = computed(() => sectionIds.has(section.value))
const activeSection = computed<SectionId>(() =>
  knownSection.value ? (section.value as SectionId) : 'overview',
)
const navItems = computed(() =>
  navCatalog.filter((item) => !item.role || roles.value.includes(item.role)),
)
const activeNav = computed(() => navCatalog.find((item) => item.section === activeSection.value))
const allowed = computed(() => {
  if (!knownSection.value) return false
  const item = activeNav.value
  return !item?.role || roles.value.includes(item.role)
})
const isWorkspace = computed(
  () => allowed.value && idParam.value !== '' && (activeSection.value === 'courses' || activeSection.value === 'devices'),
)
const deniedRoleText = computed(() => {
  const item = activeNav.value
  return item?.role ? ROLE_LABELS[item.role] : ''
})

function navPath(item: NavItem): string {
  return item.section === 'overview' ? '/platform' : `/platform/${item.section}`
}

async function logout() {
  if (loggingOut.value) return
  loggingOut.value = true
  logoutError.value = ''
  try {
    await session.logout(true)
    await router.replace('/platform/login')
  } catch (cause) {
    logoutError.value = errorMessage(cause)
  } finally {
    loggingOut.value = false
  }
}
</script>

<template>
  <div class="platform-app">
    <header class="plat-mast">
      <div class="plat-mast__inner" :class="{ 'is-wide': isWorkspace }">
        <RouterLink class="plat-mast__brand" to="/platform" aria-label="返回平台后台总览">
          <Brand />
        </RouterLink>
        <nav class="plat-nav" aria-label="平台后台导航">
          <RouterLink
            v-for="item in navItems"
            :key="item.section"
            :to="navPath(item)"
            class="plat-nav__link"
            :class="{ 'is-active': activeSection === item.section && allowed }"
            :aria-current="activeSection === item.section && allowed ? 'page' : undefined"
          >
            <component :is="item.icon" :size="15" aria-hidden="true" />
            <span>{{ item.label }}</span>
          </RouterLink>
        </nav>
        <div class="plat-mast__actions">
          <span v-if="session.platform" class="plat-account">
            <CircleUserRound :size="16" aria-hidden="true" />
            <span class="plat-account__text">{{ roleText || '平台账号' }}</span>
          </span>
          <ThemeToggle />
          <UiButton variant="ghost" size="sm" :loading="loggingOut" @click="logout">
            <LogOut :size="15" aria-hidden="true" />
            退出
          </UiButton>
        </div>
      </div>
      <p v-if="logoutError" class="plat-mast__error" role="alert">{{ logoutError }}</p>
    </header>

    <main class="plat-main" :class="{ 'is-wide': isWorkspace }">
      <UiEmptyState
        v-if="!knownSection"
        title="未找到该管理页面"
        description="请从顶部导航选择可用的平台管理功能。"
      >
        <template #icon><LayoutDashboard :size="24" /></template>
        <template #actions>
          <UiButton variant="primary" @click="router.push('/platform')">返回总览</UiButton>
        </template>
      </UiEmptyState>

      <UiEmptyState
        v-else-if="!allowed"
        title="当前账号没有访问此功能的权限"
        :description="`该功能需要「${deniedRoleText}」角色。请使用具备相应角色的平台账号登录。`"
      >
        <template #icon><Lock :size="24" /></template>
        <template #actions>
          <UiButton variant="primary" @click="router.push('/platform')">返回总览</UiButton>
        </template>
      </UiEmptyState>

      <PlatformOverview v-else-if="activeSection === 'overview'" />
      <PlatformTenants v-else-if="activeSection === 'tenants'" />
      <PlatformGrants v-else-if="activeSection === 'grants'" :tenant-id="idParam" :key="idParam || 'picker'" />
      <PlatformAccounts v-else-if="activeSection === 'accounts'" />
      <PlatformAi v-else-if="activeSection === 'ai'" />
      <template v-else-if="activeSection === 'courses'">
        <PlatformCourseEditor v-if="idParam" :id="idParam" :key="idParam" />
        <PlatformCourses v-else />
      </template>
      <template v-else-if="activeSection === 'devices'">
        <PlatformDeviceEditor v-if="idParam" :id="idParam" :key="idParam" />
        <PlatformDevices v-else />
      </template>
    </main>
  </div>
</template>

<style scoped>
.plat-mast {
  position: sticky;
  top: 0;
  z-index: 20;
  background: var(--ui-color-surface);
  border-bottom: 1px solid var(--ui-color-border);
}

.plat-mast__inner {
  display: flex;
  align-items: center;
  gap: 16px;
  width: min(94%, 1360px);
  height: 64px;
  margin: 0 auto;
}

.plat-mast__inner.is-wide {
  width: min(97%, 1560px);
}

.plat-mast__brand {
  flex: none;
  color: inherit;
  text-decoration: none;
}

.plat-nav {
  display: flex;
  align-items: center;
  align-self: stretch;
  gap: 4px;
  min-width: 0;
  margin-left: 12px;
  overflow-x: auto;
}

.plat-nav__link {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 100%;
  padding: 0 10px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-base);
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  transition: color var(--ui-duration-fast) var(--ui-ease-standard);
}

.plat-nav__link:hover {
  color: var(--ui-color-accent);
}

.plat-nav__link.is-active {
  color: var(--ui-color-accent);
  font-weight: 650;
}

.plat-nav__link.is-active::after {
  content: '';
  position: absolute;
  right: 8px;
  bottom: 0;
  left: 8px;
  height: 3px;
  border-radius: 2px;
  background: var(--ui-color-accent);
}

.plat-mast__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  margin-left: auto;
}

.plat-account {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  font-weight: 550;
  white-space: nowrap;
}

.plat-account__text {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.plat-mast__error {
  width: min(94%, 1360px);
  margin: 0 auto 8px;
  padding: 8px 12px;
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-sm);
}

.plat-main {
  width: min(94%, 1360px);
  margin: 0 auto;
  padding: 22px 0 40px;
}

.plat-main.is-wide {
  width: min(97%, 1560px);
  padding: 14px 0 16px;
}
</style>
