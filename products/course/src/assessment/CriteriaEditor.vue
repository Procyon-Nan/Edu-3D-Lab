<script setup lang="ts">
import { computed, ref } from 'vue'
import type {
  AssetRef,
  Criterion,
  ExperimentDesign,
  Id,
  Target,
} from '@edu/contracts'
import {
  NumericField,
  UiButton,
  UiEmptyState,
  UiInput,
  UiReadonlyHint,
  UiSelect,
  UiSwitch,
  UiTextarea,
  UiToolButton,
} from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import {
  ArrowDown,
  ArrowUp,
  ClipboardCheck,
  Plus,
  Trash2,
} from 'lucide-vue-next'
import type { CriteriaDeviceDefinitions } from '../links/targets'
import {
  cloneTarget,
  resolveDeviceTarget,
  sceneObjectLabel,
  targetKey,
} from '../links/targets'
import {
  availableMetrics,
  metricsForDesign,
  createAutomaticCriterion,
  createManualCriterion,
  defaultCheck,
  depthLabel,
  findMetric,
  listCompatibleTargets,
  validateCriteriaList,
  type CriterionMetricDefinition,
  type CriterionOperator,
} from './criteria'

type AutomaticCriterion = Exclude<Criterion, { kind: 'manual' }>

interface AutomaticRow {
  measurementMetricId: Id
  metric: CriterionMetricDefinition | undefined
  kind: 'design' | 'simulation'
  targetValue: string
  targetOptions: UiSelectOption<string>[]
  metricOptions: UiSelectOption<string>[]
  operatorOptions: UiSelectOption<string>[]
  isBoolean: boolean
  operator: CriterionOperator
  booleanValue: boolean
  numericTarget: number
  numericTolerance: number
  unit: string
  scenarioAssetId: string
  scenarioVersion: string
}

interface CriterionRow {
  criterion: Criterion
  index: number
  automatic: AutomaticRow | null
  issues: string[]
}

const props = withDefaults(
  defineProps<{
    modelValue: readonly Criterion[]
    design: ExperimentDesign
    definitions: CriteriaDeviceDefinitions
    metrics?: readonly CriterionMetricDefinition[]
    readonly?: boolean
  }>(),
  { readonly: false },
)

const emit = defineEmits<{
  'update:modelValue': [value: Criterion[]]
}>()

const metricSelectKey = ref(0)
const createError = ref<string | null>(null)

const OPERATOR_LABELS: Record<CriterionOperator, string> = {
  is: '等于 / 是否',
  lte: '小于等于上限',
  gte: '大于等于下限',
  within: '目标值与容差',
}

const KIND_LABELS: Record<Criterion['kind'], string> = {
  manual: '人工评价',
  design: '设计检查',
  simulation: '仿真测评',
}

const NUMERIC_OPERATORS: readonly CriterionOperator[] = ['lte', 'gte', 'within']

function numericOperatorsOf(metric: CriterionMetricDefinition | undefined): CriterionOperator[] {
  if (!metric) return [...NUMERIC_OPERATORS]
  const allowed = metric.operators.filter((operator) => operator !== 'is')
  return allowed.length > 0 ? allowed : [...NUMERIC_OPERATORS]
}

function isAutomatic(criterion: Criterion): criterion is AutomaticCriterion {
  return criterion.kind !== 'manual'
}

function metricTypeLabel(metric: CriterionMetricDefinition): string {
  const type = metric.valueType === 'boolean'
    ? '布尔'
    : `数值${metric.unit ? ` · ${metric.unit}` : ''}`
  return `${metric.scope === 'simulation' ? '仿真' : '设计'} · ${type}`
}

function missingTargetLabel(target: Target): string {
  const path = target.partPath.length === 0 ? '根设备' : target.partPath.join(' / ')
  return `已失效：${target.deviceId} / ${path}${target.portId ? ` · ${target.portId}` : ''}`
}

const catalog = computed(() => props.metrics ?? metricsForDesign(props.design))
const metricsByDepth = computed(() => availableMetrics(catalog.value, props.design.depth))

const addableMetrics = computed(() =>
  metricsByDepth.value.filter(
    (metric) => listCompatibleTargets(props.design, props.definitions, metric).length > 0,
  ),
)

const addMetricOptions = computed<UiSelectOption<string>[]>(() =>
  addableMetrics.value.map((metric) => ({
    value: metric.id,
    label: `${metric.label}（${metricTypeLabel(metric)}）`,
  })),
)

