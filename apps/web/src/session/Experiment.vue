<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import {
  Clock,
  Copy,
  FileText,
  Paperclip,
  RefreshCw,
  Upload,
  WifiOff,
} from 'lucide-vue-next'
import {
  UiButton,
  UiBusyState,
  UiDialog,
  UiEmptyState,
  UiSpinner,
  applyTheme,
  type SaveStatus,
  type ThemeName,
} from '@edu/ui'
import { Workbench } from '@edu/workbench'
import { REPORT_FORMATS } from '@edu/contracts'
import ProjectNameDialog from './ProjectNameDialog.vue'
import type {
  AssetRef,
  AssessmentSummary,
  ExperimentDesign,
  ExperimentTemplate,
  ProjectView,
  ProjectWrite,
  ReportRef,
  SubmitProject,
  VersionAck,
} from '@edu/contracts'
import { ApiError, requestWithAccess } from '../api'
import { useSessionStore } from '../stores/session'
import { useThemeStore } from '../stores/theme'
import { loadProduct } from '../products'
import { ASSISTANT_MODE_NAMES, LANGUAGE_NAMES } from './labels'
import type { AssistantPermission } from './assistant'
import { runAssessment } from './assessment'
import { bootstrapSession, type SessionBootstrap } from './bootstrap'
import { computeDesignDigest } from './digest'
import {
  isUnauthorized,
  redirectToLogin,
  summarizeError,
  type SessionIssue,
} from './errors'
import { createSessionRuntime, type ProjectStatus, type SessionRuntime } from './runtime'
import type { SaveConflict } from './save-session'
import AssistantPanel from './AssistantPanel.vue'

const props = defineProps<{ id: string }>()

const store = useSessionStore()
const themeStore = useThemeStore()
const route = useRoute()
const router = useRouter()

const loading = ref(true)
const loadError = ref('')
const loadIssues = ref<SessionIssue[]>([])
const boot = shallowRef<SessionBootstrap | null>(null)
const runtime = shallowRef<SessionRuntime | null>(null)
const canvasEl = ref<HTMLCanvasElement | null>(null)
const sessionId = ref('')

const expired = ref(false)
const online = ref(navigator.onLine)
const permission = ref<AssistantPermission>('full')
const projectStatus = ref<ProjectStatus>('editable')
const saveStatusRef = ref<SaveStatus>('saved')
const saveConflict = ref<SaveConflict | null>(null)
const saveError = ref<string | null>(null)
const accessUntil = ref<number | null>(null)
const rechecking = ref(false)
const recheckError = ref('')
const issuesOpen = ref(false)
const sessionIssues = ref<SessionIssue[]>([])

const reportRef = ref<ReportRef | undefined>(undefined)
const reportDialogOpen = ref(false)
const reportInput = ref<HTMLInputElement | null>(null)
const reportUploading = ref(false)
const reportDownloading = ref(false)
const reportError = ref('')
const reportFileName = ref('')
const copying = ref(false)
const naming = ref<InstanceType<typeof ProjectNameDialog> | null>(null)
const reportExtensions = REPORT_FORMATS.map(format => format.extension).join(',')

const conflictOpen = ref(false)
const conflictBusy = ref(false)
const conflictError = ref('')
const saveErrorOpen = ref(false)
const manualSaving = ref(false)

const exitOpen = ref(false)
const exitBusy = ref(false)
const exitError = ref('')
const exitTarget = ref<string | null>(null)

const submitOpen = ref(false)
const submitBusy = ref(false)
const submitPhase = ref('')
const submitError = ref('')
const submitRetryAvailable = ref(false)

interface PendingSubmission {
  requestId: string
  body: SubmitProject
  editSeq: number
}

class LocalSubmitError extends Error {}

let pendingSubmission: PendingSubmission | null = null
let copyIntent: { title: string; requestId: string; expectedRevision: number } | null = null
let submitAbort: AbortController | null = null
let loadToken = 0
let accessTimer: ReturnType<typeof setTimeout> | null = null
let allowNavigationTo: string | null = null
let reloadNotice = ''
let stopSubscriptions: Array<() => void> = []

const mode = computed(() =>
  route.name === 'prepare' ? ('prepare' as const) : ('project' as const),
)

const fallbackBackTarget = computed(() => (mode.value === 'prepare' ? '/templates' : '/projects'))

const backTarget = computed(() => boot.value?.backTarget ?? fallbackBackTarget.value)

const hasUnsavedChanges = computed(() => {
  void saveStatusRef.value
  void saveConflict.value
  void saveError.value
  return runtime.value?.saveSession.isDirty() ?? false
})

const canEditReport = computed(
  () =>
    boot.value?.mode === 'project' &&
    !expired.value &&
    projectStatus.value === 'editable' &&
    runtime.value !== null &&
    !runtime.value.policy.readOnly,
)

const missingReport = computed(
  () =>
    boot.value?.mode === 'project' &&
    boot.value.policy.assignment?.requireReport === true &&
    reportRef.value === undefined,
)

const assessmentCount = computed(() => boot.value?.assessmentPlan?.length ?? 0)

const assignmentPolicyText = computed(() => {
  const assignment = boot.value?.policy.assignment
  if (assignment === undefined) return '无作业约束'
  return `允许语言：${LANGUAGE_NAMES[assignment.language]} · 助手：${ASSISTANT_MODE_NAMES[assignment.assistantMode]}`
})

const expiredDescription = computed(() => {
  const deadline = accessUntil.value
  if (deadline === null) {
    return '当前访问授权已到期，实验内容、仿真、程序与助手已停止并隐藏。联网后可重新检查授权。'
  }
  return `访问授权已于 ${formatDateTime(deadline)} 到期，实验内容、仿真、程序与助手已停止并隐藏。联网后可重新检查授权。`
})

const pendingLocalHint = computed(() =>
  hasUnsavedChanges.value
    ? '当前页面内存中保留着未同步的修改，授权恢复并核对云端修订后可继续同步；离开页面或刷新会丢弃这些修改。'
    : '',
)

function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

function clearAccessTimer(): void {
  if (accessTimer !== null) {
    clearTimeout(accessTimer)
    accessTimer = null
  }
}

function scheduleAccessTimer(): void {
  clearAccessTimer()
  if (expired.value) return
  const deadline = accessUntil.value
  if (deadline === null) return
  const delay = deadline - Date.now()
  if (delay <= 0) {
    void triggerExpire()
    return
  }
  accessTimer = setTimeout(
    () => {
      accessTimer = null
      if (runtime.value === null) return
      if (expired.value) return
      if (accessUntil.value !== null && Date.now() >= accessUntil.value) {
        void triggerExpire()
      } else {
        scheduleAccessTimer()
      }
    },
    Math.min(delay, 2_147_000_000),
  )
}

function applyAccessUntilValue(until: number | null): void {
  if (until === null) return
  accessUntil.value = until
  scheduleAccessTimer()
  if (!expired.value && until <= Date.now()) {
    void triggerExpire()
  }
}

function applyAccessForSession(until: number | null, ownerSessionId: string): void {
  if (sessionId.value !== ownerSessionId) return
  applyAccessUntilValue(until)
}

function closeDialogsForExpiry(): void {
  naming.value?.close()
  conflictOpen.value = false
  conflictBusy.value = false
  conflictError.value = ''
  saveErrorOpen.value = false
  exitOpen.value = false
  exitBusy.value = false
  exitError.value = ''
  exitTarget.value = null
  submitOpen.value = false
  reportDialogOpen.value = false
  issuesOpen.value = false
}

