<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { DeviceDraft, PageQuery } from '@edu/contracts'
import { definitions } from '@edu/assets'
import { builtinDeviceLabel } from '../asset-catalog'
import { Boxes, ChevronRight, Plus, Wrench } from 'lucide-vue-next'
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
import { errorMessage, request, type Output } from '../../api'

type DeviceSummary = Output<'GET /platform/devices'>['items'][number]

const router = useRouter()
const items = ref<DeviceSummary[]>([])
const nextCursor = ref<string | null>(null)
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')

const dialogOpen = ref(false)
const title = ref('')
const description = ref('')
const templateId = ref('')
const templates = [
  { value: '', label: '空白设备' },
  ...definitions.map(item => ({ value: item.ref.assetId, label: builtinDeviceLabel(item) })),
]

function newDefinition(): DeviceDraft['definition'] {
  if (!templateId.value) {
    return { ports: [], parts: [], visuals: [], parameters: {}, models: {}, annotations: [] }
  }
  const source = definitions.find(item => item.ref.assetId === templateId.value)!
  const { ports, parts, visuals, parameters, models, assemblyConnections } = source
  const result: DeviceDraft['definition'] = {
    ports, parts, visuals, parameters, models,
    annotations: source.annotations.filter(item => item.partPath.length > 0),
  }
  if (assemblyConnections) result.assemblyConnections = assemblyConnections
  return result
}
const formError = ref('')
const creating = ref(false)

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
    const page = await request('GET /platform/devices', query)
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
  templateId.value = ''
  title.value = ''
  description.value = ''
  formError.value = ''
  dialogOpen.value = true
}

async function createDevice() {
  if (creating.value) return
  const deviceTitle = title.value.trim()
  if (!deviceTitle) {
    formError.value = '请输入设备名称'
    return
  }
  formError.value = ''
  creating.value = true
  const content: DeviceDraft = {
    title: deviceTitle,
    description: description.value.trim(),
    definition: newDefinition(),
  }
  try {
    const ack = await request('POST /platform/devices', content)
    dialogOpen.value = false
    await router.push(`/platform/devices/${ack.id}`)
  } catch (cause) {
    formError.value = errorMessage(cause)
  } finally {
    creating.value = false
  }
}

onMounted(() => void load(true))
</script>

<template>
  <div class="plat-page">
    <header class="plat-page__head">
      <div>
        <h1 class="plat-title">设备制作</h1>
        <p class="plat-subtitle">上传资产，标定端口部件与行为，试运行后发布设备版本。</p>
      </div>
      <div class="plat-actions">
        <UiButton variant="primary" @click="openDialog">
          <Plus :size="15" aria-hidden="true" />
          新建设备
        </UiButton>
      </div>
    </header>

    <UiBusyState v-if="loading" label="加载设备草稿…" />
    <UiErrorState v-else-if="error && items.length === 0" :message="error" retry-label="重试" @retry="load(true)" />
    <UiEmptyState
      v-else-if="items.length === 0"
      title="尚未制作设备"
      description="建立设备草稿，进入制作工作台上传外观模型、标定端口与部件、配置分档行为并试运行发布。"
    >
      <template #icon><Boxes :size="24" /></template>
      <template #actions>
        <UiButton variant="primary" @click="openDialog">新建设备</UiButton>
      </template>
    </UiEmptyState>
    <div v-else class="plat-list">
      <article v-for="device in items" :key="device.id" class="plat-list-row">
        <div class="plat-list-row__main">
          <strong class="plat-card__title">{{ device.title }}</strong>
          <div class="plat-chips">
            <span class="plat-chip">在编草稿 · 修订 {{ device.revision }}</span>
            <span v-if="device.published" class="plat-chip plat-chip--success">已发布</span>
            <span v-else class="plat-chip plat-chip--warning">未发布</span>
          </div>
        </div>
        <UiButton variant="secondary" size="sm" @click="router.push(`/platform/devices/${device.id}`)">
          <Wrench :size="14" aria-hidden="true" />
          进入制作台
          <ChevronRight :size="14" aria-hidden="true" />
        </UiButton>
      </article>
      <p v-if="error" class="plat-alert plat-alert--error" role="alert">{{ error }}</p>
      <div v-if="nextCursor" class="plat-load-more">
        <UiButton variant="secondary" :loading="loadingMore" @click="load(false)">加载更多</UiButton>
      </div>
    </div>

    <UiDialog
      v-model="dialogOpen"
      title="新建设备"
      description="可以从空白设备开始，或复制样板的外观、端口、装配关系和各档仿真参数。"
      size="md"
    >
      <form class="plat-dialog-form" @submit.prevent="createDevice">
        <UiInput v-model="title" label="设备名称" placeholder="例如 直流减速电机 TT-6V" required @update:model-value="formError = ''" />
        <UiSelect v-model="templateId" label="设备样板" :options="templates" />
        <UiTextarea
          v-model="description"
          label="设备说明"
          :rows="3"
          placeholder="说明设备用途、外观特征或教学重点"
        />
        <p v-if="formError" class="plat-alert plat-alert--error" role="alert">{{ formError }}</p>
      </form>
      <template #actions>
        <div class="plat-dialog-actions">
          <UiButton variant="secondary" :disabled="creating" @click="dialogOpen = false">取消</UiButton>
          <UiButton variant="primary" :loading="creating" @click="createDevice">创建并进入制作台</UiButton>
        </div>
      </template>
    </UiDialog>
  </div>
</template>
