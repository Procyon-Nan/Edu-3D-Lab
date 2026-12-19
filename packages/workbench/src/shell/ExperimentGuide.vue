<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowRight, BookOpen, Check, NotebookPen } from 'lucide-vue-next'
import { SignalReadout, UiButton, UiEmptyState } from '@edu/ui'
import type { CourseStep, Id, Sample } from '@edu/contracts'
import type { WorkbenchInstance } from '../state'
import type { ChannelInfo } from '../debug/signal-labels'
import {
  buildChannelCatalog,
  formatChannelReading,
  recommendDefaultChannels,
} from '../debug/signal-labels'
import { errorMessage, formatReadingValue, formatSimulationClock } from '../format'

const props = defineProps<{ instance: WorkbenchInstance }>()
const emit = defineEmits<{ record: [] }>()

const state = props.instance.state
const ctx = props.instance.ctx

const activeStep = ref(0)
const completed = ref(0)
const openingExperiment = ref(false)
const readingChannelIds = ref<Id[]>([])

const steps = computed(() => state.guideSteps)
const currentStep = computed<CourseStep | null>(() => steps.value[activeStep.value] ?? null)
const progress = computed(() => `${completed.value} / ${steps.value.length}`)
const readingTime = computed(() => (state.lastRun ? state.lastRunTime : state.signalTime))

const catalog = computed<ChannelInfo[]>(() =>
  buildChannelCatalog(state.channelIds, state.channelUnits, {
    design: state.design,
    definitions: ctx.definitions.list(),
  }),
)

const catalogById = computed(() => {
  const map = new Map<Id, ChannelInfo>()
  for (const info of catalog.value) map.set(info.id, info)
  return map
})

function refreshReadingChannels(): void {
  const valid = new Set<Id>()
  for (const reading of state.signals) {
    if (reading.sample.valid) valid.add(reading.channelId)
  }
  readingChannelIds.value = recommendDefaultChannels(catalog.value, {
    isValid: (id) => valid.has(id),
    max: 3,
  })
}

watch(
  () => state.runId,
  () => {
    readingChannelIds.value = []
  },
)

watch(catalog, refreshReadingChannels, { immediate: true })

watch(
  () => state.dataVersion,
  () => {
    if (state.signals.length === 0 || readingChannelIds.value.length > 0) return
    refreshReadingChannels()
  },
)

function formatterFor(info: ChannelInfo): (value: number) => string {
  if (info.kind === 'industrial-sorting' && info.id.startsWith('industrial-sorting:held:')) {
    return (value) => (value !== 0 ? '已夹持' : '未夹持')
  }
  if (info.kind === 'digital' || info.quantity === 'digital') {
    return (value) => (value !== 0 ? '高' : '低')
  }
  return (value) => formatReadingValue(value)
}

const readings = computed(() => {
  const infos: ChannelInfo[] = []
  const map = catalogById.value
  for (const id of readingChannelIds.value) {
    const info = map.get(id)
    if (info) infos.push(info)
  }
  const wanted = new Set(infos.map((info) => info.id))
  const samples = new Map<Id, Sample>()
  for (const reading of state.signals) {
    if (wanted.has(reading.channelId)) samples.set(reading.channelId, reading.sample)
  }
  return infos.map((info, index) => {
    const sample = samples.get(info.id)
    const display = formatChannelReading(info, sample)
    const missing = display.missing
    return {
      id: info.id,
      label: missing ? `${info.label}（缺测）` : info.label,
      value: !missing && sample !== undefined && sample.valid ? sample.value : null,
      unit: display.unit,
      channel: index,
      format: formatterFor(info),
    }
  })
})

const readingsHint = computed(() =>
  state.channelIds.length > 0 ? '暂无有效读数' : '暂无读数',
)

function presentActiveStep(): void {
  if (!state.viewReady) return
  const step = currentStep.value
  if (!step) {
    props.instance.applyGuideStep(null)
    return
  }
  try {
    props.instance.applyGuideStep(step)
  } catch (error) {
    props.instance.notify(errorMessage(error), 'error')
  }
}

function activateStep(index: number): void {
  if (index < 0 || index >= steps.value.length) return
  activeStep.value = index
  presentActiveStep()
}

function advance(): void {
  if (steps.value.length === 0) return
  if (activeStep.value >= steps.value.length - 1) {
    if (completed.value < steps.value.length) completed.value = steps.value.length
    emit('record')
    return
  }
  if (activeStep.value === completed.value) {
    completed.value = Math.min(steps.value.length, completed.value + 1)
  }
  activateStep(activeStep.value + 1)
}

async function openExperiment(): Promise<void> {
  const step = currentStep.value
  if (!step?.experiment || openingExperiment.value) return
  openingExperiment.value = true
  try {
    await ctx.teaching.openExperiment(step.experiment)
  } catch (error) {
    props.instance.notify(errorMessage(error), 'error')
  } finally {
    openingExperiment.value = false
  }
}

onMounted(() => {
  if (state.viewReady) presentActiveStep()
})

watch(
  () => state.viewReady,
  (ready) => {
    if (ready) presentActiveStep()
  },
)

watch(steps, () => {
  activeStep.value = 0
  completed.value = 0
  if (state.viewReady) presentActiveStep()
})

onBeforeUnmount(() => {
  props.instance.applyGuideStep(null)
})
</script>