async function triggerExpire(): Promise<void> {
  if (expired.value) return
  const rt = runtime.value
  if (rt === null) return
  expired.value = true
  recheckError.value = ''
  rechecking.value = false
  submitAbort?.abort()
  closeDialogsForExpiry()
  await rt.expire()
}

function recoverFromExpired(rt: SessionRuntime): void {
  if (runtime.value !== rt) return
  expired.value = false
  recheckError.value = ''
  if (accessUntil.value !== null && accessUntil.value <= Date.now()) {
    accessUntil.value = null
    clearAccessTimer()
  }
  scheduleAccessTimer()
  rt.recover()
  rt.workbench.notify('授权已恢复，可以继续实验。')
}

function rethrowWithAuth(cause: unknown): never {
  if (isUnauthorized(cause)) redirectToLogin()
  throw cause
}

function addSessionIssue(issue: SessionIssue): void {
  sessionIssues.value = [
    ...sessionIssues.value.filter((item) => item.id !== issue.id),
    issue,
  ]
}

function cleanupRuntimeSubscriptions(): void {
  for (const stop of stopSubscriptions) stop()
  stopSubscriptions = []
}

async function disposeRuntime(rt: SessionRuntime): Promise<void> {
  try {
    await rt.dispose()
  } catch (error) {
    console.error(error)
  }
}

function resetSessionState(): void {
  sessionId.value = ''
  loadError.value = ''
  loadIssues.value = []
  sessionIssues.value = []
  expired.value = false
  recheckError.value = ''
  rechecking.value = false
  accessUntil.value = null
  saveConflict.value = null
  saveError.value = null
  saveStatusRef.value = 'saved'
  projectStatus.value = 'editable'
  permission.value = 'full'
  reportRef.value = undefined
  reportDialogOpen.value = false
  reportUploading.value = false
  reportDownloading.value = false
  reportError.value = ''
  reportFileName.value = ''
  copying.value = false
  conflictOpen.value = false
  conflictBusy.value = false
  conflictError.value = ''
  saveErrorOpen.value = false
  manualSaving.value = false
  exitOpen.value = false
  exitBusy.value = false
  exitError.value = ''
  exitTarget.value = null
  submitOpen.value = false
  submitBusy.value = false
  submitPhase.value = ''
  submitError.value = ''
  submitRetryAvailable.value = false
  issuesOpen.value = false
  pendingSubmission = null
  copyIntent = null
  submitAbort = null
  allowNavigationTo = null
}

async function disposeCurrent(): Promise<void> {
  cleanupRuntimeSubscriptions()
  clearAccessTimer()
  submitAbort?.abort()
  submitAbort = null
  const current = runtime.value
  runtime.value = null
  boot.value = null
  if (current !== null) {
    await disposeRuntime(current)
  }
}

function makeSaveHandler(
  b: SessionBootstrap,
  ownerSessionId: string,
): (write: ProjectWrite) => Promise<VersionAck> {
  return async (write: ProjectWrite): Promise<VersionAck> => {
    try {
      if (b.mode === 'prepare') {
        if (b.templateContent === undefined) {
          throw new Error('缺少实验模板内容，无法保存。')
        }
        const content: ExperimentTemplate = {
          ...b.templateContent,
          design: write.design,
        }
        const response = await requestWithAccess(
          'PUT /templates/:id',
          { expectedRevision: write.expectedRevision, content },
          { id: b.id },
        )
        applyAccessForSession(response.accessUntil, ownerSessionId)
        return response.data
      }
      const response = await requestWithAccess('PUT /projects/:id', write, {
        id: b.id,
      })
      applyAccessForSession(response.accessUntil, ownerSessionId)
      return response.data
    } catch (cause) {
      rethrowWithAuth(cause)
    }
  }
}

async function openLinkedExperiment(ref: AssetRef): Promise<void> {
  const rt = runtime.value
  const b = boot.value
  if (rt === null || b === null) throw new Error('当前实验会话尚未就绪')
  if (expired.value) throw new Error('授权已到期，不能打开关联实验')
  const title = await naming.value!.request('新建关联实验项目')
  if (title === null || runtime.value !== rt) return
  let design: ExperimentDesign
  try {
    design = await b.resolveContent(ref)
  } catch (cause) {
    rethrowWithAuth(cause)
  }
  if (runtime.value !== rt) return
  if (expired.value) throw new Error('授权已到期，不能打开关联实验')
  await rt.assistant.closeActiveTurn()
  if (runtime.value !== rt) return
  const saved = await rt.saveSession.flush()
  if (!saved) {
    const conflict = rt.saveSession.conflict.get()
    if (conflict !== null) throw new Error(`保存冲突：${conflict.message}`)
    throw new Error(rt.saveSession.error.get() ?? '保存当前实验失败，无法打开关联实验')
  }
  if (runtime.value !== rt) return
  if (expired.value) throw new Error('授权已到期，不能打开关联实验')
  let response: { data: ProjectView; accessUntil: number | null }
  try {
    response = await requestWithAccess('POST /projects', { title, design })
  } catch (cause) {
    rethrowWithAuth(cause)
  }
  if (runtime.value !== rt) return
  applyAccessForSession(response.accessUntil, sessionId.value)
  if (expired.value) return
  if (rt.saveSession.isDirty()) {
    const again = await rt.saveSession.flush()
    if (!again) {
      throw new Error('关联实验已创建，但当前项目保存失败，未自动跳转。')
    }
  }
  if (runtime.value !== rt || expired.value) return
  const newId = response.data.project.projectId
  const target = router.resolve(`/projects/${encodeURIComponent(newId)}`).fullPath
  await navigateTo(target)
}

async function setupRuntime(
  b: SessionBootstrap,
  token: number,
  ownerId: string = crypto.randomUUID(),
): Promise<void> {
  const ownerSessionId = ownerId
  sessionId.value = ownerSessionId
  permission.value =
    b.mode === 'prepare' ? 'full' : (b.policy.assignment?.assistantMode ?? 'full')
  projectStatus.value = b.status
  reportRef.value = b.report
  accessUntil.value = b.accessUntil
  expired.value = accessUntil.value !== null && accessUntil.value <= Date.now()
  const template = b.templateContent
  const criteria = template ? {
    read: () => template.criteria,
    update: (items: ExperimentTemplate['criteria']) => { template.criteria = items },
  } : undefined

  const save = makeSaveHandler(b, ownerSessionId)
  const rt = createSessionRuntime({
    mode: b.mode,
    id: b.id,
    title: b.title,
    context: b.context,
    guide: b.guide,
    course: b.course,
    criteria,
    design: b.design,
    initialDesign: b.initialDesign,
    definitions: b.definitions,
    eligibleProducts: b.eligibleProducts,
    policy: b.policy,
    initialRevision: b.revision,
    initialStatus: b.status,
    report: b.report,
    visualUrl: b.visualUrl,
    theme: themeStore.theme,
    identityName: store.school!.loginId,
    sessionId: ownerSessionId,
    assistantPermission: () => permission.value,
    isExpired: () => expired.value,
    isOnline: () => online.value,
    getReport: () => reportRef.value,
    save,
    loadProduct,
    openExperiment: (ref) => openLinkedExperiment(ref),
    onAccessUntil: (until) => applyAccessForSession(until, ownerSessionId),
    onProductIssue: (issue) => {
      if (sessionId.value === ownerSessionId) addSessionIssue(issue)
    },
  })

  try {
    await rt.runPort.preload()
  } catch (error) {
    await disposeRuntime(rt)
    throw error
  }
  if (token !== loadToken) {
    await disposeRuntime(rt)
    return
  }
  stopSubscriptions.push(
    rt.projectStatus.subscribe((status) => {
      projectStatus.value = status
    }),
    rt.saveSession.status.subscribe((status) => {
      saveStatusRef.value = status
    }),
    rt.saveSession.conflict.subscribe((conflict) => {
      saveConflict.value = conflict
      if (conflict !== null) {
        conflictOpen.value = true
        conflictError.value = ''
      } else if (!conflictBusy.value) {
        conflictOpen.value = false
      }
    }),
    rt.saveSession.error.subscribe((message) => {
      saveError.value = message
    }),
    rt.engine.subscribe((change) => {
      if (pendingSubmission !== null && pendingSubmission.editSeq !== change.editSeq) {
        pendingSubmission = null
        submitRetryAvailable.value = false
      }
    }),
  )

  boot.value = b
  runtime.value = rt
  loading.value = false
  void rt.activateProducts()
  if (reloadNotice.length > 0) {
    const notice = reloadNotice
    reloadNotice = ''
    rt.workbench.notify(notice)
  }
  if (expired.value) {
    void rt.expire().catch((error) => {
      console.error(error)
    })
  } else {
    scheduleAccessTimer()
  }
  void nextTick(() => {
    if (token === loadToken && runtime.value === rt && canvasEl.value !== null) {
      rt.attachCanvas(canvasEl.value)
    }
  })
}

