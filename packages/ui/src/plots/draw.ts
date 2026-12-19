import type { Sample } from '@edu/contracts'
import { readTheme } from '../theme'
import { CHART_THEMES, type ChartPalette, resolveSeriesColor } from './palette'
import {
  defaultView,
  digitalValueAt,
  formatTickValue,
  niceDomain,
  niceStep,
  normalizeView,
  sampleValueAt,
  sliceSamplesForView,
  ticksWithStep,
} from './scale'
import type { SignalPngOptions, SignalSeries, SignalTimeWindow } from './types'

const FONT_FAMILY = 'Inter Variable, Inter, "Noto Sans SC", "Microsoft YaHei", sans-serif'

export interface PlotRect {
  x: number
  y: number
  width: number
  height: number
}

export interface ChartMargins {
  left: number
  right: number
  top: number
  bottom: number
}

export const WAVEFORM_MARGINS: ChartMargins = { left: 64, right: 32, top: 24, bottom: 28 }
export const DIGITAL_MARGINS: ChartMargins = { left: 112, right: 32, top: 14, bottom: 28 }

export function waveformPlotRect(width: number, height: number): PlotRect {
  return {
    x: WAVEFORM_MARGINS.left,
    y: WAVEFORM_MARGINS.top,
    width: Math.max(10, width - WAVEFORM_MARGINS.left - WAVEFORM_MARGINS.right),
    height: Math.max(10, height - WAVEFORM_MARGINS.top - WAVEFORM_MARGINS.bottom),
  }
}

export function digitalPlotRect(width: number, height: number): PlotRect {
  return {
    x: DIGITAL_MARGINS.left,
    y: DIGITAL_MARGINS.top,
    width: Math.max(10, width - DIGITAL_MARGINS.left - DIGITAL_MARGINS.right),
    height: Math.max(10, height - DIGITAL_MARGINS.top - DIGITAL_MARGINS.bottom),
  }
}

interface SelectedSeries {
  series: SignalSeries
  index: number
}

function selectedSeriesList(series: readonly SignalSeries[], selected: readonly string[]): SelectedSeries[] {
  const selectedSet = new Set(selected)
  const entries: SelectedSeries[] = []
  series.forEach((item, index) => {
    if (selectedSet.has(item.id)) entries.push({ series: item, index })
  })
  return entries
}

function summarizeUnits(entries: readonly SelectedSeries[]): { label: string; mixed: boolean } {
  if (entries.length === 0) return { label: '', mixed: false }
  const first = entries[0].series.unit
  for (const entry of entries) {
    if (entry.series.unit !== first) return { label: '多单位', mixed: true }
  }
  return { label: first, mixed: false }
}

function crisp(value: number): number {
  return Math.round(value) + 0.5
}

function setFont(ctx: CanvasRenderingContext2D, size: number, weight = 500): void {
  ctx.font = `${weight} ${size}px ${FONT_FAMILY}`
}

function drawTruncatedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  color: string,
  font: string,
): void {
  ctx.font = font
  ctx.fillStyle = color
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  if (ctx.measureText(text).width <= maxWidth) {
    ctx.fillText(text, x, y)
    return
  }
  let trimmed = text
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1)
  }
  ctx.fillText(`${trimmed}…`, x, y)
}

export function fillChartSurface(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: ChartPalette,
): void {
  ctx.fillStyle = palette.surface
  ctx.fillRect(0, 0, width, height)
}

function timeScale(view: SignalTimeWindow, width: number, divisions?: number) {
  const span = view.end - view.start
  const step = divisions ? span / divisions : niceStep(span, Math.max(2, Math.floor(width / 78)))
  const ticks = divisions
    ? Array.from({ length: divisions + 1 }, (_, index) => view.start + index * step)
    : ticksWithStep(view.start, view.end, step)
  const stride = divisions ? Math.ceil(74 / (width / divisions)) : 1
  return { step, ticks, labels: ticks.filter((_, index) => index % stride === 0) }
}

