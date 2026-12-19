<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { PageQuery } from '@edu/contracts'
import { Plus, UserCog, UsersRound } from 'lucide-vue-next'
import {
  UiButton,
  UiBusyState,
  UiCheckbox,
  UiDialog,
  UiEmptyState,
  UiErrorState,
  UiInput,
} from '@edu/ui'
import { errorMessage, request, type Output } from '../../api'
import {
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  type PlatformRole,
} from '../shared'

type PlatformAccount = Output<'GET /platform/accounts'>['items'][number]

const rolesOrder: readonly PlatformRole[] = ['operations', 'content-author', 'device-author']

const items = ref<PlatformAccount[]>([])
const nextCursor = ref<string | null>(null)
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')
const notice = ref('')

const createOpen = ref(false)
const createLoginId = ref('')
const createPassword = ref('')
const createRoles = ref<PlatformRole[]>([])
const createError = ref('')
const creating = ref(false)

const editOpen = ref(false)
const editing = ref<PlatformAccount | null>(null)
const editRoles = ref<PlatformRole[]>([])
const editError = ref('')
const savingRoles = ref(false)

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
    const page = await request('GET /platform/accounts', query)
    items.value = reset ? page.items : [...items.value, ...page.items]
    nextCursor.value = page.nextCursor ?? null
  } catch (cause) {
    error.value = errorMessage(cause)
  } finally {
    loading.value = false
    loadingMore.value = false
  }
}

function toggleRole(list: PlatformRole[], role: PlatformRole, checked: boolean): PlatformRole[] {
  if (checked) {
    return rolesOrder.filter((item) => item === role || list.includes(item))
  }
  return list.filter((item) => item !== role)
}

function openCreate() {
  createLoginId.value = ''
  createPassword.value = ''
  createRoles.value = []
  createError.value = ''
  createOpen.value = true
}

async function submitCreate() {
  if (creating.value) return
  const loginId = createLoginId.value.trim()
  if (!loginId || !createPassword.value) {
    createError.value = '请填写平台账号和密码'
    return
  }
  if (createRoles.value.length === 0) {
    createError.value = '请至少为账号选择一个平台角色'
    return
  }
  createError.value = ''
  creating.value = true
  try {
    const created = await request('POST /platform/accounts', {
      loginId,
      password: createPassword.value,
      roles: createRoles.value,
    })
    notice.value = `平台账号 ${loginId} 已创建，角色：${created.roles.map((role) => ROLE_LABELS[role]).join('、')}`
    createOpen.value = false
    await load(true)
  } catch (cause) {
    createError.value = errorMessage(cause)
  } finally {
    creating.value = false
  }
}

function openEdit(account: PlatformAccount) {
  editing.value = account
  editRoles.value = [...account.roles]
  editError.value = ''
  editOpen.value = true
}

async function submitRoles() {
  if (savingRoles.value || !editing.value) return
  if (editRoles.value.length === 0) {
    editError.value = '请至少为账号保留一个平台角色'
    return
  }
  editError.value = ''
  savingRoles.value = true
  try {
    const updated = await request(
      'PUT /platform/accounts/:id/roles',
      { roles: editRoles.value },
      { id: editing.value.platformAccountId },
    )
    items.value = items.value.map((item) =>
      item.platformAccountId === updated.platformAccountId
        ? { ...item, roles: updated.roles }
        : item,
    )
    notice.value = `已更新账号 ${editing.value.loginId} 的角色：${updated.roles.map((role) => ROLE_LABELS[role]).join('、')}`
    editOpen.value = false
    editing.value = null
  } catch (cause) {
    editError.value = errorMessage(cause)
  } finally {
    savingRoles.value = false
  }
}

onMounted(() => void load(true))
</script>

