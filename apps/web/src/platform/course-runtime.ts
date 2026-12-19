import type {
  CourseDraft,
  DeviceDefinition,
  EffectivePolicy,
  ExperimentDesign,
  Id,
  Language,
  ProductId,
  Sources,
  VersionAck,
} from '@edu/contracts'
import { platformVisualUrl } from './asset-catalog'
import { createEngine, type Engine } from '@edu/engine'
import type { ThemeName, SaveStatus } from '@edu/ui'
import {
  createWorkbench,
  createWorkbenchSignal,
  type WorkbenchInstance,
  type WorkbenchProjectPort,
  type WorkbenchTeachingPort,
} from '@edu/workbench'
import { createCourseSession, type CourseSession } from '@edu/course'
import { watch, type WatchStopHandle } from 'vue'
import { createRunPort, type RunPort } from '../session/run-port'
import { createViewAdapter, type ViewAdapter } from '../session/view-adapter'

export interface CourseEditorRuntimeOptions {
  courseId: Id
  title: string
  context: string
  chapterId: Id
  draft: CourseDraft
  definitions: DeviceDefinition[]
  openExperiment: WorkbenchTeachingPort['openExperiment']
  saveCourse: (draft: CourseDraft) => Promise<VersionAck>
  initialDirty: boolean
  theme: ThemeName
  identityName: string
}

export interface CourseEditorRuntime {
  readonly engine: Engine
  readonly workbench: WorkbenchInstance
  readonly view: ViewAdapter
  readonly runPort: RunPort
  readonly session: CourseSession
  attachCanvas(canvas: HTMLCanvasElement | null): void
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

export function createCourseEditorRuntime(
  options: CourseEditorRuntimeOptions,
): CourseEditorRuntime {
  const activeChapter = options.draft.chapters.find(
    (chapter) => chapter.id === options.chapterId,
  )
  if (activeChapter === undefined) {
    throw new Error(`课程草稿缺少当前章节：${options.chapterId}`)
  }
  const definitions = [...options.definitions]
  const design = structuredClone(activeChapter.design)
  const productIds: ProductId[] = []
  for (const productId of [...design.products, 'course' as const]) {
    if (!productIds.includes(productId)) productIds.push(productId)
  }
  const policy: EffectivePolicy = {
    products: productIds,
    readOnly: false,
  }
  const engine = createEngine(design, definitions, policy)
  const runPort = createRunPort({
    engine,
    getDefinitions: () => definitions,
  })

  let workbench: WorkbenchInstance | null = null
  const view = createViewAdapter({
    resolveVisual: platformVisualUrl,
    onSelectionChange: (target) => {
      workbench?.select(target)
    },
  })

  const saveStatus = createWorkbenchSignal<SaveStatus>(
    options.initialDirty ? 'unsaved' : 'saved',
  )
  const projectStatus = createWorkbenchSignal<'editable' | 'submitted'>('editable')
  const project: WorkbenchProjectPort = {
    id: options.courseId,
    title: options.title,
    context: options.context,
    status: projectStatus,
    saveStatus,
  }

  const teaching: WorkbenchTeachingPort = {
    initialSource: (boardId, language) =>
      initialSource(engine.snapshot(), boardId, language),
    openExperiment: options.openExperiment,
    course: {
      draft: options.draft,
      chapterId: options.chapterId,
    },
    saveCourse: options.saveCourse,
  }

  workbench = createWorkbench({
    engine,
    view,
    run: runPort.workbench,
    teaching,
    policy,
    definitions,
    project,
    identity: { name: options.identityName },
    theme: options.theme,
  })
  const instance = workbench
  const session = createCourseSession(instance.ctx)

  if (options.initialDirty) {
    session.state.dirty = true
    session.state.saveStatus = 'unsaved'
  }
  const stopSaveStatus: WatchStopHandle = watch(
    () => session.state.saveStatus,
    (status) => {
      saveStatus.set(status)
    },
  )

  let disposed = false

  function attachCanvas(canvas: HTMLCanvasElement | null): void {
    if (disposed) return
    view.attachCanvas(canvas)
  }

  async function dispose(): Promise<void> {
    if (disposed) return
    disposed = true
    stopSaveStatus()
    const failures: unknown[] = []
    const attempt = (operation: () => void): void => {
      try {
        operation()
      } catch (error) {
        failures.push(error)
      }
    }
    attempt(() => session.dispose())
    attempt(() => instance.dispose())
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
  }

  return {
    engine,
    workbench: instance,
    view,
    runPort,
    session,
    attachCanvas,
    dispose,
  }
}
