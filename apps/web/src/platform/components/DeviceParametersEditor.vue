<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DeviceDefinition } from '@edu/contracts'
import { Trash2 } from 'lucide-vue-next'
import { NumericField, UiButton, UiCheckbox, UiInput, UiSelect } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'

type ParameterDeclaration = DeviceDefinition['parameters'][string]
type ValueType = 'number' | 'string' | 'boolean'

const props = defineProps<{
  modelValue: DeviceDefinition['parameters']
}>()

const emit = defineEmits<{
  'update:modelValue': [value: DeviceDefinition['parameters']]
}>()

const typeOptions: readonly UiSelectOption<ValueType>[] = [
  { value: 'number', label: '数值' },
  { value: 'string', label: '文本' },
  { value: 'boolean', label: '开关' },
]

const newKey = ref('')
const newType = ref<ValueType>('number')
const message = ref('')

const entries = computed(() =>
  Object.entries(props.modelValue).map(([key, declaration]) => ({
    key,
    declaration,
    type: typeof declaration.value as ValueType,
    hasRange: declaration.min !== undefined || declaration.max !== undefined,
  })),
)

function defaultValue(type: ValueType): string | number | boolean {
  if (type === 'number') return 0
  if (type === 'boolean') return false
  return ''
}

function updateDeclaration(key: string, update: (declaration: ParameterDeclaration) => void) {
  const next: DeviceDefinition['parameters'] = { ...props.modelValue }
  const declaration: ParameterDeclaration = { ...props.modelValue[key] }
  update(declaration)
  next[key] = declaration
  emit('update:modelValue', next)
}

function setValue(key: string, value: string | number | boolean) {
  updateDeclaration(key, (declaration) => {
    declaration.value = value
  })
}

function setUnit(key: string, unit: string) {
  updateDeclaration(key, (declaration) => {
    if (unit.trim()) declaration.unit = unit.trim()
    else delete declaration.unit
  })
}

function setRangeEnabled(key: string, enabled: boolean) {
  updateDeclaration(key, (declaration) => {
    if (enabled) {
      declaration.min = 0
      declaration.max = 1
    } else {
      delete declaration.min
      delete declaration.max
    }
  })
}

function updateBound(key: string, bound: 'min' | 'max', value: number) {
  updateDeclaration(key, (declaration) => {
    declaration[bound] = value
  })
}

function removeKey(key: string) {
  const next: DeviceDefinition['parameters'] = { ...props.modelValue }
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
  message.value = ''
  const declaration: ParameterDeclaration = { value: defaultValue(newType.value) }
  emit('update:modelValue', { ...props.modelValue, [key]: declaration })
  newKey.value = ''
}
</script>

<template>
  <div class="plat-def-params">
    <div v-if="entries.length === 0" class="plat-muted">尚未声明参数</div>
    <div v-for="entry in entries" :key="entry.key" class="plat-def-params__card">
      <div class="plat-row plat-row--between">
        <span class="plat-code">{{ entry.key }}</span>
        <div class="plat-row">
          <UiSelect
            :model-value="entry.type"
            :options="typeOptions"
            :disabled="!!entry.declaration.options"
            size="sm"
            hide-label
            aria-label="参数类型"
            @update:model-value="(type) => setValue(entry.key, defaultValue(type))"
          />
          <UiButton variant="ghost" size="sm" icon-only aria-label="删除参数" title="删除参数" @click="removeKey(entry.key)">
            <Trash2 :size="14" aria-hidden="true" />
          </UiButton>
        </div>
      </div>
      <div class="plat-def-params__grid">
        <div class="plat-def-params__value">
          <span class="plat-label">默认值</span>
          <NumericField
            v-if="entry.type === 'number'"
            size="sm"
            :model-value="typeof entry.declaration.value === 'number' ? entry.declaration.value : 0"
            @update:model-value="(value) => setValue(entry.key, value)"
          />
          <UiCheckbox
            v-else-if="entry.type === 'boolean'"
            :model-value="entry.declaration.value === true"
            label="启用"
            @update:model-value="(value) => setValue(entry.key, value)"
          />
          <UiSelect
            v-else-if="entry.declaration.options"
            size="sm"
            :model-value="String(entry.declaration.value)"
            :options="entry.declaration.options"
            label="默认值"
            hide-label
            @update:model-value="(value) => setValue(entry.key, value)"
          />
          <UiInput
            v-else
            size="sm"
            :model-value="String(entry.declaration.value)"
            hide-label
            aria-label="默认值"
            @update:model-value="(value) => setValue(entry.key, value)"
          />
        </div>
        <div class="plat-def-params__value">
          <span class="plat-label">单位</span>
          <UiInput
            size="sm"
            :model-value="entry.declaration.unit ?? ''"
            placeholder="V、A、m 等"
            hide-label
            aria-label="单位"
            @update:model-value="(value) => setUnit(entry.key, value)"
          />
        </div>
        <div v-if="entry.type === 'number'" class="plat-def-params__value">
          <span class="plat-label">范围</span>
          <UiCheckbox
            :model-value="entry.hasRange"
            label="限制"
            @update:model-value="(enabled) => setRangeEnabled(entry.key, enabled)"
          />
        </div>
      </div>
      <div v-if="entry.type === 'number' && entry.hasRange" class="plat-def-params__range">
        <NumericField
          label="最小值"
          size="sm"
          :model-value="entry.declaration.min ?? 0"
          @update:model-value="(value) => updateBound(entry.key, 'min', value)"
        />
        <NumericField
          label="最大值"
          size="sm"
          :model-value="entry.declaration.max ?? 1"
          @update:model-value="(value) => updateBound(entry.key, 'max', value)"
        />
      </div>
    </div>

    <div class="plat-def-params__add">
      <UiInput
        v-model="newKey"
        label="参数名称"
        placeholder="例如 ratedVoltageV"
        size="sm"
        @update:model-value="message = ''"
      />
      <UiSelect v-model="newType" label="类型" :options="typeOptions" size="sm" />
      <UiButton variant="secondary" size="sm" @click="addKey">添加参数</UiButton>
    </div>
    <p v-if="message" class="plat-field-error" role="alert">{{ message }}</p>
  </div>
</template>

<style scoped>
.plat-def-params {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.plat-def-params__card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  background: var(--ui-color-surface-subtle);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
}

.plat-def-params__grid {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(0, 0.8fr) auto;
  gap: 8px;
  align-items: end;
}

.plat-def-params__value {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.plat-def-params__range {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.plat-def-params__add {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 84px auto;
  gap: 8px;
  align-items: end;
  padding-top: 8px;
  border-top: 1px dashed var(--ui-color-border-subtle);
}

.plat-label {
  min-height: 17px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
  font-weight: 500;
  line-height: 1.4;
}
</style>