async function bootstrapErrorMessage(cause: unknown): Promise<void> {
  if (isUnauthorized(cause)) {
    redirectToLogin()
    loadError.value = '会话已失效，正在返回登录页。'
    return
  }
  const summary = summarizeError(cause)
  loadError.value = summary.message
  loadIssues.value = summary.issues
}

async function loadSession(): Promise<void> {
  const token = ++loadToken
  loading.value = true
  await disposeCurrent()
  if (token !== loadToken) return
  resetSessionState()
  try {
    const result = await bootstrapSession({
      mode: mode.value,
      id: props.id,
      entitledProducts: store.school?.products ?? [],
      onAccessUntil: (until) => {
        if (token === loadToken && runtime.value !== null) {
          applyAccessForSession(until, sessionId.value)
        }
      },
      onIssue: (issue) => {
        if (token === loadToken && runtime.value !== null) {
          addSessionIssue(issue)
        }
      },
    })
    if (token !== loadToken) return
    const blocking = result.issues.some((issue) => issue.blocking)
    if (blocking) {
      reloadNotice = ''
      loadError.value = '当前实验缺少可用的授权或资源，无法打开。'
      loadIssues.value = result.issues
      loading.value = false
      return
    }
    sessionIssues.value = result.issues
    await setupRuntime(result, token)
  } catch (cause) {
    if (token !== loadToken) return
    reloadNotice = ''
    await bootstrapErrorMessage(cause)
    loading.value = false
  }
}

async function reloadFromCloud(notice?: string): Promise<void> {
  reloadNotice = notice ?? ''
  const existing = runtime.value
  if (existing === null) {
    await loadSession()
    return
  }
  const token = ++loadToken
  const futureSessionId = crypto.randomUUID()
  loading.value = true
  try {
    const result = await bootstrapSession({
      mode: mode.value,
      id: props.id,
      entitledProducts: store.school?.products ?? [],
      onAccessUntil: (until) => {
        if (
          token === loadToken &&
          runtime.value !== null &&
          sessionId.value === futureSessionId
        ) {
          applyAccessForSession(until, futureSessionId)
        }
      },
      onIssue: (issue) => {
        if (
          token === loadToken &&
          runtime.value !== null &&
          sessionId.value === futureSessionId
        ) {
          addSessionIssue(issue)
        }
      },
    })
    if (token !== loadToken) return
    cleanupRuntimeSubscriptions()
    clearAccessTimer()
    submitAbort?.abort()
    submitAbort = null
    const current = runtime.value
    runtime.value = null
    boot.value = null
    if (current !== null) await disposeRuntime(current)
    if (token !== loadToken) return
    resetSessionState()
    const blocking = result.issues.some((issue) => issue.blocking)
    if (blocking) {
      reloadNotice = ''
      loadError.value = '当前实验缺少可用的授权或资源，无法打开。'
      loadIssues.value = result.issues
      loading.value = false
      return
    }
    sessionIssues.value = result.issues
    await setupRuntime(result, token, futureSessionId)
  } catch (cause) {
    if (token !== loadToken) return
    loading.value = false
    reloadNotice = ''
    if (runtime.value === null) {
      const summary = summarizeError(cause)
      loadError.value = summary.message
      loadIssues.value = summary.issues
      return
    }
    throw cause
  }
}

async function recheckAuthorization(manual = false): Promise<void> {
  const rt = runtime.value
  const b = boot.value
  if (rt === null || b === null || rechecking.value) return
  rechecking.value = true
  recheckError.value = ''
  const ownerSessionId = sessionId.value
  try {
    if (b.mode === 'prepare') {
      const response = await requestWithAccess('GET /templates/:id', undefined, {
        id: b.id,
      })
      if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
      applyAccessForSession(response.accessUntil, ownerSessionId)
      if (response.accessUntil !== null && response.accessUntil <= Date.now()) {
        recheckError.value = '授权有效期尚未恢复。'
        if (!expired.value) await triggerExpire()
        return
      }
      if (response.accessUntil === null) {
        accessUntil.value = null
        clearAccessTimer()
      }
      const cloudRevision = response.data.revision
      if (cloudRevision !== rt.saveSession.revision) {
        if (rt.saveSession.isDirty()) {
          rt.saveSession.noteExternalConflict(
            cloudRevision,
            `模板修订已更新为 ${cloudRevision}，本地修改已保留。`,
          )
          if (expired.value) recoverFromExpired(rt)
          return
        }
        await reloadFromCloud('云端版本已更新，已重新加载。')
        return
      }
      if (expired.value) {
        if (rt.saveSession.isDirty()) {
          recoverFromExpired(rt)
          void rt.saveSession.flush()
        } else {
          await reloadFromCloud('授权已恢复，已重新加载。')
        }
        return
      }
      if (rt.saveSession.isDirty()) void rt.saveSession.flush()
      return
    }

    const response = await requestWithAccess('GET /projects/:id', undefined, {
      id: b.id,
    })
    if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
    applyAccessForSession(response.accessUntil, ownerSessionId)
    if (response.accessUntil !== null && response.accessUntil <= Date.now()) {
      recheckError.value = '授权有效期尚未恢复。'
      if (!expired.value) await triggerExpire()
      return
    }
    if (response.accessUntil === null) {
      accessUntil.value = null
      clearAccessTimer()
    }
    const cloud = response.data.project
    if (cloud.status === 'submitted') {
      if (rt.projectStatus.get() !== 'submitted') {
        await reloadFromCloud('项目已提交，已重新加载锁定版本。')
        return
      }
      rt.saveSession.updateRevision(cloud.revision)
      if (expired.value) {
        if (rt.saveSession.isDirty()) {
          recoverFromExpired(rt)
        } else {
          await reloadFromCloud('授权已恢复，已重新加载。')
        }
      }
      return
    }
    if (rt.projectStatus.get() === 'submitted' && cloud.status === 'editable') {
      await reloadFromCloud('项目状态已更新，已重新加载。')
      return
    }
    if (cloud.revision !== rt.saveSession.revision) {
      if (rt.saveSession.isDirty()) {
        rt.saveSession.noteExternalConflict(
          cloud.revision,
          `云端修订已更新为 ${cloud.revision}，本地修改已保留。`,
        )
        if (expired.value) recoverFromExpired(rt)
        return
      }
      await reloadFromCloud('云端版本已更新，已重新加载。')
      return
    }
    if (expired.value) {
      if (rt.saveSession.isDirty()) {
        recoverFromExpired(rt)
        void rt.saveSession.flush()
      } else {
        await reloadFromCloud('授权已恢复，已重新加载。')
      }
      return
    }
    if (rt.saveSession.isDirty()) void rt.saveSession.flush()
  } catch (cause) {
    if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
    if (isUnauthorized(cause)) {
      redirectToLogin()
      return
    }
    const message = summarizeError(cause).message
    if (expired.value) {
      recheckError.value = message
    } else if (manual) {
      rt.workbench.notify(`授权检查失败：${message}`, 'error')
    } else {
      rt.workbench.notify(`网络恢复检查失败：${message}`, 'error')
    }
  } finally {
    if (runtime.value === rt && sessionId.value === ownerSessionId) {
      rechecking.value = false
    }
  }
}

