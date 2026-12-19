<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { AssetRef, Vec3 } from '@edu/contracts'
import {
  NumericField,
  UiButton,
  UiCollapsible,
  UiEmptyState,
  UiInput,
  UiSaveStatus,
  UiSelect,
  UiSwitch,
  UiTextarea,
  UiToolButton,
} from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Crosshair,
  ExternalLink,
  Eye,
  ListPlus,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-vue-next'
import type { CourseSession } from '../session'
import { normalizeQuaternion } from './draft'
import { inspectStepLinks, type StepLinkReport } from '../links/validation'
import {
  describeTarget,
  listSceneObjects,
  resolveDeviceTarget,
  sceneObjectLabel,
  targetKey,
  type SceneObjectOption,
  type TargetResolution,
} from '../links/targets'

interface OffsetEditRow {
  index: number
  key: string
  targetValue: string
  options: UiSelectOption<string>[]
  offset: Vec3
  invalid: string | null
}

const props = defineProps<{
  session: CourseSession
  experiments?: readonly { title: string; ref: AssetRef }[]
}>()
const state = props.session.state

const chaptersOpen = ref(true)
const validationOpen = ref(false)
const targetOpen = ref(true)
const cameraOpen = ref(true)
const offsetsOpen = ref(true)
const experimentOpen = ref(true)
const selectedStepId = ref<string | null>(null)
const offsetAddKey = ref(0)

const chapter = computed(() => props.session.getActiveChapter())
const design = computed(() => props.session.ctx.design.read())
const steps = computed(() => chapter.value.steps)
const sceneObjects = computed(() => listSceneObjects(design.value, props.session.definitions))
const partObjects = computed(() => sceneObjects.value.filter((option) => option.kind !== 'port'))

const validationIssues = computed(() => props.session.validateDraft())
const runActive = computed(
  () =>
    state.runState === 'running' ||
    state.runState === 'paused' ||
    state.runState === 'preparing',
)

const saveStatusText = computed(() => {
  if (state.saveStatus === 'saving') return '保存中…'
  if (state.saveStatus === 'error') return '保存失败'
  if (state.saveStatus === 'saved') {
    return state.lastSavedRevision !== null
      ? `已保存 · 修订 ${state.lastSavedRevision}`
      : '已同步'
  }
  return '有未保存修改'
})

watch(
  () => steps.value.map((item) => item.id),
  (ids) => {
    if (selectedStepId.value !== null && ids.includes(selectedStepId.value)) return
    selectedStepId.value = ids[0] ?? null
  },
  { immediate: true },
)

const selectedStep = computed(
  () => steps.value.find((item) => item.id === selectedStepId.value) ?? null,
)

const selectedReport = computed<StepLinkReport | null>(() =>
  selectedStep.value
    ? inspectStepLinks(selectedStep.value, design.value, props.session.definitions)
    : null,
)

const targetInvalid = computed(() => {
  const resolution = selectedReport.value?.target
  return resolution && !resolution.ok ? resolution.message : null
})

const selectionPart = computed(() => {
  const selection = state.selection
  if (!selection) return null
  const resolution = resolveDeviceTarget(
    design.value,
    { deviceId: selection.deviceId, partPath: selection.partPath },
    props.session.definitions,
  )
  return resolution.ok ? resolution.target : null
})

const selectionLabel = computed(() =>
  state.selection
    ? describeTarget(state.selection, design.value, props.session.definitions)
    : null,
)

const targetSelectValue = computed(() => {
  const target = selectedStep.value?.target
  if (!target) return ''
  return targetKey({ deviceId: target.deviceId, partPath: target.partPath })
})

const targetSelectOptions = computed<UiSelectOption<string>[]>(() => {
  const options: UiSelectOption<string>[] = [
    { value: '', label: '未设置观察目标' },
    ...partObjects.value.map((option) => ({
      value: option.key,
      label: sceneObjectLabel(option),
    })),
  ]
  const target = selectedStep.value?.target
  if (target) {
    const key = targetKey({ deviceId: target.deviceId, partPath: target.partPath })
    if (!partObjects.value.some((option) => option.key === key)) {
      options.push({
        value: key,
        label: `已失效：${target.deviceId} / ${target.partPath.join(' / ') || '根设备'}`,
      })
    }
  }
  return options
})

