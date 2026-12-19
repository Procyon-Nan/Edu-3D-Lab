<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { Lock, Pencil, Plus, Power } from 'lucide-vue-next'
import {
  UiButton,
  UiCheckbox,
  UiDialog,
  UiEmptyState,
  UiInput,
  UiSwitch,
} from '@edu/ui'
import type { ApiRoutes, SchoolAccount, SchoolRole } from '@edu/contracts'
import { request, requestWithAccess } from '../api'
import { useSessionStore } from '../stores/session'
import GateStates from './GateStates.vue'
import { ROLE_LABELS, ROLE_ORDER, collectAll, reportApiError, useAccessData } from './lib'

interface AccountsData {
  accounts: SchoolAccount[]
}

const store = useSessionStore()
const router = useRouter()

async function loadAccounts() {
  const result = await collectAll((query) => requestWithAccess('GET /accounts', query))
  return { data: { accounts: result.items }, accessUntil: result.accessUntil }
}

const { data, loading, error, expired, load } = useAccessData<AccountsData>(loadAccounts)
if (store.schoolAdmin) void load()

const roleChoices: { value: SchoolRole; label: string; description: string }[] = [
  { value: 'student', label: ROLE_LABELS.student, description: '使用学号与密码登录，进入班级作业与个人项目。' },
  { value: 'teacher', label: ROLE_LABELS.teacher, description: '使用工号登录，维护模板、发布作业并批阅。' },
  { value: 'school-admin', label: ROLE_LABELS['school-admin'], description: '管理本校账号、教学班、授权与全校统计。' },
]

const notice = ref('')
const rowError = ref('')
const busyAccountId = ref('')

const createOpen = ref(false)
const createBusy = ref(false)
const createError = ref('')
const createLoginId = ref('')
const createPassword = ref('')
const createRoles = ref<SchoolRole[]>(['student'])

const editOpen = ref(false)
const editBusy = ref(false)
const editError = ref('')
const editing = ref<SchoolAccount | null>(null)
const editLoginId = ref('')
const editEnabled = ref(true)
const editRoles = ref<SchoolRole[]>([])
const editPassword = ref('')

function toggleRole(current: SchoolRole[], role: SchoolRole) {
  const next = current.includes(role)
    ? current.filter((item) => item !== role)
    : [...current, role]
  return ROLE_ORDER.filter((item) => next.includes(item))
}

function roleTone(role: SchoolRole) {
  if (role === 'school-admin') return 'is-warning'
  if (role === 'teacher') return 'is-accent'
  return 'is-neutral'
}

function openCreate() {
  createLoginId.value = ''
  createPassword.value = ''
  createRoles.value = ['student']
  createError.value = ''
  createOpen.value = true
}

async function submitCreate() {
  if (createBusy.value) return
  const loginId = createLoginId.value.trim()
  if (!loginId) {
    createError.value = '请输入登录账号'
    return
  }
  if (!createPassword.value) {
    createError.value = '请输入初始密码'
    return
  }
  if (createRoles.value.length === 0) {
    createError.value = '请至少选择一个角色'
    return
  }
  createBusy.value = true
  createError.value = ''
  try {
    const result = await request('POST /accounts/import', {
      accounts: [
        {
          loginId,
          password: createPassword.value,
          roles: createRoles.value.slice(),
        },
      ],
    })
    createOpen.value = false
    notice.value = `已创建账号 ${loginId}：共处理账号 ${result.accountCount} 个。`
    await load()
  } catch (cause) {
    createError.value = reportApiError(cause)
  } finally {
    createBusy.value = false
  }
}

function openEdit(account: SchoolAccount) {
  editing.value = account
  editLoginId.value = account.loginId
  editEnabled.value = account.enabled
  editRoles.value = [...account.roles]
  editPassword.value = ''
  editError.value = ''
  editOpen.value = true
}

async function submitEdit() {
  const account = editing.value
  if (!account || editBusy.value) return
  const loginId = editLoginId.value.trim()
  if (!loginId) {
    editError.value = '请输入登录账号'
    return
  }
  if (editRoles.value.length === 0) {
    editError.value = '请至少选择一个角色'
    return
  }
  const input: ApiRoutes['PUT /accounts/:id']['input'] = {
    loginId,
    enabled: editEnabled.value,
    roles: editRoles.value.slice(),
  }
  if (editPassword.value !== '') input.password = editPassword.value
  editBusy.value = true
  editError.value = ''
  try {
    await request('PUT /accounts/:id', input, { id: account.accountId })
    editOpen.value = false
    notice.value = `已更新账号 ${loginId}。`
    await load()
  } catch (cause) {
    editError.value = reportApiError(cause)
  } finally {
    editBusy.value = false
  }
}

async function toggleEnabled(account: SchoolAccount) {
  if (busyAccountId.value) return
  busyAccountId.value = account.accountId
  rowError.value = ''
  try {
    const input: ApiRoutes['PUT /accounts/:id']['input'] = {
      loginId: account.loginId,
      enabled: !account.enabled,
      roles: account.roles,
    }
    await request('PUT /accounts/:id', input, { id: account.accountId })
    notice.value = `已${account.enabled ? '停用' : '启用'}账号 ${account.loginId}。`
    await load()
  } catch (cause) {
    rowError.value = reportApiError(cause)
  } finally {
    busyAccountId.value = ''
  }
}
</script>

