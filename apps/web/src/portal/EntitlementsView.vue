<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { Clock, Lock } from 'lucide-vue-next'
import { UiButton, UiEmptyState } from '@edu/ui'
import type { GrantView, SchoolEntitlements } from '@edu/contracts'
import { requestWithAccess } from '../api'
import { useSessionStore } from '../stores/session'
import GateStates from './GateStates.vue'
import {
  collectAll,
  earliestAccess,
  formatDateTime,
  formatDuration,
  formatTimeMs,
  grantItemLabel,
  productLabel,
  rightsText,
  serviceLabel,
  useAccessData,
  useClock,
} from './lib'

interface EntitlementsData {
  entitlements: SchoolEntitlements
  courseTitles: Record<string, string>
}

const store = useSessionStore()
const router = useRouter()
const now = useClock(15_000)

async function loadEntitlements() {
  const [entitlementRes, coursesRes] = await Promise.all([
    requestWithAccess('GET /entitlements'),
    collectAll((query) => requestWithAccess('GET /courses', query)),
  ])
  const courseTitles: Record<string, string> = {}
  for (const course of coursesRes.items) {
    courseTitles[course.courseId] = course.title
  }
  return {
    data: { entitlements: entitlementRes.data, courseTitles },
    accessUntil: earliestAccess(entitlementRes.accessUntil, coursesRes.accessUntil),
  }
}

const { data, loading, error, expired, accessUntil, load } =
  useAccessData<EntitlementsData>(loadEntitlements)
if (store.schoolAdmin) void load()

const entitlements = computed(() => data.value?.entitlements ?? null)

function courseName(courseId: string) {
  return data.value?.courseTitles[courseId]
}

const accessDeadlineText = computed(() => {
  if (accessUntil.value === null) return ''
  return `当前访问截止：${formatTimeMs(accessUntil.value)}（${formatDuration(accessUntil.value - now.value)}）`
})

function grantStatus(grant: GrantView): 'pending' | 'active' | 'expired' {
  const current = now.value
  if (current < Date.parse(grant.validFrom)) return 'pending'
  if (current >= Date.parse(grant.validUntil)) return 'expired'
  return 'active'
}

function grantStatusLabel(grant: GrantView) {
  const status = grantStatus(grant)
  if (status === 'active') return '有效'
  if (status === 'pending') return '未生效'
  return '已过期'
}

function grantStatusTone(grant: GrantView) {
  const status = grantStatus(grant)
  if (status === 'active') return 'is-success'
  if (status === 'pending') return 'is-accent'
  return 'is-warning'
}

function grantCountdown(grant: GrantView) {
  const status = grantStatus(grant)
  if (status === 'active') return `剩余 ${formatDuration(Date.parse(grant.validUntil) - now.value)}`
  if (status === 'pending') return `${formatDuration(Date.parse(grant.validFrom) - now.value)}后生效`
  return '已过期'
}
</script>

<template>
  <div v-if="!store.schoolAdmin" class="p-state">
    <UiEmptyState
      title="院校管理员专用"
      description="本校授权信息与有效期向院校管理员开放。"
      :icon="Lock"
    >
      <template #actions>
        <UiButton variant="secondary" @click="router.push('/')">返回首页</UiButton>
      </template>
    </UiEmptyState>
  </div>

  <GateStates
    v-else
    :expired="expired"
    :error="error"
    :loading="loading"
    label="正在加载院校授权…"
    @refresh="load"
  >
    <template v-if="entitlements">
      <div class="p-head">
        <div>
          <h1 class="p-title">院校授权</h1>
          <p class="p-sub">
            {{ store.school?.schoolName }} 的当前有效权益、授权来源与截止时间。
          </p>
        </div>
        <div v-if="accessDeadlineText" class="p-deadline">
          <Clock :size="15" />
          <span>{{ accessDeadlineText }}</span>
        </div>
      </div>

      <section class="panel p-form-panel">
        <h2>当前有效权益</h2>
        <p class="p-hint">
          按服务端当前时间筛选各授权来源并取并集，套餐到期后仍有效的单独授权继续生效。
        </p>
        <div class="p-entitlement-grid">
          <div>
            <h3>产品</h3>
            <div v-if="entitlements.effective.products.length > 0" class="p-chip-row">
              <span
                v-for="productId in entitlements.effective.products"
                :key="productId"
                class="p-badge is-accent"
              >
                {{ productLabel(productId) }}
              </span>
            </div>
            <p v-else class="p-hint">暂无产品授权</p>
          </div>
          <div>
            <h3>官方课程</h3>
            <div v-if="entitlements.effective.courses.length > 0" class="p-chip-row">
              <span
                v-for="courseId in entitlements.effective.courses"
                :key="courseId"
                class="p-badge is-neutral"
              >
                {{ courseName(courseId) ?? '课程资源' }}
              </span>
            </div>
            <p v-else class="p-hint">暂无课程授权</p>
          </div>
          <div>
            <h3>增值服务</h3>
            <div v-if="entitlements.effective.services.length > 0" class="p-chip-row">
              <span
                v-for="serviceId in entitlements.effective.services"
                :key="serviceId"
                class="p-badge is-neutral"
              >
                {{ serviceLabel(serviceId) }}
              </span>
            </div>
            <p v-else class="p-hint">暂无服务授权</p>
          </div>
        </div>
      </section>

      <section class="panel p-form-panel p-section-gap">
        <div class="p-section-head">
          <div>
            <h2>授权来源与有效期</h2>
            <p class="p-hint">按来源列出开通内容、权益范围与起止时间。</p>
          </div>
          <span class="p-badge is-neutral">{{ entitlements.sources.length }} 项来源</span>
        </div>

        <UiEmptyState
          v-if="entitlements.sources.length === 0"
          title="暂无授权来源"
          description="平台运营人员按合同开通后，授权来源会显示在这里。"
        />

        <div v-else class="p-grant-list">
          <article
            v-for="grant in entitlements.sources"
            :key="grant.grantId"
            class="p-grant"
          >
            <div class="p-grant-head">
              <div class="p-grant-title">
                <strong>{{ grantItemLabel(grant.item, courseName) }}</strong>
                <span>合同授权记录 · 修订 {{ grant.revision }}</span>
              </div>
              <div class="p-grant-status">
                <span class="p-badge" :class="grantStatusTone(grant)">
                  {{ grantStatusLabel(grant) }}
                </span>
                <span class="p-grant-countdown">{{ grantCountdown(grant) }}</span>
              </div>
            </div>
            <dl class="p-kv p-kv--compact">
              <div>
                <dt>有效期</dt>
                <dd>
                  {{ formatDateTime(grant.validFrom) }} 至 {{ formatDateTime(grant.validUntil) }}
                </dd>
              </div>
              <div><dt>权益范围</dt><dd>{{ rightsText(grant.rights, courseName) }}</dd></div>
            </dl>
          </article>
        </div>
      </section>
    </template>
  </GateStates>
</template>