function onThemeChange(theme: ThemeName): void {
  if (themeStore.theme !== theme) {
    themeStore.theme = theme
  }
  applyTheme(theme)
}

async function handleSave(): Promise<void> {
  const rt = runtime.value
  if (rt === null || expired.value) return
  if (rt.policy.readOnly || rt.projectStatus.get() === 'submitted') return
  manualSaving.value = true
  try {
    const ok = await rt.saveSession.saveManual()
    if (ok) {
      rt.workbench.notify('项目已保存')
    } else if (rt.saveSession.conflict.get() === null) {
      saveErrorOpen.value = true
    }
  } finally {
    manualSaving.value = false
  }
}

async function retrySave(): Promise<void> {
  saveErrorOpen.value = false
  await handleSave()
}

function openReportDialog(): void {
  reportError.value = ''
  reportFileName.value = ''
  reportDialogOpen.value = true
}

function openReportFromSubmit(): void {
  returnToEdit()
  openReportDialog()
}

async function onReportFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file === undefined) return
  const rt = runtime.value
  const b = boot.value
  if (rt === null || b === null || !canEditReport.value) return
  reportUploading.value = true
  reportError.value = ''
  reportFileName.value = file.name
  const ownerSessionId = sessionId.value
  try {
    const response = await requestWithAccess(
      'POST /projects/:id/report',
      { file },
      { id: b.id },
    )
    if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
    applyAccessForSession(response.accessUntil, ownerSessionId)
    if (expired.value) return
    reportRef.value = {
      fileId: response.data.fileId,
      version: response.data.version,
    }
    rt.saveSession.refresh()
    const saved = await rt.saveSession.saveManual()
    if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
    if (!saved) {
      if (rt.saveSession.conflict.get() !== null) {
        reportDialogOpen.value = false
        conflictOpen.value = true
      } else {
        reportError.value =
          rt.saveSession.error.get() ?? '报告已上传，但保存引用失败，请稍后重试保存。'
      }
    }
  } catch (cause) {
    if (runtime.value !== rt) return
    if (isUnauthorized(cause)) {
      redirectToLogin()
      return
    }
    reportError.value = `上传失败：${summarizeError(cause).message}`
  } finally {
    if (runtime.value === rt) reportUploading.value = false
  }
}

async function downloadReport(): Promise<void> {
  const rt = runtime.value
  const b = boot.value
  const ref = reportRef.value
  if (rt === null || b === null || ref === undefined || reportDownloading.value) return
  reportDownloading.value = true
  reportError.value = ''
  try {
    const response = await requestWithAccess(
      'GET /projects/:id/report',
      { fileId: ref.fileId, version: ref.version },
      { id: b.id },
    )
    if (runtime.value !== rt) return
    applyAccessForSession(response.accessUntil, sessionId.value)
    const link = document.createElement('a')
    link.href = response.data.url
    link.target = '_blank'
    link.rel = 'noopener'
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
    link.remove()
  } catch (cause) {
    if (runtime.value !== rt) return
    if (isUnauthorized(cause)) {
      redirectToLogin()
      return
    }
    reportError.value = `读取报告失败：${summarizeError(cause).message}`
  } finally {
    if (runtime.value === rt) reportDownloading.value = false
  }
}

async function copyAsPersonal(): Promise<void> {
  const rt = runtime.value
  const b = boot.value
  if (rt === null || b === null || copying.value || expired.value) return
  if (b.mode !== 'project') return
  const title = await naming.value!.request('另存为个人项目')
  if (title === null || runtime.value !== rt) return
  copying.value = true
  const ownerSessionId = sessionId.value
  try {
    await rt.assistant.closeActiveTurn()
    if (runtime.value !== rt || expired.value) return
    const saved = await rt.saveSession.flush()
    if (!saved) {
      const conflict = rt.saveSession.conflict.get()
      if (conflict === null) {
        saveErrorOpen.value = true
      }
      return
    }
    if (runtime.value !== rt || expired.value) return
    if (
      copyIntent === null ||
      copyIntent.title !== title ||
      copyIntent.expectedRevision !== rt.saveSession.revision
    ) {
      copyIntent = {
        title,
        requestId: `copy-${crypto.randomUUID()}`,
        expectedRevision: rt.saveSession.revision,
      }
    }
    let response: { data: ProjectView; accessUntil: number | null }
    try {
      response = await requestWithAccess(
        'POST /projects/:id/copy',
        copyIntent,
        { id: b.id },
      )
    } catch (cause) {
      if (cause instanceof ApiError && cause.status < 500) {
        copyIntent = null
        if (cause.status === 409 && cause.detail.code === 'REVISION_CONFLICT') {
          const currentRevision =
            cause.detail.currentRevision ?? rt.saveSession.revision
          rt.saveSession.noteExternalConflict(currentRevision, cause.detail.message)
          return
        }
      }
      throw cause
    }
    if (runtime.value !== rt) return
    applyAccessForSession(response.accessUntil, ownerSessionId)
    copyIntent = null
    if (expired.value) return
    if (rt.saveSession.isDirty()) {
      const again = await rt.saveSession.flush()
      if (!again) {
        if (runtime.value === rt) {
          rt.workbench.notify(
            '副本已创建，但当前项目仍有未保存修改，未自动跳转。',
            'error',
          )
        }
        return
      }
    }
    if (runtime.value !== rt || expired.value) return
    const target = router.resolve(
      `/projects/${encodeURIComponent(response.data.project.projectId)}`,
    ).fullPath
    await navigateTo(target)
  } catch (cause) {
    if (runtime.value !== rt) return
    if (isUnauthorized(cause)) {
      redirectToLogin()
      return
    }
    rt.workbench.notify(`另存失败：${summarizeError(cause).message}`, 'error')
  } finally {
    if (runtime.value === rt) copying.value = false
  }
}

async function navigateTo(target: string): Promise<void> {
  const fullPath = router.resolve(target).fullPath
  allowNavigationTo = fullPath
  try {
    await router.push(target)
  } finally {
    if (allowNavigationTo === fullPath) allowNavigationTo = null
  }
}

function openSubmitDialog(): void {
  const rt = runtime.value
  const b = boot.value
  if (rt === null || b === null || b.mode !== 'project' || expired.value) return
  if (rt.policy.readOnly || rt.projectStatus.get() === 'submitted') return
  if (b.assignmentId === undefined) {
    rt.workbench.notify('当前项目未关联作业，无法提交。', 'error')
    return
  }
  submitError.value = ''
  submitPhase.value = ''
  submitOpen.value = true
}

