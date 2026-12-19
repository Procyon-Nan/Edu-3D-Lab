<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { PageQuery } from '@edu/contracts'
import { Building2, ChevronRight, Plus } from 'lucide-vue-next'
import { UiButton, UiBusyState, UiDialog, UiEmptyState, UiErrorState, UiInput } from '@edu/ui'
import { errorMessage, request, type Output } from '../../api'

type Tenant = Output<'GET /platform/tenants'>['items'][number]

const router = useRouter()
const items = ref<Tenant[]>([])
const nextCursor = ref<string | null>(null)
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')

const dialogOpen = ref(false)
const schoolCode = ref('')
const schoolName = ref('')
const adminLoginId = ref('')
const adminPassword = ref('')
const formError = ref('')
const submitting = ref(false)
const created = ref<(Tenant & { adminLoginId: string }) | null>(null)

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
    if (!reset && nextCursor.value) {
      query.cursor = nextCursor.value
    }
    const page = await request('GET /platform/tenants', query)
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
  schoolCode.value = ''
  schoolName.value = ''
  adminLoginId.value = ''
  adminPassword.value = ''
  formError.value = ''
  dialogOpen.value = true
}

async function submit() {
  const code = schoolCode.value.trim()
  const name = schoolName.value.trim()
  const loginId = adminLoginId.value.trim()
  if (!code || !name || !loginId || !adminPassword.value) {
    formError.value = '请完整填写学校标识、学校名称和首任管理员登录账号及密码'
    return
  }
  formError.value = ''
  submitting.value = true
  try {
    const ack = await request('POST /platform/tenants', {
      schoolCode: code,
      name,
      admin: { loginId, password: adminPassword.value },
    })
    created.value = {
      tenantId: ack.tenantId,
      schoolCode: code,
      name,
      adminLoginId: loginId,
    }
    dialogOpen.value = false
    await load(true)
  } catch (cause) {
    formError.value = errorMessage(cause)
  } finally {
    submitting.value = false
  }
}

onMounted(() => void load(true))
</script>

<template>
  <div class="plat-page">
    <header class="plat-page__head">
      <div>
        <h1 class="plat-title">院校开通</h1>
        <p class="plat-subtitle">开通院校并设置首任院校管理员账号。</p>
      </div>
      <div class="plat-actions">
        <UiButton variant="primary" @click="openDialog">
          <Plus :size="15" aria-hidden="true" />
          开通院校
        </UiButton>
      </div>
    </header>

    <div v-if="created" class="plat-alert plat-alert--success created-banner" role="status">
      <div class="plat-stack plat-stack--sm">
        <strong>院校「{{ created.name }}」已开通</strong>
        <span>
          学校标识 <code class="plat-code">{{ created.schoolCode }}</code>，首任管理员账号
          <code class="plat-code">{{ created.adminLoginId }}</code>。请将学校标识和登录账号告知院校管理员。
        </span>
        <div class="plat-row created-banner__actions">
          <UiButton variant="primary" size="sm" @click="router.push(`/platform/grants/${created.tenantId}`)">
            为该院校开通权益
          </UiButton>
          <UiButton variant="ghost" size="sm" @click="created = null">知道了</UiButton>
        </div>
      </div>
    </div>

    <UiBusyState v-if="loading" label="加载院校列表…" />
    <UiErrorState v-else-if="error && items.length === 0" :message="error" retry-label="重试" @retry="load(true)" />
    <UiEmptyState
      v-else-if="items.length === 0"
      title="尚未开通院校"
      description="填写学校标识、学校名称和首任管理员账号密码，即可开通第一所院校。"
    >
      <template #icon><Building2 :size="24" /></template>
      <template #actions>
        <UiButton variant="primary" @click="openDialog">开通院校</UiButton>
      </template>
    </UiEmptyState>
    <div v-else class="plat-list">
      <article v-for="tenant in items" :key="tenant.tenantId" class="plat-list-row">
        <div class="plat-list-row__main">
          <strong class="plat-card__title">{{ tenant.name }}</strong>
          <div class="plat-chips">
            <span class="plat-chip">学校标识 <code class="plat-code">{{ tenant.schoolCode }}</code></span>
          </div>
        </div>
        <div class="plat-actions">
          <UiButton variant="secondary" size="sm" @click="router.push(`/platform/grants/${tenant.tenantId}`)">
            权益与授权
            <ChevronRight :size="14" aria-hidden="true" />
          </UiButton>
        </div>
      </article>

      <p v-if="error" class="plat-alert plat-alert--error" role="alert">{{ error }}</p>
      <div v-if="nextCursor" class="plat-load-more">
        <UiButton variant="secondary" :loading="loadingMore" @click="load(false)">加载更多</UiButton>
      </div>
    </div>

    <UiDialog
      v-model="dialogOpen"
      title="开通院校"
      description="创建院校租户，并同时设置首任院校管理员的登录账号与密码。"
      size="md"
    >
      <form class="plat-dialog-form" @submit.prevent="submit">
        <div class="plat-form-grid">
          <UiInput v-model="schoolCode" label="学校标识" placeholder="例如 gpnu" required />
          <UiInput v-model="schoolName" label="学校名称" placeholder="例如 广东技术师范大学" required />
        </div>
        <hr class="plat-divider" />
        <h3 class="plat-section-title">首任院校管理员</h3>
        <div class="plat-form-grid">
          <UiInput v-model="adminLoginId" label="管理员登录账号" placeholder="工号或管理账号" autocomplete="off" required />
          <UiInput
            v-model="adminPassword"
            label="初始密码"
            type="password"
            placeholder="设置登录密码"
            autocomplete="new-password"
            required
          />
        </div>
        <p v-if="formError" class="plat-alert plat-alert--error" role="alert">{{ formError }}</p>
      </form>
      <template #actions>
        <div class="plat-dialog-actions">
          <UiButton variant="secondary" :disabled="submitting" @click="dialogOpen = false">取消</UiButton>
          <UiButton variant="primary" :loading="submitting" @click="submit">提交开通</UiButton>
        </div>
      </template>
    </UiDialog>
  </div>
</template>

<style scoped>
.created-banner__actions {
  margin-top: 4px;
}
</style>