const catalogNote = computed(() => {
  if (metricsByDepth.value.length === 0) {
    return `当前仿真深度（${depthLabel(props.design.depth)}）没有可用的自动指标。`
  }
  if (addableMetrics.value.length === 0) {
    return '当前设计中的场景对象不匹配可用指标的观察类型。'
  }
  return ''
})

const issuesByIndex = computed(() =>
  validateCriteriaList(props.modelValue, props.design, props.definitions, catalog.value),
)

const totalPoints = computed(() =>
  props.modelValue.reduce(
    (sum, criterion) => (Number.isFinite(criterion.points) ? sum + criterion.points : sum),
    0,
  ),
)

const rows = computed<CriterionRow[]>(() =>
  props.modelValue.map((criterion, index) => {
    const issues = issuesByIndex.value.get(index) ?? []
    if (!isAutomatic(criterion)) {
      return { criterion, index, automatic: null, issues }
    }
    const metric = findMetric(catalog.value, criterion.measurement.metricId)
    const compatible = listCompatibleTargets(props.design, props.definitions, metric)
    const targetValue = targetKey(criterion.measurement.object)
    const targetOptions: UiSelectOption<string>[] = compatible.map((option) => ({
      value: option.key,
      label: sceneObjectLabel(option),
    }))
    if (!targetOptions.some((option) => option.value === targetValue)) {
      targetOptions.unshift({
        value: targetValue,
        label: missingTargetLabel(criterion.measurement.object),
      })
    }

    const metricOptions: UiSelectOption<string>[] = metricsByDepth.value.map((item) => ({
      value: item.id,
      label: `${item.label}（${metricTypeLabel(item)}）`,
    }))
    if (!metricOptions.some((option) => option.value === criterion.measurement.metricId)) {
      const label = metric
        ? `${metric.label}（${metricTypeLabel(metric)} · 当前深度不可用）`
        : `未登记指标：${criterion.measurement.metricId}`
      metricOptions.unshift({ value: criterion.measurement.metricId, label })
    }

    const check = criterion.check
    const isBoolean = metric ? metric.valueType === 'boolean' : check.operator === 'is'
    const numericAllowed = numericOperatorsOf(metric)
    const operatorOptions: UiSelectOption<string>[] = numericAllowed.map((operator) => ({
      value: operator,
      label: OPERATOR_LABELS[operator],
    }))
    if (check.operator !== 'is' && !operatorOptions.some((option) => option.value === check.operator)) {
      operatorOptions.push({
        value: check.operator,
        label: `${OPERATOR_LABELS[check.operator]}（不可用）`,
      })
    }
    const unit = metric?.unit ?? (check.operator === 'is' ? '' : check.unit)

    const automatic: AutomaticRow = {
      measurementMetricId: criterion.measurement.metricId,
      metric,
      kind: criterion.kind,
      targetValue,
      targetOptions,
      metricOptions,
      operatorOptions,
      isBoolean,
      operator: check.operator,
      booleanValue: check.operator === 'is' ? check.target : false,
      numericTarget: check.operator === 'is' ? 0 : check.target,
      numericTolerance: check.operator === 'within' ? check.tolerance : 0,
      unit,
      scenarioAssetId: criterion.kind === 'simulation' ? criterion.scenario.assetId : '',
      scenarioVersion: criterion.kind === 'simulation' ? criterion.scenario.version : '',
    }
    return { criterion, index, automatic, issues }
  }),
)

function replaceCriterion(index: number, criterion: Criterion): void {
  const next = [...props.modelValue]
  next[index] = criterion
  emit('update:modelValue', next)
}

function addManual(): void {
  emit('update:modelValue', [...props.modelValue, createManualCriterion(props.modelValue)])
}

function onPickMetric(metricId: string): void {
  const metric = metricsByDepth.value.find((item) => item.id === metricId)
  if (!metric) return
  const created = createAutomaticCriterion(
    metric,
    props.modelValue,
    props.design,
    props.definitions,
  )
  metricSelectKey.value += 1
  if (!created) {
    createError.value = '当前设计中没有适用于该指标的观察对象。'
    return
  }
  createError.value = null
  emit('update:modelValue', [...props.modelValue, created])
}

function updateDescription(index: number, description: string): void {
  const criterion = props.modelValue[index]
  if (!criterion) return
  replaceCriterion(index, { ...criterion, description })
}

function updatePoints(index: number, points: number): void {
  const criterion = props.modelValue[index]
  if (!criterion) return
  replaceCriterion(index, { ...criterion, points })
}

function removeCriterion(index: number): void {
  emit(
    'update:modelValue',
    props.modelValue.filter((_, itemIndex) => itemIndex !== index),
  )
}

