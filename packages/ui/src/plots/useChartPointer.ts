import { ref, type Ref } from 'vue'
import type { PlotRect } from './draw'
import type { SignalTimeWindow } from './types'

export interface ChartHover {
  x: number
  y: number
  time: number
}

interface ChartPointerOptions {
  canvasEl: Ref<HTMLCanvasElement | null>
  view: () => SignalTimeWindow
  plotRect: (width: number, height: number) => PlotRect
  setView: (view: SignalTimeWindow) => void
  zoom: (anchor: number, factor: number) => void
  resetView: () => void
}

export function useChartPointer(options: ChartPointerOptions) {
  const hover = ref<ChartHover | null>(null)
  const dragging = ref(false)
  let activePointerId: number | null = null
  let dragStartClientX = 0
  let dragStartView: SignalTimeWindow | null = null
  let dragMoved = false

  function geometry(): { rect: DOMRect; plot: PlotRect } | null {
    const canvas = options.canvasEl.value
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    return { rect, plot: options.plotRect(rect.width, rect.height) }
  }

  function updateHover(event: PointerEvent): void {
    const geo = geometry()
    if (!geo) {
      hover.value = null
      return
    }
    const x = event.clientX - geo.rect.left
    const y = event.clientY - geo.rect.top
    if (
      x < geo.plot.x ||
      x > geo.plot.x + geo.plot.width ||
      y < geo.plot.y ||
      y > geo.plot.y + geo.plot.height
    ) {
      hover.value = null
      return
    }
    const view = options.view()
    const clampedX = Math.min(geo.plot.x + geo.plot.width, Math.max(geo.plot.x, x))
    const time = view.start + ((clampedX - geo.plot.x) / geo.plot.width) * (view.end - view.start)
    hover.value = { x, y, time }
  }

  function finishDrag(): void {
    dragging.value = false
    activePointerId = null
    dragStartView = null
    dragMoved = false
  }

  function onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return
    const canvas = options.canvasEl.value
    if (!canvas) return
    canvas.setPointerCapture(event.pointerId)
    activePointerId = event.pointerId
    dragging.value = true
    dragMoved = false
    dragStartClientX = event.clientX
    dragStartView = options.view()
    hover.value = null
  }

  function onPointerMove(event: PointerEvent): void {
    if (dragging.value && event.pointerId === activePointerId && dragStartView) {
      const geo = geometry()
      if (!geo) return
      const dx = event.clientX - dragStartClientX
      if (Math.abs(dx) > 2) dragMoved = true
      if (dragMoved) {
        const deltaTime = -(dx / Math.max(1, geo.plot.width)) * (dragStartView.end - dragStartView.start)
        options.setView({ start: dragStartView.start + deltaTime, end: dragStartView.end + deltaTime })
      }
      return
    }
    updateHover(event)
  }

  function onPointerUp(event: PointerEvent): void {
    if (activePointerId === null || event.pointerId !== activePointerId) return
    const canvas = options.canvasEl.value
    if (canvas && canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId)
    }
    finishDrag()
    updateHover(event)
  }

  function onLostPointerCapture(event: PointerEvent): void {
    if (activePointerId !== null && event.pointerId === activePointerId) finishDrag()
  }

  function onPointerLeave(): void {
    if (!dragging.value) hover.value = null
  }

  function onWheel(event: WheelEvent): void {
    const geo = geometry()
    if (!geo) return
    const x = event.clientX - geo.rect.left
    if (x < geo.plot.x || x > geo.plot.x + geo.plot.width) return
    const view = options.view()
    const clampedX = Math.min(geo.plot.x + geo.plot.width, Math.max(geo.plot.x, x))
    const anchor = view.start + ((clampedX - geo.plot.x) / geo.plot.width) * (view.end - view.start)
    const delta = event.deltaY * [1, 16, 400][event.deltaMode]
    const factor = Math.exp(Math.max(-2.5, Math.min(2.5, delta * 0.0015)))
    if (Math.abs(factor - 1) < 0.0005) return
    options.zoom(anchor, factor)
    hover.value = null
  }

  function onDoubleClick(): void {
    options.resetView()
    hover.value = null
  }

  return {
    hover,
    dragging,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onLostPointerCapture,
    onPointerLeave,
    onWheel,
    onDoubleClick,
  }
}
