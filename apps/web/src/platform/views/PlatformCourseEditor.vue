<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import type {
  AssetRef,
  CourseDraft,
  CourseEdition,
  DeviceDefinition,
  RunFrame,
  ExperimentDesign,
  Id,
  Target,
  VersionAck,
} from '@edu/contracts'
import { sceneRef } from '@edu/assets'
import type { SceneTreeNode } from '@edu/workbench'
import { CourseAuthor } from '@edu/course'
import type { CourseSession } from '@edu/course'
import {
  ArrowLeft,
  Box,
  CircleCheck,
  Hand,
  Play,
  Rotate3D,
  RotateCcw,
  Rocket,
  ZoomIn,
  ZoomOut,
} from 'lucide-vue-next'
import {
  UiBusyState,
  UiButton,
  UiDialog,
  UiErrorState,
  UiSaveStatus,
  UiSelect,
  UiToolButton,
} from '@edu/ui'
import type { SaveStatus, UiSelectOption } from '@edu/ui'
import { errorMessage, request } from '../../api'
import { useSessionStore } from '../../stores/session'
import { useThemeStore } from '../../stores/theme'
import { STARTERS } from '../../starters'
import DesignEditor from '../components/DesignEditor.vue'
import DeviceViewport from '../components/DeviceViewport.vue'
import DeviceTestBench from '../components/DeviceTestBench.vue'
import { createPlatformAssetCatalog, type PlatformAssetCatalog } from '../asset-catalog'
import { createCourseEditorRuntime } from '../course-runtime'
import type { CourseEditorRuntime } from '../course-runtime'
import { ROLE_LABELS, cloneValue, makeRequestId } from '../shared'

const props = defineProps<{
  id: string
}>()

const router = useRouter()
const themeStore = useThemeStore()
const sessionStore = useSessionStore()

const loading = ref(true)
const loadError = ref('')
const draft = ref<CourseDraft | null>(null)
const revision = ref(0)
const savedJson = ref('')
const carriedDirty = ref(false)
const activeChapterId = ref('')
const experiments = STARTERS.map(item => ({ title: item.title, ref: sceneRef(item.id) }))
const preview = shallowRef<{
  title: string
  design: ExperimentDesign
  definitions: DeviceDefinition[]
} | null>(null)
const previewFrame = shallowRef<RunFrame | null>(null)
const previewTarget = ref<Target | null>(null)
const catalog = shallowRef<PlatformAssetCatalog | null>(null)
const runtime = shallowRef<CourseEditorRuntime | null>(null)
const runtimeKey = ref(0)
const canvasEl = ref<HTMLCanvasElement | null>(null)
const viewportEl = ref<HTMLElement | null>(null)
const busyMessage = ref('')
const actionError = ref('')
const publishing = ref(false)
const publishError = ref('')
const publishedEdition = ref<CourseEdition | null>(null)
const publishRequestId = ref(makeRequestId('course-publish'))
const cameraMode = ref<'orbit' | 'pan'>('orbit')

let loadToken = 0
let operationToken = 0
let scenePointer: { id: number; x: number; y: number } | null = null

const identityName = computed(() => {
  const roles = sessionStore.platform?.roles ?? []
  return roles.length > 0 ? roles.map((role) => ROLE_LABELS[role]).join(' · ') : '平台账号'
})

const session = computed<CourseSession | null>(() => runtime.value?.session ?? null)
const courseTitle = computed(
  () => session.value?.state.draft.title ?? draft.value?.title ?? '课程制作',
)
const chapterOptions = computed<UiSelectOption<string>[]>(() => {
  const chapters = session.value?.state.draft.chapters ?? draft.value?.chapters ?? []
  return chapters.map((chapter) => ({
    value: chapter.id,
    label: `${chapter.title || '未命名章节'}（${chapter.steps.length} 步）`,
  }))
})
const dirty = computed(() => carriedDirty.value || (session.value?.state.dirty ?? false))
const saveStatus = computed<SaveStatus>(
  () => session.value?.state.saveStatus ?? (dirty.value ? 'unsaved' : 'saved'),
)
const saveStatusText = computed(() => {
  if (saveStatus.value === 'saving') return '保存中…'
  if (saveStatus.value === 'error') return '保存失败'
  if (dirty.value || saveStatus.value === 'unsaved') return '有未保存修改'
  return `已保存 · 修订 ${revision.value}`
})
const viewReady = computed(() => runtime.value?.workbench.state.viewReady ?? false)
const viewError = computed(() => runtime.value?.workbench.state.viewError ?? null)

