<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ColliderSpec, Vec3 } from '@edu/contracts'
import { Plus, Trash2 } from 'lucide-vue-next'
import {
  NumericField,
  UiButton,
  UiCheckbox,
  UiSelect,
  UiSwitch,
} from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import PoseEditor from './PoseEditor.vue'
import { identityPose } from '../pose'
import { cloneValue, nextLocalId } from '../shared'

type ColliderShape = ColliderSpec['shape']
type ShapeKind = ColliderShape['kind']
type CylinderAxis = Extract<ColliderShape, { kind: 'cylinder' }>['axis']

const MIN_DIMENSION_M = 0.000001

const shapeOptions: readonly UiSelectOption<ShapeKind>[] = [
  { value: 'box', label: '盒体' },
  { value: 'cylinder', label: '圆柱' },
  { value: 'sphere', label: '球体' },
]

const axisOptions: readonly UiSelectOption<CylinderAxis>[] = [
  { value: 'x', label: 'X 轴' },
  { value: 'y', label: 'Y 轴' },
  { value: 'z', label: 'Z 轴' },
]

const props = defineProps<{
  defaults: readonly ColliderSpec[]
  material: { friction: number; restitution: number }
  modelValue: ColliderSpec[] | undefined
  preview: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: ColliderSpec[] | undefined]
  'update:preview': [value: boolean]
}>()

const items = computed<readonly ColliderSpec[]>(() => props.modelValue ?? props.defaults)
const isCustom = computed(() => props.modelValue !== undefined)
const selectedId = ref<string | null>(null)
const selected = computed(() => items.value.find(item => item.id === selectedId.value))
const axes = ['X', 'Y', 'Z'] as const
const coefficients = [
  { key: 'friction', label: '摩擦系数' },
  { key: 'restitution', label: '回弹系数', max: 1 },
] as const

function updateSelected(update: (collider: ColliderSpec) => void) {
  const next = cloneValue([...items.value])
  update(next.find(item => item.id === selectedId.value)!)
  emit('update:modelValue', next)
}

function addCollider() {
  const id = nextLocalId('collider', [...props.defaults, ...items.value].map(item => item.id))
  const collider: ColliderSpec = {
    id,
    shape: { kind: 'box', size: [0.05, 0.05, 0.05] },
    local: identityPose(),
  }
  emit('update:modelValue', [...items.value, collider])
  selectedId.value = id
}

function removeCollider(id: string) {
  emit('update:modelValue', items.value.filter(item => item.id !== id))
  if (selectedId.value === id) selectedId.value = null
}

function restoreDefaults() {
  selectedId.value = null
  emit('update:modelValue', undefined)
}

function setShapeKind(kind: ShapeKind) {
  updateSelected(collider => {
    const { shape } = collider
    if (shape.kind === kind) return
    const size = shapeExtents(shape)
    if (kind === 'box') {
      collider.shape = { kind, size }
    } else if (kind === 'sphere') {
      collider.shape = { kind, radius: Math.min(...size) / 2 }
    } else {
      const height = Math.max(...size)
      const axis = size.indexOf(height)
      const radius = Math.min(...size.filter((_, index) => index !== axis)) / 2
      collider.shape = { kind, axis: axisOptions[axis].value, radius, height }
    }
  })
}

function setBoxSize(axis: number, value: number) {
  updateSelected(({ shape }) => {
    if (shape.kind === 'box') shape.size[axis] = value
  })
}

function setRadius(radius: number) {
  updateSelected(({ shape }) => {
    if (shape.kind !== 'box') shape.radius = radius
  })
}

function setCylinder(change: { axis: CylinderAxis } | { height: number }) {
  updateSelected(({ shape }) => {
    if (shape.kind === 'cylinder') Object.assign(shape, change)
  })
}

function setCoefficient(key: 'friction' | 'restitution', value: number | undefined) {
  updateSelected(collider => {
    if (value === undefined) delete collider[key]
    else collider[key] = value
  })
}

function shapeExtents(shape: ColliderShape): Vec3 {
  if (shape.kind === 'box') {
    return [shape.size[0], shape.size[1], shape.size[2]]
  }
  const diameter = shape.radius * 2
  if (shape.kind === 'sphere') {
    return [diameter, diameter, diameter]
  }
  if (shape.axis === 'x') return [shape.height, diameter, diameter]
  if (shape.axis === 'y') return [diameter, shape.height, diameter]
  return [diameter, diameter, shape.height]
}

function formatLength(value: number): string {
  return String(Number(value.toFixed(6)))
}

function shapeSummary(shape: ColliderShape): string {
  if (shape.kind === 'box') {
    const [x, y, z] = shape.size
    return `盒体 ${formatLength(x)}×${formatLength(y)}×${formatLength(z)} m`
  }
  if (shape.kind === 'cylinder') {
    return `圆柱 r=${formatLength(shape.radius)} h=${formatLength(shape.height)} m · ${shape.axis.toUpperCase()} 轴`
  }
  return `球体 r=${formatLength(shape.radius)} m`
}
</script>