function onTargetSelect(value: string): void {
  const step = selectedStep.value
  if (!step) return
  if (value === '') {
    props.session.setStepTarget(step.id, null)
    return
  }
  const option = partObjects.value.find((item) => item.key === value)
  if (!option) return
  props.session.setStepTarget(step.id, {
    deviceId: option.target.deviceId,
    partPath: option.target.partPath,
  })
}

function useSelectionAsTarget(): void {
  const step = selectedStep.value
  const target = selectionPart.value
  if (!step || !target) return
  props.session.setStepTarget(step.id, {
    deviceId: target.deviceId,
    partPath: target.partPath,
  })
}

const cameraEnabled = computed(() => selectedStep.value?.camera !== undefined)

const cameraFields = computed(() => {
  const pose = selectedStep.value?.camera
  if (!pose) {
    return {
      positionX: 0,
      positionY: 0,
      positionZ: 0,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 0,
      rotationW: 1,
      quaternionValid: true,
    }
  }
  const norm = Math.hypot(
    pose.rotation[0],
    pose.rotation[1],
    pose.rotation[2],
    pose.rotation[3],
  )
  return {
    positionX: pose.position[0],
    positionY: pose.position[1],
    positionZ: pose.position[2],
    rotationX: pose.rotation[0],
    rotationY: pose.rotation[1],
    rotationZ: pose.rotation[2],
    rotationW: pose.rotation[3],
    quaternionValid: Number.isFinite(norm) && norm > 0,
  }
})

function toggleCamera(enabled: boolean): void {
  const step = selectedStep.value
  if (!step) return
  if (enabled) {
    props.session.setStepCamera(step.id, props.session.ctx.view.getViewPose())
  } else {
    props.session.setStepCamera(step.id, null)
  }
}

function updateCameraPosition(axis: 0 | 1 | 2, value: number): void {
  const step = selectedStep.value
  const pose = step?.camera
  if (!step || !pose) return
  const position: Vec3 = [pose.position[0], pose.position[1], pose.position[2]]
  position[axis] = value
  props.session.setStepCamera(step.id, {
    position,
    rotation: [
      pose.rotation[0],
      pose.rotation[1],
      pose.rotation[2],
      pose.rotation[3],
    ],
  })
}

function updateCameraRotation(axis: 0 | 1 | 2 | 3, value: number): void {
  const step = selectedStep.value
  const pose = step?.camera
  if (!step || !pose) return
  const rotation: [number, number, number, number] = [
    pose.rotation[0],
    pose.rotation[1],
    pose.rotation[2],
    pose.rotation[3],
  ]
  rotation[axis] = value
  props.session.setStepCamera(step.id, {
    position: [pose.position[0], pose.position[1], pose.position[2]],
    rotation,
  })
}

function normalizeCamera(): void {
  const step = selectedStep.value
  const pose = step?.camera
  if (!step || !pose) return
  const normalized = normalizeQuaternion(pose.rotation)
  if (!normalized) return
  props.session.setStepCamera(step.id, {
    position: [pose.position[0], pose.position[1], pose.position[2]],
    rotation: normalized,
  })
}

const offsetRows = computed<OffsetEditRow[]>(() => {
  const step = selectedStep.value
  if (!step?.offsets || step.offsets.length === 0) return []
  const usedKeys = new Set(
    step.offsets.map((entry) =>
      targetKey({ deviceId: entry.deviceId, partPath: entry.partPath }),
    ),
  )
  return step.offsets.map((entry, index) => {
    const key = targetKey({ deviceId: entry.deviceId, partPath: entry.partPath })
    const options: UiSelectOption<string>[] = partObjects.value
      .filter((option) => option.key === key || !usedKeys.has(option.key))
      .map((option) => ({ value: option.key, label: sceneObjectLabel(option) }))
    if (!options.some((option) => option.value === key)) {
      options.unshift({
        value: key,
        label: `已失效：${entry.deviceId} / ${entry.partPath.join(' / ') || '根设备'}`,
      })
    }
    const resolution: TargetResolution = resolveDeviceTarget(
      design.value,
      { deviceId: entry.deviceId, partPath: entry.partPath },
      props.session.definitions,
    )
    return {
      index,
      key,
      targetValue: key,
      options,
      offset: entry.offset,
      invalid: resolution.ok ? null : resolution.message,
    }
  })
})