function findSceneNode(nodes: readonly SceneTreeNode[], target: Target): SceneTreeNode | null {
  for (const node of nodes) {
    if (node.target.deviceId !== target.deviceId) continue
    if (
      node.target.partPath.length === target.partPath.length &&
      node.target.partPath.every((segment, index) => segment === target.partPath[index])
    ) {
      return node
    }
    const child = findSceneNode(node.children, target)
    if (child !== null) return child
  }
  return null
}

const selectionLabel = computed(() => {
  const currentRuntime = runtime.value
  const target = currentRuntime?.workbench.state.selection ?? null
  if (currentRuntime === null || target === null) return '未选中部件'
  const node = findSceneNode(currentRuntime.workbench.state.tree, target)
  const pathLabel = target.partPath.length > 0 ? ` / ${target.partPath.join(' / ')}` : ''
  const portLabel = target.portId === undefined ? '' : ` · 端口 ${target.portId}`
  const title = node !== null && node.label.trim().length > 0 ? node.label : '部件'
  return `${title}（${target.deviceId}${pathLabel}${portLabel}）`
})

function captureSnapshot(currentRuntime: CourseEditorRuntime): CourseDraft {
  const snapshot = cloneValue(currentRuntime.session.state.draft)
  const chapter = snapshot.chapters.find(
    (item) => item.id === currentRuntime.session.chapterId,
  )
  if (chapter !== undefined) {
    chapter.design = cloneValue(currentRuntime.session.ctx.design.read())
  }
  return snapshot
}

async function persistDraft(snapshot: CourseDraft): Promise<VersionAck> {
  const content = cloneValue(snapshot)
  const ack = await request(
    'PUT /platform/courses/:id',
    { expectedRevision: revision.value, content },
    { id: props.id },
  )
  revision.value = ack.revision
  draft.value = content
  savedJson.value = JSON.stringify(content)
  carriedDirty.value = false
  publishRequestId.value = makeRequestId('course-publish')
  return ack
}

async function disposeRuntime(currentRuntime: CourseEditorRuntime): Promise<void> {
  try {
    await currentRuntime.dispose()
  } catch (error) {
    console.error('释放课程编辑工作台失败', error)
  }
}

function swapRuntime(
  nextDraft: CourseDraft,
  chapterId: Id,
  initialDirty: boolean,
): void {
  const currentCatalog = catalog.value
  if (currentCatalog === null) throw new Error('课程资产目录尚未就绪')
  const chapter = nextDraft.chapters.find((item) => item.id === chapterId)
  if (chapter === undefined) throw new Error(`课程草稿缺少当前章节：${chapterId}`)
  const nextRuntime = createCourseEditorRuntime({
    courseId: props.id,
    title: nextDraft.title,
    context: `课程制作 · ${chapter.title || '未命名章节'}`,
    chapterId,
    draft: nextDraft,
    definitions: currentCatalog.definitions(),
    openExperiment: previewLinkedExperiment,
    saveCourse: persistDraft,
    initialDirty,
    theme: themeStore.theme,
    identityName: identityName.value,
  })
  const previous = runtime.value
  runtime.value = nextRuntime
  runtimeKey.value += 1
  activeChapterId.value = chapterId
  carriedDirty.value = initialDirty
  if (previous !== null) {
    void disposeRuntime(previous)
  }
}

