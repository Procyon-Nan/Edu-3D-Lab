<script setup lang="ts">
import { computed } from 'vue'
import { NumericField } from '@edu/ui'
import type { JointLimits, JointTargets } from './config'
import { degToRad, radToDeg } from '../shared/geometry'

interface Props {
  label: string
  target: JointTargets
  limits: JointLimits | null
  disabled: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  'update:target': [value: JointTargets]
}>()

interface NumericBindings {
  modelValue: number
  label: string
  unit: string
  min?: number
  max?: number
  step: number
  precision: number
  size: 'sm'
  stepper: boolean
  disabled: boolean
}

function buildBindings(
  modelValue: number,
  label: string,
  unit: string,
  step: number,
  min: number | undefined,
  max: number | undefined,
): NumericBindings {
  const bindings: NumericBindings = {
    modelValue,
    label,
    unit,
    step,
    precision: 1,
    size: 'sm',
    stepper: true,
    disabled: props.disabled,
  }
  if (min !== undefined) bindings.min = min
  if (max !== undefined) bindings.max = max
  return bindings
}

const baseBindings = computed(() =>
  buildBindings(
    radToDeg(props.target.baseRad),
    '底座 joint-base',
    '°',
    5,
    props.limits ? radToDeg(props.limits.baseMinRad) : undefined,
    props.limits ? radToDeg(props.limits.baseMaxRad) : undefined,
  ),
)

const shoulderBindings = computed(() =>
  buildBindings(
    radToDeg(props.target.shoulderRad),
    '肩部 joint-shoulder',
    '°',
    5,
    props.limits ? radToDeg(props.limits.shoulderMinRad) : undefined,
    props.limits ? radToDeg(props.limits.shoulderMaxRad) : undefined,
  ),
)

const elbowBindings = computed(() =>
  buildBindings(
    radToDeg(props.target.elbowRad),
    '肘部 joint-elbow',
    '°',
    5,
    props.limits ? radToDeg(props.limits.elbowMinRad) : undefined,
    props.limits ? radToDeg(props.limits.elbowMaxRad) : undefined,
  ),
)

const gripperBindings = computed(() =>
  buildBindings(
    props.target.gripperOpeningM * 1000,
    '夹爪 gripperOpeningM',
    'mm',
    5,
    props.limits ? props.limits.gripperMinM * 1000 : undefined,
    props.limits ? props.limits.gripperMaxM * 1000 : undefined,
  ),
)

function update(patch: Partial<JointTargets>): void {
  emit('update:target', {
    baseRad: patch.baseRad ?? props.target.baseRad,
    shoulderRad: patch.shoulderRad ?? props.target.shoulderRad,
    elbowRad: patch.elbowRad ?? props.target.elbowRad,
    gripperOpeningM: patch.gripperOpeningM ?? props.target.gripperOpeningM,
  })
}
</script>

<template>
  <div class="joint-targets">
    <NumericField
      v-bind="baseBindings"
      @update:model-value="update({ baseRad: degToRad($event) })"
    />
    <NumericField
      v-bind="shoulderBindings"
      @update:model-value="update({ shoulderRad: degToRad($event) })"
    />
    <NumericField
      v-bind="elbowBindings"
      @update:model-value="update({ elbowRad: degToRad($event) })"
    />
    <NumericField
      v-bind="gripperBindings"
      @update:model-value="update({ gripperOpeningM: $event / 1000 })"
    />
  </div>
</template>

<style scoped>
.joint-targets {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--ui-space-2);
}
</style>