const addOffsetOptions = computed<UiSelectOption<string>[]>(() => {
  const step = selectedStep.value
  const existing = new Set(
    (step?.offsets ?? []).map((entry) =>
      targetKey({ deviceId: entry.deviceId, partPath: entry.partPath }),
    ),
  )
  return partObjects.value
    .filter((option) => !existing.has(option.key))
    .map((option) => ({ value: option.key, label: sceneObjectLabel(option) }))
})

const canAddSelectionOffset = computed(() => {
  const step = selectedStep.value
  const target = selectionPart.value
  if (!step || !target) return false
  const key = targetKey({ deviceId: target.deviceId, partPath: target.partPath })
  return !(step.offsets ?? []).some(
    (entry) => targetKey({ deviceId: entry.deviceId, partPath: entry.partPath }) === key,
  )
})

function appendOffset(option: SceneObjectOption): void {
  const step = selectedStep.value
  if (!step) return
  const next = (step.offsets ?? []).map((entry) => ({
    deviceId: entry.deviceId,
    partPath: [...entry.partPath],
    offset: [entry.offset[0], entry.offset[1], entry.offset[2]] as Vec3,
  }))
  next.push({
    deviceId: option.target.deviceId,
    partPath: [...option.target.partPath],
    offset: [0, 0, 0],
  })
  props.session.setStepOffsets(step.id, next)
}

function addOffsetByKey(key: string): void {
  offsetAddKey.value += 1
  const option = partObjects.value.find((item) => item.key === key)
  if (!option) return
  appendOffset(option)
}

function addOffsetFromSelection(): void {
  if (!selectionPart.value) return
  const key = targetKey({
    deviceId: selectionPart.value.deviceId,
    partPath: selectionPart.value.partPath,
  })
  const option = partObjects.value.find((item) => item.key === key)
  if (!option) return
  appendOffset(option)
}

function currentOffsetsForEdit() {
  return (selectedStep.value?.offsets ?? []).map((entry) => ({
    deviceId: entry.deviceId,
    partPath: [...entry.partPath],
    offset: [entry.offset[0], entry.offset[1], entry.offset[2]] as Vec3,
  }))
}

function onOffsetTargetChange(index: number, key: string): void {
  const step = selectedStep.value
  if (!step) return
  const option = partObjects.value.find((item) => item.key === key)
  if (!option) return
  const next = currentOffsetsForEdit()
  const current = next[index]
  if (!current) return
  next[index] = {
    deviceId: option.target.deviceId,
    partPath: [...option.target.partPath],
    offset: current.offset,
  }
  props.session.setStepOffsets(step.id, next)
}

function onOffsetValueChange(index: number, axis: 0 | 1 | 2, value: number): void {
  const step = selectedStep.value
  if (!step) return
  const next = currentOffsetsForEdit()
  const current = next[index]
  if (!current) return
  current.offset[axis] = value
  props.session.setStepOffsets(step.id, next)
}

function removeOffset(index: number): void {
  const step = selectedStep.value
  if (!step) return
  const next = currentOffsetsForEdit().filter((_, itemIndex) => itemIndex !== index)
  props.session.setStepOffsets(step.id, next)
}

const experimentEnabled = computed(() => selectedStep.value?.experiment !== undefined)

const experimentFields = computed(() => {
  const experiment = selectedStep.value?.experiment
  return experiment
    ? { assetId: experiment.assetId, version: experiment.version }
    : { assetId: '', version: '' }
})

const experimentInvalid = computed(() => selectedReport.value?.experimentError ?? null)

const experimentOptions = computed(() => (props.experiments ?? []).map(({ title, ref }) => ({
  label: `${title} · ${ref.version}`,
  value: `${ref.assetId}@${ref.version}`,
})))

function selectExperiment(key: string) {
  const step = selectedStep.value!
  const choice = props.experiments!.find(({ ref }) => key === `${ref.assetId}@${ref.version}`)!
  props.session.setStepExperiment(step.id, choice.ref)
}

function addExperiment(): void {
  const step = selectedStep.value
  if (!step) return
  props.session.setStepExperiment(step.id, props.experiments?.[0]?.ref ?? { assetId: '', version: '' })
}