async function bootstrap(): Promise<void> {
  const token = ++loadToken
  const previous = runtime.value
  runtime.value = null
  loading.value = true
  loadError.value = ''
  actionError.value = ''
  publishError.value = ''
  publishedEdition.value = null
  busyMessage.value = ''
  draft.value = null
  catalog.value = null
  activeChapterId.value = ''
  carriedDirty.value = false
  if (previous !== null) {
    await disposeRuntime(previous)
  }
  try {
    const [result, currentCatalog] = await Promise.all([
      request('GET /platform/courses/:id', undefined, { id: props.id }),
      createPlatformAssetCatalog(),
    ])
    if (token !== loadToken) return
    const content = cloneValue(result.content)
    const firstChapter = content.chapters[0]
    if (firstChapter === undefined) {
      throw new Error('课程草稿缺少章节，无法进入编排。')
    }
    await currentCatalog.prepareDesign(firstChapter.design)
    if (token !== loadToken) return
    draft.value = content
    revision.value = result.revision
    savedJson.value = JSON.stringify(content)
    catalog.value = currentCatalog
    publishRequestId.value = makeRequestId('course-publish')
    swapRuntime(content, firstChapter.id, false)
    loading.value = false
  } catch (cause) {
    if (token !== loadToken) return
    loadError.value = errorMessage(cause)
    loading.value = false
  }
}

async function switchChapter(nextChapterId: string): Promise<void> {
  const currentRuntime = runtime.value
  if (
    currentRuntime === null ||
    nextChapterId === activeChapterId.value ||
    busyMessage.value !== '' ||
    publishing.value
  ) {
    return
  }
  if (currentRuntime.session.state.saveStatus === 'saving') return
  const token = ++operationToken
  busyMessage.value = '正在切换章节并加载三维场景…'
  actionError.value = ''
  try {
    const initialSnapshot = captureSnapshot(currentRuntime)
    const targetChapter = initialSnapshot.chapters.find(
      (item) => item.id === nextChapterId,
    )
    if (targetChapter === undefined) {
      throw new Error(`章节不存在：${nextChapterId}`)
    }
    const currentCatalog = catalog.value
    if (currentCatalog === null) throw new Error('课程资产目录尚未就绪')
    await currentCatalog.prepareDesign(targetChapter.design)
    if (token !== operationToken) return
    const snapshot = captureSnapshot(currentRuntime)
    const isDirty = JSON.stringify(snapshot) !== savedJson.value
    draft.value = snapshot
    swapRuntime(snapshot, nextChapterId, isDirty)
  } catch (cause) {
    if (token === operationToken) {
      actionError.value = `切换章节失败：${errorMessage(cause)}`
    }
  } finally {
    if (token === operationToken) busyMessage.value = ''
  }
}

async function replaceActiveDesign(nextDesign: ExperimentDesign): Promise<void> {
  const currentRuntime = runtime.value
  if (
    currentRuntime === null ||
    busyMessage.value !== '' ||
    publishing.value ||
    currentRuntime.session.state.saveStatus === 'saving'
  ) {
    return
  }
  const token = ++operationToken
  busyMessage.value = '正在更新章节场景…'
  actionError.value = ''
  try {
    const chapterId = currentRuntime.session.chapterId
    const snapshot = captureSnapshot(currentRuntime)
    const chapter = snapshot.chapters.find((item) => item.id === chapterId)
    if (chapter === undefined) throw new Error(`当前章节不存在：${chapterId}`)
    chapter.design = cloneValue(nextDesign)
    const currentCatalog = catalog.value
    if (currentCatalog === null) throw new Error('课程资产目录尚未就绪')
    await currentCatalog.prepareDesign(chapter.design)
    if (token !== operationToken) return
    const isDirty = JSON.stringify(snapshot) !== savedJson.value
    draft.value = snapshot
    swapRuntime(snapshot, chapterId, isDirty)
  } catch (cause) {
    if (token === operationToken) {
      actionError.value = `更新场景设计失败：${errorMessage(cause)}`
    }
  } finally {
    if (token === operationToken) busyMessage.value = ''
  }
}

