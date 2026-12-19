import { reactive, watch } from 'vue'
import type {
  AssetRef,
  CourseDraft,
  CourseStep,
  ExperimentDesign,
  Id,
  Pose,
  RunState,
  Target,
} from '@edu/contracts'
import type { SaveStatus } from '@edu/ui'
import type { WorkbenchContext } from '@edu/workbench'
import {
  cloneCourseDraft,
  cloneCourseStep,
  cloneDesign,
  clonePose,
  uniqueId,
} from './author/draft'
import {
  cloneTarget,
  resolveDeviceTarget,
  sameTarget,
  type DeviceDefinitionSource,
} from './links/targets'
import { stepViewLinkError, validateCourseDraft, type ValidationIssue } from './links/validation'

export type CourseViewOwner = 'reader' | 'author'
export type CourseChapter = CourseDraft['chapters'][number]

export interface CourseExperimentError {
  stepId: Id
  message: string
}

export interface CourseSessionState {
  draft: CourseDraft
  saveStatus: SaveStatus
  saveError: string | null
  lastSavedRevision: number | null
  dirty: boolean
  activeStepId: Id | null
  previewOwner: CourseViewOwner | null
  previewError: string | null
  highlightedTarget: Target | null
  selection: Target | null
  runState: RunState
  openingStepId: Id | null
  experimentError: CourseExperimentError | null
}

