import { onBeforeUnmount, onMounted, reactive, ref, type Ref } from 'vue'
import { observeTheme } from '../theme'

export function useChartCanvas(
  paint: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
  externalCanvas?: Ref<HTMLCanvasElement | null>,
) {
  const canvasEl = externalCanvas ?? ref<HTMLCanvasElement | null>(null)
  const size = reactive({ width: 0, height: 0 })
  let frame = 0
  let disposed = false
  let resizeObserver: ResizeObserver | null = null
  let stopTheme: (() => void) | null = null

  function paintNow(): void {
    const canvas = canvasEl.value
    if (!canvas) return
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (width <= 0 || height <= 0) return
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    const pixelWidth = Math.round(width * ratio)
    const pixelHeight = Math.round(height * ratio)
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    size.width = width
    size.height = height
    paint(ctx, width, height)
  }

  function schedule(): void {
    if (disposed || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      paintNow()
    })
  }

  onMounted(() => {
    const canvas = canvasEl.value
    if (!canvas) return
    resizeObserver = new ResizeObserver(schedule)
    resizeObserver.observe(canvas)
    stopTheme = observeTheme(schedule)
    if (document.fonts) {
      document.fonts.addEventListener('loadingdone', schedule)
      void document.fonts.ready.then(schedule)
    }
    schedule()
  })

  onBeforeUnmount(() => {
    disposed = true
    if (frame) cancelAnimationFrame(frame)
    resizeObserver?.disconnect()
    stopTheme?.()
    document.fonts?.removeEventListener('loadingdone', schedule)
  })

  return { canvasEl, size, schedule, paintNow }
}