async function publishCourse(): Promise<void> {
  const currentRuntime = runtime.value
  if (!currentRuntime || publishing.value || busyMessage.value !== '') return
  if (currentRuntime.session.state.saveStatus === 'saving') return
  publishing.value = true
  publishError.value = ''
  publishedEdition.value = null
  try {
    if (dirty.value) {
      await currentRuntime.session.save()
      if (currentRuntime.session.state.saveStatus === 'error') {
        publishError.value = currentRuntime.session.state.saveError ?? '保存课程草稿失败，未提交发布'
        return
      }
      if (currentRuntime.session.state.dirty) {
        publishError.value = '保存期间草稿发生变化，请确认保存结果后再发布'
        return
      }
    }
    const edition = await request(
      'POST /platform/courses/:id/publish',
      { expectedRevision: revision.value, requestId: publishRequestId.value },
      { id: props.id },
    )
    publishedEdition.value = edition
    publishRequestId.value = makeRequestId('course-publish')
  } catch (cause) {
    publishError.value = errorMessage(cause)
  } finally {
    publishing.value = false
  }
}

function previewDesign(title: string, design: ExperimentDesign) {
  const assets = catalog.value!
  const definitions = assets.definitions()
  previewFrame.value = null
  previewTarget.value = null
  preview.value = { title, design, definitions }
}

function previewChapter() {
  const current = runtime.value!
  previewDesign(current.session.getActiveChapter().title, cloneValue(current.engine.snapshot()))
}

async function previewLinkedExperiment(ref: AssetRef) {
  const starter = STARTERS.find(({ id }) => {
    const version = sceneRef(id)
    return ref.assetId === version.assetId && ref.version === version.version
  })
  if (!starter) throw new Error('找不到该版本的关联实验，请重新选择。')
  previewDesign(starter.title, cloneValue(starter.design))
}

function setViewPreset(preset: 'top' | 'front' | 'side' | 'reset'): void {
  runtime.value?.workbench.setViewPreset(preset)
}

function setCameraMode(mode: 'orbit' | 'pan'): void {
  cameraMode.value = mode
  runtime.value?.workbench.setViewCameraMode(mode)
}

function zoomView(factor: number): void {
  runtime.value?.workbench.zoomView(factor)
}

function retryView(): void {
  const currentRuntime = runtime.value
  if (currentRuntime === null) return
  if (canvasEl.value !== null) currentRuntime.attachCanvas(canvasEl.value)
  void currentRuntime.workbench.loadView()
}

function onScenePointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  scenePointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
}

function onScenePointerUp(event: PointerEvent): void {
  const start = scenePointer
  if (!start || start.id !== event.pointerId) return
  scenePointer = null
  if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return
  const currentRuntime = runtime.value
  const host = viewportEl.value
  if (currentRuntime === null || host === null) return
  const rect = host.getBoundingClientRect()
  try {
    const hit = currentRuntime.workbench.ctx.view.pick({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    })
    if (hit === null) {
      currentRuntime.workbench.select(null)
      return
    }
    const target: Target = { deviceId: hit.deviceId, partPath: [...hit.partPath] }
    if (hit.portId !== undefined) target.portId = hit.portId
    currentRuntime.workbench.select(target)
  } catch (cause) {
    currentRuntime.workbench.notify(errorMessage(cause), 'error')
  }
}

function onScenePointerCancel(): void {
  scenePointer = null
}

function leave(): void {
  void router.push('/platform/courses')
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (!dirty.value) return
  event.preventDefault()
  event.returnValue = ''
}

watch(
  [canvasEl, runtime],
  ([canvas, currentRuntime]) => {
    if (canvas !== null && currentRuntime !== null) {
      currentRuntime.attachCanvas(canvas)
    }
  },
  { immediate: true, flush: 'post' },
)

onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  void bootstrap()
})

onBeforeRouteLeave(() => {
  if (!dirty.value) return true
  return window.confirm('当前课程有未保存修改，离开后这些修改将丢失。确定离开吗？')
})

onBeforeUnmount(() => {
  loadToken += 1
  operationToken += 1
  window.removeEventListener('beforeunload', onBeforeUnload)
  const currentRuntime = runtime.value
  runtime.value = null
  if (currentRuntime !== null) {
    void disposeRuntime(currentRuntime)
  }
})
</script>

