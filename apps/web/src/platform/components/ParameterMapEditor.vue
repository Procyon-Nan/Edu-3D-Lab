<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ParametersMap } from '@edu/contracts'
import { Trash2 } from 'lucide-vue-next'
import { NumericField, UiButton, UiCheckbox, UiInput, UiSelect } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'

type ValueType = 'number' | 'text' | 'boolean'

const props = withDefaults(
  defineProps<{
    modelValue: ParametersMap
    addLabel?: string
  }>(),
  {
    addLabel: '添加参数',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: ParametersMap]
}>()

const typeOptions: readonly UiSelectOption<ValueType>[] = [
  { value: 'number', label: '数值' },
  { value: 'text', label: '文本' },
  { value: 'boolean', label: '开关' },
]

const newKey = ref('')
const newType = ref<ValueType>('number')
const newNumber = ref(0)
const newText = ref('')
const newBoolean = ref(false)
const message = ref('')

const entries = computed(() =>
  Object.entries(props.modelValue).map(([key, value]) => ({
    key,
    value,
    type: typeof value as ValueType,
  })),
)

function defaultValue(type: ValueType): string | number | boolean {
  if (type === 'number') return 0
  if (type === 'boolean') return false
  return ''
}

function setValue(key: string, value: string | number | boolean, type?: ValueType) {
  const next: ParametersMap = { ...props.modelValue }
  if (type && typeof value !== type) {
    next[key] = defaultValue(type)
  } else {
    next[key] = value
  }
  emit('update:modelValue', next)
}

function removeKey(key: string) {
  const next: ParametersMap = { ...props.modelValue }
  delete next[key]
  emit('update:modelValue', next)
}

function addKey() {
  const key = newKey.value.trim()
  if (!key) {
    message.value = '请输入参数名称'
    return
  }
  if (Object.prototype.hasOwnProperty.call(props.modelValue, key)) {
    message.value = `参数 ${key} 已存在`
    return
  }
  let value: string | number | boolean
  if (newType.value === 'number') value = newNumber.value
  else if (newType.value === 'boolean') value = newBoolean.value
  else value = newText.value
  message.value = ''
  emit('update:modelValue', { ...props.modelValue, [key]: value })
  newKey.value = ''
  newNumber.value = 0
  newText.value = ''
  newBoolean.value = false
}
</script>

<template>
  <div class="plat-params">
    <div v-if="entries.length === 0" class="plat-muted">暂无参数</div>
    <div v-for="entry in entries" :key="entry.key" class="plat-params__row">
      <div class="plat-params__key" :title="entry.key">{{ entry.key }}</div>
      <UiSelect
        :model-value="entry.type"
        :options="typeOptions"
        size="sm"
        hide-label
        aria-label="参数类型"
        @update:model-value="(type) => setValue(entry.key, defaultValue(type), type)"
      />
      <div class="plat-params__value">
        <NumericField
          v-if="entry.type === 'number'"
          size="sm"
          :model-value="typeof entry.value === 'number' ? entry.value : 0"
          @update:model-value="(value) => setValue(entry.key, value)"
        />
        <UiCheckbox
          v-else-if="entry.type === 'boolean'"
          :model-value="entry.value === true"
          label="启用"
          @update:model-value="(value) => setValue(entry.key, value)"
        />
        <UiInput
          v-else
          size="sm"
          :model-value="String(entry.value)"
          hide-label
          aria-label="参数值"
          @update:model-value="(value) => setValue(entry.key, value)"
        />
      </div>
      <UiButton variant="ghost" size="sm" icon-only aria-label="删除参数" title="删除参数" @click="removeKey(entry.key)">
        <Trash2 :size="14" aria-hidden="true" />
      </UiButton>
    </div>

    <div class="plat-params__add">
      <UiInput
        v-model="newKey"
        label="参数名称"
        placeholder="例如 resistance"
        size="sm"
        @update:model-value="message = ''"
      />
      <UiSelect v-model="newType" label="类型" :options="typeOptions" size="sm" />
      <div class="plat-params__value">
        <span class="plat-label">初始值</span>
        <NumericField v-if="newType === 'number'" v-model="newNumber" size="sm" />
        <UiCheckbox v-else-if="newType === 'boolean'" v-model="newBoolean" label="启用" />
        <UiInput v-else v-model="newText" size="sm" hide-label aria-label="初始值" />
      </div>
      <UiButton variant="secondary" size="sm" @click="addKey">{{ props.addLabel }}</UiButton>
    </div>
    <p v-if="message" class="plat-field-error" role="alert">{{ message }}</p>
  </div>
</template>

<style scoped>
.plat-params {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.plat-params__row {
  display: grid;
  grid-template-columns: minmax(90px, 1fr) 84px minmax(110px, 1.2fr) 26px;
  gap: 8px;
  align-items: end;
}

.plat-params__key {
  align-self: center;
  overflow: hidden;
  font-family: var(--ui-font-mono);
  font-size: var(--ui-font-size-sm);
  color: var(--ui-color-text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plat-params__value {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.plat-params__add {
  display: grid;
  grid-template-columns: minmax(100px, 1fr) 84px minmax(110px, 1.2fr) auto;
  gap: 8px;
  align-items: end;
  padding-top: 8px;
  border-top: 1px dashed var(--ui-color-border-subtle);
}

.plat-params__add > .ui-button {
  height: var(--ui-control-height-sm);
}

.plat-label {
  min-height: 17px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
  font-weight: 500;
  line-height: 1.4;
}
</style>