function moveCriterion(index: number, delta: -1 | 1): void {
  const nextIndex = index + delta
  if (nextIndex < 0 || nextIndex >= props.modelValue.length) return
  const next = [...props.modelValue]
  const [item] = next.splice(index, 1)
  if (!item) return
  next.splice(nextIndex, 0, item)
  emit('update:modelValue', next)
}

function automaticOf(row: CriterionRow): AutomaticCriterion | null {
  return isAutomatic(row.criterion) ? row.criterion : null
}

function onTargetChange(row: CriterionRow, key: string): void {
  const criterion = automaticOf(row)
  if (!criterion || !row.automatic) return
  const options = listCompatibleTargets(
    props.design,
    props.definitions,
    row.automatic.metric,
  )
  const selected = options.find((option) => option.key === key)
  if (!selected) return
  replaceCriterion(row.index, {
    ...criterion,
    measurement: {
      ...criterion.measurement,
      object: cloneTarget(selected.target),
    },
  })
}

function onMetricChange(row: CriterionRow, metricId: string): void {
  const criterion = automaticOf(row)
  if (!criterion) return
  const metric = findMetric(catalog.value, metricId)
  if (!metric) return
  if (metric.id === criterion.measurement.metricId && criterion.kind === metric.scope) return

  const currentResolution = resolveDeviceTarget(
    props.design,
    criterion.measurement.object,
    props.definitions,
  )
  const compatible = listCompatibleTargets(props.design, props.definitions, metric)
  const keepCurrent =
    currentResolution.ok &&
    metric.targetKinds.includes(currentResolution.kind)
  const target = cloneTarget(keepCurrent || !compatible[0] ? criterion.measurement.object : compatible[0].target)

  const base = {
    id: criterion.id,
    description: criterion.description,
    points: criterion.points,
    measurement: { object: target, metricId: metric.id },
    check: defaultCheck(metric),
  }
  if (metric.scope === 'simulation') {
    replaceCriterion(row.index, {
      ...base,
      kind: 'simulation',
      scenario: { assetId: metric.scenario.assetId, version: metric.scenario.version },
    })
  } else {
    replaceCriterion(row.index, { ...base, kind: 'design' })
  }
}

function onBooleanCheck(row: CriterionRow, checked: boolean): void {
  const criterion = automaticOf(row)
  if (!criterion) return
  replaceCriterion(row.index, {
    ...criterion,
    check: { operator: 'is', target: checked },
  })
}

function onOperatorChange(row: CriterionRow, operator: string): void {
  const criterion = automaticOf(row)
  if (!criterion || !row.automatic) return
  if (operator !== 'lte' && operator !== 'gte' && operator !== 'within') return
  const current = criterion.check
  const previousUnit = current.operator === 'is' ? '' : current.unit
  const unit = row.automatic.metric === undefined ? previousUnit : (row.automatic.metric.unit ?? '')
  const target = current.operator === 'is' ? 0 : current.target
  if (operator === 'within') {
    const tolerance = current.operator === 'within' ? current.tolerance : 0
    replaceCriterion(row.index, {
      ...criterion,
      check: { operator, target, tolerance, unit },
    })
    return
  }
  replaceCriterion(row.index, {
    ...criterion,
    check: { operator, target, unit },
  })
}

function onCheckNumber(row: CriterionRow, field: 'target' | 'tolerance', value: number): void {
  const criterion = automaticOf(row)
  if (!criterion) return
  const current = criterion.check
  if (current.operator === 'is') return
  const unit =
    row.automatic?.metric !== undefined
      ? (row.automatic.metric.unit ?? '')
      : current.unit
  if (field === 'tolerance') {
    if (current.operator !== 'within') return
    replaceCriterion(row.index, {
      ...criterion,
      check: { ...current, tolerance: value, unit },
    })
    return
  }
  if (current.operator === 'within') {
    replaceCriterion(row.index, {
      ...criterion,
      check: { ...current, target: value, unit },
    })
    return
  }
  replaceCriterion(row.index, {
    ...criterion,
    check: { operator: current.operator, target: value, unit },
  })
}

function onScenarioChange(row: CriterionRow, field: 'assetId' | 'version', value: string): void {
  const criterion = automaticOf(row)
  if (!criterion || criterion.kind !== 'simulation') return
  const scenario: AssetRef =
    field === 'assetId'
      ? { assetId: value, version: criterion.scenario.version }
      : { assetId: criterion.scenario.assetId, version: value }
  replaceCriterion(row.index, { ...criterion, scenario })
}
</script>