export interface WaveformDrawOptions {
  unitRanges?: SignalPngOptions['unitRanges']
  series: readonly SignalSeries[]
  selected: readonly string[]
  view: SignalTimeWindow
  palette: ChartPalette
  timeUnit: string
  timeDivisions?: number | undefined
  yMin?: number | undefined
  yMax?: number | undefined
  includeZero: boolean
  cursorTime?: number | null | undefined
  hoverTime?: number | null | undefined
  xAxisTitle?: string | undefined
  yAxisTitle?: string | undefined
}

interface WaveformDomain {
  min: number
  max: number
  ticks: number[]
  step: number
  units: { label: string; mixed: boolean }
}

function resolveWaveformDomain(
  entries: readonly SelectedSeries[],
  view: SignalTimeWindow,
  plotHeight: number,
  options: WaveformDrawOptions,
): WaveformDomain {
  if (options.yMin !== undefined && !Number.isFinite(options.yMin)) {
    throw new Error('Y 轴最小值必须为有限数值')
  }
  if (options.yMax !== undefined && !Number.isFinite(options.yMax)) {
    throw new Error('Y 轴最大值必须为有限数值')
  }
  if (options.yMin !== undefined && options.yMax !== undefined && options.yMax <= options.yMin) {
    throw new Error('Y 轴范围无效：最大值必须大于最小值')
  }
  let dataMin = Number.POSITIVE_INFINITY
  let dataMax = Number.NEGATIVE_INFINITY
  for (const entry of entries) {
    const range = sliceSamplesForView(entry.series.samples, view)
    for (let index = range.start; index < range.end; index += 1) {
      const sample = entry.series.samples[index]
      if (!sample.valid) continue
      if (sample.time < view.start || sample.time > view.end) continue
      if (sample.value < dataMin) dataMin = sample.value
      if (sample.value > dataMax) dataMax = sample.value
    }
  }
  let min = Number.isFinite(dataMin) ? dataMin : 0
  let max = Number.isFinite(dataMax) ? dataMax : 1
  if (options.includeZero) {
    min = Math.min(min, 0)
    max = Math.max(max, 0)
  }
  if (options.yMin !== undefined) min = options.yMin
  if (options.yMax !== undefined) max = options.yMax
  if (!(max > min)) {
    if (min === 0) {
      max = 1
    } else {
      const pad = Math.abs(min) * 0.1 || 1
      min -= pad
      max += pad
    }
  }
  const count = Math.max(2, Math.floor(plotHeight / 30)) + 1
  const units = summarizeUnits(entries)
  const explicit = options.yMin !== undefined || options.yMax !== undefined
  if (explicit) {
    const step = niceStep(max - min, count)
    return { min, max, ticks: ticksWithStep(min, max, step), step, units }
  }
  if (options.unitRanges) {
    const padding = (max - min) * 0.06
    const step = niceStep(max - min, count)
    min -= padding
    max += padding
    return { min, max, ticks: ticksWithStep(min, max, step), step, units }
  }
  const domain = niceDomain(min, max, count)
  const step =
    domain.ticks.length > 1
      ? Math.abs(domain.ticks[1] - domain.ticks[0])
      : niceStep(domain.max - domain.min, count)
  return { min: domain.min, max: domain.max, ticks: domain.ticks, step, units }
}

function drawAnalogSeries(
  ctx: CanvasRenderingContext2D,
  samples: readonly Sample[],
  view: SignalTimeWindow,
  plot: PlotRect,
  xOf: (time: number) => number,
  yOf: (value: number) => number,
  color: string,
): void {
  if (samples.length === 0) return
  const range = sliceSamplesForView(samples, view)
  let validCount = 0
  for (let index = range.start; index < range.end; index += 1) {
    if (samples[index].valid) validCount += 1
  }
  const dense = validCount > plot.width * 1.5
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = 2
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  let runStart = -1
  for (let index = range.start; index < range.end; index += 1) {
    const sample = samples[index]
    if (sample.valid) {
      if (runStart < 0) runStart = index
    } else if (runStart >= 0) {
      drawValidRun(ctx, samples, runStart, index, dense, plot, xOf, yOf)
      runStart = -1
    }
  }
  if (runStart >= 0) {
    drawValidRun(ctx, samples, runStart, range.end, dense, plot, xOf, yOf)
  }
}

