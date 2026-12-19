<script setup lang="ts">
import { STARTERS } from '../starters'
import { computed, ref, watch } from 'vue'
import { Check, Plus } from 'lucide-vue-next'
import { UiButton, UiDialog, UiInput, UiSelect } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import type { Depth, ProductId } from '@edu/contracts'
import { request } from '../api'
import LabProductPicker from './LabProductPicker.vue'
import {
  DEPTH_LABELS,
  LAB_PRODUCTS,
  PRODUCT_META,
  createBlankDesign,
  initialLabSelection,
  labSelectionPreview,
  productNames,
  reportApiError,
  starterAllowed,
} from './lib'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    products: readonly ProductId[]
    initialStarterId?: string
    initialProductId?: string
  }>(),
  {
    initialStarterId: '',
    initialProductId: '',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  created: [projectId: string]
}>()

const CUSTOM_CHOICE = 'custom'
const depthKeys: readonly Depth[] = ['basic', 'standard', 'advanced']
const depthOptions: UiSelectOption<Depth>[] = depthKeys.map((value) => ({
  value,
  label: DEPTH_LABELS[value],
}))

const selectedChoiceId = ref('')
const title = ref('新建项目')
const labProducts = ref<ProductId[]>([])
const depth = ref<Depth>('standard')
const busy = ref(false)
const error = ref('')

const entitledLabs = computed(() =>
  LAB_PRODUCTS.filter((id) => props.products.includes(id)),
)
const entryProduct = computed<ProductId | null>(
  () =>
    LAB_PRODUCTS.find(
      (id) => id === props.initialProductId && props.products.includes(id),
    ) ?? null,
)
const authorizedStarters = computed(() =>
  STARTERS.filter((item) => starterAllowed(item, props.products)),
)
const selectedStarter = computed(() =>
  authorizedStarters.value.find((item) => item.id === selectedChoiceId.value) ?? null,
)
const customSelected = computed(() => selectedChoiceId.value === CUSTOM_CHOICE)
const customPreview = computed(() =>
  labSelectionPreview(labProducts.value, props.products),
)
const selectedDesign = computed(() => {
  if (selectedStarter.value) return selectedStarter.value.design
  if (customSelected.value && labProducts.value.length > 0) {
    return createBlankDesign(depth.value, labProducts.value)
  }
  return null
})
const trimmedTitle = computed(() => title.value.trim())
const titleMissing = computed(() => trimmedTitle.value.length === 0)

function resetSelection() {
  labProducts.value = initialLabSelection(props.products, entryProduct.value)
  depth.value = 'standard'

  const starters = authorizedStarters.value
  const preset = starters.find((item) => item.id === props.initialStarterId)
  if (preset) selectedChoiceId.value = preset.id
  else if (entryProduct.value) selectedChoiceId.value = CUSTOM_CHOICE
  else if (starters[0]) selectedChoiceId.value = starters[0].id
  else if (entitledLabs.value.length > 0) selectedChoiceId.value = CUSTOM_CHOICE
  else selectedChoiceId.value = ''
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return
    resetSelection()
    title.value = '新建项目'
    error.value = ''
  },
)

function close() {
  if (busy.value) return
  emit('update:modelValue', false)
}

async function createProject() {
  if (busy.value || titleMissing.value || !selectedDesign.value) return
  busy.value = true
  error.value = ''
  try {
    const view = await request('POST /projects', {
      title: trimmedTitle.value,
      design: selectedDesign.value,
    })
    emit('created', view.project.projectId)
    emit('update:modelValue', false)
  } catch (cause) {
    error.value = reportApiError(cause)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UiDialog
    :model-value="modelValue"
    title="新建个人项目"
    description="填写项目名称并选择实验场景，创建后打开工作台继续编辑和运行。"
    size="lg"
    :dismissible="!busy"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="p-dialog-form">
      <UiInput
        v-model="title"
        label="项目名称"
        placeholder="给项目起个名字"
        :invalid="titleMissing"
        :message="titleMissing ? '请输入项目名称' : ''"
        required
      />
      <div class="p-starter-layout">
        <div class="p-starter-options" role="listbox" aria-label="实验场景">
          <button
            v-for="starter in authorizedStarters"
            :key="starter.id"
            type="button"
            role="option"
            class="p-starter-option"
            :class="{ 'is-selected': selectedChoiceId === starter.id }"
            :aria-selected="selectedChoiceId === starter.id"
            @click="selectedChoiceId = starter.id"
          >
            <span class="p-starter-cover"><img :src="starter.image" :alt="starter.title" /></span>
            <span class="p-starter-text">
              <strong>{{ starter.title }}</strong>
              <small>{{ productNames(starter.products) }}</small>
            </span>
            <Check v-if="selectedChoiceId === starter.id" class="p-starter-check" :size="17" aria-hidden="true" />
          </button>
          <button
            v-if="entitledLabs.length > 0 && customPreview"
            type="button"
            role="option"
            class="p-starter-option"
            :class="{ 'is-selected': customSelected }"
            :aria-selected="customSelected"
            @click="selectedChoiceId = CUSTOM_CHOICE"
          >
            <span class="p-starter-cover">
              <img :src="customPreview.image" :alt="customPreview.label" />
            </span>
            <span class="p-starter-text">
              <strong>空白项目</strong>
              <small>
                {{ labProducts.length > 0 ? productNames(labProducts) : '选择已开通实验室' }}
              </small>
            </span>
            <Check v-if="customSelected" class="p-starter-check" :size="17" aria-hidden="true" />
          </button>
        </div>

        <div v-if="selectedStarter" class="p-starter-detail">
          <div class="p-starter-preview">
            <img :src="selectedStarter.image" :alt="selectedStarter.title" />
          </div>
          <h3>{{ selectedStarter.title }}</h3>
          <p>{{ selectedStarter.description }}</p>
          <div class="p-chip-row">
            <span
              v-for="item in selectedStarter.design.products"
              :key="item"
              class="p-badge is-neutral"
            >
              {{ PRODUCT_META[item].label }}
            </span>
          </div>
          <p class="p-hint">
            设备 {{ selectedStarter.design.devices.length }} 个 · 接线
            {{ selectedStarter.design.connections.length }} 条 · 程序
            {{ selectedStarter.design.programs.length }} 份
          </p>
        </div>
        <div v-else-if="customSelected && customPreview" class="p-starter-detail">
          <div class="p-starter-preview">
            <img :src="customPreview.image" :alt="customPreview.label" />
          </div>
          <h3>空白项目</h3>
          <p>选择已开通的实验室和仿真深度，进入工作台后从零搭建实验。</p>
          <LabProductPicker v-model="labProducts" :entitled="products" />
          <UiSelect v-model="depth" label="仿真深度" :options="depthOptions" />
          <p class="p-hint">创建后仿真深度保持不变，工作台会加载所选实验室的工具。</p>
        </div>
        <div v-else class="p-starter-detail">
          <p class="p-hint">当前院校尚未开通可创建实验的实验室。</p>
        </div>
      </div>
      <p v-if="error" class="p-alert is-danger" role="alert">{{ error }}</p>
    </div>
    <template #actions>
      <UiButton variant="secondary" :disabled="busy" @click="close">取消</UiButton>
      <UiButton
        variant="primary"
        :loading="busy"
        :disabled="titleMissing || !selectedDesign"
        @click="createProject"
      >
        <Plus :size="16" />新建项目并打开
      </UiButton>
    </template>
  </UiDialog>
</template>