<template>
  <div class="criteria-editor">
    <UiReadonlyHint
      v-if="readonly"
      label="只读"
      message="当前模板处于只读状态，评分项不可修改。"
    />

    <div class="criteria-toolbar">
      <div class="criteria-add-auto">
        <UiSelect
          v-if="metrics !== undefined"
          :key="metricSelectKey"
          :model-value="''"
          :options="addMetricOptions"
          label="添加自动评分项"
          :placeholder="addMetricOptions.length > 0 ? '选择平台指标…' : '无可用指标'"
          :disabled="readonly || addMetricOptions.length === 0"
          size="sm"
          @update:model-value="onPickMetric"
        />
        <p v-if="catalogNote" class="criteria-catalog-note">{{ catalogNote }}</p>
      </div>
      <UiButton variant="secondary" size="sm" :disabled="readonly" @click="addManual">
        <Plus :size="14" aria-hidden="true" />
        添加人工评价项
      </UiButton>
    </div>

    <p v-if="createError" class="criteria-alert" role="alert">{{ createError }}</p>

    <UiEmptyState
      v-if="modelValue.length === 0"
      title="尚未配置评分项"
      description="从平台指标添加自动检查，或添加人工评价项记录主观任务。"
      :icon="ClipboardCheck"
    />

    <div v-else class="criteria-list">
      <article
        v-for="row in rows"
        :key="`${row.criterion.id}:${row.index}`"
        class="criteria-card"
        :class="{ 'is-invalid': row.issues.length > 0 }"
      >
        <header class="criteria-card-head">
          <div class="criteria-card-title">
            <span class="criteria-index">{{ row.index + 1 }}</span>
            <span class="criteria-kind" :class="`is-${row.criterion.kind}`">
              {{ KIND_LABELS[row.criterion.kind] }}
            </span>
            <code class="criteria-id">{{ row.criterion.id }}</code>
          </div>
          <div class="criteria-card-actions">
            <UiToolButton
              label="上移评分项"
              size="sm"
              :disabled="readonly || row.index === 0"
              @click="moveCriterion(row.index, -1)"
            >
              <ArrowUp :size="14" aria-hidden="true" />
            </UiToolButton>
            <UiToolButton
              label="下移评分项"
              size="sm"
              :disabled="readonly || row.index === modelValue.length - 1"
              @click="moveCriterion(row.index, 1)"
            >
              <ArrowDown :size="14" aria-hidden="true" />
            </UiToolButton>
            <UiToolButton
              label="删除评分项"
              size="sm"
              :disabled="readonly"
              @click="removeCriterion(row.index)"
            >
              <Trash2 :size="14" aria-hidden="true" />
            </UiToolButton>
          </div>
        </header>

        <div class="criteria-base-grid">
          <UiTextarea
            label="评分说明"
            :model-value="row.criterion.description"
            placeholder="说明本项评价目标或主观任务要求"
            :rows="2"
            :disabled="readonly"
            @update:model-value="updateDescription(row.index, $event)"
          />
          <NumericField
            label="分值"
            :model-value="row.criterion.points"
            size="sm"
            :readonly="readonly"
            :disabled="readonly"
            @update:model-value="updatePoints(row.index, $event)"
          />
        </div>

        <template v-if="row.automatic">
          <div class="criteria-grid criteria-grid--two">
            <UiSelect
              v-if="metrics !== undefined"
              label="测量指标"
              :model-value="row.automatic.measurementMetricId"
              :options="row.automatic.metricOptions"
              :disabled="readonly"
              @update:model-value="onMetricChange(row, $event)"
            />
            <UiInput
              v-else
              label="测量指标"
              :model-value="row.automatic.measurementMetricId"
              readonly
            />
            <UiSelect
              label="观察对象"
              :model-value="row.automatic.targetValue"
              :options="row.automatic.targetOptions"
              :disabled="readonly"
              @update:model-value="onTargetChange(row, $event)"
            />
          </div>

          <div v-if="row.automatic.isBoolean" class="criteria-check">
            <UiSwitch
              label="期望结果（是 / 否）"
              :model-value="row.automatic.booleanValue"
              :disabled="readonly"
              @update:model-value="onBooleanCheck(row, $event)"
            />
          </div>
          <div v-else class="criteria-grid criteria-grid--check">
            <UiSelect
              label="比较方式"
              :model-value="row.automatic.operator"
              :options="row.automatic.operatorOptions"
              placeholder="选择比较方式"
              :disabled="readonly"
              @update:model-value="onOperatorChange(row, $event)"
            />
            <NumericField
              v-if="row.automatic.operator !== 'is'"
              label="目标值"
              :model-value="row.automatic.numericTarget"
              :unit="row.automatic.unit"
              size="sm"
              :readonly="readonly"
              :disabled="readonly"
              @update:model-value="onCheckNumber(row, 'target', $event)"
            />
            <NumericField
              v-if="row.automatic.operator === 'within'"
              label="容差"
              :model-value="row.automatic.numericTolerance"
              :min="0"
              :unit="row.automatic.unit"
              size="sm"
              :readonly="readonly"
              :disabled="readonly"
              @update:model-value="onCheckNumber(row, 'tolerance', $event)"
            />
          </div>

          <div v-if="row.automatic.kind === 'simulation'" class="criteria-scenario">
            <template v-if="row.automatic.metric">
              <span class="criteria-meta-label">仿真场景</span>
              <span>循迹小车 · {{ row.automatic.scenarioVersion }}</span>
            </template>
            <div v-else class="criteria-grid criteria-grid--two">
              <UiInput
                label="场景资产 ID"
                :model-value="row.automatic.scenarioAssetId"
                :readonly="readonly"
                :disabled="readonly"
                @update:model-value="onScenarioChange(row, 'assetId', $event)"
              />
              <UiInput
                label="场景版本"
                :model-value="row.automatic.scenarioVersion"
                :readonly="readonly"
                :disabled="readonly"
                @update:model-value="onScenarioChange(row, 'version', $event)"
              />
            </div>
          </div>
        </template>

        <div v-if="row.issues.length > 0" class="criteria-issues" role="alert">
          <p v-for="(issue, issueIndex) in row.issues" :key="issueIndex" class="criteria-issue">
            {{ issue }}
          </p>
        </div>
      </article>
    </div>

    <footer v-if="modelValue.length > 0" class="criteria-footer">
      共 {{ modelValue.length }} 项 · 合计 {{ totalPoints }} 分
    </footer>
  </div>
