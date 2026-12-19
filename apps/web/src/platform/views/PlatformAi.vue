<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type {
  ModelAssignments,
  ModelAssignmentsView,
  ModelProviderConfig,
  ModelProviderView,
  ModelPurpose,
  ModelSelection,
} from '@edu/contracts'
import { Bot, KeyRound, Pencil, Plus, RefreshCw } from 'lucide-vue-next'
import {
  UiButton,
  UiBusyState,
  UiDialog,
  UiEmptyState,
  UiErrorState,
  UiInput,
  UiSelect,
  UiTextarea,
} from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import { errorMessage, request } from '../../api'
import {
  MODEL_PURPOSE_HINTS,
  MODEL_PURPOSE_LABELS,
  MODEL_PURPOSE_ORDER,
  cloneValue,
  parseModelIds,
} from '../shared'

const providers = ref<ModelProviderView[]>([])
const providersLoading = ref(true)
const providersError = ref('')

const assignmentsRevision = ref(0)
const selection = ref<ModelAssignments>(emptyAssignments())
const modelsLoading = ref(true)
const modelsError = ref('')
const savingAssignments = ref(false)
const assignmentsError = ref('')
const notice = ref('')

const providerDialogOpen = ref(false)
const editingProvider = ref<ModelProviderView | null>(null)
const providerName = ref('')
const providerBaseUrl = ref('')
const providerModelIdsText = ref('')
const providerApiKey = ref('')
const providerError = ref('')
const providerSubmitting = ref(false)

function emptySelection(): ModelSelection {
  return { providerId: '', modelId: '' }
}

function emptyAssignments(): ModelAssignments {
  return {
    assistant: emptySelection(),
    compaction: emptySelection(),
    review: emptySelection(),
  }
}

const providerOptions = computed<UiSelectOption<string>[]>(() =>
  providers.value.map((provider) => ({
    value: provider.providerId,
    label: provider.name,
  })),
)

function modelOptions(providerId: string): UiSelectOption<string>[] {
  const provider = providers.value.find((item) => item.providerId === providerId)
  if (!provider) return []
  return provider.modelIds.map((modelId) => ({ value: modelId, label: modelId }))
}

function defaultSelection(existing: ModelAssignments | null): ModelAssignments {
  if (existing) {
    return cloneValue(existing)
  }
  const first = providers.value[0]
  const providerId = first?.providerId ?? ''
  const modelId = first?.modelIds[0] ?? ''
  return {
    assistant: { providerId, modelId },
    compaction: { providerId, modelId },
    review: { providerId, modelId },
  }
}

function normalizeSelection() {
  const next = cloneValue(selection.value)
  for (const purpose of MODEL_PURPOSE_ORDER) {
    const current = next[purpose]
    const provider =
      providers.value.find((item) => item.providerId === current.providerId) ?? providers.value[0]
    if (!provider) {
      next[purpose] = emptySelection()
      continue
    }
    const modelId = provider.modelIds.includes(current.modelId)
      ? current.modelId
      : provider.modelIds[0] ?? ''
    next[purpose] = { providerId: provider.providerId, modelId }
  }
  selection.value = next
}

function applyModelsView(view: ModelAssignmentsView) {
  assignmentsRevision.value = view.revision
  selection.value = defaultSelection(view.assignments)
}

async function reload() {
  providersLoading.value = true
  modelsLoading.value = true
  providersError.value = ''
  modelsError.value = ''
  try {
    const [providerList, modelsView] = await Promise.all([
      request('GET /platform/ai/providers'),
      request('GET /platform/ai/models'),
    ])
    providers.value = providerList
    applyModelsView(modelsView)
  } catch (cause) {
    const message = errorMessage(cause)
    providersError.value = message
    modelsError.value = message
  } finally {
    providersLoading.value = false
    modelsLoading.value = false
  }
}