<template>
  <div class="plat-page">
    <header class="plat-page__head">
      <div>
        <h1 class="plat-title">平台账号</h1>
        <p class="plat-subtitle">管理平台账号及其角色。</p>
      </div>
      <div class="plat-actions">
        <UiButton variant="primary" @click="openCreate">
          <Plus :size="15" aria-hidden="true" />
          新建平台账号
        </UiButton>
      </div>
    </header>

    <p v-if="notice" class="plat-alert plat-alert--success" role="status">{{ notice }}</p>

    <UiBusyState v-if="loading" label="加载平台账号…" />
    <UiErrorState v-else-if="error && items.length === 0" :message="error" retry-label="重试" @retry="load(true)" />
    <UiEmptyState
      v-else-if="items.length === 0"
      title="尚未创建平台账号"
      description="创建运营、教研或设备制作账号，并按职责分配角色。"
    >
      <template #icon><UsersRound :size="24" /></template>
      <template #actions>
        <UiButton variant="primary" @click="openCreate">新建平台账号</UiButton>
      </template>
    </UiEmptyState>
    <div v-else class="plat-list">
      <article v-for="account in items" :key="account.platformAccountId" class="plat-list-row">
        <div class="plat-list-row__main">
          <strong class="plat-card__title">{{ account.loginId }}</strong>
          <div class="plat-chips">
            <span
              v-for="role in account.roles"
              :key="role"
              class="plat-chip plat-chip--accent"
            >
              {{ ROLE_LABELS[role] }}
            </span>
          </div>
        </div>
        <UiButton variant="secondary" size="sm" @click="openEdit(account)">
          <UserCog :size="14" aria-hidden="true" />
          设置角色
        </UiButton>
      </article>
      <p v-if="error" class="plat-alert plat-alert--error" role="alert">{{ error }}</p>
      <div v-if="nextCursor" class="plat-load-more">
        <UiButton variant="secondary" :loading="loadingMore" @click="load(false)">加载更多</UiButton>
      </div>
    </div>

    <UiDialog
      v-model="createOpen"
      title="新建平台账号"
      description="设置平台登录账号和初始密码，并分配该账号可使用的后台角色。"
      size="md"
    >
      <form class="plat-dialog-form" @submit.prevent="submitCreate">
        <div class="plat-form-grid">
          <UiInput v-model="createLoginId" label="平台账号" placeholder="登录账号" autocomplete="off" required />
          <UiInput
            v-model="createPassword"
            label="初始密码"
            type="password"
            placeholder="设置登录密码"
            autocomplete="new-password"
            required
          />
        </div>
        <div class="plat-stack plat-stack--sm">
          <span class="plat-label">平台角色</span>
          <div class="plat-role-picker">
            <div v-for="role in rolesOrder" :key="role" class="plat-role-option">
              <UiCheckbox
                :model-value="createRoles.includes(role)"
                :label="ROLE_LABELS[role]"
                @update:model-value="(checked) => (createRoles = toggleRole(createRoles, role, checked))"
              />
              <span class="plat-caption role-hint">{{ ROLE_DESCRIPTIONS[role] }}</span>
            </div>
          </div>
        </div>
        <p v-if="createError" class="plat-alert plat-alert--error" role="alert">{{ createError }}</p>
      </form>
      <template #actions>
        <div class="plat-dialog-actions">
          <UiButton variant="secondary" :disabled="creating" @click="createOpen = false">取消</UiButton>
          <UiButton variant="primary" :loading="creating" @click="submitCreate">创建账号</UiButton>
        </div>
      </template>
    </UiDialog>

    <UiDialog
      v-model="editOpen"
      title="设置账号角色"
      :description="editing ? `调整平台账号「${editing.loginId}」的角色，保存后新请求即按新角色鉴权。` : ''"
      size="md"
    >
      <div class="plat-dialog-form">
        <div class="plat-role-picker">
          <div v-for="role in rolesOrder" :key="role" class="plat-role-option">
            <UiCheckbox
              :model-value="editRoles.includes(role)"
              :label="ROLE_LABELS[role]"
              @update:model-value="(checked) => (editRoles = toggleRole(editRoles, role, checked))"
            />
            <span class="plat-caption role-hint">{{ ROLE_DESCRIPTIONS[role] }}</span>
          </div>
        </div>
        <p v-if="editError" class="plat-alert plat-alert--error" role="alert">{{ editError }}</p>
      </div>
      <template #actions>
        <div class="plat-dialog-actions">
          <UiButton variant="secondary" :disabled="savingRoles" @click="editOpen = false">取消</UiButton>
          <UiButton variant="primary" :loading="savingRoles" @click="submitRoles">保存角色</UiButton>
        </div>
      </template>
    </UiDialog>
  </div>
</template>

<style scoped>
.role-hint {
  padding-top: 2px;
}
</style>
