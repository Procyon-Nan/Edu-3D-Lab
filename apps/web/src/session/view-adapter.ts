import type { AssetRef, ChangeSet, CourseStep, ExperimentDesign, Pose, RunFrame, Target } from '@edu/contracts'
import { createViewport, type Viewport } from '@edu/renderer'
import type {
  AssemblyPreview,
  Dispose,
  PickHit,
  WorkbenchViewPort,
} from '@edu/workbench'

export interface ViewAdapterOptions {
  resolveVisual?: (ref: AssetRef) => string | Promise<string> | undefined
  onSelectionChange?: (target: Target | null) => void
}

export interface ViewAdapter extends WorkbenchViewPort {
  attachCanvas(canvas: HTMLCanvasElement | null): void
  dispose(): void
}

export function createViewAdapter(options: ViewAdapterOptions = {}): ViewAdapter {
  let canvas: HTMLCanvasElement | null = null
  let viewport: Viewport | null = null
  let disposed = false
  let mounted = false
  let resolveMount: (() => void) | null = null
  const mountPromise = new Promise<void>((resolve) => {
    resolveMount = resolve
  })

  function markMounted(): void {
    if (mounted) return
    mounted = true
    resolveMount?.()
    resolveMount = null
  }

  function requireViewport(): Viewport {
    if (disposed) throw new Error('三维视口已释放')
    if (viewport !== null) return viewport
    if (canvas === null) throw new Error('三维视口画布尚未挂载')
    viewport = createViewport(canvas, {
      resolveVisual: (ref) => options.resolveVisual?.(ref),
      onSelectionChange: (target) => options.onSelectionChange?.(target),
    })
    return viewport
  }

  return {
    attachCanvas(next) {
      if (disposed) return
      canvas = next
      if (next !== null) markMounted()
    },
    async loadScene(design: ExperimentDesign, definitions) {
      if (disposed) return
      await mountPromise
      if (disposed) return
      await requireViewport().loadScene(design, definitions)
    },
    applyChanges(changes: ChangeSet, design: ExperimentDesign) {
      requireViewport().applyChanges(changes, design)
    },
    present(frame: RunFrame) {
      requireViewport().present(frame)
    },
    clearRun() {
      viewport?.clearRun()
    },
    pick(point: { x: number; y: number }, mode?: 'snap' | 'free'): PickHit | null {
      if (viewport === null) return null
      return viewport.pick(point, mode)
    },
    previewAssembly(preview: AssemblyPreview | null) {
      viewport?.previewAssembly(preview)
    },
    highlight(target: Target | null) {
      if (viewport === null) return
      viewport.highlight(target)
      viewport.select(target)
    },
    getViewPose: () => requireViewport().getViewPose(),
    setViewPose(pose: Pose) {
      viewport?.setViewPose(pose)
    },
    presentStep(step: CourseStep): Dispose {
      return requireViewport().presentStep(step)
    },
    setVisible(target: Target, visible: boolean) {
      if (viewport === null) return
      viewport.setVisible(target, visible)
    },
    setCameraMode(mode: 'orbit' | 'pan') {
      if (viewport === null) return
      viewport.setCameraMode(mode)
    },
    zoom(factor: number) {
      viewport?.zoom(factor)
    },
    setViewPreset(preset: 'top' | 'front' | 'side' | 'reset') {
      viewport?.setViewPreset(preset)
    },
    dispose() {
      if (disposed) return
      disposed = true
      markMounted()
      viewport?.dispose()
      viewport = null
      canvas = null
    },
  }
}
