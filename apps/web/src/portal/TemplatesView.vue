<script setup lang="ts">
import { STARTERS } from '../starters'
import { computed, ref, toRaw, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Check, Lock, PenLine, Plus, Send } from 'lucide-vue-next'
import {
  NumericField,
  UiButton,
  UiDialog,
  UiEmptyState,
  UiInput,
  UiSaveStatus,
  UiSelect,
  UiSwitch,
  UiTextarea,
} from '@edu/ui'
import type { SaveStatus, UiSelectOption } from '@edu/ui'
import { DEFAULT_ASSESSMENT_SECONDS } from '@edu/contracts'
import type {
  AssignmentPolicy,
  Criterion,
  Depth,
  ExperimentDesign,
  ExperimentTemplate,
  ProductId,
  ResourceSummary,
  TeachingClass,
  VersionAck,
} from '@edu/contracts'
import { request, requestWithAccess } from '../api'
import { useSessionStore } from '../stores/session'
import { definitions } from '@edu/assets'
import { CriteriaEditor } from '@edu/course'
import GateStates from './GateStates.vue'
import LabProductPicker from './LabProductPicker.vue'
import {
  ASSISTANT_MODE_LABELS,
  DEPTH_LABELS,
  LAB_PRODUCTS,
  LANGUAGE_LABELS,
  PRODUCT_META,
  allowedAssignmentLanguages,
  collectAll,
  createBlankDesign,
  earliestAccess,
  formatDateTime,
  initialLabSelection,
  labSelectionPreview,
  newId,
  productNames,
  reportApiError,
  splitLines,
  starterAllowed,
  useAccessData,
} from './lib'

interface TemplateListData {
  templates: ResourceSummary[]
}

interface TemplateDetailData {
  template: VersionAck & { content: ExperimentTemplate }
  classes: TeachingClass[]
}

const store = useSessionStore()
const route = useRoute()
const router = useRouter()

const selectedId = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''))

function loadListData() {
  return collectAll((query) => requestWithAccess('GET /templates', query)).then((result) => ({
    data: { templates: result.items },
    accessUntil: result.accessUntil,
  }))
}

const {
  data: listData,
  loading: listLoading,
  error: listError,
  expired: listExpired,
  load: loadList,
} = useAccessData<TemplateListData>(loadListData)

async function fetchTemplateDetail() {
  const id = selectedId.value
  const [templateRes, classesRes] = await Promise.all([
    requestWithAccess('GET /templates/:id', undefined, { id }),
    collectAll((query) => requestWithAccess('GET /classes', query)),
  ])
  return {
    data: { template: templateRes.data, classes: classesRes.items },
    accessUntil: earliestAccess(templateRes.accessUntil, classesRes.accessUntil),
  }
}

const {
  data: detail,
  loading: detailLoading,
  error: detailError,
  expired: detailExpired,
  load: loadDetail,
} = useAccessData<TemplateDetailData>(fetchTemplateDetail)

const CUSTOM_CHOICE = 'custom'
const depthKeys: readonly Depth[] = ['basic', 'standard', 'advanced']
const depthOptions: UiSelectOption<Depth>[] = depthKeys.map((value) => ({
  value,
  label: DEPTH_LABELS[value],
}))
const entitledProducts = computed(() => store.school?.products ?? [])
const existingLabs = computed(() =>
  LAB_PRODUCTS.filter((id) => entitledProducts.value.includes(id)),
)
const createOpen = ref(false)
const createTitle = ref('')
const createChoiceId = ref('')
const createLabProducts = ref<ProductId[]>([])
const createDepth = ref<Depth>('standard')
const createBusy = ref(false)
const createError = ref('')
const authorizedStarters = computed(() =>
  STARTERS.filter((item) => starterAllowed(item, entitledProducts.value)),
)
const createStarter = computed(() =>
  authorizedStarters.value.find((item) => item.id === createChoiceId.value) ?? null,
)
const createCustom = computed(
  () => createChoiceId.value === CUSTOM_CHOICE && existingLabs.value.length > 0,
)
const createCustomPreview = computed(() =>
  labSelectionPreview(createLabProducts.value, entitledProducts.value),
)
const createDesign = computed<ExperimentDesign | null>(() => {
  if (createStarter.value) return createStarter.value.design
  if (createCustom.value && createLabProducts.value.length > 0) {
    return createBlankDesign(createDepth.value, createLabProducts.value)
  }
  return null
})