function onSubmitDialogToggle(value: boolean): void {
  if (!value) {
    if (submitBusy.value) return
    returnToEdit()
    return
  }
  submitOpen.value = true
}

function returnToEdit(): void {
  if (submitBusy.value) return
  submitOpen.value = false
  submitError.value = ''
  submitPhase.value = ''
  submitRetryAvailable.value = false
  pendingSubmission = null
  submitAbort = null
  runtime.value?.saveSession.resume()
}

function markSubmitted(rt: SessionRuntime, revision: number): void {
  rt.saveSession.updateRevision(revision)
  rt.setSubmitted()
  projectStatus.value = 'submitted'
}

function submitErrorDetail(cause: ApiError): string {
  const summary = summarizeError(cause)
  if (summary.issues.length === 0) return summary.message
  return `${summary.message}：${summary.issues.map((issue) => issue.detail).join('；')}`
}

function closeSubmitForConflict(rt: SessionRuntime): void {
  submitOpen.value = false
  submitError.value = ''
  submitPhase.value = ''
  submitRetryAvailable.value = false
  pendingSubmission = null
  rt.saveSession.resume()
  conflictOpen.value = true
}

async function executeSubmit(): Promise<void> {
  const rt = runtime.value
  const b = boot.value
  if (
    rt === null ||
    b === null ||
    b.mode !== 'project' ||
    b.assignmentId === undefined ||
    submitBusy.value ||
    expired.value
  ) {
    return
  }
  if (missingReport.value) {
    submitError.value = '请先上传实验报告后再提交。'
    return
  }
  submitBusy.value = true
  submitError.value = ''
  submitPhase.value = '准备提交…'
  const controller = new AbortController()
  submitAbort = controller
  const ownerSessionId = sessionId.value
  const assignmentId = b.assignmentId
  try {
    await rt.assistant.closeActiveTurn()
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
    await nextTick()
    if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
    if (expired.value) throw new LocalSubmitError('授权已到期，无法提交作业。')

    submitPhase.value = '正在保存最新修改…'
    rt.saveSession.suspend()
    const saved = await rt.saveSession.flush()
    if (!saved) {
      const conflict = rt.saveSession.conflict.get()
      if (conflict !== null) {
        throw new LocalSubmitError(conflict.message)
      }
      throw new LocalSubmitError(
        rt.saveSession.error.get() ?? '保存最新修改失败，无法提交。',
      )
    }
    if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
    if (expired.value) throw new LocalSubmitError('授权已到期，无法提交作业。')

    let pending = pendingSubmission
    if (pending !== null && pending.editSeq !== rt.engine.editSeq) {
      pending = null
      pendingSubmission = null
    }
    if (pending === null) {
      const design = rt.engine.snapshot()
      const editSeq = rt.engine.editSeq
      const report = reportRef.value
      let digest: string
      let assessment: AssessmentSummary | undefined
      try {
        submitPhase.value = '正在生成设计摘要…'
        digest = await computeDesignDigest(design)
        if (controller.signal.aborted) throw new Error('提交已取消')
        if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
        if (expired.value) throw new LocalSubmitError('授权已到期，无法提交作业。')
        if (b.assessmentPlan !== undefined && b.assessmentPlan.length > 0) {
          const definitions = b.definitions
          const result = await runAssessment({
            assignmentId,
            design,
            designDigest: digest,
            plan: b.assessmentPlan,
            seconds: b.policy.assignment!.assessmentSeconds,
            definitions: () => definitions,
            resolveScenario: (ref) => b.resolveContent(ref),
            onProgress: (text) => {
              if (
                runtime.value === rt &&
                sessionId.value === ownerSessionId &&
                submitAbort === controller
              ) {
                submitPhase.value = text
              }
            },
            signal: controller.signal,
          })
          assessment = { source: 'student-browser', ...result }
        }
      } catch (cause) {
        if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
        if (expired.value) throw new LocalSubmitError('授权已到期，无法提交作业。')
        if (controller.signal.aborted) throw new LocalSubmitError('提交已取消。')
        if (cause instanceof LocalSubmitError) throw cause
        throw new LocalSubmitError(
          `准备提交材料失败：${summarizeError(cause).message}`,
        )
      }
      if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
      if (expired.value) throw new LocalSubmitError('授权已到期，无法提交作业。')
      const requestId = `submit-${crypto.randomUUID()}`
      const body: SubmitProject = {
        expectedRevision: rt.saveSession.revision,
        design,
        requestId,
        ...(report !== undefined ? { report } : {}),
        ...(assessment !== undefined ? { assessment } : {}),
      }
      pending = { requestId, body, editSeq }
      pendingSubmission = pending
      submitRetryAvailable.value = false
    }

    submitPhase.value = '正在提交作业…'
    const response = await requestWithAccess(
      'POST /projects/:id/submit',
      pending.body,
      { id: b.id },
    )
    if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
    applyAccessForSession(response.accessUntil, ownerSessionId)
    markSubmitted(rt, response.data.revision)
    pendingSubmission = null
    submitRetryAvailable.value = false
    submitOpen.value = false
    submitError.value = ''
    submitPhase.value = ''
    rt.workbench.notify('作业已提交并锁定，仍可运行仿真与测量。')
  } catch (cause) {
    if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
    if (expired.value) {
      submitError.value = '授权已到期，提交已停止。'
      rt.saveSession.resume()
      return
    }
    if (isUnauthorized(cause)) {
      redirectToLogin()
      return
    }
    if (cause instanceof LocalSubmitError) {
      submitPhase.value = ''
      if (rt.saveSession.conflict.get() !== null) {
        closeSubmitForConflict(rt)
      } else {
        submitError.value = cause.message
        submitRetryAvailable.value = false
      }
      return
    }
    const lostResponse = !(cause instanceof ApiError) || cause.status >= 500
    if (lostResponse) {
      submitPhase.value = '正在核对提交状态…'
      try {
        const check = await requestWithAccess('GET /projects/:id', undefined, {
          id: b.id,
        })
        if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
        applyAccessForSession(check.accessUntil, ownerSessionId)
        if (expired.value) {
          submitError.value = '授权已到期，提交已停止。'
          rt.saveSession.resume()
          return
        }
        const cloud = check.data.project
        if (cloud.status === 'submitted') {
          markSubmitted(rt, cloud.revision)
          const matched = cloud.submissionRequestId === pendingSubmission?.requestId
          pendingSubmission = null
          submitRetryAvailable.value = false
          submitPhase.value = ''
          submitOpen.value = false
          submitError.value = ''
          rt.workbench.notify(
            matched
              ? '作业已提交并锁定。'
              : '项目已处于提交状态，已切换为只读视图。',
          )
          return
        }
        if (
          pendingSubmission !== null &&
          cloud.revision === pendingSubmission.body.expectedRevision
        ) {
          submitRetryAvailable.value = true
          submitPhase.value = ''
          submitError.value = `提交响应丢失，服务端尚未确认提交。${summarizeError(cause).message}。可点击「重试提交」复用相同正文与请求标识。`
        } else if (cloud.revision !== rt.saveSession.revision) {
          rt.saveSession.noteExternalConflict(
            cloud.revision,
            `云端修订已更新为 ${cloud.revision}，本地修改与测评摘要已保留，请核对后处理。`,
          )
          closeSubmitForConflict(rt)
        } else {
          submitRetryAvailable.value = false
          submitPhase.value = ''
          submitError.value = `提交结果未知：${summarizeError(cause).message}。请返回编辑后重新提交。`
          rt.saveSession.resume()
        }
      } catch (checkCause) {
        if (runtime.value !== rt || sessionId.value !== ownerSessionId) return
        if (isUnauthorized(checkCause)) {
          redirectToLogin()
          return
        }
        submitRetryAvailable.value = pendingSubmission !== null
        submitPhase.value = ''
        submitError.value = `提交结果未知：${summarizeError(cause).message}；核对提交状态失败：${summarizeError(checkCause).message}`
      }
      return
    }
    if (cause.status === 409 && cause.detail.code === 'PROJECT_SUBMITTED') {
      pendingSubmission = null
      submitRetryAvailable.value = false
      submitOpen.value = false
      submitPhase.value = ''
      void reloadFromCloud('项目已提交，已切换为只读视图。').catch((error) => {
        if (isUnauthorized(error)) {
          redirectToLogin()
          return
        }
        if (runtime.value === rt) {
          rt.workbench.notify(
            `重新加载项目失败：${summarizeError(error).message}`,
            'error',
          )
        }
      })
      return
    }
    if (cause.status === 409 && cause.detail.code === 'REVISION_CONFLICT') {
      const currentRevision = cause.detail.currentRevision ?? rt.saveSession.revision
      rt.saveSession.noteExternalConflict(
        currentRevision,
        `${cause.detail.message}（云端修订 ${currentRevision}）`,
      )
      closeSubmitForConflict(rt)
      return
    }
    pendingSubmission = null
    submitRetryAvailable.value = false
    submitPhase.value = ''
    submitError.value = submitErrorDetail(cause)
  } finally {
    if (submitAbort === controller) submitAbort = null
    if (runtime.value === rt && sessionId.value === ownerSessionId) {
      submitBusy.value = false
    }
  }
}

