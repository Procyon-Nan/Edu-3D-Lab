import type { Sample } from '@edu/contracts'
import type { SignalSeries, SignalTimeWindow } from './types'

export function normalizeView(view: SignalTimeWindow, label = '时间窗口'): SignalTimeWindow {
  if (!Number.isFinite(view.start) || !Number.isFinite(view.end) || view.end <= view.start) {
    throw new Error(`${label}无效：end 必须大于 start 且为有限数值`)
  }
  return { start: view.start, end: view.end }
}

export function seriesTimeExtent(series: readonly SignalSeries[]): { min: number; max: number } | null {
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  let found = false
  for (const item of series) {
    if (item.samples.length === 0) continue
    const first = item.samples[0].time
    const last = item.samples[item.samples.length - 1].time
    min = Math.min(min, first)
    max = Math.max(max, last)
    found = true
  }
  return found ? { min, max } : null
}

export function defaultView(series: readonly SignalSeries[]): SignalTimeWindow {
  const extent = seriesTimeExtent(series)
  if (!extent) return { start: 0, end: 1 }
  if (extent.max > extent.min) return { start: extent.min, end: extent.max }
  if (extent.min === 0) return { start: 0, end: 1 }
  return { start: extent.min - 0.5, end: extent.max + 0.5 }
}

export function zoomView(view: SignalTimeWindow, anchor: number, factor: number): SignalTimeWindow {
  const span = view.end - view.start
  const nextSpan = Math.max(1e-6, span * factor)
  const ratio = (anchor - view.start) / span
  const start = anchor - ratio * nextSpan
  return normalizeView({ start, end: start + nextSpan })
}

export function panView(view: SignalTimeWindow, deltaTime: number): SignalTimeWindow {
  return { start: view.start + deltaTime, end: view.end + deltaTime }
}

function niceNum(range: number, round: boolean): number {
  const exponent = Math.floor(Math.log10(range))
  const fraction = range / 10 ** exponent
  let niceFraction: number
  if (round) {
    if (fraction < 1.5) niceFraction = 1
    else if (fraction < 3) niceFraction = 2
    else if (fraction < 7) niceFraction = 5
    else niceFraction = 10
  } else if (fraction <= 1) niceFraction = 1
  else if (fraction <= 2) niceFraction = 2
  else if (fraction <= 5) niceFraction = 5
  else niceFraction = 10
  return niceFraction * 10 ** exponent
}

function roundFloat(value: number): number {
  const rounded = Number(value.toPrecision(12))
  return Object.is(rounded, -0) ? 0 : rounded
}

export interface AxisDomain {
  min: number
  max: number
  ticks: number[]
}

export function niceDomain(min: number, max: number, count: number): AxisDomain {
  let low = min
  let high = max
  if (!Number.isFinite(low) || !Number.isFinite(high)) {
    low = 0
    high = 1
  }
  if (low === high) {
    if (low === 0) {
      high = 1
    } else {
      const pad = Math.abs(low) * 0.1 || 1
      low -= pad
      high += pad
    }
  }
  const range = niceNum(high - low, false)
  const step = niceNum(range / Math.max(1, count - 1), true)
  const niceMin = Math.floor(low / step) * step
  const niceMax = Math.ceil(high / step) * step
  const ticks: number[] = []
  const total = Math.round((niceMax - niceMin) / step)
  for (let index = 0; index <= total; index += 1) {
    ticks.push(roundFloat(niceMin + index * step))
  }
  return { min: roundFloat(niceMin), max: roundFloat(niceMax), ticks }
}

export function niceStep(range: number, count: number): number {
  if (!(range > 0) || !Number.isFinite(range)) return 1
  return niceNum(range / Math.max(1, count - 1), true)
}

export function ticksWithStep(min: number, max: number, step: number): number[] {
  const range = max - min
  if (!(range > 0) || !(step > 0)) return [roundFloat(min)]
  const epsilon = step * 1e-9
  const start = Math.ceil((min - epsilon) / step) * step
  const ticks: number[] = []
  for (let value = start; value <= max + epsilon && ticks.length < 1000; value += step) {
    ticks.push(roundFloat(value))
  }
  if (ticks.length < 2) return [roundFloat(min), roundFloat(max)]
  return ticks
}

export function ticksWithin(min: number, max: number, count: number): number[] {
  const range = max - min
  if (!(range > 0)) return [roundFloat(min)]
  const step = niceStep(range, count)
  return ticksWithStep(min, max, step)
}

export function tickDecimals(step: number): number {
  if (!(step > 0) || !Number.isFinite(step)) return 0
  return Math.max(0, Math.min(6, -Math.floor(Math.log10(step) + 1e-9)))
}

export function formatTickValue(value: number, step: number): string {
  const decimals = tickDecimals(step)
  const fixed = value.toFixed(decimals)
  return Number(fixed) === 0 ? (0).toFixed(decimals) : fixed
}

export function formatTimeValue(value: number, unit: string): string {
  return `${Number(value.toFixed(6))}${unit}`
}

export function formatValue(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  const abs = Math.abs(value)
  if (abs >= 1000) return String(Number(value.toFixed(1)))
  if (abs >= 1) return String(Number(value.toFixed(2)))
  if (abs >= 0.001) return String(Number(value.toFixed(3)))
  return value.toExponential(2)
}

function lowerBound(samples: readonly Sample[], time: number): number {
  let low = 0
  let high = samples.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (samples[mid].time < time) low = mid + 1
    else high = mid
  }
  return low
}

function upperBound(samples: readonly Sample[], time: number): number {
  let low = 0
  let high = samples.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (samples[mid].time <= time) low = mid + 1
    else high = mid
  }
  return low
}

export function sliceSamplesForView(samples: readonly Sample[], view: SignalTimeWindow): { start: number; end: number } {
  const first = lowerBound(samples, view.start)
  const last = upperBound(samples, view.end)
  return { start: Math.max(0, first - 1), end: Math.min(samples.length, last + 1) }
}

export function sampleValueAt(samples: readonly Sample[], time: number): number | null {
  if (samples.length === 0) return null
  const index = lowerBound(samples, time)
  const after = index < samples.length ? samples[index] : null
  if (after && after.time === time) return after.valid ? after.value : null
  const before = index > 0 ? samples[index - 1] : null
  if (!before || !after) return null
  if (!before.valid || !after.valid) return null
  const span = after.time - before.time
  if (!(span > 0)) return after.valid ? after.value : null
  const ratio = (time - before.time) / span
  return before.value + (after.value - before.value) * ratio
}

export function digitalValueAt(samples: readonly Sample[], time: number): number | null {
  if (samples.length === 0) return null
  const index = lowerBound(samples, time)
  let resolvedIndex = index
  if (index >= samples.length || samples[index].time > time) resolvedIndex = index - 1
  if (resolvedIndex < 0) return null
  const sample = samples[resolvedIndex]
  if (!sample.valid) return null
  return sample.value >= 0.5 ? 1 : 0
}