function removeExperiment(): void {
  const step = selectedStep.value
  if (!step) return
  props.session.setStepExperiment(step.id, null)
}

function updateExperiment(field: 'assetId' | 'version', value: string): void {
  const step = selectedStep.value
  const experiment = step?.experiment
  if (!step || !experiment) return
  props.session.setStepExperiment(
    step.id,
    field === 'assetId'
      ? { assetId: value, version: experiment.version }
      : { assetId: experiment.assetId, version: value },
  )
}

function openExperiment(): void {
  const step = selectedStep.value
  const experiment = step?.experiment
  if (!step || !experiment || experimentInvalid.value !== null) return
  void props.session.openExperiment(step.id, experiment)
}

const selectedPreviewing = computed(
  () => selectedStep.value !== null && state.activeStepId === selectedStep.value.id,
)

function selectStep(stepId: string): void {
  selectedStepId.value = stepId
}

function addStep(): void {
  const id = props.session.addStep()
  selectedStepId.value = id
}

function duplicateSelected(): void {
  const step = selectedStep.value
  if (!step) return
  const id = props.session.duplicateStep(step.id)
  if (id !== null) selectedStepId.value = id
}

function deleteSelected(): void {
  const step = selectedStep.value
  if (!step) return
  props.session.removeStep(step.id)
}

function moveSelected(delta: -1 | 1): void {
  const step = selectedStep.value
  if (!step) return
  props.session.moveStep(step.id, delta)
}

function toggleSelectedPreview(): void {
  const step = selectedStep.value
  if (!step) return
  props.session.toggleStepPreview(step.id, 'author')
}

function save(): void {
  void props.session.save()
}

onBeforeUnmount(() => {
  props.session.releaseView('author')
})
</script>

