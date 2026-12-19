<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { Clock, Lock } from 'lucide-vue-next'
import { UiButton, UiEmptyState } from '@edu/ui'
import type {
  SchoolAccount,
  SchoolEntitlements,
  SchoolRole,
  TeachingClass,
} from '@edu/contracts'
import { requestWithAccess } from '../api'
import { useSessionStore } from '../stores/session'
import GateStates from './GateStates.vue'
import {
  ROLE_LABELS,
  ROLE_ORDER,
  collectAll,
  earliestAccess,
  formatDuration,
  formatTimeMs,
  productLabel,
  serviceLabel,
  useAccessData,
  useClock,
  type AssignmentProjectRow,
  type AssignmentRow,
} from './lib'

interface StatsData {
  accounts: SchoolAccount[]
  classes: TeachingClass[]
  assignments: AssignmentRow[]
  submissions: Record<string, AssignmentProjectRow[]>
  entitlements: SchoolEntitlements
}

const store = useSessionStore()
const router = useRouter()
const now = useClock(15_000)

async function loadStats() {
  const [accountsRes, classesRes, assignmentsRes, entitlementsRes] = await Promise.all([
    collectAll((query) => requestWithAccess('GET /accounts', query)),
    collectAll((query) => requestWithAccess('GET /classes', query)),
    collectAll((query) => requestWithAccess('GET /assignments', query)),
    requestWithAccess('GET /entitlements'),
  ])
  let accessUntil = earliestAccess(
    accountsRes.accessUntil,
    classesRes.accessUntil,
    assignmentsRes.accessUntil,
    entitlementsRes.accessUntil,
  )
  const submissionResults = await Promise.all(
    assignmentsRes.items.map(async (assignment) => {
      const result = await collectAll((query) =>
        requestWithAccess('GET /assignments/:id/projects', query, {
          id: assignment.assignmentId,
        }),
      )
      return {
        assignmentId: assignment.assignmentId,
        items: result.items,
        accessUntil: result.accessUntil,
      }
    }),
  )
  const submissions: Record<string, AssignmentProjectRow[]> = {}
  for (const result of submissionResults) {
    submissions[result.assignmentId] = result.items
    accessUntil = earliestAccess(accessUntil, result.accessUntil)
  }
  return {
    data: {
      accounts: accountsRes.items,
      classes: classesRes.items,
      assignments: assignmentsRes.items,
      submissions,
      entitlements: entitlementsRes.data,
    },
    accessUntil,
  }
}

const { data, loading, error, expired, accessUntil, load } = useAccessData<StatsData>(loadStats)
if (store.schoolAdmin) void load()

const classNames = computed(
  () => new Map((data.value?.classes ?? []).map((item) => [item.classId, item.name])),
)

const accessDeadlineText = computed(() => {
  if (accessUntil.value === null) return ''
  return `访问截止 ${formatTimeMs(accessUntil.value)}（${formatDuration(accessUntil.value - now.value)}）`
})

const summary = computed(() => {
  const d = data.value
  if (!d) return null
  const enabled = d.accounts.filter((item) => item.enabled).length
  const roleCounts: Record<SchoolRole, number> = {
    student: 0,
    teacher: 0,
    'school-admin': 0,
  }
  for (const account of d.accounts) {
    for (const role of account.roles) roleCounts[role] += 1
  }
  const allCopies = Object.values(d.submissions).flat()
  const submittedCount = allCopies.filter((item) => item.status === 'submitted').length
  const editableCount = allCopies.filter((item) => item.status === 'editable').length
  const classRows = d.classes.map((cls) => {
    const classAssignments = d.assignments.filter((item) => item.classId === cls.classId)
    const copies = classAssignments.flatMap((item) => d.submissions[item.assignmentId] ?? [])
    return {
      classId: cls.classId,
      name: cls.name,
      assignmentCount: classAssignments.length,
      copyCount: copies.length,
      submittedCount: copies.filter((item) => item.status === 'submitted').length,
    }
  })
  const assignmentRows = d.assignments.map((assignment) => {
    const copies = d.submissions[assignment.assignmentId] ?? []
    return {
      assignmentId: assignment.assignmentId,
      title: assignment.title,
      className: classNames.value.get(assignment.classId) ?? '教学班',
      copyCount: copies.length,
      submittedCount: copies.filter((item) => item.status === 'submitted').length,
    }
  })
  return {
    accountsTotal: d.accounts.length,
    accountsEnabled: enabled,
    accountsDisabled: d.accounts.length - enabled,
    roleCounts,
    classCount: d.classes.length,
    assignmentCount: d.assignments.length,
    copyCount: allCopies.length,
    submittedCount,
    editableCount,
    classRows,
    assignmentRows,
  }
})

function percent(part: number, total: number) {
  if (total <= 0) return 0
  return Math.round((part / total) * 100)
}
</script>