const title = ref('')
const objectivesText = ref('')
const stepsText = ref('')
const language = ref<AssignmentPolicy['language']>('free')
const lockHardware = ref(false)
const assistantMode = ref<AssignmentPolicy['assistantMode']>('off')
const requireReport = ref(false)
const aiReview = ref(false)
const assessmentSeconds = ref(DEFAULT_ASSESSMENT_SECONDS)
const criteria = ref<Criterion[]>([])
const courseSource = ref<ExperimentTemplate['courseSource'] | null>(null)
const design = ref<ExperimentDesign | null>(null)
const revision = ref(0)
const savedFingerprint = ref('')
const saving = ref(false)
const saveError = ref('')
const saveNotice = ref('')
const selectedClassId = ref('')
const publishing = ref(false)
const publishError = ref('')
const published = ref<{ assignmentId: string; publishedAt: string } | null>(null)
let publishIntent: { classId: string; expectedRevision: number; requestId: string } | null = null

const languageOptions = computed<UiSelectOption<AssignmentPolicy['language']>[]>(() =>
  allowedAssignmentLanguages(design.value?.products ?? [], entitledProducts.value).map(
    (value) => ({
      value,
      label: LANGUAGE_LABELS[value],
    }),
  ),
)

const assistantKeys: readonly AssignmentPolicy['assistantMode'][] = ['off', 'guide', 'full']
const assistantOptions: UiSelectOption<AssignmentPolicy['assistantMode']>[] =
  assistantKeys.map((value) => ({ value, label: ASSISTANT_MODE_LABELS[value] }))

const classOptions = computed<UiSelectOption<string>[]>(() =>
  (detail.value?.classes ?? []).map((item) => ({
    value: item.classId,
    label: item.gradeLevel ? `${item.name} · ${item.gradeLevel}` : item.name,
  })),
)

function buildDraft(): ExperimentTemplate | null {
  if (!design.value) return null
  const content: ExperimentTemplate = {
    title: title.value.trim(),
    objectives: splitLines(objectivesText.value),
    steps: splitLines(stepsText.value),
    design: design.value,
    policy: {
      language: language.value,
      lockHardware: lockHardware.value,
      assistantMode: assistantMode.value,
      requireReport: requireReport.value,
      aiReview: aiReview.value,
      assessmentSeconds: assessmentSeconds.value,
    },
    criteria: criteria.value,
  }
  if (courseSource.value) content.courseSource = courseSource.value
  return content
}

const draft = computed(() => buildDraft())
const dirty = computed(
  () =>
    draft.value !== null &&
    (savedFingerprint.value === '' || JSON.stringify(draft.value) !== savedFingerprint.value),
)

const saveStatus = computed<SaveStatus>(() => {
  if (saving.value) return 'saving'
  if (saveError.value) return 'error'
  if (dirty.value) return 'unsaved'
  return 'saved'
})

function resetForm(value: TemplateDetailData) {
  const content = value.template.content
  title.value = content.title
  objectivesText.value = content.objectives.join('\n')
  stepsText.value = content.steps.join('\n')
  language.value = content.policy.language
  lockHardware.value = content.policy.lockHardware
  assistantMode.value = content.policy.assistantMode
  requireReport.value = content.policy.requireReport
  aiReview.value = content.policy.aiReview
  assessmentSeconds.value = content.policy.assessmentSeconds
  criteria.value = structuredClone(toRaw(content.criteria))
  courseSource.value = content.courseSource ?? null
  design.value = content.design
  revision.value = value.template.revision
  saving.value = false
  saveError.value = ''
  saveNotice.value = ''
  publishError.value = ''
  published.value = null
  publishIntent = null
  savedFingerprint.value = JSON.stringify(buildDraft())
  if (!value.classes.some((item) => item.classId === selectedClassId.value)) {
    selectedClassId.value = value.classes[0]?.classId ?? ''
  }
}