<template>
  <div class="wb-guide">
    <UiEmptyState
      v-if="steps.length === 0"
      title="暂无实验步骤"
      description="当前项目未提供实验指导步骤。"
      :icon="BookOpen"
    />
    <template v-else>
      <div class="wb-steps">
        <div class="wb-progress">
          <span>任务进度</span>
          <strong>{{ progress }}</strong>
        </div>
        <div class="wb-segments" aria-hidden="true">
          <i
            v-for="(step, index) in steps"
            :key="step.id"
            :class="{ 'is-done': index < completed }"
          ></i>
        </div>
        <article
          v-for="(step, index) in steps"
          :key="step.id"
          class="wb-step"
          :class="{ 'is-current': index === activeStep, 'is-done': index < completed }"
        >
          <button
            type="button"
            class="wb-step-heading"
            :disabled="index > completed"
            :aria-expanded="index === activeStep"
            @click="activateStep(index)"
          >
            <i class="wb-step-index">
              <Check v-if="index < completed" :size="14" :stroke-width="3" />
              <template v-else>{{ index + 1 }}</template>
            </i>
            <span class="wb-step-title">{{ step.text }}</span>
          </button>
          <div v-if="index === activeStep" class="wb-step-detail">
            <div v-if="step.experiment" class="wb-step-action">
              <UiButton
                variant="secondary"
                size="sm"
                :loading="openingExperiment"
                @click="openExperiment"
              >
                打开关联实验
              </UiButton>
            </div>
            <div class="wb-readings">
              <label class="wb-readings-label">
                <span>{{ state.lastRun ? '上次读数' : '当前读数' }}</span>
                <span class="wb-readings-time">{{ formatSimulationClock(readingTime) }}</span>
              </label>
              <div v-if="readings.length > 0" class="wb-readings-list">
                <SignalReadout
                  v-for="reading in readings"
                  :key="reading.id"
                  :label="reading.label"
                  :value="reading.value"
                  :unit="reading.unit"
                  :channel="reading.channel"
                  :format="reading.format"
                />
              </div>
              <p v-else class="wb-hint">{{ readingsHint }}</p>
            </div>
          </div>
        </article>
      </div>
      <div class="wb-next">
        <UiButton variant="primary" block @click="advance">
          <template v-if="activeStep >= steps.length - 1">
            <NotebookPen :size="15" aria-hidden="true" />
            记录本次结果
          </template>
          <template v-else>
            下一步
            <ArrowRight :size="16" aria-hidden="true" />
          </template>
        </UiButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.wb-guide {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}

.wb-steps {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 16px 20px 0;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.wb-progress {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
}

.wb-progress strong {
  color: var(--ui-color-accent);
  font-weight: 650;
}

.wb-segments {
  display: flex;
  gap: 4px;
  margin: 10px 0 20px;
}

.wb-segments i {
  flex: 1;
  height: 4px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-strong);
  transition: background-color var(--ui-duration-base) var(--ui-ease-standard);
}

.wb-segments i.is-done {
  background: var(--ui-color-accent-solid);
}

.wb-step {
  position: relative;
  padding-bottom: 18px;
}

.wb-step:not(:last-child)::before {
  content: '';
  position: absolute;
  top: 24px;
  bottom: 1px;
  left: 11px;
  width: 1px;
  background: var(--ui-color-border);
}

.wb-step-heading {
  display: flex;
  align-items: flex-start;
  justify-content: flex-start;
  gap: 10px;
  width: 100%;
  min-height: 26px;
  padding: 0;
  border: 0;
  border-radius: var(--ui-radius-sm);
  background: transparent;
  color: var(--ui-color-text-muted);
  font: inherit;
  font-size: var(--ui-font-size-base);
  font-weight: 550;
  text-align: left;
  cursor: pointer;
  transition: color var(--ui-duration-fast) var(--ui-ease-standard);
}

.wb-step-heading:hover:not(:disabled) {
  background: transparent;
  color: var(--ui-color-accent);
}

.wb-step-heading:disabled {
  cursor: default;
  opacity: 0.86;
}

.wb-step-index {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 50%;
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  font-weight: 650;
  font-style: normal;
}

.wb-step.is-done .wb-step-heading {
  color: var(--ui-color-text);
}

.wb-step.is-done .wb-step-index {
  background: var(--ui-color-success-soft);
  color: var(--ui-color-success);
}

.wb-step.is-current .wb-step-heading {
  color: var(--ui-color-accent);
  font-weight: 650;
}

.wb-step.is-current .wb-step-index {
  background: var(--ui-color-accent-solid);
  color: var(--ui-color-text-on-accent);
}

.wb-step-title {
  min-width: 0;
  padding-top: 2px;
  line-height: 1.5;
  white-space: normal;
}

.wb-step-detail {
  padding-left: 34px;
  padding-top: 4px;
  font-size: var(--ui-font-size-md);
}

.wb-step-action {
  margin: 0 0 12px;
}

.wb-readings {
  margin: 10px 0 14px;
  padding: 12px 14px 14px;
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
}

.wb-readings-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
}

.wb-readings-time {
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
}

.wb-readings-list {
  display: grid;
  gap: 8px;
  margin-top: 8px;
}

.wb-hint {
  margin: 8px 0 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
}

.wb-next {
  flex: none;
  padding: 14px 20px;
  border-top: 1px solid var(--ui-color-border-subtle);
}
</style>