<template>
  <div class="course-author">
    <header class="course-author-head">
      <UiInput
        label="课程标题"
        :model-value="state.draft.title"
        placeholder="填写课程标题"
        size="sm"
        :disabled="!session.editable"
        @update:model-value="session.updateCourseTitle($event)"
      />
      <div class="course-author-save">
        <UiButton
          variant="primary"
          size="sm"
          :loading="state.saveStatus === 'saving'"
          :disabled="!session.editable || state.saveStatus === 'saving' || !state.dirty"
          @click="save"
        >
          <Save :size="14" aria-hidden="true" />
          保存课程
        </UiButton>
        <UiSaveStatus
          :status="state.saveStatus"
          :text="saveStatusText"
          compact
        />
        <span class="course-author-status-text">{{ saveStatusText }}</span>
      </div>
      <p v-if="runActive" class="course-author-hint">
        仿真运行中：工作台已冻结场景与程序编辑；仍可编排课程步骤，保存时采用当前设计快照。
      </p>
      <p v-if="state.saveError" class="course-author-alert" role="alert">
        {{ state.saveError }}
      </p>
    </header>

    <div class="course-author-scroll">
      <UiCollapsible
        :model-value="validationOpen"
        :title="`引用校验（${validationIssues.length}）`"
        dense
        @update:model-value="validationOpen = $event"
      >
        <p v-if="validationIssues.length === 0" class="course-author-valid">
          <Check :size="14" aria-hidden="true" />
          所有章节设计、观察目标、拆解偏移与实验引用均可解析。
        </p>
        <ul v-else class="course-author-issues">
          <li v-for="(issue, index) in validationIssues" :key="index">
            {{ issue.message }}
          </li>
        </ul>
      </UiCollapsible>

      <section class="course-author-section">
        <UiCollapsible
          :model-value="chaptersOpen"
          title="章节"
          dense
          @update:model-value="chaptersOpen = $event"
        >
          <div class="course-author-chapters">
            <div
              v-for="(item, chapterIndex) in state.draft.chapters"
              :key="item.id"
              class="course-author-chapter"
              :class="{ 'is-active': item.id === session.chapterId }"
            >
              <UiInput
                :label="item.id === session.chapterId ? '章节标题（当前工作台）' : '章节标题'"
                :model-value="item.title"
                placeholder="填写章节标题"
                size="sm"
                :disabled="!session.editable"
                @update:model-value="session.updateChapterTitle(item.id, $event)"
              />
              <div class="course-author-chapter-meta">
                <code>{{ item.id }}</code>
                <span>{{ item.steps.length }} 个步骤</span>
                <div class="course-author-chapter-actions">
                  <UiToolButton
                    label="上移章节"
                    size="sm"
                    :disabled="!session.editable || chapterIndex === 0"
                    @click="session.moveChapter(item.id, -1)"
                  >
                    <ArrowUp :size="14" aria-hidden="true" />
                  </UiToolButton>
                  <UiToolButton
                    label="下移章节"
                    size="sm"
                    :disabled="
                      !session.editable ||
                      chapterIndex === state.draft.chapters.length - 1
                    "
                    @click="session.moveChapter(item.id, 1)"
                  >
                    <ArrowDown :size="14" aria-hidden="true" />
                  </UiToolButton>
                  <UiToolButton
                    label="删除章节"
                    size="sm"
                    :disabled="!session.editable || item.id === session.chapterId"
                    @click="session.removeChapter(item.id)"
                  >
                    <Trash2 :size="14" aria-hidden="true" />
                  </UiToolButton>
                </div>
              </div>
            </div>
          </div>
          <div class="course-author-inline">
            <UiButton
              variant="secondary"
              size="sm"
              :disabled="!session.editable"
              @click="session.addChapter(false)"
            >
              <Plus :size="14" aria-hidden="true" />
              新增章节
            </UiButton>
            <UiButton
              variant="ghost"
              size="sm"
              :disabled="!session.editable"
              @click="session.addChapter(true)"
            >
              <Copy :size="14" aria-hidden="true" />
              复制当前章节
            </UiButton>
          </div>
          <p class="course-author-hint">
            当前工作台打开章节 {{ session.chapterId }}。其他章节可在此调整名称、顺序或删除，其步骤与三维动作在对应章节会话中编排。
          </p>
        </UiCollapsible>
      </section>

      <section class="course-author-section">
        <div class="course-author-section-head">
          <h4>教学步骤</h4>
          <UiButton
            variant="secondary"
            size="sm"
            :disabled="!session.editable"
            @click="addStep"
          >
            <ListPlus :size="14" aria-hidden="true" />
            添加步骤
          </UiButton>
        </div>
        <p v-if="steps.length === 0" class="course-author-hint">
          本章节还没有教学步骤，添加后可编写正文并编排视角、观察目标、拆解偏移与关联实验。
        </p>
        <div v-else class="course-author-step-list">
          <UiButton
            v-for="(step, stepIndex) in steps"
            :key="step.id"
            variant="ghost"
            size="sm"
            block
            :pressed="step.id === selectedStepId"
            align="start"
            @click="selectStep(step.id)"
          >
            <span class="course-author-step-row">
              <i class="course-author-step-index">{{ stepIndex + 1 }}</i>
              <span class="course-author-step-text">{{ step.text || '未填写正文' }}</span>
              <Eye
                v-if="state.activeStepId === step.id"
                :size="13"
                aria-hidden="true"
                class="course-author-step-eye"
              />
            </span>
          </UiButton>
        </div>
      </section>

      <p v-if="state.previewError" class="course-author-alert" role="alert">
        {{ state.previewError }}
      </p>

      <section v-if="selectedStep" class="course-author-section course-author-editor">
        <div class="course-author-editor-head">
          <div class="course-author-editor-title">
            <h4>编辑步骤 {{ selectedStep.id }}</h4>
          </div>
          <div class="course-author-inline">
            <UiButton
              variant="secondary"
              size="sm"
              :pressed="selectedPreviewing"
              @click="toggleSelectedPreview"
            >
              <Eye :size="14" aria-hidden="true" />
              {{ selectedPreviewing ? '结束预览' : '预览步骤' }}
            </UiButton>
            <UiButton
              v-if="state.activeStepId"
              variant="ghost"
              size="sm"
              @click="session.clearStepPreview()"
            >
              <RotateCcw :size="14" aria-hidden="true" />
              恢复视图
            </UiButton>
            <UiToolButton
              label="上移步骤"
              size="sm"
              :disabled="!session.editable || selectedStep.id !== steps[0]?.id"
              @click="moveSelected(-1)"
            >
              <ArrowUp :size="14" aria-hidden="true" />
            </UiToolButton>
            <UiToolButton
              label="下移步骤"
              size="sm"
              :disabled="
                !session.editable || selectedStep.id !== steps[steps.length - 1]?.id
              "
              @click="moveSelected(1)"
            >
              <ArrowDown :size="14" aria-hidden="true" />
            </UiToolButton>
            <UiToolButton
              label="复制步骤"
              size="sm"
              :disabled="!session.editable"
              @click="duplicateSelected"
            >
              <Copy :size="14" aria-hidden="true" />
            </UiToolButton>
            <UiToolButton
              label="删除步骤"
              size="sm"
              :disabled="!session.editable"
              @click="deleteSelected"
            >
              <Trash2 :size="14" aria-hidden="true" />
            </UiToolButton>
          </div>
        </div>

        <UiTextarea
          label="教学正文"
          :model-value="selectedStep.text"
          placeholder="描述本步骤的观察重点、操作与思考问题"
          :rows="5"
          :disabled="!session.editable"
          @update:model-value="session.updateStepText(selectedStep.id, $event)"
        />

        <UiCollapsible
          :model-value="targetOpen"
          title="观察目标"
          dense
          @update:model-value="targetOpen = $event"
        >
          <div class="course-author-field">
            <UiSelect
              label="场景对象"
              :model-value="targetSelectValue"
              :options="targetSelectOptions"
              :disabled="!session.editable"
              @update:model-value="onTargetSelect"
            />
            <p v-if="targetInvalid" class="course-author-warning" role="alert">
              观察目标失效：{{ targetInvalid }}
            </p>
            <div class="course-author-inline">
              <UiButton
                variant="secondary"
                size="sm"
                :disabled="!session.editable || !selectionPart"
                @click="useSelectionAsTarget"
              >
                <Crosshair :size="14" aria-hidden="true" />
                使用当前选中
              </UiButton>
              <span class="course-author-selection">
                {{ selectionLabel ?? '场景中尚未选中对象' }}
              </span>
            </div>
          </div>
        </UiCollapsible>

        <UiCollapsible
          :model-value="cameraOpen"
          title="相机视角"
          dense
          @update:model-value="cameraOpen = $event"
        >
          <div class="course-author-field">
            <UiSwitch
              label="启用相机视角"
              :model-value="cameraEnabled"
              :disabled="!session.editable"
              @update:model-value="toggleCamera"
            />
            <template v-if="cameraEnabled">
              <UiButton variant="secondary" size="sm" :disabled="!session.editable" @click="toggleCamera(true)">
                <Crosshair :size="14" aria-hidden="true" />
                使用当前视角
              </UiButton>
              <div class="course-author-vector-label">位置（米）</div>
              <div class="course-author-vector">
                <NumericField
                  label="X"
                  :model-value="cameraFields.positionX"
                  size="sm"
                  :precision="3"
                  :step="0.1"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="updateCameraPosition(0, $event)"
                />
                <NumericField
                  label="Y"
                  :model-value="cameraFields.positionY"
                  size="sm"
                  :precision="3"
                  :step="0.1"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="updateCameraPosition(1, $event)"
                />
                <NumericField
                  label="Z"
                  :model-value="cameraFields.positionZ"
                  size="sm"
                  :precision="3"
                  :step="0.1"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="updateCameraPosition(2, $event)"
                />
              </div>
              <div class="course-author-vector-label">旋转四元数（x, y, z, w）</div>
              <div class="course-author-vector course-author-vector--4">
                <NumericField
                  label="X"
                  :model-value="cameraFields.rotationX"
                  size="sm"
                  :precision="4"
                  :step="0.1"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="updateCameraRotation(0, $event)"
                />
                <NumericField
                  label="Y"
                  :model-value="cameraFields.rotationY"
                  size="sm"
                  :precision="4"
                  :step="0.1"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="updateCameraRotation(1, $event)"
                />
                <NumericField
                  label="Z"
                  :model-value="cameraFields.rotationZ"
                  size="sm"
                  :precision="4"
                  :step="0.1"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="updateCameraRotation(2, $event)"
                />
                <NumericField
                  label="W"
                  :model-value="cameraFields.rotationW"
                  size="sm"
                  :precision="4"
                  :step="0.1"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="updateCameraRotation(3, $event)"
                />
              </div>
              <p v-if="!cameraFields.quaternionValid" class="course-author-warning" role="alert">
                旋转四元数长度必须大于 0 才能预览视角。
              </p>
              <div class="course-author-inline">
                <UiButton
                  variant="ghost"
                  size="sm"
                  :disabled="!session.editable || !cameraFields.quaternionValid"
                  @click="normalizeCamera"
                >
                  归一化四元数
                </UiButton>
              </div>
            </template>
          </div>
        </UiCollapsible>

        <UiCollapsible
          :model-value="offsetsOpen"
          title="拆解偏移"
          dense
          @update:model-value="offsetsOpen = $event"
        >
          <div class="course-author-field">
            <p v-if="offsetRows.length === 0" class="course-author-hint">
              未设置拆解偏移；预览步骤时部件保持基准位置。
            </p>
            <div
              v-for="row in offsetRows"
              :key="`${row.index}:${row.key}`"
              class="course-author-offset"
            >
              <UiSelect
                label="部件"
                :model-value="row.targetValue"
                :options="row.options"
                size="sm"
                :disabled="!session.editable"
                @update:model-value="onOffsetTargetChange(row.index, $event)"
              />
              <div class="course-author-offset-vector">
                <NumericField
                  label="ΔX"
                  :model-value="row.offset[0]"
                  unit="m"
                  size="sm"
                  :precision="3"
                  :step="0.01"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="onOffsetValueChange(row.index, 0, $event)"
                />
                <NumericField
                  label="ΔY"
                  :model-value="row.offset[1]"
                  unit="m"
                  size="sm"
                  :precision="3"
                  :step="0.01"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="onOffsetValueChange(row.index, 1, $event)"
                />
                <NumericField
                  label="ΔZ"
                  :model-value="row.offset[2]"
                  unit="m"
                  size="sm"
                  :precision="3"
                  :step="0.01"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="onOffsetValueChange(row.index, 2, $event)"
                />
                <UiToolButton
                  label="移除拆解偏移"
                  size="sm"
                  :disabled="!session.editable"
                  @click="removeOffset(row.index)"
                >
                  <Trash2 :size="14" aria-hidden="true" />
                </UiToolButton>
              </div>
              <p v-if="row.invalid" class="course-author-warning" role="alert">
                {{ row.invalid }}
              </p>
            </div>
            <div v-if="session.editable" class="course-author-offset-add">
              <UiSelect
                :key="offsetAddKey"
                :model-value="''"
                :options="addOffsetOptions"
                label="添加拆解部件"
                :placeholder="addOffsetOptions.length > 0 ? '选择部件…' : '没有可添加的部件'"
                size="sm"
                :disabled="addOffsetOptions.length === 0"
                @update:model-value="addOffsetByKey"
              />
              <UiButton
                variant="secondary"
                size="sm"
                :disabled="!canAddSelectionOffset"
                @click="addOffsetFromSelection"
              >
                <Plus :size="14" aria-hidden="true" />
                从当前选中添加
              </UiButton>
            </div>
          </div>
        </UiCollapsible>

        <UiCollapsible
          :model-value="experimentOpen"
          title="关联实验"
          dense
          @update:model-value="experimentOpen = $event"
        >
          <div class="course-author-field">
            <template v-if="experimentEnabled">
              <UiSelect
                v-if="experimentOptions.length"
                label="实验与版本"
                size="sm"
                :model-value="`${experimentFields.assetId}@${experimentFields.version}`"
                :options="experimentOptions"
                :disabled="!session.editable"
                @update:model-value="selectExperiment"
              />
              <div v-else class="course-author-grid">
                <UiInput
                  label="实验资产 ID"
                  :model-value="experimentFields.assetId"
                  size="sm"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="updateExperiment('assetId', $event)"
                />
                <UiInput
                  label="实验版本"
                  :model-value="experimentFields.version"
                  size="sm"
                  :readonly="!session.editable"
                  :disabled="!session.editable"
                  @update:model-value="updateExperiment('version', $event)"
                />
              </div>
              <p v-if="experimentInvalid" class="course-author-warning" role="alert">
                {{ experimentInvalid }}
              </p>
              <p
                v-if="state.experimentError?.stepId === selectedStep.id"
                class="course-author-alert"
                role="alert"
              >
                {{ state.experimentError.message }}
              </p>
              <div class="course-author-inline">
                <UiButton
                  variant="secondary"
                  size="sm"
                  :loading="state.openingStepId === selectedStep.id"
                  :disabled="
                    !experimentEnabled ||
                    experimentInvalid !== null ||
                    state.openingStepId !== null
                  "
                  @click="openExperiment"
                >
                  <ExternalLink :size="14" aria-hidden="true" />
                  打开关联实验
                </UiButton>
                <UiButton
                  variant="ghost"
                  size="sm"
                  :disabled="!session.editable"
                  @click="removeExperiment"
                >
                  取消关联
                </UiButton>
              </div>
            </template>
            <UiEmptyState
              v-else
              title="未关联实验"
              description="为步骤绑定已发布的实验入口，学生阅读时可直接打开。"
            >
              <template #actions>
                <UiButton
                  variant="secondary"
                  size="sm"
                  :disabled="!session.editable"
                  @click="addExperiment"
                >
                  <Plus :size="14" aria-hidden="true" />
                  添加关联实验
                </UiButton>
              </template>
            </UiEmptyState>
          </div>
        </UiCollapsible>
      </section>
    </div>
  </div>
