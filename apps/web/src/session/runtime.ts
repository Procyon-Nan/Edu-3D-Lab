import type {
  AssetRef,
  DeviceDefinition,
  EffectivePolicy,
  ExperimentDesign,
  Id,
  Language,
  ProductId,
  ProjectWrite,
  ReportRef,
  Sources,
  VersionAck,
} from '@edu/contracts'
import { createEngine, type Engine } from '@edu/engine'
import {
  createWorkbench,
  createWorkbenchSignal,
  type ProductModule,
  type WorkbenchGuide,
  type WorkbenchInstance,
  type WorkbenchProjectPort,
  type WorkbenchSignal,
  type WorkbenchTeachingPort,
} from '@edu/workbench'
import type { ThemeName } from '@edu/ui'
import { createAssistant, type AssistantController, type AssistantPermission } from './assistant'
import { createRunPort, type RunPort } from './run-port'
import { createSaveSession, type SaveSession } from './save-session'
import { createViewAdapter, type ViewAdapter } from './view-adapter'
import type { SessionMode } from './bootstrap'
import type { SessionIssue } from './errors'
import { makeIssue, summarizeError } from './errors'
import { PRODUCT_NAMES } from './labels'

export type ProjectStatus = 'editable' | 'submitted'

export interface RuntimeOptions {
  mode: SessionMode
  id: string
  title: string
  context: string
  guide: WorkbenchGuide | undefined
  course: WorkbenchTeachingPort['course']
  criteria: WorkbenchTeachingPort['criteria']
  design: ExperimentDesign
  initialDesign: ExperimentDesign
  definitions: DeviceDefinition[]
  eligibleProducts: ProductId[]
  policy: EffectivePolicy
  initialRevision: number
  initialStatus: ProjectStatus
  report: ReportRef | undefined
  visualUrl: (ref: AssetRef) => string | Promise<string> | undefined
  theme: ThemeName
  identityName: string
  sessionId: string
  assistantPermission: () => AssistantPermission
  isExpired: () => boolean
  isOnline: () => boolean
  getReport: () => ReportRef | undefined
  save: (write: ProjectWrite) => Promise<VersionAck>
  loadProduct: (id: ProductId) => Promise<ProductModule>
  openExperiment: (ref: AssetRef) => Promise<void>
  onAccessUntil?: (until: number | null) => void
  onProductIssue: (issue: SessionIssue) => void
}

export interface SessionRuntime {
  readonly engine: Engine
  readonly workbench: WorkbenchInstance
  readonly assistant: AssistantController
  readonly saveSession: SaveSession
  readonly runPort: RunPort
  readonly view: ViewAdapter
  readonly policy: EffectivePolicy
  readonly projectStatus: WorkbenchSignal<ProjectStatus>
  attachCanvas(canvas: HTMLCanvasElement | null): void
  activateProducts(): Promise<void>
  setSubmitted(): void
  expire(): Promise<void>
  recover(): void
  runSummary(): ReturnType<RunPort['summary']>
  dispose(): Promise<void>
}

function initialSource(
  design: ExperimentDesign,
  boardId: Id,
  language: Language,
): Sources {
  const program = design.programs.find((item) => item.boardId === boardId)
  if (program === undefined) return {}
  if (language === 'blocks') {
    const blocks = program.sources.blocks
    return blocks === undefined ? {} : { blocks: { ubp: blocks.ubp } }
  }
  if (language === 'micropython') {
    const source = program.sources.micropython
    return source === undefined
      ? {}
      : { micropython: { entry: source.entry, files: { ...source.files } } }
  }
  const source = program.sources.arduino
  return source === undefined
    ? {}
    : { arduino: { entry: source.entry, files: { ...source.files } } }
}

