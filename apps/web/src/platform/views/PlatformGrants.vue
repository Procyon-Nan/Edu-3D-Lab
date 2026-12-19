<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type {
  EntitlementSet,
  GrantItem,
  GrantLine,
  GrantRequest,
  PageQuery,
  PlatformGrantView,
  ProductId,
} from '@edu/contracts'
import {
  ArrowLeft,
  Building2,
  CalendarClock,
  ChevronRight,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-vue-next'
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
import { errorMessage, request, type Output } from '../../api'
import { useSessionStore } from '../../stores/session'
import NativeDateTimeField from '../components/NativeDateTimeField.vue'
import {
  BASE_COURSE_LABELS,
  BUNDLE_LABELS,
  GRANT_KIND_LABELS,
  GRANT_KIND_OPTIONS,
  PRODUCT_LABELS,
  SERVICE_LABELS,
  defaultGrantPeriod,
  formatDateTime,
  fromLocalDateTimeInput,
  grantItemLabel,
  grantItemSummary,
  makeRequestId,
  toLocalDateTimeInput,
  type GrantKind,
} from '../shared'

type Tenant = Output<'GET /platform/tenants'>['items'][number]

interface LineDraft {
  key: number
  kind: GrantKind
  id: string
  customId: string
  validFrom: string
  validUntil: string
}

const CUSTOM_ID = '__custom__'

const props = defineProps<{
  tenantId: string
}>()

const router = useRouter()
const session = useSessionStore()

const tenants = ref<Tenant[]>([])
const tenantsCursor = ref<string | null>(null)
const tenantsLoading = ref(false)
const tenantsMoreLoading = ref(false)
const tenantsError = ref('')

const tenant = ref<Tenant | null>(null)
const tenantLookupError = ref('')

const grants = ref<PlatformGrantView[]>([])
const grantsCursor = ref<string | null>(null)
const grantsLoading = ref(false)
const grantsMoreLoading = ref(false)
const grantsError = ref('')
const pageNotice = ref('')

const catalogError = ref('')
const platformCourses = ref<{ id: string; title: string }[]>([])

const grantDialogOpen = ref(false)
const contractRef = ref('')
const lines = ref<LineDraft[]>([])
const requestId = ref('')
const formError = ref('')
const submitting = ref(false)
const createdGrants = ref<PlatformGrantView[]>([])
let lineKeySeed = 0

const periodDialogOpen = ref(false)
const editingGrant = ref<PlatformGrantView | null>(null)
const periodFrom = ref('')
const periodUntil = ref('')
const periodError = ref('')
const periodSubmitting = ref(false)

function looksLikeUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

function courseLabel(id: string): string {
  const found = platformCourses.value.find((course) => course.id === id)
  if (found) return found.title
  if (BASE_COURSE_LABELS[id]) return BASE_COURSE_LABELS[id]
  return looksLikeUuid(id) ? `平台课程 ${id.slice(0, 8)}` : id
}

function grantLabel(item: GrantItem): string {
  return item.kind === 'course' ? courseLabel(item.id) : grantItemLabel(item)
}

function grantSummary(item: GrantItem): string {
  if (item.kind === 'course') {
    return `${GRANT_KIND_LABELS.course} · ${courseLabel(item.id)}`
  }
  return grantItemSummary(item)
}

function showGrantId(item: GrantItem): boolean {
  return !(item.kind === 'course' && looksLikeUuid(item.id))
}

function resolvedEntitlementLabels(rights: EntitlementSet): string[] {
  const labels: string[] = []
  for (const product of rights.products) {
    labels.push(PRODUCT_LABELS[product])
  }
  for (const course of rights.courses) {
    labels.push(`课程：${courseLabel(course)}`)
  }
  for (const service of rights.services) {
    labels.push(`服务：${SERVICE_LABELS[service] ?? service}`)
  }
  return labels
}

const courseOptions = computed<UiSelectOption<string>[]>(() => {
  const map = new Map<string, string>(Object.entries(BASE_COURSE_LABELS))
  for (const course of platformCourses.value) {
    map.set(course.id, course.title)
  }
  return [...map.entries()].map(([id, title]) => ({ value: id, label: title }))
})

function idOptions(kind: GrantKind): UiSelectOption<string>[] {
  if (kind === 'product') {
    return Object.entries(PRODUCT_LABELS).map(([id, label]) => ({ value: id, label: `${label}（${id}）` }))
  }
  if (kind === 'course') {
    return [...courseOptions.value, { value: CUSTOM_ID, label: '其他课程 ID…' }]
  }
  if (kind === 'service') {
    const options = Object.entries(SERVICE_LABELS).map(([id, label]) => ({
      value: id,
      label: `${label}（${id}）`,
    }))
    return [...options, { value: CUSTOM_ID, label: '其他服务 ID…' }]
  }
  const options = Object.entries(BUNDLE_LABELS).map(([id, label]) => ({
    value: id,
    label: `${label}（${id}）`,
  }))
  return [...options, { value: CUSTOM_ID, label: '其他套餐 ID…' }]
}

function defaultIdForKind(kind: GrantKind): string {
  if (kind === 'product') return 'circuit-lab'
  if (kind === 'course') return courseOptions.value[0]?.value ?? CUSTOM_ID
  if (kind === 'service') return 'ai-review'
  return 'robot-training'
}

function makeLine(kind: GrantKind): LineDraft {
  lineKeySeed += 1
  const period = defaultGrantPeriod()
  return {
    key: lineKeySeed,
    kind,
    id: defaultIdForKind(kind),
    customId: '',
    validFrom: toLocalDateTimeInput(period.validFrom),
    validUntil: toLocalDateTimeInput(period.validUntil),
  }
}

function grantTone(grant: PlatformGrantView): { label: string; tone: string } {
  const now = Date.now()
  const from = Date.parse(grant.validFrom)
  const until = Date.parse(grant.validUntil)
  if (now < from) return { label: '未生效', tone: 'plat-chip--warning' }
  if (now >= until) return { label: '已到期', tone: 'plat-chip--danger' }
  return { label: '生效中', tone: 'plat-chip--success' }
}

async function loadTenants(reset = true) {
  if (reset) {
    tenantsLoading.value = true
    tenantsError.value = ''
  } else {
    tenantsMoreLoading.value = true
    tenantsError.value = ''
  }
  try {
    const query: PageQuery = { limit: 50 }
    if (!reset && tenantsCursor.value) query.cursor = tenantsCursor.value
    const page = await request('GET /platform/tenants', query)
    tenants.value = reset ? page.items : [...tenants.value, ...page.items]
    tenantsCursor.value = page.nextCursor ?? null
  } catch (cause) {
    tenantsError.value = errorMessage(cause)
  } finally {
    tenantsLoading.value = false
    tenantsMoreLoading.value = false
  }
}

async function resolveTenant() {
  if (!props.tenantId) return
  tenantLookupError.value = ''
  try {
    let cursor: string | undefined
    for (;;) {
      const query: PageQuery = { limit: 100 }
      if (cursor) query.cursor = cursor
      const page = await request('GET /platform/tenants', query)
      const found = page.items.find((item) => item.tenantId === props.tenantId)
      if (found) {
        tenant.value = found
        return
      }
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
  } catch (cause) {
    tenantLookupError.value = errorMessage(cause)
  }
}

async function loadGrants(reset = true) {
  if (!props.tenantId) return
  if (reset) {
    grantsLoading.value = true
    grantsError.value = ''
  } else {
    grantsMoreLoading.value = true
    grantsError.value = ''
  }
  try {
    const query: PageQuery = { limit: 50 }
    if (!reset && grantsCursor.value) query.cursor = grantsCursor.value
    const page = await request('GET /platform/tenants/:tenantId/grants', query, {
      tenantId: props.tenantId,
    })
    grants.value = reset ? page.items : [...grants.value, ...page.items]
    grantsCursor.value = page.nextCursor ?? null
  } catch (cause) {
    grantsError.value = errorMessage(cause)
  } finally {
    grantsLoading.value = false
    grantsMoreLoading.value = false
  }
}

async function loadPlatformCourses() {
  if (!session.platform?.roles.includes('content-author')) return
  catalogError.value = ''
  try {
    const collected: { id: string; title: string }[] = []
    let cursor: string | undefined
    for (;;) {
      const query: PageQuery = { limit: 100 }
      if (cursor) query.cursor = cursor
      const page = await request('GET /platform/courses', query)
      for (const item of page.items) {
        collected.push({ id: item.id, title: item.title })
      }
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
    platformCourses.value = collected
  } catch (cause) {
    catalogError.value = errorMessage(cause)
  }
}

function openGrantDialog() {
  contractRef.value = ''
  lines.value = [makeLine('bundle')]
  requestId.value = makeRequestId('grant')
  formError.value = ''
  createdGrants.value = []
  grantDialogOpen.value = true
}

function resetGrantForm() {
  contractRef.value = ''
  lines.value = [makeLine('bundle')]
  requestId.value = makeRequestId('grant')
  formError.value = ''
  createdGrants.value = []
}

function addLine() {
  lines.value.push(makeLine('product'))
}

function removeLine(index: number) {
  if (lines.value.length <= 1) return
  lines.value.splice(index, 1)
}

function changeLineKind(line: LineDraft, kind: GrantKind) {
  line.kind = kind
  line.id = defaultIdForKind(kind)
  line.customId = ''
}

function resolvedItem(line: LineDraft): GrantItem | null {
  const rawId = line.id === CUSTOM_ID ? line.customId.trim() : line.id
  if (!rawId) return null
  if (line.kind === 'product') {
    return { kind: 'product', id: rawId as ProductId }
  }
  return { kind: line.kind, id: rawId }
}

watch(
  () => [contractRef.value, JSON.stringify(lines.value)],
  () => {
    if (grantDialogOpen.value && !submitting.value) {
      requestId.value = makeRequestId('grant')
    }
  },
)

async function submitGrant() {
  if (submitting.value) return
  if (!props.tenantId) return
  const reference = contractRef.value.trim()
  if (!reference) {
    formError.value = '请填写合同编号'
    return
  }
  const built: GrantLine[] = []
  for (let index = 0; index < lines.value.length; index += 1) {
    const line = lines.value[index]
    const item = resolvedItem(line)
    const from = fromLocalDateTimeInput(line.validFrom)
    const until = fromLocalDateTimeInput(line.validUntil)
    if (!item) {
      formError.value = `第 ${index + 1} 条采购项缺少有效的权益标识`
      return
    }
    if (!from || !until) {
      formError.value = `第 ${index + 1} 条采购项缺少完整的生效或到期时间`
      return
    }
    if (Date.parse(until) <= Date.parse(from)) {
      formError.value = `第 ${index + 1} 条采购项的到期时间必须晚于生效时间`
      return
    }
    built.push({ item, validFrom: from, validUntil: until })
  }
  formError.value = ''
  submitting.value = true
  try {
    const payload: GrantRequest = {
      requestId: requestId.value,
      contractRef: reference,
      lines: built,
    }
    const result = await request('POST /platform/tenants/:tenantId/grants', payload, {
      tenantId: props.tenantId,
    })
    createdGrants.value = result
    await loadGrants(true)
    pageNotice.value = `已按合同 ${reference} 开通 ${result.length} 条授权来源`
  } catch (cause) {
    formError.value = errorMessage(cause)
  } finally {
    submitting.value = false
  }
}

function openPeriodDialog(grant: PlatformGrantView) {
  editingGrant.value = grant
  periodFrom.value = toLocalDateTimeInput(grant.validFrom)
  periodUntil.value = toLocalDateTimeInput(grant.validUntil)
  periodError.value = ''
  periodDialogOpen.value = true
}

async function submitPeriod() {
  if (periodSubmitting.value || !editingGrant.value) return
  const from = fromLocalDateTimeInput(periodFrom.value)
  const until = fromLocalDateTimeInput(periodUntil.value)
  if (!from || !until) {
    periodError.value = '请填写完整的生效时间和到期时间'
    return
  }
  if (Date.parse(until) <= Date.parse(from)) {
    periodError.value = '到期时间必须晚于生效时间'
    return
  }
  periodError.value = ''
  periodSubmitting.value = true
  try {
    const updated = await request(
      'PUT /platform/tenants/:tenantId/grants/:grantId/period',
      {
        expectedRevision: editingGrant.value.revision,
        validFrom: from,
        validUntil: until,
      },
      { tenantId: props.tenantId, grantId: editingGrant.value.grantId },
    )
    grants.value = grants.value.map((item) =>
      item.grantId === updated.grantId ? updated : item,
    )
    pageNotice.value = `已更新「${grantLabel(updated.item)}」的有效期（修订 ${updated.revision}）`
    periodDialogOpen.value = false
    editingGrant.value = null
  } catch (cause) {
    periodError.value = errorMessage(cause)
  } finally {
    periodSubmitting.value = false
  }
}

onMounted(() => {
  if (props.tenantId) {
    void resolveTenant()
    void loadGrants(true)
    void loadPlatformCourses()
  } else {
    void loadTenants(true)
  }
})
</script>

<template>
  <div v-if="!props.tenantId" class="plat-page">
    <header class="plat-page__head">
      <div>
        <h1 class="plat-title">权益与授权</h1>
        <p class="plat-subtitle">选择院校后按合同开通权益并维护有效期。</p>
      </div>
    </header>

    <UiBusyState v-if="tenantsLoading" label="加载院校列表…" />
    <UiErrorState
      v-else-if="tenantsError && tenants.length === 0"
      :message="tenantsError"
      retry-label="重试"
      @retry="loadTenants(true)"
    />
    <UiEmptyState
      v-else-if="tenants.length === 0"
      title="尚未开通院校"
      description="请先开通院校及首任院校管理员，再为该院校录入合同授权。"
    >
      <template #icon><Building2 :size="24" /></template>
      <template #actions>
        <UiButton variant="primary" @click="router.push('/platform/tenants')">开通院校</UiButton>
      </template>
    </UiEmptyState>
    <div v-else class="plat-list">
      <article v-for="item in tenants" :key="item.tenantId" class="plat-list-row">
        <div class="plat-list-row__main">
          <strong class="plat-card__title">{{ item.name }}</strong>
          <div class="plat-chips">
            <span class="plat-chip">学校标识 <code class="plat-code">{{ item.schoolCode }}</code></span>
          </div>
        </div>
        <UiButton variant="secondary" size="sm" @click="router.push(`/platform/grants/${item.tenantId}`)">
          管理权益与授权
          <ChevronRight :size="14" aria-hidden="true" />
        </UiButton>
      </article>
      <p v-if="tenantsError" class="plat-alert plat-alert--error" role="alert">{{ tenantsError }}</p>
      <div v-if="tenantsCursor" class="plat-load-more">
        <UiButton variant="secondary" :loading="tenantsMoreLoading" @click="loadTenants(false)">加载更多</UiButton>
      </div>
    </div>
  </div>

  <div v-else class="plat-page">
    <header class="plat-page__head">
      <div class="plat-stack plat-stack--sm">
        <UiButton variant="ghost" size="sm" class="back-button" @click="router.push('/platform/grants')">
          <ArrowLeft :size="14" aria-hidden="true" />
          更换院校
        </UiButton>
        <h1 class="plat-title">{{ tenant?.name ?? '院校权益与授权' }}</h1>
        <p class="plat-subtitle">
          <template v-if="tenant">
            学校标识 <code class="plat-code">{{ tenant.schoolCode }}</code>。
          </template>
          按合同开通采购项并维护每个来源的有效期。
        </p>
        <p v-if="tenantLookupError" class="plat-caption">未能读取院校名称：{{ tenantLookupError }}</p>
      </div>
      <div class="plat-actions">
        <UiButton variant="secondary" :loading="grantsLoading" @click="loadGrants(true)">
          <RefreshCw :size="14" aria-hidden="true" />
          刷新
        </UiButton>
        <UiButton variant="primary" @click="openGrantDialog">
          <Plus :size="15" aria-hidden="true" />
          开通采购项
        </UiButton>
      </div>
    </header>

    <p v-if="pageNotice" class="plat-alert plat-alert--success" role="status">{{ pageNotice }}</p>

    <UiBusyState v-if="grantsLoading && grants.length === 0" label="加载授权来源…" />
    <UiErrorState
      v-else-if="grantsError && grants.length === 0"
      :message="grantsError"
      retry-label="重试"
      @retry="loadGrants(true)"
    />
    <UiEmptyState
      v-else-if="grants.length === 0"
      title="尚未开通任何授权来源"
      description="按线下合同录入产品、课程、套餐或服务，提交后显示服务端实际开通的权益清单。"
    >
      <template #icon><CalendarClock :size="24" /></template>
      <template #actions>
        <UiButton variant="primary" @click="openGrantDialog">开通采购项</UiButton>
      </template>
    </UiEmptyState>
    <div v-else class="grants-grid">
      <article v-for="grant in grants" :key="grant.grantId" class="plat-panel grant-card">
        <div class="plat-row plat-row--between plat-row--top">
          <div class="plat-stack plat-stack--sm">
            <div class="plat-row plat-row--wrap">
              <span class="plat-chip plat-chip--accent">{{ GRANT_KIND_LABELS[grant.item.kind] }}</span>
              <span class="plat-chip" :class="grantTone(grant).tone">{{ grantTone(grant).label }}</span>
              <span class="plat-chip">修订 {{ grant.revision }}</span>
            </div>
            <h2 class="plat-panel__title">{{ grantLabel(grant.item) }}</h2>
            <code v-if="showGrantId(grant.item)" class="plat-code">{{ grant.item.id }}</code>
          </div>
          <UiButton variant="secondary" size="sm" @click="openPeriodDialog(grant)">
            <Pencil :size="13" aria-hidden="true" />
            调整有效期
          </UiButton>
        </div>

        <dl class="grant-meta">
          <div>
            <dt>合同编号</dt>
            <dd><code class="plat-code">{{ grant.contractRef }}</code></dd>
          </div>
          <div>
            <dt>生效时间</dt>
            <dd>{{ formatDateTime(grant.validFrom) }}</dd>
          </div>
          <div>
            <dt>到期时间</dt>
            <dd>{{ formatDateTime(grant.validUntil) }}</dd>
          </div>
        </dl>

        <div class="plat-stack plat-stack--sm">
          <span class="plat-label">实际权益</span>
          <div v-if="resolvedEntitlementLabels(grant.rights).length > 0" class="plat-chips">
            <span v-for="label in resolvedEntitlementLabels(grant.rights)" :key="label" class="plat-chip">
              {{ label }}
            </span>
          </div>
          <span v-else class="plat-muted">该来源未展开额外权益</span>
        </div>
      </article>

      <p v-if="grantsError" class="plat-alert plat-alert--error" role="alert">{{ grantsError }}</p>
      <div v-if="grantsCursor" class="plat-load-more grants-load-more">
        <UiButton variant="secondary" :loading="grantsMoreLoading" @click="loadGrants(false)">加载更多</UiButton>
      </div>
    </div>

    <UiDialog
      v-model="grantDialogOpen"
      title="按合同开通授权"
      description="每条明细生成独立授权来源，可分别设置生效与到期时间。"
      size="lg"
    >
      <div v-if="createdGrants.length > 0" class="plat-dialog-form">
        <p class="plat-alert plat-alert--success" role="status">
          已成功开通 {{ createdGrants.length }} 条授权来源，以下为服务端返回的实际权益明细。
        </p>
        <div class="plat-list">
          <article v-for="grant in createdGrants" :key="grant.grantId" class="plat-card plat-card--subtle">
            <div class="plat-row plat-row--between plat-row--wrap">
              <div class="plat-stack plat-stack--sm">
                <strong class="plat-card__title">{{ grantSummary(grant.item) }}</strong>
                <span class="plat-caption">
                  合同 {{ grant.contractRef }} · {{ formatDateTime(grant.validFrom) }} 至
                  {{ formatDateTime(grant.validUntil) }}
                </span>
              </div>
              <span class="plat-chip">修订 {{ grant.revision }}</span>
            </div>
            <div class="plat-chips">
              <span v-for="label in resolvedEntitlementLabels(grant.rights)" :key="label" class="plat-chip plat-chip--success">
                {{ label }}
              </span>
            </div>
          </article>
        </div>
      </div>

      <div v-else class="plat-dialog-form">
        <UiInput
          v-model="contractRef"
          label="合同编号"
          placeholder="例如 HT-2026-001"
          required
          @update:model-value="formError = ''"
        />
        <div class="plat-row plat-row--between">
          <h3 class="plat-section-title">采购项明细</h3>
          <UiButton variant="secondary" size="sm" @click="addLine">
            <Plus :size="14" aria-hidden="true" />
            添加采购项
          </UiButton>
        </div>
        <p v-if="catalogError" class="plat-caption">
          未读取到平台课程列表，可选择内置课程或填写自定义课程 ID：{{ catalogError }}
        </p>
        <div v-for="(line, index) in lines" :key="line.key" class="line-card">
          <div class="plat-row plat-row--between">
            <strong class="plat-section-title">采购项 {{ index + 1 }}</strong>
            <UiButton
              variant="ghost"
              size="sm"
              icon-only
              :disabled="lines.length <= 1"
              aria-label="移除采购项"
              title="移除采购项"
              @click="removeLine(index)"
            >
              <Trash2 :size="14" aria-hidden="true" />
            </UiButton>
          </div>
          <div class="line-card__grid">
            <UiSelect
              :model-value="line.kind"
              label="权益类型"
              :options="GRANT_KIND_OPTIONS"
              @update:model-value="(kind) => changeLineKind(line, kind)"
            />
            <UiSelect
              v-model="line.id"
              label="采购项"
              :options="idOptions(line.kind)"
              @update:model-value="formError = ''"
            />
          </div>
          <UiInput
            v-if="line.id === CUSTOM_ID"
            v-model="line.customId"
            label="自定义权益标识"
            placeholder="输入已登记的课程、服务或套餐 ID"
            required
            @update:model-value="formError = ''"
          />
          <div class="plat-form-grid">
            <NativeDateTimeField v-model="line.validFrom" label="生效时间" required />
            <NativeDateTimeField v-model="line.validUntil" label="到期时间" required />
          </div>
        </div>
        <p v-if="formError" class="plat-alert plat-alert--error" role="alert">{{ formError }}</p>
      </div>

      <template #actions>
        <div class="plat-dialog-actions">
          <template v-if="createdGrants.length > 0">
            <UiButton variant="secondary" @click="resetGrantForm">继续开通</UiButton>
            <UiButton variant="primary" @click="grantDialogOpen = false">完成</UiButton>
          </template>
          <template v-else>
            <UiButton variant="secondary" :disabled="submitting" @click="grantDialogOpen = false">取消</UiButton>
            <UiButton variant="primary" :loading="submitting" @click="submitGrant">提交开通</UiButton>
          </template>
        </div>
      </template>
    </UiDialog>

    <UiDialog
      v-model="periodDialogOpen"
      title="调整授权有效期"
      :description="editingGrant ? `仅更新来源「${grantSummary(editingGrant.item)}」的有效期，实际权益保持不变。` : ''"
      size="md"
    >
      <div class="plat-dialog-form">
        <div class="plat-form-grid">
          <NativeDateTimeField v-model="periodFrom" label="生效时间" required />
          <NativeDateTimeField v-model="periodUntil" label="到期时间" required />
        </div>
        <p v-if="periodError" class="plat-alert plat-alert--error" role="alert">{{ periodError }}</p>
      </div>
      <template #actions>
        <div class="plat-dialog-actions">
          <UiButton variant="secondary" :disabled="periodSubmitting" @click="periodDialogOpen = false">取消</UiButton>
          <UiButton variant="primary" :loading="periodSubmitting" @click="submitPeriod">保存有效期</UiButton>
        </div>
      </template>
    </UiDialog>
  </div>
</template>

<style scoped>
.back-button {
  align-self: flex-start;
  margin-left: -6px;
}

.grants-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(420px, 1fr));
  gap: 16px;
  align-items: start;
}

.grant-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.grant-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
  margin: 0;
  padding: 12px;
  background: var(--ui-color-surface-subtle);
  border-radius: var(--ui-radius-md);
}

.grant-meta div {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.grant-meta dt {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.grant-meta dd {
  margin: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  overflow-wrap: anywhere;
}

.grants-load-more {
  grid-column: 1 / -1;
}

.line-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  background: var(--ui-color-surface-subtle);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
}

.line-card__grid {
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  gap: 10px;
}
</style>