function onConflictDialogToggle(value: boolean): void {
  if (value) {
    conflictOpen.value = true
    return
  }
  if (conflictBusy.value) return
  conflictOpen.value = false
}

async function reloadCloudFromConflict(): Promise<void> {
  if (conflictBusy.value) return
  conflictBusy.value = true
  conflictError.value = ''
  conflictOpen.value = false
  try {
    await reloadFromCloud('已重新加载云端版本。')
  } catch (cause) {
    if (runtime.value === null) return
    if (isUnauthorized(cause)) {
      redirectToLogin()
      return
    }
    conflictError.value = `重新加载云端版本失败：${summarizeError(cause).message}`
    conflictOpen.value = true
  } finally {
    conflictBusy.value = false
  }
}

async function overwriteCloud(): Promise<void> {
  const rt = runtime.value
  if (rt === null || conflictBusy.value) return
  conflictBusy.value = true
  conflictError.value = ''
  try {
    const ok = await rt.saveSession.resolveConflictOverwrite()
    if (ok) {
      conflictError.value = ''
      conflictOpen.value = false
      rt.workbench.notify('已按本地内容覆盖保存。')
    } else {
      conflictError.value =
        rt.saveSession.error.get() ?? '覆盖保存失败，请稍后重试。'
    }
  } finally {
    conflictBusy.value = false
  }
}

async function guardNavigation(fullPath: string): Promise<boolean> {
  const rt = runtime.value
  if (rt === null) return true
  if (submitBusy.value && !expired.value) {
    rt.workbench.notify('作业正在提交，请等待完成或返回编辑。', 'error')
    return false
  }
  await rt.assistant.closeActiveTurn()
  if (runtime.value !== rt) return true
  if (rt.saveSession.isDirty() || rt.saveSession.status.get() === 'saving') {
    exitTarget.value = fullPath
    exitError.value = ''
    exitBusy.value = false
    exitOpen.value = true
    return false
  }
  return true
}

async function requestExit(target: string): Promise<void> {
  const fullPath = router.resolve(target).fullPath
  const allowed = await guardNavigation(fullPath)
  if (!allowed) return
  await navigateTo(target)
}

function cancelExit(): void {
  if (exitBusy.value) return
  exitOpen.value = false
  exitError.value = ''
  exitTarget.value = null
}

async function saveAndLeave(): Promise<void> {
  const rt = runtime.value
  const target = exitTarget.value
  if (rt === null || target === null || exitBusy.value) return
  exitBusy.value = true
  exitError.value = ''
  try {
    const ok = await rt.saveSession.flush()
    if (!ok) {
      const conflict = rt.saveSession.conflict.get()
      exitError.value =
        conflict !== null
          ? '存在保存冲突，请先处理保存冲突后再离开。'
          : (rt.saveSession.error.get() ??
            '保存失败，请等待联网或恢复授权后重新保存；页面将保持打开。')
      return
    }
    exitOpen.value = false
    exitTarget.value = null
    await navigateTo(target)
  } catch (cause) {
    exitError.value = `离开失败：${summarizeError(cause).message}`
  } finally {
    exitBusy.value = false
  }
}

async function discardAndLeave(): Promise<void> {
  const target = exitTarget.value
  if (target === null || exitBusy.value) return
  exitOpen.value = false
  exitTarget.value = null
  await navigateTo(target)
}

function onExitDialogToggle(value: boolean): void {
  if (!value) cancelExit()
  else exitOpen.value = true
}

function onReportDialogToggle(value: boolean): void {
  if (!value && reportUploading.value) return
  reportDialogOpen.value = value
}

function onConflictOpen(): void {
  conflictOpen.value = true
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  const rt = runtime.value
  if (rt !== null && rt.saveSession.isDirty()) {
    event.preventDefault()
    event.returnValue = ''
  }
}

function onOnline(): void {
  online.value = true
  if (runtime.value !== null) {
    void recheckAuthorization(false)
  }
}

function onOffline(): void {
  online.value = false
}

function onVisibilityChange(): void {
  if (document.visibilityState !== 'visible') return
  if (
    accessUntil.value !== null &&
    Date.now() >= accessUntil.value &&
    !expired.value
  ) {
    void triggerExpire()
  }
}

watch(
  () => [props.id, route.name] as const,
  () => {
    void loadSession()
  },
  { immediate: true },
)

watch(
  canvasEl,
  (canvas) => {
    runtime.value?.attachCanvas(canvas)
  },
  { flush: 'post' },
)

onBeforeRouteLeave(async (to) => {
  if (allowNavigationTo !== null && allowNavigationTo === to.fullPath) {
    allowNavigationTo = null
    return true
  }
  return guardNavigation(to.fullPath)
})

onBeforeRouteUpdate(async (to) => {
  if (allowNavigationTo !== null && allowNavigationTo === to.fullPath) {
    allowNavigationTo = null
    return true
  }
  return guardNavigation(to.fullPath)
})

window.addEventListener('beforeunload', onBeforeUnload)
window.addEventListener('online', onOnline)
window.addEventListener('offline', onOffline)
document.addEventListener('visibilitychange', onVisibilityChange)

onBeforeUnmount(() => {
  loadToken += 1
  cleanupRuntimeSubscriptions()
  clearAccessTimer()
  submitAbort?.abort()
  submitAbort = null
  window.removeEventListener('beforeunload', onBeforeUnload)
  window.removeEventListener('online', onOnline)
  window.removeEventListener('offline', onOffline)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  const current = runtime.value
  runtime.value = null
  if (current !== null) {
    void disposeRuntime(current)
  }
})
</script>