<template>
  <div class="course-editor-root">
    <header class="ce-header">
      <div class="ce-header__left">
        <UiButton variant="ghost" size="sm" class="ce-back" @click="leave">
          <ArrowLeft :size="15" aria-hidden="true" />
          课程列表
        </UiButton>
        <span class="ce-divider" aria-hidden="true"></span>
        <div class="ce-heading">
          <span class="ce-eyebrow">课程制作</span>
          <h1 class="ce-title" :title="courseTitle">{{ courseTitle }}</h1>
        </div>
      </div>

      <div class="ce-header__chapter">
        <UiSelect
          :model-value="activeChapterId"
          :options="chapterOptions"
          label="当前章节"
          hide-label
          size="sm"
          :disabled="runtime === null || busyMessage !== '' || publishing"
          @update:model-value="(value) => void switchChapter(value)"
        />
      </div>

      <div class="ce-header__actions">
        <UiSaveStatus :status="saveStatus" :text="saveStatusText" compact />
        <UiButton
          variant="secondary"
          size="sm"
          :disabled="runtime === null || busyMessage !== ''"
          @click="previewChapter"
        >
          <Play :size="15" aria-hidden="true" />
          试运行章节
        </UiButton>
        <UiButton
          variant="primary"
          size="sm"
          :loading="publishing"
          :disabled="runtime === null || busyMessage !== '' || saveStatus === 'saving'"
          @click="publishCourse"
        >
          <Rocket v-if="!publishing" :size="15" aria-hidden="true" />
          发布版本
        </UiButton>
      </div>
    </header>

    <div v-if="actionError || publishError || publishedEdition" class="ce-notices">
      <p v-if="actionError" class="plat-alert plat-alert--error" role="alert">{{ actionError }}</p>
      <p v-if="publishError" class="plat-alert plat-alert--error" role="alert">{{ publishError }}</p>
      <p v-if="publishedEdition" class="plat-alert plat-alert--success" role="status">
        <CircleCheck :size="15" aria-hidden="true" />
        已发布课程版本 {{ publishedEdition.version }}，共 {{ publishedEdition.chapters.length }} 章。
      </p>
    </div>

    <div v-if="loading" class="ce-state">
      <UiBusyState label="正在加载课程草稿与场景资产…" />
    </div>

    <div v-else-if="loadError" class="ce-state">
      <UiErrorState title="无法打开课程" :message="loadError">
        <template #actions>
          <UiButton variant="secondary" @click="leave">返回课程列表</UiButton>
          <UiButton variant="primary" @click="bootstrap">重试</UiButton>
        </template>
      </UiErrorState>
    </div>

    <div v-else-if="runtime && catalog" class="ce-body">
      <aside class="ce-left">
        <div class="ce-left__head">
          <div>
            <h2 class="ce-panel-title">章节实验设计</h2>
            <p class="ce-panel-desc">配置实验范围、产品、设备、连接、程序与初始条件。</p>
          </div>
        </div>
        <div class="ce-left__body">
          <DesignEditor
            :session="runtime.session"
            :catalog="catalog"
            @replace-design="replaceActiveDesign"
          />
        </div>
      </aside>

      <section class="ce-stage">
        <div class="ce-stage__bar">
          <div class="ce-stage__title">
            <Box :size="15" aria-hidden="true" />
            <span>三维场景</span>
          </div>
          <div class="ce-stage__tools">
            <UiButton variant="ghost" size="sm" @click="setViewPreset('reset')">
              <RotateCcw :size="14" aria-hidden="true" />
              等轴
            </UiButton>
            <UiButton variant="ghost" size="sm" @click="setViewPreset('top')">俯视</UiButton>
            <UiButton variant="ghost" size="sm" @click="setViewPreset('front')">正视</UiButton>
            <UiButton variant="ghost" size="sm" @click="setViewPreset('side')">侧视</UiButton>
            <span class="ce-tool-divider" aria-hidden="true"></span>
            <UiButton
              variant="ghost"
              size="sm"
              :pressed="cameraMode === 'orbit'"
              title="拖动旋转视角"
              @click="setCameraMode('orbit')"
            >
              <Rotate3D :size="14" aria-hidden="true" />
              旋转
            </UiButton>
            <UiButton
              variant="ghost"
              size="sm"
              :pressed="cameraMode === 'pan'"
              title="拖动平移视角"
              @click="setCameraMode('pan')"
            >
              <Hand :size="14" aria-hidden="true" />
              平移
            </UiButton>
            <UiToolButton label="放大" size="sm" @click="zoomView(0.84)">
              <ZoomIn :size="15" aria-hidden="true" />
            </UiToolButton>
            <UiToolButton label="缩小" size="sm" @click="zoomView(1.19)">
              <ZoomOut :size="15" aria-hidden="true" />
            </UiToolButton>
          </div>
        </div>

        <div
          ref="viewportEl"
          class="ce-stage__viewport"
          @pointerdown="onScenePointerDown"
          @pointerup="onScenePointerUp"
          @pointercancel="onScenePointerCancel"
        >
          <canvas
            :key="runtimeKey"
            ref="canvasEl"
            class="ce-stage__canvas"
            aria-label="课程三维场景"
          />
          <div v-if="!viewReady && viewError === null" class="ce-stage__overlay">
            <UiBusyState compact label="正在加载三维场景…" />
          </div>
          <div
            v-if="viewError !== null"
            class="ce-stage__overlay"
            @pointerdown.stop
            @pointerup.stop
            @click.stop
          >
            <UiErrorState
              title="三维场景加载失败"
              :message="viewError"
              retry-label="重试"
              @retry="retryView"
            />
          </div>
          <span class="ce-selection-chip" role="status">{{ selectionLabel }}</span>
          <span class="ce-stage__hint">点击场景中的部件可选中；在右侧步骤中点击「使用当前选中」设为观察目标。</span>
          <div v-if="busyMessage !== ''" class="ce-busy-mask" role="status">
            <UiBusyState compact :label="busyMessage" />
          </div>
        </div>
      </section>

      <aside class="ce-right">
        <CourseAuthor :key="runtimeKey" :session="runtime.session" :experiments="experiments" />
      </aside>

      <div v-if="busyMessage !== '' && runtime !== null" class="ce-body-busy" aria-hidden="true"></div>
    </div>
    <UiDialog
      :model-value="preview !== null"
      size="lg"
      :title="`试运行 · ${preview?.title}`"
      @close="preview = null"
    >
      <div v-if="preview" class="ce-preview">
        <DeviceViewport
          label="课程实验预览"
          :design="preview.design"
          :definitions="preview.definitions"
          :selected="previewTarget"
          :frame="previewFrame"
        />
        <DeviceTestBench
          :design="preview.design"
          :definitions="preview.definitions"
          @frame="previewFrame = $event"
          @locate="previewTarget = $event"
        />
      </div>
    </UiDialog>
  </div>