export interface CourseSession {
  readonly ctx: WorkbenchContext
  readonly state: CourseSessionState
  readonly chapterId: Id
  readonly editable: boolean
  readonly definitions: DeviceDefinitionSource
  getActiveChapter(): CourseChapter
  getStep(stepId: Id): CourseStep | null
  validateDraft(): ValidationIssue[]
  save(): Promise<void>
  updateCourseTitle(title: string): void
  updateChapterTitle(chapterId: Id, title: string): void
  moveChapter(chapterId: Id, delta: -1 | 1): void
  addChapter(copyCurrent: boolean): Id
  removeChapter(chapterId: Id): void
  addStep(): Id
  duplicateStep(stepId: Id): Id | null
  removeStep(stepId: Id): void
  moveStep(stepId: Id, delta: -1 | 1): void
  updateStepText(stepId: Id, text: string): void
  setStepTarget(stepId: Id, target: { deviceId: Id; partPath: string[] } | null): void
  setStepCamera(stepId: Id, camera: Pose | null): void
  setStepOffsets(stepId: Id, offsets: NonNullable<CourseStep['offsets']>): void
  setStepExperiment(stepId: Id, experiment: AssetRef | null): void
  presentStep(stepId: Id, owner: CourseViewOwner): boolean
  toggleStepPreview(stepId: Id, owner: CourseViewOwner): void
  clearStepPreview(): void
  releasePreview(owner: CourseViewOwner): void
  toggleHighlight(target: Target, owner: CourseViewOwner): void
  clearHighlight(): void
  releaseView(owner: CourseViewOwner): void
  selectTarget(target: Target | null): void
  openExperiment(stepId: Id, ref: AssetRef): Promise<void>
  dispose(): void
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createCourseSession(ctx: WorkbenchContext): CourseSession {
  const course = ctx.teaching.course
  if (!course) throw new Error('课程上下文未提供')
  const chapterId = course.chapterId
  const initialChapter = course.draft.chapters.find((item) => item.id === chapterId)
  if (!initialChapter) throw new Error(`课程草稿缺少当前章节：${chapterId}`)

  const saveCourse = ctx.teaching.saveCourse
  const editable =
    saveCourse !== undefined &&
    !ctx.policy.readOnly &&
    ctx.policy.assignment === undefined

  const state = reactive<CourseSessionState>({
    draft: cloneCourseDraft(course.draft),
    saveStatus: 'saved',
    saveError: null,
    lastSavedRevision: null,
    dirty: false,
    activeStepId: null,
    previewOwner: null,
    previewError: null,
    highlightedTarget: null,
    selection: ctx.selection.get(),
    runState: 'idle',
    openingStepId: null,
    experimentError: null,
  })

  let disposed = false
  let editVersion = 0
  let stepRestorer: (() => void) | null = null
  let highlightOwner: CourseViewOwner | null = null
  let savedDesignRef: ExperimentDesign = ctx.design.read()

  const chapter = (targetId: Id): CourseChapter | null =>
    state.draft.chapters.find((item) => item.id === targetId) ?? null

  const activeChapter = (): CourseChapter => {
    const found = chapter(chapterId)
    if (!found) throw new Error(`当前章节不存在：${chapterId}`)
    return found
  }

  const findStep = (stepId: Id): CourseStep | null =>
    activeChapter().steps.find((item) => item.id === stepId) ?? null

  function touch(): void {
    editVersion += 1
    state.dirty = true
    if (state.saveStatus !== 'saving') state.saveStatus = 'unsaved'
    state.saveError = null
  }

  function restoreStepView(): void {
    const restore = stepRestorer
    stepRestorer = null
    if (restore !== null) restore()
    state.activeStepId = null
    state.previewOwner = null
  }

  function presentStepInternal(stepId: Id, owner: CourseViewOwner): boolean {
    restoreStepView()
    if (state.highlightedTarget !== null) releaseHighlight()
    state.previewError = null
    const step = findStep(stepId)
    if (!step) {
      state.previewError = `步骤不存在：${stepId}`
      return false
    }
    const issue = stepViewLinkError(step, ctx.design.read(), ctx.definitions)
    if (issue !== null) {
      state.previewError = issue
      return false
    }
    try {
      const restore = ctx.view.presentStep(cloneCourseStep(step))
      stepRestorer = restore
      state.activeStepId = stepId
      state.previewOwner = owner
      return true
    } catch (error) {
      state.previewError = errorMessage(error)
      return false
    }
  }

  function refreshPreview(stepId: Id): void {
    if (state.activeStepId === stepId && state.previewOwner !== null) {
      presentStepInternal(stepId, state.previewOwner)
    }
  }

  function releaseHighlight(): void {
    const hadHighlight = state.highlightedTarget !== null
    state.highlightedTarget = null
    highlightOwner = null
    if (hadHighlight) {
      ctx.view.highlight(ctx.selection.get())
    }
  }

  const stopDesignWatch = watch(
    () => ctx.design.read(),
    (design) => {
      if (disposed) return
      if (design === savedDesignRef) return
      touch()
      const activeId = state.activeStepId
      if (activeId !== null) {
        const step = findStep(activeId)
        if (!step) {
          restoreStepView()
        } else {
          const issue = stepViewLinkError(step, design, ctx.definitions)
          if (issue !== null) {
            restoreStepView()
            state.previewError = `场景设计变更后步骤引用失效，已恢复基准视图：${issue}`
          }
        }
      }
      if (state.highlightedTarget !== null) {
        const resolution = resolveDeviceTarget(
          design,
          state.highlightedTarget,
          ctx.definitions,
        )
        if (!resolution.ok) releaseHighlight()
      }
    },
    { flush: 'sync' },
  )

  const stopSelection = ctx.selection.subscribe((target) => {
    if (disposed) return
    state.selection = target ? cloneTarget(target) : null
    if (state.highlightedTarget !== null) {
      state.highlightedTarget = null
      highlightOwner = null
    }
  })

  const stopRun = ctx.run.subscribe((event) => {
    if (disposed) return
    if (event.kind === 'state') state.runState = event.value.state
  })

  const session: CourseSession = {
    ctx,
    state,
    chapterId,
    editable,
    definitions: ctx.definitions,
    getActiveChapter: activeChapter,
    getStep: findStep,
    validateDraft: () =>
      validateCourseDraft(state.draft, chapterId, ctx.design.read(), ctx.definitions),
    async save() {
      if (disposed) throw new Error('课程会话已释放')
      if (saveCourse === undefined) throw new Error('当前课程不可保存')
      const design = ctx.design.read()
      activeChapter().design = cloneDesign(design)
      const snapshot = cloneCourseDraft(state.draft)
      const version = editVersion
      state.saveStatus = 'saving'
      state.saveError = null
      try {
        const ack = await saveCourse(snapshot)
        if (disposed) return
        state.lastSavedRevision = ack.revision
        if (editVersion === version && ctx.design.read() === design) {
          state.dirty = false
          state.saveStatus = 'saved'
          savedDesignRef = design
        } else {
          state.saveStatus = 'unsaved'
        }
      } catch (error) {
        if (disposed) return
        state.saveStatus = 'error'
        state.saveError = errorMessage(error)
      }
    },
    updateCourseTitle(title) {
      if (state.draft.title === title) return
      state.draft.title = title
      touch()
    },
    updateChapterTitle(targetId, title) {
      const target = chapter(targetId)
      if (!target || target.title === title) return
      target.title = title
      touch()
    },
    moveChapter(targetId, delta) {
      const index = state.draft.chapters.findIndex((item) => item.id === targetId)
      if (index < 0) return
      const nextIndex = index + delta
      if (nextIndex < 0 || nextIndex >= state.draft.chapters.length) return
      const [item] = state.draft.chapters.splice(index, 1)
      if (!item) return
      state.draft.chapters.splice(nextIndex, 0, item)
      touch()
    },
    addChapter(copyCurrent) {
      const id = uniqueId(
        'chapter',
        state.draft.chapters.map((item) => item.id),
      )
      const steps: CourseStep[] = []
      if (copyCurrent) {
        const stepIds = new Set(
          state.draft.chapters.flatMap((item) => item.steps.map((step) => step.id)),
        )
        for (const step of activeChapter().steps) {
          const copy = cloneCourseStep(step)
          copy.id = uniqueId('step', stepIds)
          stepIds.add(copy.id)
          steps.push(copy)
        }
      }
      state.draft.chapters.push({
        id,
        title: copyCurrent ? `${activeChapter().title} 副本` : '新章节',
        design: cloneDesign(ctx.design.read()),
        steps,
      })
      touch()
      return id
    },
    removeChapter(targetId) {
      if (targetId === chapterId) throw new Error('当前打开的章节不能在此删除')
      const index = state.draft.chapters.findIndex((item) => item.id === targetId)
      if (index < 0) return
      state.draft.chapters.splice(index, 1)
      touch()
    },
    addStep() {
      const steps = activeChapter().steps
      const id = uniqueId(
        'step',
        state.draft.chapters.flatMap((item) => item.steps.map((step) => step.id)),
      )
      steps.push({ id, text: '' })
      touch()
      return id
    },
    duplicateStep(stepId) {
      const steps = activeChapter().steps
      const index = steps.findIndex((item) => item.id === stepId)
      if (index < 0) return null
      const source = steps[index]
      if (!source) return null
      const copy = cloneCourseStep(source)
      copy.id = uniqueId(
        'step',
        state.draft.chapters.flatMap((item) => item.steps.map((step) => step.id)),
      )
      steps.splice(index + 1, 0, copy)
      touch()
      return copy.id
    },
    removeStep(stepId) {
      const steps = activeChapter().steps
      const index = steps.findIndex((item) => item.id === stepId)
      if (index < 0) return
      if (state.activeStepId === stepId) {
        restoreStepView()
        state.previewError = null
        if (state.highlightedTarget !== null) releaseHighlight()
      }
      steps.splice(index, 1)
      if (state.experimentError?.stepId === stepId) state.experimentError = null
      touch()
    },
    moveStep(stepId, delta) {
      const steps = activeChapter().steps
      const index = steps.findIndex((item) => item.id === stepId)
      if (index < 0) return
      const nextIndex = index + delta
      if (nextIndex < 0 || nextIndex >= steps.length) return
      const [item] = steps.splice(index, 1)
      if (!item) return
      steps.splice(nextIndex, 0, item)
      touch()
    },
    updateStepText(stepId, text) {
      const step = findStep(stepId)
      if (!step || step.text === text) return
      step.text = text
      touch()
    },
    setStepTarget(stepId, target) {
      const step = findStep(stepId)
      if (!step) return
      if (target === null) {
        delete step.target
      } else {
        step.target = { deviceId: target.deviceId, partPath: [...target.partPath] }
      }
      touch()
      refreshPreview(stepId)
    },
    setStepCamera(stepId, camera) {
      const step = findStep(stepId)
      if (!step) return
      if (camera === null) {
        delete step.camera
      } else {
        step.camera = clonePose(camera)
      }
      touch()
      refreshPreview(stepId)
    },
    setStepOffsets(stepId, offsets) {
      const step = findStep(stepId)
      if (!step) return
      if (offsets.length === 0) {
        delete step.offsets
      } else {
        step.offsets = offsets.map((entry) => ({
          deviceId: entry.deviceId,
          partPath: [...entry.partPath],
          offset: [entry.offset[0], entry.offset[1], entry.offset[2]],
        }))
      }
      touch()
      refreshPreview(stepId)
    },
    setStepExperiment(stepId, experiment) {
      const step = findStep(stepId)
      if (!step) return
      if (experiment === null) {
        delete step.experiment
      } else {
        step.experiment = { assetId: experiment.assetId, version: experiment.version }
      }
      if (state.experimentError?.stepId === stepId) state.experimentError = null
      touch()
    },
    presentStep(stepId, owner) {
      if (disposed) return false
      return presentStepInternal(stepId, owner)
    },
    toggleStepPreview(stepId, owner) {
      if (disposed) return
      if (state.activeStepId === stepId) {
        restoreStepView()
        state.previewError = null
        return
      }
      presentStepInternal(stepId, owner)
    },
    clearStepPreview() {
      if (disposed) return
      restoreStepView()
      state.previewError = null
      if (state.highlightedTarget !== null) releaseHighlight()
    },
    releasePreview(owner) {
      if (disposed) return
      if (state.previewOwner === owner) {
        restoreStepView()
        state.previewError = null
      }
    },
    toggleHighlight(target, owner) {
      if (disposed) return
      if (state.highlightedTarget !== null && sameTarget(state.highlightedTarget, target)) {
        releaseHighlight()
        return
      }
      const clone = cloneTarget(target)
      ctx.view.highlight(clone)
      state.highlightedTarget = clone
      highlightOwner = owner
    },
    clearHighlight() {
      if (disposed) return
      if (state.highlightedTarget === null) return
      releaseHighlight()
    },
    releaseView(owner) {
      if (disposed) return
      if (state.previewOwner === owner) {
        restoreStepView()
        state.previewError = null
      }
      if (highlightOwner === owner) releaseHighlight()
    },
    selectTarget(target) {
      if (disposed) return
      ctx.view.select(target ? cloneTarget(target) : null)
    },
    async openExperiment(stepId, ref) {
      if (disposed || state.openingStepId !== null) return
      state.openingStepId = stepId
      state.experimentError = null
      try {
        await ctx.teaching.openExperiment({ assetId: ref.assetId, version: ref.version })
        if (!disposed && state.openingStepId === stepId) state.openingStepId = null
      } catch (error) {
        if (disposed) return
        if (state.openingStepId === stepId) state.openingStepId = null
        state.experimentError = { stepId, message: errorMessage(error) }
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      stopDesignWatch()
      stopSelection()
      stopRun()
      if (stepRestorer !== null) {
        const restore = stepRestorer
        stepRestorer = null
        restore()
      }
      state.activeStepId = null
      state.previewOwner = null
      if (state.highlightedTarget !== null) {
        state.highlightedTarget = null
        highlightOwner = null
        ctx.view.highlight(ctx.selection.get())
      }
    },
  }

  return session
}
