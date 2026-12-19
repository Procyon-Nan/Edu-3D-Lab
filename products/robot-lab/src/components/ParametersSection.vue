<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { SlidersHorizontal } from 'lucide-vue-next'
import { NumericField, UiButton, UiInput, UiSwitch } from '@edu/ui'
import type { ParametersMap } from '@edu/contracts'
import type { RobotLabStore } from '../store'
import { previewPartChange } from '../assembly'
import { errorMessage } from '../store'

const props = defineProps<{ store: RobotLabStore }>()

const selection = computed(() => props.store.selectionContext())
const part = computed(() => selection.value.part)
const blockReason = computed(() => props.store.editBlockReason())
const drafts = reactive<ParametersMap>({})
const feedback = ref<{ ok: boolean; text: string } | null>(null)
const error = ref<string | null>(null)

const editable = computed(() => {
  const current = part.value
  if (current === undefined || current === null) return false
  if (current.path.length === 0) return false
  if (blockReason.value !== null) return false
  return current.editable && current.access !== 'sealed'
})

const entries = computed(() => {
  const current = part.value
  if (current === undefined || current === null) return []
  return Object.entries(current.definition.parameters).map(([key, meta]) => ({
    key,
    meta,
    value: drafts[key] ?? meta.value,
  }))
})

const signature = computed(() => {
  const current = part.value
  if (current === undefined || current === null) return ''
  return JSON.stringify([
    current.deviceId,
    current.path,
    current.definition.ref,
    current.parameters,
  ])
})

watch(
  () => [part.value?.deviceId ?? '', part.value?.path.join('.') ?? ''].join('|'),
  () => {
    error.value = null
    feedback.value = null
  },
)

watch(
  signature,
  () => {
    const current = part.value
    if (current === undefined || current === null) return
    for (const key of Object.keys(drafts)) delete drafts[key]
    for (const [key, value] of Object.entries(current.parameters)) {
      drafts[key] = value
    }
    error.value = null
  },
  { immediate: true },
)

function numberValue(key: string): number {
  const value = drafts[key]
  return typeof value === 'number' ? value : 0
}

function textValue(key: string): string {
  const value = drafts[key]
  return typeof value === 'string' ? value : ''
}

function booleanValue(key: string): boolean {
  const value = drafts[key]
  return typeof value === 'boolean' ? value : false
}

function setParam(key: string, value: string | number | boolean): void {
  drafts[key] = value
  feedback.value = null
}

function numericStep(value: number, meta: { min?: number; max?: number }): number {
  if (meta.min !== undefined && meta.max !== undefined && meta.max > meta.min) {
    return Number(((meta.max - meta.min) / 100).toPrecision(2))
  }
  const magnitude = Math.abs(value)
  if (magnitude === 0) return 0.01
  if (magnitude < 0.01) return 0.0001
  if (magnitude < 1) return 0.001
  if (magnitude < 100) return 0.1
  return 1
}

function numericPrecision(value: number): number {
  const magnitude = Math.abs(value)
  if (magnitude === 0) return 3
  if (magnitude < 0.01) return 5
  if (magnitude < 1) return 4
  if (magnitude < 100) return 2
  return 1
}

function apply(): void {
  const current = part.value
  if (current === undefined || current === null) return
  error.value = null
  feedback.value = null
  try {
    const parameters: ParametersMap = {}
    for (const [key, meta] of Object.entries(current.definition.parameters)) {
      const value = drafts[key]
      parameters[key] = value === undefined ? meta.value : value
    }
    const preview = previewPartChange(
      props.store.design(),
      props.store.definitions(),
      current.deviceId,
      current.path,
      {
        kind: 'replace',
        definition: {
          assetId: current.definition.ref.assetId,
          version: current.definition.ref.version,
        },
        local: current.local,
        parameters,
      },
    )
    const outcome = props.store.runCommands(preview.commands)
    if (!outcome.ok) {
      error.value = outcome.error ?? '参数提交失败'
      return
    }
    feedback.value = { ok: true, text: `部件参数已更新；${outcome.message ?? ''}` }
  } catch (caught) {
    error.value = errorMessage(caught)
  }
}

function reset(): void {
  const current = part.value
  if (current === undefined || current === null) return
  for (const key of Object.keys(drafts)) delete drafts[key]
  for (const [key, value] of Object.entries(current.parameters)) {
    drafts[key] = value
  }
  feedback.value = null
  error.value = null
}



function numericProps(entry: {
  key: string
  meta: {
    value: string | number | boolean
    unit?: string
    min?: number
    max?: number
  }
}): Record<string, unknown> {
  const props: Record<string, unknown> = {
    label: entry.key,
    size: 'sm',
    step: numericStep(Number(entry.meta.value), entry.meta),
    precision: numericPrecision(Number(entry.meta.value)),
    disabled: !editable.value,
  }
  if (entry.meta.unit !== undefined) props.unit = entry.meta.unit
  if (entry.meta.min !== undefined) props.min = entry.meta.min
  if (entry.meta.max !== undefined) props.max = entry.meta.max
  return props
}
</script>

<template>
  <div class="rl-card">
    <div class="rl-card-title">
      <h4><SlidersHorizontal :size="14" aria-hidden="true" /> 部件参数</h4>
      <span class="rl-badge">{{ entries.length }} 项</span>
    </div>

    <template v-if="part && part.path.length > 0 && entries.length > 0">
      <p v-if="blockReason" class="rl-muted">{{ blockReason }}</p>
      <p v-else-if="!part.editable || part.access === 'sealed'" class="rl-muted">
        封装层级参数随外层管理，此处仅展示当前生效值。
      </p>
      <div class="rl-field-grid">
        <template v-for="entry in entries" :key="entry.key">
          <NumericField
            v-if="typeof entry.meta.value === 'number'"
            v-bind="numericProps(entry)"
            :model-value="numberValue(entry.key)"
            @update:model-value="setParam(entry.key, $event)"
          />
          <UiSwitch
            v-else-if="typeof entry.meta.value === 'boolean'"
            :model-value="booleanValue(entry.key)"
            :label="entry.key"
            :disabled="!editable"
            @update:model-value="setParam(entry.key, $event)"
          />
          <UiInput
            v-else
            :model-value="textValue(entry.key)"
            :label="entry.key"
            size="sm"
            :disabled="!editable"
            @update:model-value="setParam(entry.key, $event)"
          />
        </template>
      </div>

      <div class="rl-action-row">
        <UiButton
          size="sm"
          variant="primary"
          :disabled="!editable"
          @click="apply"
        >
          应用参数
        </UiButton>
        <UiButton size="sm" variant="ghost" :disabled="!editable" @click="reset">
          重置为当前值
        </UiButton>
      </div>
      <p v-if="error" class="rl-feedback is-error" role="alert">{{ error }}</p>
      <p v-if="feedback" class="rl-feedback is-success" role="status">{{ feedback.text }}</p>
    </template>
    <p v-else class="rl-muted">选择具有可调参数的部件后在此查看与修改参数。</p>
  </div>
</template>