function changeProvider(purpose: ModelPurpose, providerId: string) {
  const provider = providers.value.find((item) => item.providerId === providerId)
  const next = cloneValue(selection.value)
  next[purpose] = {
    providerId,
    modelId: provider?.modelIds[0] ?? '',
  }
  selection.value = next
}

function changeModel(purpose: ModelPurpose, modelId: string) {
  const next = cloneValue(selection.value)
  next[purpose] = { ...next[purpose], modelId }
  selection.value = next
}

function openCreateProvider() {
  editingProvider.value = null
  providerName.value = ''
  providerBaseUrl.value = ''
  providerModelIdsText.value = ''
  providerApiKey.value = ''
  providerError.value = ''
  providerDialogOpen.value = true
}

function openEditProvider(provider: ModelProviderView) {
  editingProvider.value = provider
  providerName.value = provider.name
  providerBaseUrl.value = provider.baseUrl
  providerModelIdsText.value = provider.modelIds.join('\n')
  providerApiKey.value = ''
  providerError.value = ''
  providerDialogOpen.value = true
}

async function submitProvider() {
  if (providerSubmitting.value) return
  const name = providerName.value.trim()
  const baseUrl = providerBaseUrl.value.trim()
  const modelIds = parseModelIds(providerModelIdsText.value)
  const apiKey = providerApiKey.value.trim()
  if (!name || !baseUrl) {
    providerError.value = '请填写供应商名称和 Base URL'
    return
  }
  if (modelIds.length === 0) {
    providerError.value = '请至少填写一个可用模型 ID'
    return
  }
  if (!editingProvider.value && !apiKey) {
    providerError.value = '新建供应商时必须填写 API Key'
    return
  }
  if (editingProvider.value && editingProvider.value.baseUrl !== baseUrl && !apiKey) {
    providerError.value = '更换 Base URL 时必须同时填写新的 API Key'
    return
  }
  providerError.value = ''
  providerSubmitting.value = true
  try {
    const config: ModelProviderConfig = { name, baseUrl, modelIds }
    if (editingProvider.value) {
      const body: ModelProviderConfig & { expectedRevision: number; apiKey?: string } = {
        ...config,
        expectedRevision: editingProvider.value.revision,
      }
      if (apiKey) {
        body.apiKey = apiKey
      }
      const updated = await request(
        'PUT /platform/ai/providers/:id',
        body,
        { id: editingProvider.value.providerId },
      )
      providers.value = providers.value.map((item) =>
        item.providerId === updated.providerId ? updated : item,
      )
      normalizeSelection()
      notice.value = `已保存供应商「${updated.name}」（修订 ${updated.revision}）`
    } else {
      const created = await request('POST /platform/ai/providers', { ...config, apiKey })
      providers.value = [...providers.value, created]
      normalizeSelection()
      notice.value = `已添加供应商「${created.name}」`
    }
    providerDialogOpen.value = false
  } catch (cause) {
    providerError.value = errorMessage(cause)
  } finally {
    providerSubmitting.value = false
  }
}

async function saveAssignments() {
  if (savingAssignments.value) return
  for (const purpose of MODEL_PURPOSE_ORDER) {
    const item = selection.value[purpose]
    if (!item.providerId || !item.modelId) {
      assignmentsError.value = `请为「${MODEL_PURPOSE_LABELS[purpose]}」选择供应商和模型`
      return
    }
  }
  assignmentsError.value = ''
  savingAssignments.value = true
  try {
    const view = await request('PUT /platform/ai/models', {
      expectedRevision: assignmentsRevision.value,
      assignments: cloneValue(selection.value),
    })
    applyModelsView(view)
    notice.value = `场景选模配置已保存（修订 ${view.revision}）`
  } catch (cause) {
    assignmentsError.value = errorMessage(cause)
  } finally {
    savingAssignments.value = false
  }
}

onMounted(() => void reload())
</script>