watch(
  selectedId,
  (id) => {
    if (!store.teacher) return
    if (id) void loadDetail()
    else void loadList()
  },
  { immediate: true },
)

watch(detail, (value) => {
  if (value) resetForm(value)
})

function openCreate() {
  createTitle.value = ''
  createError.value = ''
  createLabProducts.value = initialLabSelection(entitledProducts.value)
  createDepth.value = 'standard'
  const starters = authorizedStarters.value
  if (starters[0]) createChoiceId.value = starters[0].id
  else if (existingLabs.value.length > 0) createChoiceId.value = CUSTOM_CHOICE
  else createChoiceId.value = ''
  createOpen.value = true
}

async function submitCreate() {
  const nextTitle = createTitle.value.trim()
  if (!nextTitle) {
    createError.value = '请输入实验模板标题'
    return
  }
  const selectedDesign = createDesign.value
  if (!selectedDesign) {
    createError.value = '当前院校尚未开通可创建实验的实验室'
    return
  }
  if (createBusy.value) return
  createBusy.value = true
  createError.value = ''
  try {
    const content: ExperimentTemplate = {
      title: nextTitle,
      objectives: [],
      steps: [],
      design: selectedDesign,
      policy: {
        language: 'free',
        lockHardware: false,
        assistantMode: 'off',
        requireReport: false,
        aiReview: false,
        assessmentSeconds: DEFAULT_ASSESSMENT_SECONDS,
      },
      criteria: [],
    }
    const ack = await request('POST /templates', content)
    createOpen.value = false
    await router.push(`/templates/${ack.id}`)
  } catch (cause) {
    createError.value = reportApiError(cause)
  } finally {
    createBusy.value = false
  }
}

async function saveTemplate(): Promise<boolean> {
  const id = selectedId.value
  const content = draft.value
  if (!id || !content || saving.value) return false
  saving.value = true
  saveError.value = ''
  saveNotice.value = ''
  try {
    const ack = await request(
      'PUT /templates/:id',
      { expectedRevision: revision.value, content },
      { id },
    )
    revision.value = ack.revision
    title.value = content.title
    savedFingerprint.value = JSON.stringify(content)
    saveNotice.value = `已保存，当前修订 ${ack.revision}`
    return true
  } catch (cause) {
    saveError.value = reportApiError(cause)
    return false
  } finally {
    saving.value = false
  }
}

async function openDesignEditor() {
  if (dirty.value) {
    const saved = await saveTemplate()
    if (!saved) return
  }
  if (!selectedId.value) return
  await router.push(`/templates/${selectedId.value}/edit`)
}

async function publishTemplate() {
  const id = selectedId.value
  if (!id) return
  if (!selectedClassId.value) {
    publishError.value = '请选择目标教学班'
    return
  }
  if (dirty.value) {
    const saved = await saveTemplate()
    if (!saved) {
      publishError.value = '保存当前模板失败，未发布。'
      return
    }
  }
  if (
    !publishIntent ||
    publishIntent.classId !== selectedClassId.value ||
    publishIntent.expectedRevision !== revision.value
  ) {
    publishIntent = {
      classId: selectedClassId.value,
      expectedRevision: revision.value,
      requestId: newId('publish'),
    }
  }
  publishing.value = true
  publishError.value = ''
  try {
    const result = await request(
      'POST /templates/:id/publish',
      {
        classId: publishIntent.classId,
        expectedRevision: publishIntent.expectedRevision,
        requestId: publishIntent.requestId,
      },
      { id },
    )
    published.value = result
    publishIntent = null
  } catch (cause) {
    publishError.value = reportApiError(cause)
  } finally {
    publishing.value = false
  }
}

function backToList() {
  void router.push('/templates')
}
</script>