</template>

<style scoped>
.course-author {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-md);
}

.course-author-head {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  flex: none;
  padding: var(--ui-space-3) var(--ui-space-3) var(--ui-space-2);
  border-bottom: 1px solid var(--ui-color-border-subtle);
  background: var(--ui-color-surface);
}

.course-author-save {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--ui-space-2);
}

.course-author-status-text {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.course-author-alert,
.course-author-warning {
  margin: 0;
  padding: 6px 8px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-xs);
  line-height: 1.45;
}

.course-author-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: var(--ui-space-3);
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-3);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.course-author-valid {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  color: var(--ui-color-success);
  font-size: var(--ui-font-size-sm);
  line-height: 1.5;
}

.course-author-valid svg {
  flex: none;
  margin-top: 2px;
}

.course-author-issues {
  margin: 0;
  padding-left: 18px;
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-sm);
  line-height: 1.55;
}

.course-author-section {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  padding: var(--ui-space-2);
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-lg);
  background: var(--ui-color-surface);
}

.course-author-section-head,
.course-author-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ui-space-2);
  flex-wrap: wrap;
}

.course-author-section-head h4,
.course-author-editor-title h4 {
  margin: 0;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-md);
  font-weight: 650;
}

.course-author-chapters {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
}

.course-author-chapter {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: var(--ui-space-2);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
  transition: border-color var(--ui-duration-fast) var(--ui-ease-standard);
}