</template>

<style scoped>
.ce-preview {
  display: grid;
  grid-template-rows: minmax(210px, 1fr) minmax(185px, 28vh);
  gap: var(--ui-space-3);
  height: min(70vh, 720px);
}

.course-editor-root {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  flex-direction: column;
  min-width: 1000px;
  min-height: 0;
  overflow: hidden;
  background: var(--ui-color-bg);
  color: var(--ui-color-text);
  font-family: var(--ui-font-family);
  font-size: var(--ui-font-size-base);
}

.ce-header {
  flex: none;
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 62px;
  padding: 9px 16px;
  background: var(--ui-color-surface);
  border-bottom: 1px solid var(--ui-color-border);
  box-shadow: 0 1px 4px color-mix(in srgb, var(--ui-color-text-strong) 5%, transparent);
  z-index: 2;
}

.ce-header__left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 auto;
  min-width: 0;
}

.ce-back {
  flex: none;
}

.ce-divider {
  width: 1px;
  height: 26px;
  flex: none;
  background: var(--ui-color-border);
}

.ce-heading {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.ce-eyebrow {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-weight: 650;
  letter-spacing: 0.04em;
}

.ce-title {
  margin: 0;
  overflow: hidden;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-lg);
  font-weight: 700;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ce-header__chapter {
  flex: 0 1 310px;
  min-width: 210px;
}

.ce-header__actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 9px;
}

.ce-notices {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 16px 0;
}