<template>
  <div class="exp-root">
    <div class="exp-shell" v-show="!loading && !expired && runtime !== null">
      <Workbench
        v-if="runtime !== null"
        :key="sessionId"
        :instance="runtime.workbench"
        show-back
        @save="handleSave"
        @submit="openSubmitDialog"
        @leave="requestExit(backTarget)"
        @theme-change="onThemeChange"
      >
        <template v-if="boot?.mode === 'project'" #project-actions>
          <UiButton variant="ghost" size="sm" @click="openReportDialog">
            <Paperclip :size="14" aria-hidden="true" />
            实验报告
            <span v-if="reportRef" class="exp-dock-dot" aria-label="已上传报告"></span>
          </UiButton>
          <UiButton
            v-if="boot?.canCopy"
            variant="ghost"
            size="sm"
            :loading="copying"
            :disabled="expired || copying"
            @click="copyAsPersonal"
          >
            <Copy :size="14" aria-hidden="true" />
            另存为个人项目
          </UiButton>
        </template>
        <template #viewport>
          <canvas
            ref="canvasEl"
            class="exp-canvas"
            aria-label="实验三维场景"
          ></canvas>
          <div
            class="exp-dock"
            @pointerdown.stop
            @pointerup.stop
            @click.stop
          >
            <span v-if="!online" class="exp-chip is-warning">
              <WifiOff :size="13" aria-hidden="true" />
              已离线，请保持页面打开，联网后自动保存
            </span>
            <UiButton
              v-if="saveConflict"
              variant="danger"
              size="sm"
              @click="onConflictOpen"
            >
              保存冲突
            </UiButton>
            <UiButton
              v-else-if="saveError && online"
              variant="danger"
              size="sm"
              :title="saveError"
              @click="saveErrorOpen = true"
            >
              保存失败
            </UiButton>
            <UiButton
              v-if="sessionIssues.length > 0"
              variant="secondary"
              size="sm"
              @click="issuesOpen = true"
            >
              缺少授权或资源（{{ sessionIssues.length }}）
            </UiButton>
          </div>
        </template>
        <template #assistant>
          <AssistantPanel
            :controller="runtime.assistant"
            :permission="permission"
            :expired="expired"
          />
        </template>
      </Workbench>
    </div>

    <main v-if="expired" class="exp-state">
      <section class="exp-state-card">
        <UiEmptyState
          title="授权已到期"
          :description="expiredDescription"
          :icon="Clock"
        >
          <template #actions>
            <UiButton
              variant="primary"
              :loading="rechecking"
              @click="recheckAuthorization(true)"
            >
              <RefreshCw :size="15" aria-hidden="true" />
              重新检查授权
            </UiButton>
            <UiButton
              variant="secondary"
              :disabled="rechecking"
              @click="requestExit(backTarget)"
            >
              返回{{ mode === 'prepare' ? '模板列表' : '项目列表' }}
            </UiButton>
          </template>
        </UiEmptyState>
        <p v-if="recheckError" class="exp-error" role="alert">{{ recheckError }}</p>
        <p v-if="pendingLocalHint" class="exp-hint exp-expired-note">
          {{ pendingLocalHint }}
        </p>
      </section>
    </main>

    <main v-else-if="loading" class="exp-state">
      <UiBusyState
        label="正在打开实验…"
        description="正在校验授权并加载项目、设备版本与实验资源。"
      />
    </main>

    <main v-else-if="runtime === null" class="exp-state">
      <section class="exp-state-card">
        <div class="exp-state-head">
          <h1>无法打开实验</h1>
          <p v-if="loadError" class="exp-error" role="alert">{{ loadError }}</p>
        </div>
        <ul v-if="loadIssues.length > 0" class="exp-issues">
          <li v-for="issue in loadIssues" :key="issue.id">
            <strong>{{ issue.title }}</strong>
            <span>{{ issue.detail }}</span>
          </li>
        </ul>
        <div class="exp-state-actions">
          <UiButton variant="primary" @click="requestExit(fallbackBackTarget)">
            返回列表
          </UiButton>
          <UiButton variant="secondary" :loading="loading" @click="loadSession">
            重试
          </UiButton>
        </div>
      </section>
    </main>

    <template v-if="runtime !== null">
      <ProjectNameDialog ref="naming" />
      <UiDialog
        :model-value="exitOpen"
        title="保存后离开？"
        size="sm"
        :dismissible="!exitBusy"
        @update:model-value="onExitDialogToggle"
      >
        <div class="exp-dialog-body">
          <p v-if="expired">
            授权已到期，未同步修改仅保留在当前页面内存中，离开后将丢弃。
          </p>
          <p v-else>
            当前实验有未保存的修改。保存成功后可以在云端继续；断网或保存失败时页面会保持打开。
          </p>
          <p v-if="exitError" class="exp-error" role="alert">{{ exitError }}</p>
        </div>
        <template #actions>
          <UiButton variant="ghost" :disabled="exitBusy" @click="cancelExit">
            继续实验
          </UiButton>
          <UiButton variant="danger" :disabled="exitBusy" @click="discardAndLeave">
            放弃修改并离开
          </UiButton>
          <UiButton
            v-if="!expired"
            variant="primary"
            :loading="exitBusy"
            @click="saveAndLeave"
          >
            保存并离开
          </UiButton>
        </template>
      </UiDialog>

      <UiDialog
        :model-value="conflictOpen && !expired"
        title="保存冲突"
        size="md"
        :dismissible="!conflictBusy"
        @update:model-value="onConflictDialogToggle"
      >
        <div class="exp-dialog-body">
          <p>{{ saveConflict?.message ?? '云端修订已更新。' }}</p>
          <p class="exp-hint">
            云端当前修订为 {{ saveConflict?.currentRevision }}，本地内容仍保留在当前页面。请核对后选择加载云端版本，或保留本地内容覆盖云端。
          </p>
          <p v-if="conflictError" class="exp-error" role="alert">{{ conflictError }}</p>
        </div>
        <template #actions>
          <UiButton
            variant="secondary"
            :disabled="conflictBusy"
            @click="reloadCloudFromConflict"
          >
            重新加载云端版本
          </UiButton>
          <UiButton
            variant="primary"
            :loading="conflictBusy"
            :disabled="conflictBusy"
            @click="overwriteCloud"
          >
            保留本地并覆盖云端
          </UiButton>
        </template>
      </UiDialog>

      <UiDialog
        :model-value="saveErrorOpen && !expired"
        title="保存失败"
        size="sm"
        @update:model-value="saveErrorOpen = $event"
      >
        <div class="exp-dialog-body">
          <p class="exp-error" role="alert">{{ saveError ?? '保存失败，请稍后重试。' }}</p>
          <p class="exp-hint">
            修改仍保留在当前页面内存中。联网或授权恢复后可重新保存。
          </p>
        </div>
        <template #actions>
          <UiButton variant="secondary" @click="saveErrorOpen = false">关闭</UiButton>
          <UiButton variant="primary" :loading="manualSaving" @click="retrySave">
            重试保存
          </UiButton>
        </template>
      </UiDialog>

      <UiDialog
        :model-value="submitOpen && !expired"
        title="提交作业"
        size="md"
        :dismissible="!submitBusy"
        @update:model-value="onSubmitDialogToggle"
      >
        <div class="exp-dialog-body">
          <template v-if="submitBusy">
            <p class="exp-progress">
              <UiSpinner size="sm" :label="submitPhase || '正在提交'" />
              <span>{{ submitPhase || '正在提交…' }}</span>
            </p>
            <p class="exp-hint">
              提交期间保持页面打开：将先确认最新设计保存，再按需运行仿真测评并锁定项目。
            </p>
          </template>
          <template v-else>
            <p>提交后项目将锁定为只读，不能继续编辑；仍可运行实验与测量。</p>
            <ul class="exp-check-list">
              <li>{{ assignmentPolicyText }}</li>
              <li v-if="boot?.policy.assignment?.lockHardware">
                作业已锁定硬件与场景，只允许修改程序。
              </li>
              <li v-if="boot?.policy.assignment?.requireReport">
                实验报告：{{ reportRef ? '已上传' : '必填，尚未上传' }}
              </li>
              <li v-if="assessmentCount > 0">
                共 {{ assessmentCount }} 项循迹测评，完成首圈即结束，限时 {{ boot?.policy.assignment?.assessmentSeconds }} 秒。
              </li>
              <li v-if="assessmentCount === 0">不包含需要浏览器运行的仿真测评项。</li>
            </ul>
            <p v-if="missingReport" class="exp-warn" role="status">
              本作业要求提交实验报告，请先上传后再提交。
            </p>
            <p v-if="submitError" class="exp-error" role="alert">{{ submitError }}</p>
            <p v-if="submitRetryAvailable" class="exp-hint">
              重试将复用原始正文与提交请求标识，避免重复提交。
            </p>
          </template>
        </div>
        <template #actions>
          <template v-if="submitBusy">
            <UiButton variant="secondary" disabled>正在提交…</UiButton>
          </template>
          <template v-else-if="submitError && !submitRetryAvailable">
            <UiButton variant="ghost" @click="returnToEdit">返回编辑</UiButton>
            <UiButton
              v-if="missingReport"
              variant="primary"
              @click="openReportFromSubmit"
            >
              上传报告
            </UiButton>
          </template>
          <template v-else>
            <UiButton variant="ghost" @click="returnToEdit">返回编辑</UiButton>
            <UiButton
              v-if="missingReport"
              variant="primary"
              @click="openReportFromSubmit"
            >
              上传报告
            </UiButton>
            <UiButton
              v-else-if="submitRetryAvailable"
              variant="primary"
              @click="executeSubmit"
            >
              重试提交
            </UiButton>
            <UiButton v-else variant="primary" @click="executeSubmit">
              确认提交
            </UiButton>
          </template>
        </template>
      </UiDialog>

      <UiDialog
        :model-value="reportDialogOpen && !expired"
        title="实验报告与附件"
        description="支持 Word（.docx）、Markdown（.md）和纯文本（.txt）。提交作业后，报告随作品一起锁定。"
        size="md"
        :dismissible="!reportUploading"
        @update:model-value="onReportDialogToggle"
      >
        <div class="exp-dialog-body">
          <div v-if="reportRef" class="exp-report-row">
            <FileText :size="20" aria-hidden="true" />
            <div class="exp-report-meta">
              <strong>已上传实验报告</strong>
              <small>{{ reportFileName || '已保存，可下载原件' }}</small>
            </div>
            <UiButton
              variant="secondary"
              size="sm"
              :loading="reportDownloading"
              @click="downloadReport"
            >
              查看 / 下载
            </UiButton>
          </div>
          <p v-else class="exp-hint">尚未上传实验报告。</p>
          <div v-if="canEditReport" class="exp-upload-row">
            <input
              ref="reportInput"
              class="exp-file-input"
              type="file"
              :accept="reportExtensions"
              aria-label="选择实验报告文件"
              @change="onReportFileChange"
            />
            <UiButton
              variant="secondary"
              :loading="reportUploading"
              @click="reportInput?.click()"
            >
              <Upload :size="14" aria-hidden="true" />
              {{ reportUploading ? '上传中…' : '选择文件上传' }}
            </UiButton>
            <span v-if="reportFileName" class="exp-hint">{{ reportFileName }}</span>
          </div>
          <p v-if="boot?.policy.assignment?.requireReport" class="exp-hint">
            本作业要求提交实验报告。
          </p>
          <p v-if="reportError" class="exp-error" role="alert">{{ reportError }}</p>
        </div>
        <template #actions>
          <UiButton
            variant="primary"
            :disabled="reportUploading"
            @click="reportDialogOpen = false"
          >
            完成
          </UiButton>
        </template>
      </UiDialog>

      <UiDialog
        :model-value="issuesOpen && !expired"
        title="缺少的授权或资源"
        size="md"
        @update:model-value="issuesOpen = $event"
      >
        <ul class="exp-issues">
          <li v-for="issue in sessionIssues" :key="issue.id">
            <strong>{{ issue.title }}</strong>
            <span>{{ issue.detail }}</span>
          </li>
        </ul>
        <template #actions>
          <UiButton variant="primary" @click="issuesOpen = false">关闭</UiButton>
        </template>
      </UiDialog>
    </template>
  </div>