<template>
  <div v-if="!store.schoolAdmin" class="p-state">
    <UiEmptyState
      title="院校管理员专用"
      description="全校教学统计向院校管理员开放。"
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
    label="正在汇总全校教学统计…"
    @refresh="load"
  >
    <template v-if="data && summary">
      <div class="p-head">
        <div>
          <h1 class="p-title">全校教学统计</h1>
          <p class="p-sub">按当前院校有效权益与教学关系实时汇总账号、教学班、作业与提交情况。</p>
        </div>
        <div v-if="accessDeadlineText" class="p-deadline">
          <Clock :size="15" />
          <span>{{ accessDeadlineText }}</span>
        </div>
      </div>

      <div class="p-stat-grid">
        <article class="panel p-stat-card">
          <span class="p-stat-label">教学班</span>
          <strong>{{ summary.classCount }}</strong>
          <small>院校当前可见的教学班</small>
        </article>
        <article class="panel p-stat-card">
          <span class="p-stat-label">账号</span>
          <strong>{{ summary.accountsTotal }}</strong>
          <small>启用 {{ summary.accountsEnabled }} · 停用 {{ summary.accountsDisabled }}</small>
        </article>
        <article class="panel p-stat-card">
          <span class="p-stat-label">已发布作业</span>
          <strong>{{ summary.assignmentCount }}</strong>
          <small>按发布记录统计</small>
        </article>
        <article class="panel p-stat-card">
          <span class="p-stat-label">已提交作品</span>
          <strong>{{ summary.submittedCount }}</strong>
          <small>共 {{ summary.copyCount }} 份学生副本 · 可编辑 {{ summary.editableCount }}</small>
        </article>
      </div>

      <div class="p-detail-grid">
        <div class="p-section-stack">
          <section class="panel p-form-panel">
            <h2>教学班作业与提交</h2>
            <div v-if="summary.classRows.length === 0" class="p-inline-empty">
              <p>暂无教学班数据。</p>
            </div>
            <div v-else class="p-table-wrap">
              <table class="p-table">
                <thead>
                  <tr>
                    <th>教学班</th>
                    <th>已发布作业</th>
                    <th>学生副本</th>
                    <th>已提交</th>
                    <th>提交进度</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in summary.classRows" :key="row.classId">
                    <td>
                      <strong>{{ row.name }}</strong>
                    </td>
                    <td>{{ row.assignmentCount }}</td>
                    <td>{{ row.copyCount }}</td>
                    <td>{{ row.submittedCount }}</td>
                    <td>
                      <div v-if="row.copyCount > 0" class="p-progress-cell">
                        <span
                          class="meter"
                          :aria-label="`提交比例 ${percent(row.submittedCount, row.copyCount)}%`"
                        >
                          <span :style="{ width: `${percent(row.submittedCount, row.copyCount)}%` }" />
                        </span>
                        <small>{{ percent(row.submittedCount, row.copyCount) }}%</small>
                      </div>
                      <span v-else class="p-hint">尚无副本</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="panel p-form-panel">
            <h2>作业提交明细</h2>
            <div v-if="summary.assignmentRows.length === 0" class="p-inline-empty">
              <p>暂无已发布作业。</p>
            </div>
            <div v-else class="p-table-wrap">
              <table class="p-table">
                <thead>
                  <tr>
                    <th>作业</th>
                    <th>教学班</th>
                    <th>已提交 / 学生副本</th>
                    <th>提交进度</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in summary.assignmentRows" :key="row.assignmentId">
                    <td>
                      <strong>{{ row.title }}</strong>
                    </td>
                    <td>{{ row.className }}</td>
                    <td>{{ row.submittedCount }} / {{ row.copyCount }}</td>
                    <td>
                      <div v-if="row.copyCount > 0" class="p-progress-cell">
                        <span
                          class="meter"
                          :aria-label="`提交比例 ${percent(row.submittedCount, row.copyCount)}%`"
                        >
                          <span :style="{ width: `${percent(row.submittedCount, row.copyCount)}%` }" />
                        </span>
                        <small>{{ percent(row.submittedCount, row.copyCount) }}%</small>
                      </div>
                      <span v-else class="p-hint">尚无副本</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <div class="p-section-stack">
          <section class="panel p-form-panel">
            <h2>账号角色分布</h2>
            <div class="p-role-bars">
              <div v-for="role in ROLE_ORDER" :key="role" class="p-role-bar">
                <div class="p-role-bar-head">
                  <span>{{ ROLE_LABELS[role] }}</span>
                  <strong>{{ summary.roleCounts[role] }}</strong>
                </div>
                <span
                  class="meter"
                  :aria-label="`${ROLE_LABELS[role]}占比 ${percent(summary.roleCounts[role], summary.accountsTotal)}%`"
                >
                  <span
                    :style="{ width: `${percent(summary.roleCounts[role], summary.accountsTotal)}%` }"
                  />
                </span>
              </div>
            </div>
          </section>

          <section class="panel p-form-panel">
            <h2>当前有效权益</h2>
            <h3>产品</h3>
            <div v-if="data.entitlements.effective.products.length > 0" class="p-chip-row">
              <span
                v-for="productId in data.entitlements.effective.products"
                :key="productId"
                class="p-badge is-accent"
              >
                {{ productLabel(productId) }}
              </span>
            </div>
            <p v-else class="p-hint">暂无产品授权</p>
            <h3>服务</h3>
            <div v-if="data.entitlements.effective.services.length > 0" class="p-chip-row">
              <span
                v-for="serviceId in data.entitlements.effective.services"
                :key="serviceId"
                class="p-badge is-neutral"
              >
                {{ serviceLabel(serviceId) }}
              </span>
            </div>
            <p v-else class="p-hint">暂无服务授权</p>
            <UiButton variant="secondary" block @click="router.push('/entitlements')">
              查看授权明细
            </UiButton>
          </section>
        </div>
      </div>
    </template>
  </GateStates>
</template>