<template>
  <div class="plat-page">
    <header class="plat-page__head">
      <div>
        <h1 class="plat-title">模型配置</h1>
        <p class="plat-subtitle">统一维护模型供应商与三项业务场景选模。</p>
      </div>
      <div class="plat-actions">
        <UiButton variant="secondary" :loading="providersLoading || modelsLoading" @click="reload">
          <RefreshCw :size="14" aria-hidden="true" />
          刷新
        </UiButton>
      </div>
    </header>

    <p v-if="notice" class="plat-alert plat-alert--success" role="status">{{ notice }}</p>

    <div class="ai-grid">
      <section class="plat-panel">
        <div class="plat-panel__head">
          <div>
            <h2 class="plat-panel__title">模型供应商</h2>
            <p class="plat-panel__desc">API Key 为只写字段，保存后仅显示配置状态，页面不回显密钥内容。</p>
          </div>
          <UiButton variant="primary" size="sm" @click="openCreateProvider">
            <Plus :size="14" aria-hidden="true" />
            添加供应商
          </UiButton>
        </div>

        <UiBusyState v-if="providersLoading" label="加载供应商…" />
        <UiErrorState
          v-else-if="providersError"
          :message="providersError"
          retry-label="重试"
          @retry="reload"
        />
        <UiEmptyState
          v-else-if="providers.length === 0"
          title="尚未配置模型供应商"
          description="添加供应商名称、Base URL、API Key 和可用模型 ID，供三项业务场景选模使用。"
        >
          <template #icon><Bot :size="24" /></template>
          <template #actions>
            <UiButton variant="primary" @click="openCreateProvider">添加供应商</UiButton>
          </template>
        </UiEmptyState>
        <div v-else class="plat-list">
          <article v-for="provider in providers" :key="provider.providerId" class="plat-card plat-card--subtle">
            <div class="plat-row plat-row--between plat-row--top">
              <div class="plat-stack plat-stack--sm">
                <strong class="plat-card__title">{{ provider.name }}</strong>
                <div class="plat-chips">
                  <span class="plat-chip" :class="provider.keyConfigured ? 'plat-chip--success' : 'plat-chip--warning'">
                    <KeyRound :size="11" aria-hidden="true" />
                    {{ provider.keyConfigured ? '密钥已配置' : '密钥未配置' }}
                  </span>
                  <span class="plat-chip">修订 {{ provider.revision }}</span>
                </div>
              </div>
              <UiButton variant="secondary" size="sm" @click="openEditProvider(provider)">
                <Pencil :size="13" aria-hidden="true" />
                编辑
              </UiButton>
            </div>
            <dl class="provider-meta">
              <div>
                <dt>Base URL</dt>
                <dd class="plat-mono">{{ provider.baseUrl }}</dd>
              </div>
            </dl>
            <div class="plat-stack plat-stack--sm">
              <span class="plat-label">可用模型</span>
              <div class="plat-chips">
                <span v-for="modelId in provider.modelIds" :key="modelId" class="plat-chip">
                  {{ modelId }}
                </span>
              </div>
            </div>
          </article>
        </div>
      </section>

      <section class="plat-panel">
        <div class="plat-panel__head">
          <div>
            <h2 class="plat-panel__title">业务场景选模</h2>
            <p class="plat-panel__desc">
              共享同一份平台配置；多个场景可以选择相同的供应商与模型组合。
              <template v-if="!modelsLoading && !modelsError">当前修订 {{ assignmentsRevision }}。</template>
            </p>
          </div>
        </div>

        <UiBusyState v-if="modelsLoading" label="加载场景配置…" />
        <UiErrorState v-else-if="modelsError" :message="modelsError" retry-label="重试" @retry="reload" />
        <UiEmptyState
          v-else-if="providers.length === 0"
          title="请先添加模型供应商"
          description="场景选模需要从已配置的供应商及其可用模型中选择。"
        >
          <template #icon><Bot :size="24" /></template>
          <template #actions>
            <UiButton variant="primary" @click="openCreateProvider">添加供应商</UiButton>
          </template>
        </UiEmptyState>
        <div v-else class="plat-form">
          <div v-for="purpose in MODEL_PURPOSE_ORDER" :key="purpose" class="purpose-card">
            <div class="plat-stack plat-stack--sm">
              <strong class="plat-section-title">{{ MODEL_PURPOSE_LABELS[purpose] }}</strong>
              <span class="plat-caption">{{ MODEL_PURPOSE_HINTS[purpose] }}</span>
            </div>
            <div class="plat-form-grid">
              <UiSelect
                :model-value="selection[purpose].providerId"
                label="供应商"
                :options="providerOptions"
                @update:model-value="(providerId) => changeProvider(purpose, providerId)"
              />
              <UiSelect
                :model-value="selection[purpose].modelId"
                label="模型"
                :options="modelOptions(selection[purpose].providerId)"
                :disabled="modelOptions(selection[purpose].providerId).length === 0"
                @update:model-value="(modelId) => changeModel(purpose, modelId)"
              />
            </div>
          </div>
          <p v-if="assignmentsError" class="plat-alert plat-alert--error" role="alert">{{ assignmentsError }}</p>
          <div class="plat-actions">
            <UiButton variant="primary" :loading="savingAssignments" @click="saveAssignments">
              保存场景配置
            </UiButton>
          </div>
        </div>
      </section>
    </div>

    <UiDialog
      v-model="providerDialogOpen"
      :title="editingProvider ? '编辑模型供应商' : '添加模型供应商'"
      :description="editingProvider ? '修改名称、地址或模型列表。API Key 仅在需要替换时输入。' : '填写供应商接入信息、API Key 与可用模型 ID。'"
      size="md"
    >
      <form class="plat-dialog-form" @submit.prevent="submitProvider">
        <UiInput v-model="providerName" label="供应商名称" placeholder="例如 主用模型服务" required />
        <UiInput
          v-model="providerBaseUrl"
          label="Base URL"
          placeholder="https://api.example.com/v1"
          required
        />
        <UiTextarea
          v-model="providerModelIdsText"
          label="可用模型 ID（每行一个，也可用逗号分隔）"
          :rows="4"
          placeholder="gpt-5-mini&#10;gpt-5"
          required
        />
        <UiInput
          v-model="providerApiKey"
          :label="editingProvider ? 'API Key（留空保持不变）' : 'API Key'"
          type="password"
          :placeholder="editingProvider ? (editingProvider.keyConfigured ? '已配置，留空不修改' : '输入 API Key') : '输入供应商 API Key'"
          autocomplete="new-password"
          :required="!editingProvider"
        />
        <p v-if="editingProvider" class="plat-caption">
          {{ editingProvider.keyConfigured ? '该供应商已配置密钥。' : '该供应商尚未配置密钥。' }}
          <template v-if="providerBaseUrl.trim() && providerBaseUrl.trim() !== editingProvider.baseUrl">
            更换 Base URL 时须同时填写新的 API Key。
          </template>
        </p>
        <p v-if="providerError" class="plat-alert plat-alert--error" role="alert">{{ providerError }}</p>
      </form>
      <template #actions>
        <div class="plat-dialog-actions">
          <UiButton variant="secondary" :disabled="providerSubmitting" @click="providerDialogOpen = false">
            取消
          </UiButton>
          <UiButton variant="primary" :loading="providerSubmitting" @click="submitProvider">
            {{ editingProvider ? '保存修改' : '添加供应商' }}
          </UiButton>
        </div>
      </template>
    </UiDialog>
  </div>
</template>

<style scoped>
.ai-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.provider-meta {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  margin: 0;
}

.provider-meta div {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.provider-meta dt {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.provider-meta dd {
  margin: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  overflow-wrap: anywhere;
}

.purpose-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  background: var(--ui-color-surface-subtle);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
}
</style>
