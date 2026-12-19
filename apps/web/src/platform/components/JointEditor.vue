<script setup lang="ts">
import { computed } from 'vue'
import type { JointSpec } from '@edu/contracts'
import { NumericField, UiCheckbox, UiSelect, type UiSelectOption } from '@edu/ui'

defineProps<{ label?: string }>()
const joint = defineModel<JointSpec>({ required: true })
const kinds: readonly UiSelectOption<JointSpec['kind']>[] = [
  { value: 'fixed', label: '固定关节' },
  { value: 'revolute', label: '旋转关节' },
  { value: 'prismatic', label: '滑动关节' },
]
const rotating = computed(() => joint.value.kind === 'revolute')
const unit = computed(() => rotating.value ? '°' : 'm')
const scale = computed(() => rotating.value ? 180 / Math.PI : 1)
const limits = computed(() => joint.value.kind === 'fixed' ? undefined : joint.value.limits)

function toggleLimits(enabled: boolean) {
  const { kind } = joint.value
  if (kind === 'fixed') return
  const span = rotating.value ? Math.PI / 2 : 0.05
  joint.value = enabled ? { kind, limits: { min: -span, max: span } } : { kind }
}

function updateLimit(bound: 'min' | 'max', value: number) {
  const { kind } = joint.value
  if (kind === 'fixed' || !limits.value) return
  joint.value = { kind, limits: { ...limits.value, [bound]: value / scale.value } }
}
</script>

<template>
  <div class="plat-stack plat-stack--sm">
    <div class="plat-form-grid">
      <UiSelect
        :label="label ?? '关节类型'"
        :options="kinds"
        size="sm"
        :model-value="joint.kind"
        @update:model-value="kind => { joint = { kind } }"
      />
      <UiCheckbox
        v-if="joint.kind !== 'fixed'"
        :model-value="Boolean(limits)"
        label="启用运动限位"
        @update:model-value="toggleLimits"
      />
    </div>
    <div v-if="limits" class="plat-form-grid">
      <NumericField
        label="最小限位"
        size="sm"
        :unit="unit"
        :step="rotating ? 1 : 0.001"
        :model-value="limits.min * scale"
        :max="limits.max * scale"
        @update:model-value="updateLimit('min', $event)"
      />
      <NumericField
        label="最大限位"
        size="sm"
        :unit="unit"
        :step="rotating ? 1 : 0.001"
        :model-value="limits.max * scale"
        :min="limits.min * scale"
        @update:model-value="updateLimit('max', $event)"
      />
    </div>
  </div>
</template>