</template>

<style scoped>
.exp-root {
  min-height: 100dvh;
  background: var(--ui-color-surface);
  color: var(--ui-color-text);
}

.exp-shell {
  height: 100dvh;
  min-height: 0;
}

.exp-canvas {
  width: 100%;
  height: 100%;
  display: block;
}

.exp-dock {
  position: absolute;
  left: 14px;
  top: 58px;
  z-index: 6;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  max-width: calc(100% - 28px);
  pointer-events: auto;
}

.exp-dock-dot {
  width: 6px;
  height: 6px;
  margin-left: 2px;
  border-radius: 50%;
  background: var(--ui-color-success);
}

.exp-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 9px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface);
  color: var(--ui-color-text-muted);
  font: inherit;
  font-size: var(--ui-font-size-xs);
  font-weight: 550;
  white-space: nowrap;
  box-shadow: var(--ui-shadow-sm);
}

.exp-chip.is-warning {
  color: var(--ui-color-warning);
  border-color: color-mix(in srgb, var(--ui-color-warning) 40%, var(--ui-color-border));
  background: var(--ui-color-warning-soft);
}

.exp-state {
  display: grid;
  place-items: center;
  min-height: 100dvh;
  padding: 32px 20px;
  background: var(--ui-color-bg);
}

.exp-state-card {
  width: min(640px, 100%);
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 26px 28px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-lg);
  background: var(--ui-color-surface);
  box-shadow: var(--ui-shadow-md);
}

.exp-state-head {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.exp-state-head h1 {
  font-size: var(--ui-font-size-xl);
  color: var(--ui-color-text-strong);
}

.exp-state-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  flex-wrap: wrap;
}

.exp-hint {
  margin: 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
  line-height: 1.6;
}

.exp-error {
  margin: 0;
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-sm);
  line-height: 1.6;
  white-space: pre-wrap;
}

.exp-warn {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-warning-soft);
  color: var(--ui-color-warning);
  font-size: var(--ui-font-size-sm);
  line-height: 1.5;
}

.exp-expired-note {
  padding: 10px 12px;
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
  border: 1px solid var(--ui-color-border-subtle);
}

.exp-issues {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.exp-issues li {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 11px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
  font-size: var(--ui-font-size-sm);
  line-height: 1.55;
}

.exp-issues strong {
  color: var(--ui-color-text-strong);
  font-weight: 600;
}

.exp-issues span {
  color: var(--ui-color-text-muted);
}

.exp-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: var(--ui-font-size-sm);
  line-height: 1.65;
  color: var(--ui-color-text);
}

.exp-progress {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ui-color-text-strong);
  font-weight: 560;
}

.exp-check-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
}

.exp-report-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
}

.exp-report-meta {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.exp-report-meta strong {
  color: var(--ui-color-text-strong);
  font-weight: 600;
}

.exp-report-meta small {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  font-family: var(--ui-font-mono);
  overflow-wrap: anywhere;
}

.exp-upload-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.exp-file-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
</style>