</template>

<style scoped>
.criteria-editor {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-3);
  width: 100%;
  min-width: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-md);
}

.criteria-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--ui-space-2);
}

.criteria-add-auto {
  flex: 1 1 140px;
  min-width: 0;
}

.criteria-catalog-note {
  margin: 0;
  padding: var(--ui-space-2) var(--ui-space-3);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
  line-height: 1.5;
}

.criteria-alert {
  margin: 0;
  padding: var(--ui-space-2) var(--ui-space-3);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-sm);
}

.criteria-list {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-3);
}

.criteria-card {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-3);
  padding: var(--ui-space-3);
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-lg);
  background: var(--ui-color-surface);
  box-shadow: var(--ui-shadow-sm);
  transition: border-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.criteria-card.is-invalid {
  border-color: var(--ui-color-danger);
}

.criteria-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ui-space-2);
  min-width: 0;
}

.criteria-card-title {
  display: flex;
  align-items: center;
  gap: var(--ui-space-2);
  min-width: 0;
}

.criteria-index {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex: none;
  border-radius: 50%;
  background: var(--ui-color-accent-soft);
  color: var(--ui-color-accent);
  font-size: var(--ui-font-size-sm);
  font-weight: 650;
}

.criteria-kind {
  flex: none;
  padding: 2px 7px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}

.criteria-kind.is-design {
  background: var(--ui-color-accent-soft);
  color: var(--ui-color-accent);
}

.criteria-kind.is-simulation {
  background: var(--ui-color-success-soft);
  color: var(--ui-color-success);
}

.criteria-kind.is-manual {
  background: var(--ui-color-warning-soft);
  color: var(--ui-color-warning);
}

.criteria-id {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-color-text-muted);
  font-family: var(--ui-font-mono);
  font-size: var(--ui-font-size-xs);
}

.criteria-card-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

.criteria-base-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(82px, 0.32fr);
  align-items: start;
  gap: var(--ui-space-2);
}

.criteria-grid {
  display: grid;
  gap: var(--ui-space-2);
  align-items: start;
}

.criteria-grid--two {
  grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));
}

.criteria-grid--check {
  grid-template-columns: repeat(auto-fit, minmax(112px, 1fr));
}

.criteria-check {
  display: flex;
  align-items: center;
  min-height: var(--ui-control-height-md);
}

.criteria-scenario {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ui-space-2);
  padding: var(--ui-space-2) var(--ui-space-3);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
}

.criteria-scenario code {
  color: var(--ui-color-text);
  font-family: var(--ui-font-mono);
  font-size: var(--ui-font-size-sm);
  overflow-wrap: anywhere;
}

.criteria-meta-label {
  color: var(--ui-color-text-muted);
}

.criteria-issues {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--ui-space-2) var(--ui-space-3);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-danger-soft);
}

.criteria-issue {
  margin: 0;
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-sm);
  line-height: 1.45;
}

.criteria-footer {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
  text-align: right;
}
</style>