function drawValidRun(
  ctx: CanvasRenderingContext2D,
  samples: readonly Sample[],
  start: number,
  end: number,
  dense: boolean,
  plot: PlotRect,
  xOf: (time: number) => number,
  yOf: (value: number) => number,
): void {
  if (end <= start) return
  if (dense) {
    const columns = Math.max(1, Math.ceil(plot.width))
    const mins = new Float64Array(columns).fill(Number.POSITIVE_INFINITY)
    const maxs = new Float64Array(columns).fill(Number.NEGATIVE_INFINITY)
    const firsts = new Float64Array(columns)
    const lasts = new Float64Array(columns)
    const filled = new Uint8Array(columns)
    for (let index = start; index < end; index += 1) {
      const sample = samples[index]
      if (!sample.valid) continue
      const column = Math.min(columns - 1, Math.max(0, Math.floor(xOf(sample.time) - plot.x)))
      if (sample.value < mins[column]) mins[column] = sample.value
      if (sample.value > maxs[column]) maxs[column] = sample.value
      if (filled[column] === 0) firsts[column] = sample.value
      lasts[column] = sample.value
      filled[column] = 1
    }
    let started = false
    ctx.beginPath()
    for (let column = 0; column < columns; column += 1) {
      if (filled[column] === 0) continue
      const x = plot.x + column + 0.5
      const yFirst = yOf(firsts[column])
      const yLast = yOf(lasts[column])
      const yMin = yOf(mins[column])
      const yMax = yOf(maxs[column])
      if (!started) {
        ctx.moveTo(x, yFirst)
        started = true
      } else {
        ctx.lineTo(x, yFirst)
      }
      ctx.lineTo(x, yMax)
      ctx.lineTo(x, yMin)
      ctx.lineTo(x, yLast)
    }
    if (started) ctx.stroke()
    return
  }

  ctx.beginPath()
  let started = false
  let points = 0
  let firstX = 0
  let firstY = 0
  for (let index = start; index < end; index += 1) {
    const sample = samples[index]
    if (!sample.valid) continue
    const x = xOf(sample.time)
    const y = yOf(sample.value)
    if (!started) {
      ctx.moveTo(x, y)
      firstX = x
      firstY = y
      started = true
    } else {
      ctx.lineTo(x, y)
    }
    points += 1
  }
  if (started) ctx.stroke()
  if (points === 1) {
    const color = ctx.fillStyle
    ctx.beginPath()
    ctx.arc(firstX, firstY, 2.6, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
  } else if (points > 1 && points <= 24) {
    const color = ctx.fillStyle
    ctx.save()
    for (let index = start; index < end; index += 1) {
      const sample = samples[index]
      if (!sample.valid) continue
      ctx.beginPath()
      ctx.arc(xOf(sample.time), yOf(sample.value), 2.4, 0, Math.PI * 2)
      ctx.fillStyle = color
      ctx.fill()
    }
    ctx.restore()
  }
}

export function drawWaveformChart(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: WaveformDrawOptions,
): void {
  fillChartSurface(ctx, width, height, options.palette)
  drawWaveformPlot(ctx, waveformPlotRect(width, height), options)
}

export function drawWaveformPlot(
  ctx: CanvasRenderingContext2D,
  plot: PlotRect,
  options: WaveformDrawOptions,
): void {
  const entries = selectedSeriesList(options.series, options.selected)
  if (!options.unitRanges || !entries.length) {
    drawWaveformBand(ctx, plot, options, entries, true)
    return
  }

  // 同一画布的各个单位分区共享时间坐标、游标和图例颜色。
  const groups = new Map<string, SelectedSeries[]>()
  for (const entry of entries) {
    const unit = entry.series.unit
    const group = groups.get(unit)
    if (group) group.push(entry)
    else groups.set(unit, [entry])
  }
  const gap = 28
  const height = (plot.height - gap * (groups.size - 1)) / groups.size
  let y = plot.y
  let index = 0
  for (const [unit, curves] of groups) {
    const range = options.unitRanges[unit]
    const band = { ...plot, y, height }
    const settings = {
      ...options,
      yMin: range?.min,
      yMax: range?.max,
      yAxisTitle: options.yAxisTitle ? `单位 (${unit})` : undefined,
    }
    drawWaveformBand(ctx, band, settings, curves, index === groups.size - 1)
    y += height + gap
    index += 1
  }
}

function drawWaveformBand(
  ctx: CanvasRenderingContext2D,
  plot: PlotRect,
  options: WaveformDrawOptions,
  entries: readonly SelectedSeries[],
  showTimeAxis: boolean,
): void {
  const { palette, view } = options
  const domain = resolveWaveformDomain(entries, view, plot.height, options)
  const span = view.end - view.start
  const xOf = (time: number): number => plot.x + ((time - view.start) / span) * plot.width
  const yOf = (value: number): number =>
    plot.y + plot.height - ((value - domain.min) / (domain.max - domain.min)) * plot.height
  const { ticks: xTicks, labels, step: xStep } = timeScale(view, plot.width, options.timeDivisions)

  ctx.save()
  ctx.lineWidth = 1
  ctx.strokeStyle = palette.grid
  ctx.beginPath()
  for (const tick of domain.ticks) {
    const y = crisp(yOf(tick))
    if (y < plot.y - 0.5 || y > plot.y + plot.height + 0.5) continue
    ctx.moveTo(plot.x, y)
    ctx.lineTo(plot.x + plot.width, y)
  }
  for (const tick of xTicks) {
    const x = crisp(xOf(tick))
    if (x < plot.x - 0.5 || x > plot.x + plot.width + 0.5) continue
    ctx.moveTo(x, plot.y)
    ctx.lineTo(x, plot.y + plot.height)
  }
  ctx.stroke()
  ctx.restore()

  ctx.save()
  ctx.strokeStyle = palette.axis
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(crisp(plot.x), plot.y)
  ctx.lineTo(crisp(plot.x), plot.y + plot.height)
  ctx.moveTo(plot.x, crisp(plot.y + plot.height))
  ctx.lineTo(plot.x + plot.width, crisp(plot.y + plot.height))
  ctx.stroke()
  ctx.restore()

  if (domain.min <= 0 && domain.max >= 0) {
    const zeroY = crisp(yOf(0))
    ctx.save()
    ctx.strokeStyle = palette.zero
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(plot.x, zeroY)
    ctx.lineTo(plot.x + plot.width, zeroY)
    ctx.stroke()
    ctx.restore()
  }

  ctx.save()
  setFont(ctx, 11, 500)
  ctx.fillStyle = palette.text
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  for (const tick of domain.ticks) {
    const y = yOf(tick)
    if (y < plot.y - 1 || y > plot.y + plot.height + 1) continue
    ctx.fillText(formatTickValue(tick, domain.step), plot.x - 8, y)
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  if (showTimeAxis) {
    for (const tick of labels) {
      const x = xOf(tick)
      ctx.fillText(`${formatTickValue(tick, xStep)}${options.timeUnit}`, x, plot.y + plot.height + 7)
    }
  }
  if (options.yAxisTitle) {
    ctx.save()
    ctx.translate(20, plot.y + plot.height / 2)
    ctx.rotate(-Math.PI / 2)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    setFont(ctx, 11, 600)
    ctx.fillStyle = palette.muted
    ctx.fillText(options.yAxisTitle, 0, 0)
    ctx.restore()
  } else if (domain.units.label) {
    ctx.textAlign = 'left'
    ctx.textBaseline = 'bottom'
    setFont(ctx, 10, 500)
    ctx.fillStyle = palette.muted
    ctx.fillText(domain.units.label, plot.x, plot.y - 8)
  }
  if (showTimeAxis && options.xAxisTitle) {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    setFont(ctx, 11, 600)
    ctx.fillStyle = palette.muted
    ctx.fillText(options.xAxisTitle, plot.x + plot.width / 2, plot.y + plot.height + 34)
  }
  ctx.restore()

  ctx.save()
  ctx.beginPath()
  ctx.rect(plot.x, plot.y, plot.width, plot.height)
  ctx.clip()
  for (const entry of entries) {
    drawAnalogSeries(
      ctx,
      entry.series.samples,
      view,
      plot,
      xOf,
      yOf,
      resolveSeriesColor(entry.series, entry.index, palette),
    )
  }
  if (options.cursorTime != null && options.cursorTime >= view.start && options.cursorTime <= view.end) {
    const x = crisp(xOf(options.cursorTime))
    ctx.save()
    ctx.strokeStyle = palette.accent
    ctx.lineWidth = 1
    ctx.setLineDash([4, 4])
    ctx.beginPath()
    ctx.moveTo(x, plot.y)
    ctx.lineTo(x, plot.y + plot.height)
    ctx.stroke()
    ctx.restore()
  }
  if (options.hoverTime != null && options.hoverTime >= view.start && options.hoverTime <= view.end) {
    const x = xOf(options.hoverTime)
    ctx.save()
    ctx.strokeStyle = palette.crosshair
    ctx.lineWidth = 1
    ctx.setLineDash([3, 3])
    ctx.beginPath()
    ctx.moveTo(crisp(x), plot.y)
    ctx.lineTo(crisp(x), plot.y + plot.height)
    ctx.stroke()
    ctx.restore()
    for (const entry of entries) {
      const value = sampleValueAt(entry.series.samples, options.hoverTime)
      if (value === null) continue
      ctx.beginPath()
      ctx.arc(x, yOf(value), 4, 0, Math.PI * 2)
      ctx.fillStyle = resolveSeriesColor(entry.series, entry.index, palette)
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = palette.pointRing
      ctx.stroke()
    }
  }
  ctx.restore()
}

export interface DigitalDrawOptions {
  series: readonly SignalSeries[]
  selected: readonly string[]
  view: SignalTimeWindow
  palette: ChartPalette
  timeUnit: string
  timeDivisions?: number | undefined
  cursorTime?: number | null | undefined
  hoverTime?: number | null | undefined
  xAxisTitle?: string | undefined
}

function drawDigitalSeries(
  ctx: CanvasRenderingContext2D,
  samples: readonly Sample[],
  view: SignalTimeWindow,
  xOf: (time: number) => number,
  highY: number,
  lowY: number,
  color: string,
): void {
  if (samples.length === 0) return
  const range = sliceSamplesForView(samples, view)
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = 2
  ctx.lineJoin = 'miter'
  ctx.lineCap = 'butt'
  let active = false
  let lastY = 0
  let points = 0
  let runStartX = 0
  let runStartY = 0

  const finishRun = (): void => {
    if (!active) return
    ctx.stroke()
    if (points === 1) {
      ctx.beginPath()
      ctx.arc(runStartX, runStartY, 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
    active = false
    points = 0
  }

  for (let index = range.start; index < range.end; index += 1) {
    const sample = samples[index]
    if (!sample.valid) {
      if (active) {
        ctx.lineTo(xOf(sample.time), lastY)
        finishRun()
      }
      continue
    }
    const x = xOf(sample.time)
    const level = sample.value >= 0.5 ? highY : lowY
    if (!active) {
      ctx.beginPath()
      ctx.moveTo(x, level)
      active = true
      points = 1
      lastY = level
      runStartX = x
      runStartY = level
    } else {
      ctx.lineTo(x, lastY)
      ctx.lineTo(x, level)
      lastY = level
      points += 1
    }
  }
  finishRun()
}

export function drawDigitalChart(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: DigitalDrawOptions,
): void {
  fillChartSurface(ctx, width, height, options.palette)
  drawDigitalPlot(ctx, digitalPlotRect(width, height), options)
}

export function drawDigitalPlot(
  ctx: CanvasRenderingContext2D,
  plot: PlotRect,
  options: DigitalDrawOptions,
): void {
  const { palette } = options
  const view = options.view
  const entries = selectedSeriesList(options.series, options.selected)
  const span = view.end - view.start
  const xOf = (time: number): number => plot.x + ((time - view.start) / span) * plot.width
  const { ticks: xTicks, labels, step: xStep } = timeScale(view, plot.width, options.timeDivisions)
  const laneHeight = entries.length > 0 ? plot.height / entries.length : plot.height

  ctx.save()
  ctx.strokeStyle = palette.grid
  ctx.lineWidth = 1
  ctx.beginPath()
  for (const tick of xTicks) {
    const x = crisp(xOf(tick))
    if (x < plot.x - 0.5 || x > plot.x + plot.width + 0.5) continue
    ctx.moveTo(x, plot.y)
    ctx.lineTo(x, plot.y + plot.height)
  }
  for (let index = 1; index < entries.length; index += 1) {
    const y = crisp(plot.y + index * laneHeight)
    ctx.moveTo(plot.x, y)
    ctx.lineTo(plot.x + plot.width, y)
  }
  ctx.stroke()
  ctx.restore()

  if (entries.length === 0) {
    ctx.save()
    ctx.fillStyle = palette.muted
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    setFont(ctx, 12, 500)
    ctx.fillText('无可见通道', plot.x + plot.width / 2, plot.y + plot.height / 2)
    ctx.restore()
  } else {
    entries.forEach((entry, laneIndex) => {
      const top = plot.y + laneIndex * laneHeight
      const base = top + laneHeight * 0.5
      const high = top + laneHeight * 0.3
      const low = top + laneHeight * 0.7
      const color = resolveSeriesColor(entry.series, entry.index, palette)
      ctx.save()
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(14, base, 3.5, 0, Math.PI * 2)
      ctx.fill()
      drawTruncatedText(
        ctx,
        entry.series.label,
        24,
        base,
        Math.max(24, plot.x - 38),
        palette.heading,
        `500 11px ${FONT_FAMILY}`,
      )
      setFont(ctx, 10, 500)
      ctx.fillStyle = palette.muted
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      ctx.fillText('1', plot.x - 8, high)
      ctx.fillText('0', plot.x - 8, low)
      ctx.restore()

      ctx.save()
      ctx.beginPath()
      ctx.rect(plot.x, top, plot.width, laneHeight)
      ctx.clip()
      drawDigitalSeries(ctx, entry.series.samples, view, xOf, high, low, color)
      if (options.hoverTime != null && options.hoverTime >= view.start && options.hoverTime <= view.end) {
        const value = digitalValueAt(entry.series.samples, options.hoverTime)
        if (value !== null) {
          ctx.beginPath()
          ctx.arc(xOf(options.hoverTime), value === 1 ? high : low, 4, 0, Math.PI * 2)
          ctx.fillStyle = color
          ctx.fill()
          ctx.lineWidth = 2
          ctx.strokeStyle = palette.pointRing
          ctx.stroke()
        }
      }
      ctx.restore()
    })
  }

  ctx.save()
  ctx.strokeStyle = palette.axis
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(crisp(plot.x), plot.y)
  ctx.lineTo(crisp(plot.x), plot.y + plot.height)
  ctx.moveTo(plot.x, crisp(plot.y + plot.height))
  ctx.lineTo(plot.x + plot.width, crisp(plot.y + plot.height))
  ctx.stroke()
  ctx.restore()

  ctx.save()
  setFont(ctx, 11, 500)
  ctx.fillStyle = palette.text
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  for (const tick of labels) {
    const x = xOf(tick)
    if (x < plot.x - 0.5 || x > plot.x + plot.width + 0.5) continue
    ctx.fillText(`${formatTickValue(tick, xStep)}${options.timeUnit}`, x, plot.y + plot.height + 7)
  }
  if (options.xAxisTitle) {
    ctx.textBaseline = 'middle'
    setFont(ctx, 11, 600)
    ctx.fillStyle = palette.muted
    ctx.fillText(options.xAxisTitle, plot.x + plot.width / 2, plot.y + plot.height + 34)
  }
  ctx.restore()

  const markerTime = options.hoverTime ?? options.cursorTime
  if (markerTime != null && markerTime >= view.start && markerTime <= view.end) {
    const x = crisp(xOf(markerTime))
    ctx.save()
    ctx.beginPath()
    ctx.rect(plot.x, plot.y, plot.width, plot.height)
    ctx.clip()
    ctx.strokeStyle = options.hoverTime != null ? palette.crosshair : palette.accent
    ctx.lineWidth = 1
    ctx.setLineDash(options.hoverTime != null ? [3, 3] : [4, 4])
    ctx.beginPath()
    ctx.moveTo(x, plot.y)
    ctx.lineTo(x, plot.y + plot.height)
    ctx.stroke()
    ctx.restore()
  }
}

function drawPngLegend(
  ctx: CanvasRenderingContext2D,
  entries: readonly SelectedSeries[],
  startX: number,
  startY: number,
  maxWidth: number,
  palette: ChartPalette,
): number {
  const lineHeight = 20
  let x = startX
  let y = startY
  setFont(ctx, 11, 500)
  for (const entry of entries) {
    const label = entry.series.unit ? `${entry.series.label} (${entry.series.unit})` : entry.series.label
    const textWidth = ctx.measureText(label).width
    const itemWidth = 22 + textWidth + 14
    if (x > startX && x + itemWidth > startX + maxWidth) {
      x = startX
      y += lineHeight
    }
    const color = resolveSeriesColor(entry.series, entry.index, palette)
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = 3
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + 14, y)
    ctx.stroke()
    ctx.restore()
    setFont(ctx, 11, 500)
    ctx.fillStyle = palette.heading
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, x + 20, y)
    x += itemWidth
  }
  return y + 9
}

export async function renderPng(options: SignalPngOptions): Promise<Blob> {
  const width = Math.max(360, Math.round(options.width ?? 960))
  const height = Math.max(220, Math.round(options.height ?? 420))
  const ratio = Math.min(3, Math.max(1, options.pixelRatio ?? 2))
  const theme = options.theme ?? readTheme()
  const palette = CHART_THEMES[theme]
  const mode = options.mode ?? 'waveform'
  const series = options.series
  const selected = options.selected ? [...options.selected] : series.map((item) => item.id)
  const view = options.view ? normalizeView(options.view) : defaultView(series)
  const timeUnit = options.timeUnit ?? 's'

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建用于导出 PNG 的画布上下文')
  if (document.fonts?.ready) await document.fonts.ready
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  fillChartSurface(ctx, width, height, palette)

  const outer = 24
  let yCursor = 20
  if (options.title) {
    setFont(ctx, 16, 600)
    ctx.fillStyle = palette.heading
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillText(options.title, outer, yCursor)
    yCursor += 26
  }
  const entries = selectedSeriesList(series, selected)
  if (entries.length > 0) {
    yCursor = drawPngLegend(ctx, entries, outer, yCursor + 9, width - outer * 2, palette)
  }
  const plotTop = Math.max(yCursor + 10, 34)
  const plotBottom = height - 46
  const left = mode === 'digital' ? 124 : 88
  const plot: PlotRect = {
    x: left,
    y: plotTop,
    width: Math.max(60, width - left - outer - 2),
    height: Math.max(60, plotBottom - plotTop),
  }

  if (mode === 'digital') {
    drawDigitalPlot(ctx, plot, {
      series,
      selected,
      view,
      palette,
      timeUnit,
      timeDivisions: options.timeDivisions,
      cursorTime: options.cursorTime ?? null,
      hoverTime: null,
      xAxisTitle: `时间 (${timeUnit})`,
    })
  } else {
    const units = summarizeUnits(entries)
    const label = units.label ? `单位 (${units.label})` : '数值'
    const yAxisTitle = units.mixed ? '多单位' : label
    drawWaveformPlot(ctx, plot, {
      series,
      selected,
      view,
      palette,
      timeUnit,
      timeDivisions: options.timeDivisions,
      unitRanges: options.unitRanges,
      yMin: options.yMin,
      yMax: options.yMax,
      includeZero: options.includeZero ?? true,
      cursorTime: options.cursorTime ?? null,
      hoverTime: null,
      yAxisTitle,
      xAxisTitle: `时间 (${timeUnit})`,
    })
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob)
        return
      }
      reject(new Error('无法生成 PNG 图像'))
    }, 'image/png')
  })
}