<template>
  <div class="plat-stack plat-stack--sm">
    <div class="plat-row plat-row--between">
      <div class="plat-row">
        <span class="plat-label">碰撞体（{{ items.length }}）</span>
        <span class="plat-chip" :class="{ 'plat-chip--accent': isCustom }">
          {{ isCustom ? '自定义' : '默认' }}
        </span>
      </div>
      <UiSwitch
        :model-value="props.preview"
        label="显示轮廓"
        @update:model-value="emit('update:preview', $event)"
      />
    </div>

    <p v-if="props.preview" class="plat-caption">青色轮廓参与碰撞，橙色轮廓仅检测物体进入和离开。</p>

    <div class="plat-row plat-row--wrap">
      <UiButton variant="secondary" size="sm" @click="addCollider">
        <Plus :size="14" aria-hidden="true" />
        添加碰撞体
      </UiButton>
      <UiButton
        variant="ghost"
        size="sm"
        :disabled="props.modelValue === undefined"
        @click="restoreDefaults"
      >
        恢复默认
      </UiButton>
    </div>

    <div v-if="items.length > 0" class="plat-stack plat-stack--sm">
      <div v-for="item in items" :key="item.id" class="plat-row">
        <UiButton
          variant="secondary"
          size="sm"
          block
          align="start"
          multiline
          :pressed="item.id === selectedId"
          @click="selectedId = item.id === selectedId ? null : item.id"
        >
          {{ item.id }} · {{ shapeSummary(item.shape) }}
        </UiButton>
        <UiButton
          variant="ghost"
          size="sm"
          icon-only
          aria-label="删除碰撞体"
          title="删除碰撞体"
          :disabled="items.length <= 1"
          @click="removeCollider(item.id)"
        >
          <Trash2 :size="14" aria-hidden="true" />
        </UiButton>
      </div>
    </div>

    <div v-if="selected" class="plat-stack plat-stack--sm">
      <div class="plat-row plat-row--between">
        <span class="plat-label">编辑碰撞体</span>
        <code class="plat-code">{{ selected.id }}</code>
      </div>

      <UiSelect
        :model-value="selected.shape.kind"
        label="形状"
        :options="shapeOptions"
        size="sm"
        @update:model-value="setShapeKind"
      />

      <div v-if="selected.shape.kind === 'box'" class="plat-form-grid plat-form-grid--3">
        <NumericField
          v-for="(axis, index) in axes"
          :key="axis"
          :label="'尺寸 ' + axis"
          unit="m"
          size="sm"
          :min="MIN_DIMENSION_M"
          :step="0.001"
          :model-value="selected.shape.size[index]"
          @update:model-value="setBoxSize(index, $event)"
        />
      </div>
      <div v-else class="plat-form-grid">
        <NumericField
          label="半径"
          unit="m"
          size="sm"
          :min="MIN_DIMENSION_M"
          :step="0.001"
          :model-value="selected.shape.radius"
          @update:model-value="setRadius"
        />
        <template v-if="selected.shape.kind === 'cylinder'">
          <NumericField
            label="高度"
            unit="m"
            size="sm"
            :min="MIN_DIMENSION_M"
            :step="0.001"
            :model-value="selected.shape.height"
            @update:model-value="setCylinder({ height: $event })"
          />
          <UiSelect
            label="轴向"
            :model-value="selected.shape.axis"
            :options="axisOptions"
            size="sm"
            @update:model-value="setCylinder({ axis: $event })"
          />
        </template>
      </div>

      <PoseEditor
        :model-value="selected.local"
        label="局部位姿"
        @update:model-value="value => updateSelected(collider => { collider.local = value })"
      />

      <UiCheckbox
        :model-value="selected.sensor === true"
        label="传感器（仅检测）"
        @update:model-value="value => updateSelected(collider => { collider.sensor = value })"
      />

      <div class="plat-form-grid">
        <div v-for="field in coefficients" :key="field.key" class="plat-stack plat-stack--sm">
          <UiCheckbox
            :model-value="selected[field.key] !== undefined"
            :label="'指定' + field.label"
            @update:model-value="setCoefficient(field.key, $event ? material[field.key] : undefined)"
          />
          <NumericField
            v-if="selected[field.key] !== undefined"
            :label="field.label"
            size="sm"
            :min="0"
            v-bind="'max' in field ? { max: field.max } : {}"
            :step="0.05"
            :model-value="selected[field.key]!"
            @update:model-value="setCoefficient(field.key, $event)"
          />
          <span v-else class="plat-caption">材料默认值 {{ material[field.key] }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
