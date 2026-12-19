<script setup lang="ts">
import { computed } from 'vue'
import { UiCheckbox } from '@edu/ui'
import type { ProductId } from '@edu/contracts'
import { LAB_PRODUCTS, PRODUCT_META, normalizeLabSelection } from './lib'

const props = defineProps<{
  modelValue: ProductId[]
  entitled: readonly ProductId[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: ProductId[]]
}>()

const visibleLabs = computed(() =>
  LAB_PRODUCTS.filter((id) => props.entitled.includes(id)),
)
const microblocksBlocked = computed(
  () =>
    props.entitled.includes('microblocks-lab') &&
    !props.entitled.includes('esp32-lab'),
)

function isSelected(id: ProductId) {
  return props.modelValue.includes(id)
}

function toggle(id: ProductId, checked: boolean) {
  const next = new Set(props.modelValue)
  if (checked) {
    next.add(id)
    if (id === 'microblocks-lab') next.add('esp32-lab')
  } else {
    next.delete(id)
    if (id === 'esp32-lab') next.delete('microblocks-lab')
  }
  emit('update:modelValue', normalizeLabSelection([...next], props.entitled))
}
</script>

<template>
  <div class="p-role-options p-form-grid--2" role="group" aria-label="实验室">
    <div v-for="id in visibleLabs" :key="id" class="p-role-option">
      <UiCheckbox
        :model-value="isSelected(id)"
        :label="PRODUCT_META[id].label"
        :disabled="id === 'microblocks-lab' && microblocksBlocked"
        @update:model-value="toggle(id, $event)"
      />
      <p v-if="id === 'microblocks-lab' && microblocksBlocked">
        需要同时开通并启用 ESP32 实验室，当前不可选。
      </p>
    </div>
  </div>
  <p v-if="!microblocksBlocked && isSelected('microblocks-lab')" class="p-hint">
    MicroBlocks 需与 ESP32 实验室同时启用；取消 ESP32 时会一并取消 MicroBlocks。
  </p>
  <p v-if="visibleLabs.length > 0 && modelValue.length === 0" class="p-alert is-danger" role="alert">
    请至少选择一个实验室。
  </p>
</template>