.ce-notices .plat-alert {
  display: flex;
  align-items: center;
  gap: 7px;
}

.ce-state {
  flex: 1 1 auto;
  display: grid;
  place-items: center;
  min-height: 0;
  padding: 24px;
}

.ce-body {
  position: relative;
  flex: 1 1 auto;
  display: grid;
  grid-template-columns: clamp(300px, 24vw, 356px) minmax(320px, 1fr) clamp(350px, 29vw, 416px);
  gap: 12px;
  min-height: 0;
  padding: 12px 14px 14px;
}

.ce-left,
.ce-stage,
.ce-right {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--ui-color-surface);
  border: 1px solid var(--ui-color-border);
  border-radius: 15px;
  box-shadow: 0 2px 5px color-mix(in srgb, var(--ui-color-text-strong) 5%, transparent);
}

.ce-left {
  display: flex;
  flex-direction: column;
}

.ce-left__head {
  flex: none;
  padding: 12px 14px 10px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
}

.ce-panel-title {
  margin: 0;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-md);
  font-weight: 650;
  line-height: 1.4;
}

.ce-panel-desc {
  margin: 3px 0 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}

.ce-left__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.ce-left__body :deep(.plat-panel) {
  padding: 11px 12px;
  border-radius: var(--ui-radius-lg);
}

.ce-left__body :deep(.plat-panel__head) {
  margin-bottom: 8px;
}

.ce-left__body :deep(.plat-panel__title) {
  font-size: var(--ui-font-size-base);
}

.ce-left__body :deep(.plat-panel__desc) {
  font-size: var(--ui-font-size-xs);
}

.ce-stage {
  display: flex;
  flex-direction: column;
}

.ce-stage__bar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 44px;
  padding: 5px 10px 5px 14px;
  border-bottom: 1px solid var(--ui-color-border-subtle);
  background: var(--ui-color-surface);
}

.ce-stage__title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
  font-weight: 650;
}

.ce-stage__title svg {
  color: var(--ui-color-accent);
}

.ce-stage__tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 1px;
}

.ce-tool-divider {
  width: 1px;
  height: 16px;
  margin: 0 3px;
  background: var(--ui-color-border);
}

.ce-stage__viewport {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  isolation: isolate;
  background:
    radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--ui-color-accent-soft) 55%, var(--ui-color-surface)), transparent 68%),
    var(--ui-color-surface-subtle);
}

.ce-stage__canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
}

.ce-stage__canvas:active {
  cursor: grabbing;
}

.ce-stage__overlay {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: grid;
  place-items: center;
  padding: 18px;
  background: color-mix(in srgb, var(--ui-color-surface) 84%, transparent);
  backdrop-filter: blur(2px);
}

.ce-selection-chip {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  max-width: calc(100% - 24px);
  padding: 5px 10px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-pill);
  background: color-mix(in srgb, var(--ui-color-surface) 92%, transparent);
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: var(--ui-shadow-sm);
  pointer-events: none;
}

.ce-stage__hint {
  position: absolute;
  bottom: 14px;
  left: 50%;
  z-index: 3;
  max-width: calc(100% - 28px);
  padding: 6px 12px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-pill);
  background: color-mix(in srgb, var(--ui-color-surface) 90%, transparent);
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.45;
  text-align: center;
  transform: translateX(-50%);
  pointer-events: none;
}

.ce-busy-mask {
  position: absolute;
  inset: 0;
  z-index: 6;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--ui-color-surface) 72%, transparent);
  backdrop-filter: blur(2px);
}

.ce-body-busy {
  position: absolute;
  inset: 12px 14px 14px;
  z-index: 7;
  border-radius: 15px;
  cursor: progress;
}

.ce-right {
  display: flex;
  flex-direction: column;
}

.ce-right :deep(.course-author) {
  height: 100%;
  min-height: 0;
}

@media (max-width: 1240px) {
  .ce-body {
    grid-template-columns: 296px minmax(300px, 1fr) 356px;
    gap: 10px;
    padding: 10px;
  }

  .ce-header {
    gap: 10px;
    padding-inline: 12px;
  }
}
</style>
