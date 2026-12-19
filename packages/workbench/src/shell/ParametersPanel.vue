<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { SlidersHorizontal } from 'lucide-vue-next'
import {
  NumericField,
  UiButton,
  UiInput,
  UiReadonlyHint,
  UiSelect,
  UiSwitch,
  UiSlider,
} from '@edu/ui'
import { isDigitalChipKind, type DeviceDefinition, type ParametersMap } from '@edu/contracts'
import { parameterDisplay, parameterLabel } from '../parameters'
import { registeredBehavior } from '@edu/device-model'
import type { WorkbenchInstance } from '../state'
import { errorMessage } from '../format'

const props = defineProps<{ instance: WorkbenchInstance }>()
const state = props.instance.state
const ctx = props.instance.ctx

interface ParameterEntry {
  key: string
  meta: DeviceDefinition['parameters'][string]
  current: string | number | boolean
  kind: 'number' | 'boolean' | 'string'
}

const selectedDevice = computed(() => {
  const selection = state.selection
  if (!selection) return null
  return state.design.devices.find((device) => device.id === selection.deviceId) ?? null
})

const selectedDefinition = computed(() => {
  const device = selectedDevice.value
  if (!device) return null
  return props.instance.ctx.definitions.get(device.definition) ?? null
})

const behavior = computed(() => {
  const definition = selectedDefinition.value
  return definition && registeredBehavior(definition, state.design.depth)
})
const supplyHint = computed(() => {
  const family = behavior.value
  const basic = state.design.depth === 'basic'
  if (family === 'opamp') return basic ? '内置 ±12 V 电源，V+ 和 V− 可留空。' : '将 V+ 接正电源，V− 接负电源。'
  if (family && isDigitalChipKind(family)) {
    return basic ? '内置 3.3 V 电源，VCC 和 GND 可留空。' : '将 VCC 接电源正端，GND 接地。'
  }
  return ''
})
const isSwitch = computed(() => behavior.value === 'switch' || behavior.value === 'button')
const isRunning = computed(() => state.runState === 'running' || state.runState === 'paused')
const supplyIssue = computed(() => {
  if (!isRunning.value || !supplyHint.value) return
  return state.diagnostics.find(({ diagnostic }) =>
    diagnostic.id.startsWith('circuit:chip-power:') &&
    diagnostic.target?.deviceId === selectedDevice.value?.id,
  )?.diagnostic.message
})
const controlValues = reactive(new Map<string, number | boolean>())
const knobDraft = ref<number | null>(null)
watch(() => state.runId, () => controlValues.clear())
watch(() => [selectedDevice.value?.id, state.runState], () => { knobDraft.value = null })

const inputValue = computed(() => {
  const device = selectedDevice.value
  if (!device) return
  if (isRunning.value && controlValues.has(device.id)) return controlValues.get(device.id)
  const key = isSwitch.value ? 'closed' : 'position'
  return state.design.initial.deviceState[device.id]?.[key]
    ?? device.parameters[key]
    ?? selectedDefinition.value?.parameters[key]?.value
    ?? (isSwitch.value ? false : 0.5)
})

async function updateInput(input: 'position' | 'closed', value: number | boolean): Promise<void> {
  const deviceId = selectedDevice.value!.id
  try {
    if (isRunning.value) {
      const ack = await ctx.run.interact({ target: { deviceId, partPath: [] }, input, value })
      if (ack.state === 'running' || ack.state === 'paused') controlValues.set(deviceId, value)
      return
    }
    const initial = ctx.design.read().initial
    const deviceState = { ...initial.deviceState }
    deviceState[deviceId] = { ...deviceState[deviceId], [input]: value }
    ctx.design.dispatch({ kind: 'initial.set', initial: { ...initial, deviceState } })
  } catch (error) {
    props.instance.notify(errorMessage(error), 'error')
  }
}

function turnKnob(percent: number): void {
  if (isRunning.value) void updateInput('position', percent / 100)
  else knobDraft.value = percent
}

