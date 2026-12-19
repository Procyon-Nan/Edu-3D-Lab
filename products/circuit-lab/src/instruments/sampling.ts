import type { Id, MeasurementWindow, Sample } from '@edu/contracts'

export type ChannelBufferData = MeasurementWindow

export interface CsvColumn {
  channelId: Id
  label: string
  unit: string
}

function csvField(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

export function buildMeasurementCsv(
  columns: readonly CsvColumn[],
  buffers: ReadonlyMap<Id, ChannelBufferData>,
): string {
  const headers = ['仿真时间 (s)']
  const sampleMaps: Array<Map<number, Sample>> = []
  const times = new Set<number>()
  for (const column of columns) {
    const buffer = buffers.get(column.channelId)
    const unit = buffer?.unit || column.unit
    headers.push(csvField(unit.length > 0 ? `${column.label} (${unit})` : column.label))
    const samplesByTime = new Map<number, Sample>()
    if (buffer !== undefined) {
      for (const sample of buffer.samples) {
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
      cells.push(sample !== undefined && sample.valid ? String(sample.value) : '')
    }
    lines.push(cells.join(','))
  }
  return `\uFEFF${lines.join('\n')}\n`
}

export function lastSample(samples: readonly Sample[]): Sample | null {
  return samples.length === 0 ? null : samples[samples.length - 1] ?? null
}

export function latestValidValue(samples: readonly Sample[]): number | null {
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const sample = samples[index]
    if (sample !== undefined && sample.valid) return sample.value
  }
  return null
}

export function invalidSampleCount(samples: readonly Sample[]): number {
  let count = 0
  for (const sample of samples) {
    if (!sample.valid) count += 1
  }
  return count
}

export function retainedRange(
  buffers: Iterable<ChannelBufferData>,
): { start: number; end: number } | null {
  let start = Number.POSITIVE_INFINITY
  let end = Number.NEGATIVE_INFINITY
  for (const buffer of buffers) {
    const first = buffer.samples[0]
    const last = buffer.samples[buffer.samples.length - 1]
    if (first !== undefined && first.time < start) start = first.time
    if (last !== undefined && last.time > end) end = last.time
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  return { start, end }
}

export type EdgeDirection = 'rising' | 'falling'

export interface EdgeEvent {
  time: number
  direction: EdgeDirection
}

export function analogEdges(
  samples: readonly Sample[],
  level: number,
  direction: EdgeDirection,
): EdgeEvent[] {
  const edges: EdgeEvent[] = []
  let previous: { time: number; value: number } | null = null
  for (const sample of samples) {
    if (!sample.valid) {
      previous = null
      continue
    }
    if (previous !== null) {
      const rising = previous.value < level && sample.value >= level
      const falling = previous.value > level && sample.value <= level
      if ((direction === 'rising' && rising) || (direction === 'falling' && falling)) {
        const delta = sample.value - previous.value
        const ratio = delta === 0 ? 0 : Math.min(1, Math.max(0, (level - previous.value) / delta))
        edges.push({
          time: previous.time + ratio * (sample.time - previous.time),
          direction,
        })
      }
    }
    previous = { time: sample.time, value: sample.value }
  }
  return edges
}

export function digitalEdges(samples: readonly Sample[]): EdgeEvent[] {
  const edges: EdgeEvent[] = []
  let previousHigh: boolean | null = null
  for (const sample of samples) {
    if (!sample.valid) {
      previousHigh = null
      continue
    }
    const high = sample.value >= 0.5
    if (previousHigh !== null && high !== previousHigh) {
      edges.push({ time: sample.time, direction: high ? 'rising' : 'falling' })
    }
    previousHigh = high
  }
  return edges
}

export function lastMatchingEdge(
  edges: readonly EdgeEvent[],
  direction: EdgeDirection,
): EdgeEvent | null {
  for (let index = edges.length - 1; index >= 0; index -= 1) {
    const edge = edges[index]
    if (edge !== undefined && edge.direction === direction) return edge
  }
  return null
}

export function edgePeriod(edges: readonly EdgeEvent[]): number | null {
  if (edges.length < 2) return null
  const last = edges[edges.length - 1]!
  const previous = edges[edges.length - 2]!
  if (last.direction !== previous.direction) return null
  return last.time - previous.time
}

export function formatValue(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  const abs = Math.abs(value)
  if (abs >= 1000) return String(Number(value.toFixed(1)))
  if (abs >= 1) return String(Number(value.toFixed(3)))
  if (abs >= 0.001) return String(Number(value.toFixed(4)))
  return value.toExponential(2)
}