.course-author-chapter.is-active {
  border-color: var(--ui-color-accent);
}

.course-author-chapter-meta {
  display: flex;
  align-items: center;
  gap: var(--ui-space-2);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.course-author-chapter-meta code {
  font-family: var(--ui-font-mono);
  overflow-wrap: anywhere;
}

.course-author-chapter-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 2px;
}

.course-author-inline {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--ui-space-2);
}

.course-author-hint {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.course-author-selection {
  min-width: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  overflow-wrap: anywhere;
}

.course-author-step-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.course-author-step-row {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-width: 0;
}

.course-author-step-index {
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex: none;
  border-radius: 50%;
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-style: normal;
  font-weight: 650;
}

.course-author-step-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
}

.course-author-step-eye {
  flex: none;
  color: var(--ui-color-accent);
}

.course-author-editor {
  gap: var(--ui-space-3);
}

.course-author-editor > :deep(.ui-collapsible) {
  padding-top: var(--ui-space-2);
  border-top: 1px solid var(--ui-color-border-subtle);
}

.course-author-field {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  padding: 2px 0 var(--ui-space-2);
}

.course-author-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: var(--ui-space-2);
}

.course-author-vector-label {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.course-author-vector {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--ui-space-2);
}

.course-author-vector--4 {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.course-author-offset {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
  padding: var(--ui-space-2);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
}

.course-author-offset-vector {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr)) auto;
  align-items: end;
  gap: var(--ui-space-2);
}

.course-author-offset-add {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
  gap: var(--ui-space-2);
}
</style>
