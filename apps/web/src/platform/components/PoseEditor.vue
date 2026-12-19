<script setup lang="ts">
import { computed } from 'vue'
import type { Pose } from '@edu/contracts'
import { NumericField } from '@edu/ui'
import { clonePose, eulerDegreesFromQuaternion, quaternionFromEulerDegrees } from '../pose'

const props = defineProps<{
  modelValue: Pose
  label?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: Pose]
}>()

const euler = computed(() => eulerDegreesFromQuaternion(props.modelValue.rotation))

function setPosition(axis: 0 | 1 | 2, value: number) {
  const next = clonePose(props.modelValue)
  next.position[axis] = value
  emit('update:modelValue', next)
}

function setRotation(axis: 0 | 1 | 2, value: number) {
  const angles = eulerDegreesFromQuaternion(props.modelValue.rotation)
  angles[axis] = value
  const next = clonePose(props.modelValue)
  next.rotation = quaternionFromEulerDegrees(angles[0], angles[1], angles[2])
  emit('update:modelValue', next)
}
</script>

<template>
  <div class="plat-pose">
    <span v-if="props.label" class="plat-label">{{ props.label }}</span>
    <div class="plat-pose__row">
      <NumericField
        label="位置 X"
        unit="m"
        size="sm"
        :precision="4"
        :step="0.001"
        :model-value="props.modelValue.position[0]"
        @update:model-value="(value) => setPosition(0, value)"
      />
      <NumericField
        label="位置 Y"
        unit="m"
        size="sm"
        :precision="4"
        :step="0.001"
        :model-value="props.modelValue.position[1]"
        @update:model-value="(value) => setPosition(1, value)"
      />
      <NumericField
        label="位置 Z"
        unit="m"
        size="sm"
        :precision="4"
        :step="0.001"
        :model-value="props.modelValue.position[2]"
        @update:model-value="(value) => setPosition(2, value)"
      />
    </div>
    <div class="plat-pose__row">
      <NumericField
        label="旋转 X"
        unit="°"
        size="sm"
        :precision="2"
        :step="1"
        :model-value="euler[0]"
        @update:model-value="(value) => setRotation(0, value)"
      />
      <NumericField
        label="旋转 Y"
        unit="°"
        size="sm"
        :precision="2"
        :step="1"
        :model-value="euler[1]"
        @update:model-value="(value) => setRotation(1, value)"
      />
      <NumericField
        label="旋转 Z"
        unit="°"
        size="sm"
        :precision="2"
        :step="1"
        :model-value="euler[2]"
        @update:model-value="(value) => setRotation(2, value)"
      />
    </div>
  </div>
</template>

<style scoped>
.plat-pose {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.plat-pose__row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
</style>