function setInitialPosition(percent: number): void {
  if (isRunning.value) return
  knobDraft.value = null
  void updateInput('position', percent / 100)
}

const entries = computed<ParameterEntry[]>(() => {
  const device = selectedDevice.value
  const definition = selectedDefinition.value
  if (!device || !definition) return []
  const result: ParameterEntry[] = []
  for (const [key, meta] of Object.entries(definition.parameters)) {
    if (isSwitch.value && key === 'closed') continue
    if (behavior.value === 'potentiometer' && key === 'position') continue
    const current = device.parameters[key] ?? meta.value
    const kind = typeof meta.value as ParameterEntry['kind']
    result.push({ key, meta, current, kind })
  }
  return result
})

const canEditDesign = computed(() => {
  if (ctx.policy.readOnly || ctx.policy.assignment?.lockHardware) return false
  if (state.projectStatus === 'submitted') return false
  return state.runState === 'idle' || state.runState === 'ready' || state.runState === 'stopped'
})

const canStopToEdit = computed(
  () => state.runState === 'running' || state.runState === 'paused' || state.runState === 'failed',
)

const stringDrafts = reactive<Record<string, string>>({})

watch(
  () => [selectedDevice.value?.id ?? null, state.design] as const,
  () => {
    for (const key of Object.keys(stringDrafts)) delete stringDrafts[key]
  },
)

function draftKey(entry: ParameterEntry): string {
  return `${selectedDevice.value?.id ?? ''}:${entry.key}`
}

function stringValue(entry: ParameterEntry): string {
  const draft = stringDrafts[draftKey(entry)]
  if (draft !== undefined) return draft
  return typeof entry.current === 'string' ? entry.current : String(entry.meta.value)
}

function updateStringDraft(entry: ParameterEntry, value: string): void {
  stringDrafts[draftKey(entry)] = value
}

function commitParameter(key: string, value: string | number | boolean): void {
  const device = selectedDevice.value
  if (!device) return
  const values: ParametersMap = { ...device.parameters, [key]: value }
  try {
    props.instance.ctx.design.dispatch({ kind: 'device.parameters', deviceId: device.id, values })
  } catch (error) {
    props.instance.notify(errorMessage(error), 'error')
  }
}

function commitNumber(entry: ParameterEntry, displayed: number): void {
  const value = displayed / parameterDisplay(entry.meta.unit).scale
  if (value === entry.current) return
  commitParameter(entry.key, value)
}

interface NumericBindings {
  modelValue: number
  label: string
  unit?: string
  min?: number
  max?: number
  size: 'sm'
  disabled: boolean
}

function numericBindings(entry: ParameterEntry): NumericBindings {
  const { unit, scale } = parameterDisplay(entry.meta.unit)
  const bindings: NumericBindings = {
    modelValue: Number(entry.current) * scale,
    label: parameterLabel(entry.key),
    size: 'sm',
    disabled: !canEditDesign.value,
  }
  if (unit !== undefined) bindings.unit = unit
  if (entry.meta.min !== undefined) bindings.min = entry.meta.min * scale
  if (entry.meta.max !== undefined) bindings.max = entry.meta.max * scale
  return bindings
}

function commitBoolean(entry: ParameterEntry, value: boolean): void {
  if (value === entry.current) return
  commitParameter(entry.key, value)
}

function commitString(entry: ParameterEntry): void {
  const key = draftKey(entry)
  const draft = stringDrafts[key]
  if (draft === undefined) return
  if (draft === entry.current) {
    delete stringDrafts[key]
    return
  }
  const device = selectedDevice.value
  if (!device) return
  const values: ParametersMap = { ...device.parameters, [entry.key]: draft }
  try {
    props.instance.ctx.design.dispatch({ kind: 'device.parameters', deviceId: device.id, values })
    delete stringDrafts[key]
  } catch (error) {
    props.instance.notify(errorMessage(error), 'error')
  }
}

async function stopToEdit(): Promise<void> {
  try {
    await props.instance.control('stop')
  } catch (error) {
    props.instance.notify(errorMessage(error), 'error')
  }
}
</script>