<template>
  <div v-if="!store.schoolAdmin" class="p-state">
    <UiEmptyState
      title="院校管理员专用"
      description="院校账号与角色由本校院校管理员统一维护。"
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
    label="正在加载账号…"
    @refresh="load"
  >
    <template v-if="data">
      <div class="p-head">
        <div>
          <h1 class="p-title">院校账号</h1>
          <p class="p-sub">
            创建本校师生与管理员账号，调整角色与启用状态；停用账号后其现有会话将失效。
          </p>
        </div>
        <div class="p-head-actions">
          <UiButton variant="secondary" @click="router.push('/classes')">教学班</UiButton>
          <UiButton variant="primary" @click="openCreate">
            <Plus :size="16" />新增账号
          </UiButton>
        </div>
      </div>

      <p v-if="notice" class="p-alert is-success" role="status">{{ notice }}</p>
      <p v-if="rowError" class="p-alert is-danger" role="alert">{{ rowError }}</p>

      <div v-if="data.accounts.length === 0" class="panel">
        <UiEmptyState
          title="暂无账号"
          description="创建首个学生、教师或院校管理员账号后，即可分配教学班成员。"
        >
          <template #actions>
            <UiButton variant="primary" @click="openCreate">
              <Plus :size="16" />新增账号
            </UiButton>
          </template>
        </UiEmptyState>
      </div>

      <div v-else class="panel p-table-panel">
        <table class="p-table">
          <thead>
            <tr>
              <th>登录账号</th>
              <th>角色</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="account in data.accounts" :key="account.accountId">
              <td><code class="p-mono">{{ account.loginId }}</code></td>
              <td>
                <div class="p-chip-row">
                  <span
                    v-for="role in account.roles"
                    :key="role"
                    class="p-badge"
                    :class="roleTone(role)"
                  >
                    {{ ROLE_LABELS[role] }}
                  </span>
                </div>
              </td>
              <td>
                <span class="p-badge" :class="account.enabled ? 'is-success' : 'is-warning'">
                  {{ account.enabled ? '启用' : '停用' }}
                </span>
              </td>
              <td>
                <div class="p-row-actions">
                  <UiButton variant="secondary" size="sm" @click="openEdit(account)">
                    <Pencil :size="14" />编辑
                  </UiButton>
                  <UiButton
                    variant="ghost"
                    size="sm"
                    :loading="busyAccountId === account.accountId"
                    @click="toggleEnabled(account)"
                  >
                    <Power :size="14" />{{ account.enabled ? '停用' : '启用' }}
                  </UiButton>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <UiDialog
        v-model="createOpen"
        title="新增账号"
        description="使用本校学号或工号作为登录账号，可同时授予学生、教师或管理员角色。"
        size="md"
        :dismissible="!createBusy"
      >
        <div class="p-dialog-form">
          <UiInput
            v-model="createLoginId"
            label="登录账号"
            placeholder="例如：2026001 或 T0001"
            required
          />
          <UiInput
            v-model="createPassword"
            label="初始密码"
            type="password"
            placeholder="设置登录密码"
            autocomplete="new-password"
            required
          />
          <div class="p-role-options">
            <div v-for="choice in roleChoices" :key="choice.value" class="p-role-option">
              <UiCheckbox
                :model-value="createRoles.includes(choice.value)"
                :label="choice.label"
                @update:model-value="createRoles = toggleRole(createRoles, choice.value)"
              />
              <p>{{ choice.description }}</p>
            </div>
          </div>
          <p v-if="createError" class="p-alert is-danger" role="alert">{{ createError }}</p>
        </div>
        <template #actions>
          <UiButton variant="secondary" :disabled="createBusy" @click="createOpen = false">取消</UiButton>
          <UiButton variant="primary" :loading="createBusy" @click="submitCreate">
            <Plus :size="16" />创建账号
          </UiButton>
        </template>
      </UiDialog>

      <UiDialog
        v-model="editOpen"
        title="编辑账号"
        description="修改登录账号、角色与账号状态；停用后现有会话将失效。"
        size="md"
        :dismissible="!editBusy"
      >
        <div class="p-dialog-form">
          <UiInput v-model="editLoginId" label="登录账号" required />
          <div class="p-switch-list">
            <UiSwitch v-model="editEnabled" label="启用账号（停用后现有会话失效）" />
          </div>
          <div class="p-role-options">
            <div v-for="choice in roleChoices" :key="choice.value" class="p-role-option">
              <UiCheckbox
                :model-value="editRoles.includes(choice.value)"
                :label="choice.label"
                @update:model-value="editRoles = toggleRole(editRoles, choice.value)"
              />
              <p>{{ choice.description }}</p>
            </div>
          </div>
          <UiInput
            v-model="editPassword"
            label="重置密码（可选）"
            type="password"
            placeholder="留空表示保持原密码"
            autocomplete="new-password"
          />
          <p v-if="editError" class="p-alert is-danger" role="alert">{{ editError }}</p>
        </div>
        <template #actions>
          <UiButton variant="secondary" :disabled="editBusy" @click="editOpen = false">取消</UiButton>
          <UiButton variant="primary" :loading="editBusy" @click="submitEdit">保存账号</UiButton>
        </template>
      </UiDialog>
    </template>
  </GateStates>
</template>