<template>
  <div v-if="!store.teacher" class="p-state">
    <UiEmptyState
      title="教师工作区"
      description="实验模板由教师或院校管理员创建与维护。"
      :icon="Lock"
    >
      <template #actions>
        <UiButton variant="secondary" @click="router.push('/')">返回首页</UiButton>
      </template>
    </UiEmptyState>
  </div>

  <template v-else-if="selectedId">
    <GateStates
      :expired="detailExpired"
      :error="detailError"
      :loading="detailLoading"
      label="正在加载实验模板…"
      @refresh="loadDetail"
    >
      <template v-if="detail">
        <div class="p-head">
          <div class="p-head-left">
            <button type="button" class="p-back" @click="backToList">
              <ArrowLeft :size="16" />返回模板列表
            </button>
            <h1 class="p-title">{{ title || detail.template.content.title }}</h1>
            <p class="p-sub">配置实验信息、评分标准与作业策略，当前修订 {{ revision }}。</p>
          </div>
          <div class="p-head-actions">
            <UiSaveStatus :status="saveStatus" />
            <UiButton variant="secondary" @click="openDesignEditor">
              <PenLine :size="16" />编辑实验设计
            </UiButton>
            <UiButton variant="primary" :loading="saving" @click="saveTemplate">保存修改</UiButton>
          </div>
        </div>

        <p v-if="saveNotice" class="p-alert is-success" role="status">{{ saveNotice }}</p>
        <p v-if="saveError" class="p-alert is-danger" role="alert">{{ saveError }}</p>

        <div class="p-detail-grid">
          <div class="p-section-stack">
            <section class="panel p-form-panel">
              <h2>基本信息</h2>
              <UiInput
                v-model="title"
                label="模板标题"
                placeholder="输入实验名称"
                required
              />
              <div class="p-form-grid p-form-grid--2">
                <UiTextarea
                  v-model="objectivesText"
                  label="教学目标（每行一条）"
                  placeholder="例如：理解红外反射传感器的工作原理"
                  :rows="3"
                />
                <UiTextarea
                  v-model="stepsText"
                  label="实验步骤（每行一条）"
                  placeholder="例如：装配循迹小车并检查接线"
                  :rows="3"
                />
              </div>
              <p v-if="courseSource" class="p-hint">
                来源课程 · 版本 {{ courseSource.version }}，实验步骤沿用该课程章节。
              </p>
            </section>

            <section class="panel p-form-panel">
              <div class="p-section-head">
                <div>
                  <h2>评分标准</h2>
                  <p class="p-hint">
                    按发布规则配置自动项与人工评价项；自动项需指定设备测量目标与判断条件。
                  </p>
                </div>
              </div>
              <div v-if="criteria.some(item => item.kind === 'simulation')" class="p-form-grid p-form-grid--2">
                <NumericField
                  v-model="assessmentSeconds"
                  label="循迹测评时限（秒）"
                  :min="1"
                  :precision="0"
                  :step="1"
                />
                <p class="p-hint">跑完第一圈即结束。到达时限仍未完成时，记录已测得的结果。</p>
              </div>
              <CriteriaEditor v-if="design" v-model="criteria" :design="design" :definitions="definitions" />
            </section>

            <section class="panel p-form-panel">
              <h2>作业策略</h2>
              <div class="p-form-grid p-form-grid--2">
                <UiSelect v-model="language" label="允许语言" :options="languageOptions" />
                <UiSelect
                  v-model="assistantMode"
                  label="学生实验助手"
                  :options="assistantOptions"
                />
              </div>
              <div class="p-switch-list">
                <UiSwitch v-model="lockHardware" label="锁定硬件：学生不可改动设备与接线" />
                <UiSwitch v-model="requireReport" label="要求提交实验报告" />
                <UiSwitch
                  v-model="aiReview"
                  :disabled="!store.aiReviewEnabled && !aiReview"
                  label="启用 AI 辅助批阅"
                />
              </div>
              <p v-if="store.aiReviewEnabled" class="p-hint">发布后设置固定。教师可按需生成建议，确认后再发布成绩。</p>
              <p v-else class="p-hint">本校未开通 AI 辅助批阅。请关闭该选项后发布，仍可使用规则评分和人工批阅。</p>
            </section>
          </div>

          <div class="p-section-stack">
            <section class="panel p-form-panel">
              <h2>发布到教学班</h2>
              <p class="p-hint">
                发布时将按当前模板修订为所选教学班创建固定快照和学生副本，后续修改模板不影响已发布作业。
              </p>
              <UiSelect
                v-model="selectedClassId"
                label="目标教学班"
                :options="classOptions"
                placeholder="请选择教学班"
                :disabled="classOptions.length === 0"
              />
              <p v-if="classOptions.length === 0" class="p-hint">
                暂无可发布的教学班。{{
                  store.schoolAdmin
                    ? '请先在教学班页面创建班级并分配教师。'
                    : '请联系院校管理员将你加入教学班任教。'
                }}
              </p>
              <UiButton
                v-if="classOptions.length === 0 && store.schoolAdmin"
                variant="secondary"
                size="sm"
                @click="router.push('/classes')"
              >
                前往教学班
              </UiButton>
              <p v-if="publishError" class="p-alert is-danger" role="alert">{{ publishError }}</p>
              <UiButton
                variant="primary"
                :loading="publishing"
                :disabled="classOptions.length === 0 || saving"
                block
                @click="publishTemplate"
              >
                <Send :size="16" />发布到教学班
              </UiButton>
              <div v-if="published" class="p-publish-result" role="status">
                <p><strong>已发布。</strong>固定快照已生成。</p>
                <dl class="p-kv p-kv--compact">
                  <div><dt>发布时间</dt><dd>{{ formatDateTime(published.publishedAt) }}</dd></div>
                </dl>
                <div class="p-actions">
                  <UiButton variant="primary" size="sm" @click="router.push(`/grading/${published.assignmentId}`)">
                    进入批阅
                  </UiButton>
                  <UiButton variant="secondary" size="sm" @click="router.push('/assignments')">
                    查看作业
                  </UiButton>
                </div>
              </div>
            </section>

            <section v-if="design" class="panel p-form-panel">
              <h2>实验设计摘要</h2>
              <dl class="p-kv p-kv--compact">
                <div><dt>深度</dt><dd>{{ DEPTH_LABELS[design.depth] }}</dd></div>
                <div><dt>产品</dt><dd>{{ productNames(design.products) }}</dd></div>
                <div><dt>设备</dt><dd>{{ design.devices.length }} 个</dd></div>
                <div><dt>接线</dt><dd>{{ design.connections.length }} 条</dd></div>
                <div><dt>程序</dt><dd>{{ design.programs.length }} 份</dd></div>
              </dl>
              <p class="p-hint">
                实验设计在备课工作台编辑并通过模板接口保存；未保存的基本信息会先保存再进入编辑。
              </p>
              <UiButton variant="secondary" block @click="openDesignEditor">
                <PenLine :size="16" />打开实验编辑器
              </UiButton>
            </section>
          </div>
        </div>
      </template>
    </GateStates>
  </template>

  <template v-else>
    <GateStates
      :expired="listExpired"
      :error="listError"
      :loading="listLoading"
      label="正在加载模板…"
      @refresh="loadList"
    >
      <template v-if="listData">
        <div class="p-head">
          <div>
            <h1 class="p-title">实验模板</h1>
            <p class="p-sub">创建并维护个人实验模板，按授权发布为班级固定快照作业。</p>
          </div>
          <UiButton variant="primary" @click="openCreate">
            <Plus :size="16" />新建实验模板
          </UiButton>
        </div>

        <div v-if="listData.templates.length === 0" class="panel">
          <UiEmptyState
            title="暂无实验模板"
            description="从平台实验场景创建模板，配置评分标准与策略后发布到教学班。"
          >
            <template #actions>
              <UiButton variant="primary" @click="openCreate">
                <Plus :size="16" />新建实验模板
              </UiButton>
            </template>
          </UiEmptyState>
        </div>

        <div v-else class="p-card-grid">
          <article v-for="item in listData.templates" :key="item.id" class="p-card panel">
            <div class="p-card-head">
              <span class="p-icon-box is-accent"><PenLine :size="20" /></span>
              <div class="p-card-title">
                <h2>{{ item.title }}</h2>
                <p>个人实验模板</p>
              </div>
              <span class="p-badge is-neutral">修订 {{ item.revision }}</span>
            </div>
            <div class="p-card-actions">
              <UiButton variant="primary" size="sm" @click="router.push(`/templates/${item.id}`)">
                打开与发布
              </UiButton>
              <UiButton variant="secondary" size="sm" @click="router.push(`/templates/${item.id}/edit`)">
                编辑实验设计
              </UiButton>
            </div>
          </article>
        </div>
      </template>
    </GateStates>
  </template>

  <UiDialog
    v-model="createOpen"
    title="新建实验模板"
    description="选择起始实验场景创建模板，创建后进入模板详情设置评分标准、策略并发布。"
    size="lg"
    :dismissible="!createBusy"
  >
    <div class="p-dialog-form">
      <UiInput
        v-model="createTitle"
        label="模板标题"
        placeholder="例如：循迹小车实验"
        required
      />
      <div class="p-starter-layout">
        <div class="p-starter-options" role="listbox" aria-label="起始实验场景">
          <button
            v-for="starter in authorizedStarters"
            :key="starter.id"
            type="button"
            role="option"
            class="p-starter-option"
            :class="{ 'is-selected': createChoiceId === starter.id }"
            :aria-selected="createChoiceId === starter.id"
            @click="createChoiceId = starter.id"
          >
            <span class="p-starter-cover"><img :src="starter.image" :alt="starter.title" /></span>
            <span class="p-starter-text">
              <strong>{{ starter.title }}</strong>
              <small>{{ productNames(starter.products) }}</small>
            </span>
            <Check v-if="createChoiceId === starter.id" class="p-starter-check" :size="17" />
          </button>
          <button
            v-if="existingLabs.length > 0 && createCustomPreview"
            type="button"
            role="option"
            class="p-starter-option"
            :class="{ 'is-selected': createChoiceId === CUSTOM_CHOICE }"
            :aria-selected="createChoiceId === CUSTOM_CHOICE"
            @click="createChoiceId = CUSTOM_CHOICE"
          >
            <span class="p-starter-cover">
              <img :src="createCustomPreview.image" :alt="createCustomPreview.label" />
            </span>
            <span class="p-starter-text">
              <strong>空白模板</strong>
              <small>
                {{
                  createLabProducts.length > 0
                    ? productNames(createLabProducts)
                    : '选择已开通实验室'
                }}
              </small>
            </span>
            <Check v-if="createChoiceId === CUSTOM_CHOICE" class="p-starter-check" :size="17" />
          </button>
        </div>

        <div v-if="createStarter" class="p-starter-detail">
          <div class="p-starter-preview">
            <img :src="createStarter.image" :alt="createStarter.title" />
          </div>
          <h3>{{ createStarter.title }}</h3>
          <p>{{ createStarter.description }}</p>
          <div class="p-chip-row">
            <span
              v-for="productId in createStarter.design.products"
              :key="productId"
              class="p-badge is-neutral"
            >
              {{ PRODUCT_META[productId].label }}
            </span>
          </div>
          <p class="p-hint">
            设备 {{ createStarter.design.devices.length }} 个 · 接线
            {{ createStarter.design.connections.length }} 条
          </p>
        </div>
        <div v-else-if="createCustom && createCustomPreview" class="p-starter-detail">
          <div class="p-starter-preview">
            <img :src="createCustomPreview.image" :alt="createCustomPreview.label" />
          </div>
          <h3>空白模板</h3>
          <p>选择已开通的实验室和仿真深度，从零开始设计实验。</p>
          <LabProductPicker v-model="createLabProducts" :entitled="entitledProducts" />
          <UiSelect v-model="createDepth" label="仿真深度" :options="depthOptions" />
          <p class="p-hint">创建后可在备课工作台中添加设备、接线和程序。</p>
        </div>
        <div v-else class="p-starter-detail">
          <p class="p-hint">当前院校尚未开通可创建实验的实验室。</p>
        </div>
      </div>
      <p v-if="createError" class="p-alert is-danger" role="alert">{{ createError }}</p>
    </div>
    <template #actions>
      <UiButton variant="secondary" :disabled="createBusy" @click="createOpen = false">取消</UiButton>
      <UiButton
        variant="primary"
        :loading="createBusy"
        :disabled="!createDesign"
        @click="submitCreate"
      >
        <Plus :size="16" />创建并打开
      </UiButton>
    </template>
  </UiDialog>
</template>
