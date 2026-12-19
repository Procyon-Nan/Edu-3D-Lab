<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { BookOpen, Package } from 'lucide-vue-next'
import { UiButton, UiDialog, UiEmptyState, UiReadonlyHint, UiSelect } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import type { BoardInfo } from '../board/discover'
import { buildExamples, lockedLibraryFor, type ResolvedExample } from '../languages/examples'
import type { TextLanguage } from '../languages/languages'

const props = defineProps<{
  open: boolean
  board: BoardInfo
  language: TextLanguage
  editable: boolean
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  insert: [code: string]
}>()

const library = computed(() => lockedLibraryFor(props.board, props.language))
const allExamples = computed(() => buildExamples(props.board, props.language))
const availableExamples = computed<ResolvedExample[]>(() => {
  if (!library.value) return []
  return allExamples.value.filter((example) => {
    if (example.pinLabel === null) return example.build(null) !== null
    const first = example.pinOptions[0]
    return first !== undefined && example.build(first.value) !== null
  })
})

const exampleOptions = computed<UiSelectOption<string>[]>(() =>
  availableExamples.value.map((example) => ({ value: example.id, label: example.title })),
)
const selectedExampleId = ref('')
const selectedPin = ref('')

const currentExample = computed<ResolvedExample | null>(() => {
  const list = availableExamples.value
  if (list.length === 0) return null
  return list.find((example) => example.id === selectedExampleId.value) ?? list[0] ?? null
})

const hasPinField = computed(
  () => currentExample.value !== null && currentExample.value.pinLabel !== null,
)
const pinLabel = computed(() => currentExample.value?.pinLabel ?? '引脚')
const pinOptions = computed<UiSelectOption<string>[]>(() =>
  (currentExample.value?.pinOptions ?? []).map((option) => ({
    value: option.value,
    label: option.label,
  })),
)
const pinFingerprint = computed(() => pinOptions.value.map((option) => option.value).join('|'))

const code = computed(() => {
  const example = currentExample.value
  if (!example) return ''
  if (example.pinLabel === null) return example.build(null) ?? ''
  return example.build(selectedPin.value.length > 0 ? selectedPin.value : null) ?? ''
})

watch(
  () => [props.open, props.board.boardId, props.board.partPath.join('.'), props.language] as const,
  () => {
    if (!props.open) return
    const list = availableExamples.value
    if (!list.some((example) => example.id === selectedExampleId.value)) {
      selectedExampleId.value = list[0]?.id ?? ''
    }
  },
  { immediate: true },
)

watch(
  () => [currentExample.value?.id ?? '', pinFingerprint.value, props.open] as const,
  () => {
    const example = currentExample.value
    if (!example) {
      selectedPin.value = ''
      return
    }
    const available = example.pinOptions.map((option) => option.value)
    if (!available.includes(selectedPin.value)) {
      selectedPin.value = available[0] ?? ''
    }
  },
  { immediate: true },
)

function close(): void {
  emit('update:open', false)
}

function confirm(): void {
  if (!props.editable || code.value.length === 0) return
  emit('insert', code.value)
  emit('update:open', false)
}
</script>

<template>
  <UiDialog
    :model-value="open"
    title="示例程序"
    description="示例使用当前板卡引脚和已锁定的运行库生成，可插入当前文件光标处。"
    size="lg"
    @update:model-value="emit('update:open', $event)"
  >
    <div class="esp32-example">
      <div v-if="library" class="esp32-example__lib">
        <Package :size="14" aria-hidden="true" />
        <span>锁定库依赖</span>
        <code>{{ library.assetId }}@{{ library.version }}</code>
      </div>
      <UiReadonlyHint
        v-else
        label="缺少运行库"
        message="当前板卡在当前仿真深度未声明该语言的锁定库，无法插入示例。"
      />
      <UiReadonlyHint
        v-if="!editable"
        label="只读"
        message="停止仿真并解除只读限制后可插入示例。"
      />

      <template v-if="availableExamples.length > 0">
        <div class="esp32-example__fields">
          <UiSelect
            v-model="selectedExampleId"
            label="示例"
            :options="exampleOptions"
            size="sm"
          />
          <UiSelect
            v-if="hasPinField"
            v-model="selectedPin"
            :label="pinLabel"
            :options="pinOptions"
            :disabled="pinOptions.length === 0"
            size="sm"
          />
        </div>
        <p class="esp32-example__desc">{{ currentExample?.description }}</p>
        <p v-if="code.length === 0" class="esp32-example__warn">
          当前开发板缺少该示例所需的引脚，请选择其他示例。
        </p>
        <pre v-else class="esp32-example__code" tabindex="0" aria-label="示例代码预览"><code>{{ code }}</code></pre>
      </template>
      <UiEmptyState
        v-else-if="library"
        title="暂无可用示例"
        description="当前开发板的引脚定义无法生成对应语言的示例。"
        :icon="BookOpen"
      />
    </div>
    <template #footer>
      <UiButton variant="secondary" size="sm" @click="close">取消</UiButton>
      <UiButton
        variant="primary"
        size="sm"
        :disabled="!editable || code.length === 0"
        @click="confirm"
      >
        插入到当前文件
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.esp32-example {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.esp32-example__lib {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
}

.esp32-example__lib code {
  color: var(--ui-color-text-strong);
  font-family: var(--ui-font-mono);
  font-size: var(--ui-font-size-sm);
}

.esp32-example__fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
}

.esp32-example__desc {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
  line-height: 1.55;
}

.esp32-example__warn {
  margin: 0;
  color: var(--ui-color-warning);
  font-size: var(--ui-font-size-sm);
}

.esp32-example__code {
  margin: 0;
  padding: 12px;
  max-height: 280px;
  overflow: auto;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-input-bg);
  color: var(--ui-color-text);
  font-family: var(--ui-font-mono);
  font-size: var(--ui-font-size-sm);
  line-height: 1.6;
  white-space: pre;
  user-select: text;
  tab-size: 4;
}
</style>
