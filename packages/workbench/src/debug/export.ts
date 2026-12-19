import type { Diagnostic, Id, MeasurementWindow, Sample } from '@edu/contracts'
import { buildChannelCatalog } from './signal-labels'
import type { ChannelLabelContext } from './signal-labels'

export type { DiagnosticOpenEvent } from '../host'

export interface MeasurementCsvOptions {
  labelFor?: (channelId: Id, unit: string) => string
  labelContext?: ChannelLabelContext
}

function csvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

export function buildMeasurementCsv(
  windows: readonly MeasurementWindow[],
  channelIds: readonly Id[],
  options?: MeasurementCsvOptions,
): string {
  const byChannel = new Map<Id, MeasurementWindow>()
  const unitsByChannel: Record<Id, string> = {}
  for (const window of windows) {
    byChannel.set(window.channelId, window)
    unitsByChannel[window.channelId] = window.unit
  }
  const columns = [...channelIds]
  for (const window of windows) {
    if (!columns.includes(window.channelId)) columns.push(window.channelId)
  }
  const catalogById = new Map(
    buildChannelCatalog(columns, unitsByChannel, options?.labelContext).map((info) => [
      info.id,
      info,
    ]),
  )

  const headers = ['仿真时间 (s)']
  const usedHeaders = new Set(headers)
  const sampleMaps: Map<number, Sample>[] = []
  const times = new Set<number>()
  for (const channelId of columns) {
    const window = byChannel.get(channelId)
    const info = catalogById.get(channelId)
    const unit = window?.unit ?? info?.unit ?? ''
    const label =
      options?.labelFor?.(channelId, unit) ?? info?.label ?? channelId
    const baseHeader = unit.length > 0 ? `${label} (${unit})` : label
    let header = baseHeader
    let occurrence = 2
    while (usedHeaders.has(header)) {
      header = `${baseHeader}（${occurrence}）`
      occurrence += 1
    }
    usedHeaders.add(header)
    headers.push(csvField(header))
    const samplesByTime = new Map<number, Sample>()
    if (window) {
      for (const sample of window.samples) {
        samplesByTime.set(sample.time, sample)
        times.add(sample.time)
      }
    }
    sampleMaps.push(samplesByTime)
  }

  const sortedTimes = [...times].sort((a, b) => a - b)
  const lines: string[] = [headers.join(',')]
  for (const time of sortedTimes) {
    const cells: string[] = [String(time)]
    for (const samplesByTime of sampleMaps) {
      const sample = samplesByTime.get(time)
      if (!sample || !sample.valid) {
        cells.push('')
      } else {
        cells.push(String(sample.value))
      }
    }
    lines.push(cells.join(','))
  }
  return `\uFEFF${lines.join('\n')}\n`
}

export interface ExportManager {
  download(filename: string, blob: Blob): void
  dispose(): void
}

export function createExportManager(): ExportManager {
  const urls = new Set<string>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const links = new Set<HTMLAnchorElement>()

  return {
    download(filename: string, blob: Blob): void {
      const url = URL.createObjectURL(blob)
      urls.add(url)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.rel = 'noopener'
      link.style.display = 'none'
      document.body.appendChild(link)
      links.add(link)
      link.click()
      link.remove()
      links.delete(link)
      let timer: ReturnType<typeof setTimeout>
      timer = setTimeout(() => {
        timers.delete(timer)
        if (urls.delete(url)) URL.revokeObjectURL(url)
      }, 5000)
      timers.add(timer)
    },
    dispose(): void {
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      for (const link of links) link.remove()
      links.clear()
      for (const url of urls) URL.revokeObjectURL(url)
      urls.clear()
    },
  }
}

export function isDiagnosticStale(diagnostic: Diagnostic, currentEditSeq: number): boolean {
  return diagnostic.source !== undefined && diagnostic.source.editSeq !== currentEditSeq
}

export function diagnosticLocation(diagnostic: Diagnostic): string | null {
  const source = diagnostic.source
  if (!source) return null
  if (source.file !== undefined) {
    return source.line !== undefined ? `${source.file}:${source.line}` : source.file
  }
  if (source.blockId !== undefined) return `积木块 ${source.blockId}`
  return null
}