export function createSessionRuntime(options: RuntimeOptions): SessionRuntime {
  const policy = options.policy
  const engine = createEngine(options.design, options.definitions, policy)
  const runPort = createRunPort({
    engine,
    getDefinitions: () => options.definitions,
  })

  let workbench: WorkbenchInstance | null = null
  const view = createViewAdapter({
    resolveVisual: (ref) => options.visualUrl(ref),
    onSelectionChange: (target) => {
      workbench?.select(target)
    },
  })

  const projectStatusSignal = createWorkbenchSignal<ProjectStatus>(options.initialStatus)
  let criteriaRevision = 0
  const saveSession = createSaveSession({
    initialRevision: options.initialRevision,
    getDesign: () => engine.snapshot(),
    getEditSeq: () => engine.editSeq + criteriaRevision,
    getReport: options.getReport,
    save: options.save,
    subscribe: (listener) => engine.subscribe(() => listener()),
    isOnline: options.isOnline,
  })

  const project: WorkbenchProjectPort = {
    id: options.id,
    title: options.title,
    ...(options.context.length > 0 ? { context: options.context } : {}),
    status: projectStatusSignal,
    saveStatus: saveSession.status,
  }

  const teaching: WorkbenchTeachingPort = {
    ...(options.course && { course: options.course }),
    initialSource: (boardId: Id, language: Language) =>
      initialSource(options.initialDesign, boardId, language),
    openExperiment: options.openExperiment,
  }

  const criteria = options.criteria
  if (criteria) {
    teaching.criteria = {
      read: criteria.read,
      update(items) {
        criteria.update(items)
        criteriaRevision += 1
        saveSession.refresh()
      },
    }
  }

  const workbenchOptions = {
    engine,
    view,
    run: runPort.workbench,
    teaching,
    policy,
    definitions: options.definitions,
    project,
    identity: { name: options.identityName },
    theme: options.theme,
    ...(options.guide !== undefined ? { guide: options.guide } : {}),
  }
  workbench = createWorkbench(workbenchOptions)
  const instance = workbench

  function runSummary() {
    return runPort.summary(instance.state, (channelId) =>
      instance.getChannelSamples(channelId),
    )
  }

  const assistant = createAssistant({
    target:
      options.mode === 'prepare'
        ? { kind: 'template', templateId: options.id }
        : { kind: 'project', projectId: options.id },
    sessionId: options.sessionId,
    engine,
    permission: options.assistantPermission,
    canEdit: () =>
      !options.isExpired() &&
      !policy.readOnly &&
      projectStatusSignal.get() === 'editable',
    isExpired: options.isExpired,
    getEditSeq: () => engine.editSeq,
    runSummary,
    controlRun: (action) => instance.control(action),
    readMeasurements: (channelIds) => runPort.workbench.readMeasurements(channelIds),
    highlight: (target) => instance.ctx.view.highlight(target),
    ...(options.onAccessUntil !== undefined
      ? { onAccessUntil: options.onAccessUntil }
      : {}),
  })

  let disposed = false
  const activatedProducts = new Set<ProductId>()

  async function activateProducts(): Promise<void> {
    for (const productId of options.eligibleProducts) {
      if (disposed || options.isExpired()) return
      if (activatedProducts.has(productId)) continue
      try {
        const module = await options.loadProduct(productId)
        if (disposed || options.isExpired()) return
        if (activatedProducts.has(productId)) continue
        if (module.id !== productId) {
          throw new Error(
            `产品动态入口 ${productId} 返回了 ${String(module.id)}`,
          )
        }
        instance.activate(module)
        activatedProducts.add(productId)
        const board = options.design.programs[0]
        if (board && productId === 'microblocks-lab' && board.activeLanguage === 'blocks') {
          instance.setActiveTool('editor', 'microblocks-lab-editor')
        }
        if (board && productId === 'esp32-lab' && board.activeLanguage !== 'blocks') {
          instance.setActiveTool('editor', 'esp32-lab-editor')
        }
      } catch (cause) {
        if (disposed || options.isExpired()) return
        options.onProductIssue(
          makeIssue(
            `product-entry:${productId}`,
            `产品 ${PRODUCT_NAMES[productId]} 未能加载`,
            summarizeError(cause).message,
            false,
          ),
        )
      }
    }
  }

  return {
    engine,
    workbench: instance,
    assistant,
    saveSession,
    runPort,
    view,
    policy,
    projectStatus: projectStatusSignal,
    attachCanvas(canvas) {
      view.attachCanvas(canvas)
    },
    activateProducts,
    setSubmitted() {
      saveSession.suspend()
      policy.readOnly = true
      engine.updatePolicy(policy)
      projectStatusSignal.set('submitted')
    },
    async expire() {
      if (disposed) return
      runPort.setExpired(true)
      saveSession.setExpired(true)
      const turnClosed = assistant.closeActiveTurn()
      const runStopped = instance.control('stop').catch(() => {
        if (disposed) return
        try {
          engine.setRunState('stopped')
        } catch {
          // 引擎状态与释放竞争时保持已释放结果。
        }
      })
      await Promise.allSettled([turnClosed, runStopped])
    },
    recover() {
      if (disposed) return
      runPort.setExpired(false)
      saveSession.setExpired(false)
      if (!policy.readOnly) saveSession.resume()
      if (engine.runState !== 'stopped') {
        engine.setRunState('stopped')
      }
      void activateProducts()
    },
    runSummary,
    async dispose() {
      if (disposed) return
      disposed = true
      runPort.setExpired(true)
      const failures: unknown[] = []
      const attempt = (operation: () => void): void => {
        try {
          operation()
        } catch (error) {
          failures.push(error)
        }
      }
      assistant.dispose()
      attempt(() => instance.dispose())
      attempt(() => saveSession.dispose())
      attempt(() => view.dispose())
      try {
        await runPort.dispose()
      } catch (error) {
        failures.push(error)
      }
      attempt(() => engine.dispose())
      if (failures.length > 0) {
        const first = failures[0]
        if (first instanceof Error) throw first
        throw new Error(String(first))
      }
    },
  }
}
