import { computed, ref, watch } from 'vue'
import { defaultView, normalizeView, panView, zoomView } from './scale'
import type { SignalSeries, SignalTimeWindow } from './types'

interface ChartInteractionOptions {
  series: () => readonly SignalSeries[]
  view: () => SignalTimeWindow | undefined
  selected: () => readonly string[] | undefined
  onViewChange: (view: SignalTimeWindow) => void
  onSelectedChange: (ids: string[]) => void
}

export function useChartInteraction(options: ChartInteractionOptions) {
  const seriesIds = computed(() => options.series().map((item) => item.id))
  const internalView = ref<SignalTimeWindow>(defaultView(options.series()))
  const userAdjusted = ref(false)
  const internalSelected = ref<string[]>([...seriesIds.value])
  const knownIds = new Set(seriesIds.value)

  const resolvedView = computed<SignalTimeWindow>(() => {
    const controlled = options.view()
    return controlled ? normalizeView(controlled) : internalView.value
  })

  const visibleIds = computed<string[]>(() => {
    const controlled = options.selected()
    if (controlled) return [...controlled]
    return internalSelected.value
  })

  const visibleSet = computed(() => new Set(visibleIds.value))

  const dataFingerprint = computed(() =>
    options
      .series()
      .map((item) => {
        const count = item.samples.length
        const first = count > 0 ? item.samples[0].time : 0
        const last = count > 0 ? item.samples[count - 1].time : 0
        return `${item.id}:${count}:${first}:${last}`
      })
      .join('|'),
  )

  watch(dataFingerprint, () => {
    if (options.view() || userAdjusted.value) return
    internalView.value = defaultView(options.series())
  })

  watch(seriesIds, (ids) => {
    const nextKnown = new Set(ids)
    if (!options.selected()) {
      internalSelected.value = internalSelected.value.filter((id) => nextKnown.has(id))
      for (const id of ids) {
        if (!knownIds.has(id)) internalSelected.value.push(id)
      }
    }
    knownIds.clear()
    for (const id of ids) knownIds.add(id)
  })

  function setView(view: SignalTimeWindow): void {
    const normalized = normalizeView(view)
    if (options.view()) {
      options.onViewChange(normalized)
      return
    }
    internalView.value = normalized
    userAdjusted.value = true
  }

  function resetView(): void {
    const fitted = defaultView(options.series())
    if (options.view()) {
      options.onViewChange(fitted)
      return
    }
    internalView.value = fitted
    userAdjusted.value = false
  }

  function setSelected(ids: string[]): void {
    if (options.selected()) {
      options.onSelectedChange(ids)
      return
    }
    internalSelected.value = ids
  }

  function toggleSeries(id: string): void {
    const current = visibleIds.value
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    setSelected(next)
  }

  function zoom(anchor: number, factor: number): void {
    setView(zoomView(resolvedView.value, anchor, factor))
  }

  function pan(deltaTime: number): void {
    setView(panView(resolvedView.value, deltaTime))
  }

  return {
    resolvedView,
    visibleIds,
    visibleSet,
    setView,
    resetView,
    setSelected,
    toggleSeries,
    zoom,
    pan,
  }
}