<template>
  <section class="wb-settings">
    <div class="wb-cap">
      <h3>控制参数</h3>
      <SlidersHorizontal :size="16" aria-hidden="true" />
    </div>
    <div v-if="state.projectStatus === 'submitted'" class="wb-settings-readonly">
      <UiReadonlyHint label="已提交" message="项目已提交，设计参数已锁定。" />
    </div>
    <div v-else-if="ctx.policy.readOnly" class="wb-settings-readonly">
      <UiReadonlyHint label="只读" message="当前项目为只读状态。" />
    </div>
    <p v-else-if="!selectedDevice" class="wb-settings-hint">在场景树中选择设备后调整参数。</p>
    <p v-else-if="!entries.length && !isSwitch && behavior !== 'potentiometer'" class="wb-settings-hint">所选设备没有可调参数。</p>
    <template v-else>
      <p v-if="supplyIssue" class="wb-settings-hint wb-settings-issue" role="status">{{ supplyIssue }}</p>
      <p v-else-if="supplyHint" class="wb-settings-hint">{{ supplyHint }}</p>
      <div class="wb-settings-list">
        <UiSlider
          v-if="behavior === 'potentiometer'"
          :model-value="knobDraft ?? Math.round(Number(inputValue) * 100)"
          label="旋钮位置"
          unit="%"
          :disabled="!isRunning && !canEditDesign"
          @update:model-value="turnKnob"
          @change="setInitialPosition"
        />
        <UiSwitch
          v-else-if="isSwitch"
          :model-value="Boolean(inputValue)"
          label="闭合开关"
          :disabled="!isRunning && !canEditDesign"
          @update:model-value="updateInput('closed', $event)"
        />
        <p v-if="isRunning && (behavior === 'potentiometer' || isSwitch)" class="wb-settings-hint">
          本次调节仅用于当前实验，停止后恢复初始值。
        </p>
        <template v-for="entry in entries" :key="`${selectedDevice?.id ?? ''}:${entry.key}`">
          <NumericField
            v-if="entry.kind === 'number'"
            v-bind="numericBindings(entry)"
            @update:model-value="commitNumber(entry, $event)"
          />
          <UiSwitch
            v-else-if="entry.kind === 'boolean'"
            :model-value="entry.current === true"
            :label="parameterLabel(entry.key)"
            :disabled="!canEditDesign"
            @update:model-value="commitBoolean(entry, $event)"
          />
          <UiSelect
            v-else-if="entry.meta.options"
            :model-value="String(entry.current)"
            :options="entry.meta.options"
            :label="parameterLabel(entry.key)"
            :disabled="!canEditDesign"
            size="sm"
            @update:model-value="commitParameter(entry.key, $event)"
          />
          <UiInput
            v-else
            :model-value="stringValue(entry)"
            :label="parameterLabel(entry.key)"
            size="sm"
            :disabled="!canEditDesign"
            @update:model-value="updateStringDraft(entry, $event)"
            @blur="commitString(entry)"
            @keydown.enter="commitString(entry)"
          />
        </template>
      </div>
      <p v-if="state.runState === 'preparing'" class="wb-settings-hint">正在准备仿真，请稍候。</p>
      <UiButton
        v-else-if="canStopToEdit"
        variant="secondary"
        size="sm"
        block
        @click="stopToEdit"
      >
        停止仿真并调整
      </UiButton>
    </template>
  </section>
</template>

<style scoped>
.wb-settings {
  flex: none;
  max-height: 38%;
  overflow: auto;
  border-top: 1px solid var(--ui-color-border);
  padding: 0 16px 14px;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.wb-settings .wb-cap {
  padding: 0;
}

.wb-settings-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 8px;
}

.wb-settings-readonly {
  margin: 4px 0 10px;
}

.wb-settings-hint {
  margin: 4px 0 12px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
  line-height: 1.6;
}

.wb-settings-issue {
  color: var(--ui-color-danger);
}
</style>
