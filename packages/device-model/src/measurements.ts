import type { Id, MeasurementWindow, RunFrame, Sample, Target } from '@edu/contracts'
import { parseChannelId, unitForQuantity } from './signals'

export const MEASUREMENT_BUFFER_CAPACITY = 4096

/** 节点指向网络中排序最前的端点，支路指向对应器件，物料与测色通道指向设备。 */
export function targetForChannel(channelId: Id): Target {
  if (channelId.startsWith('signal:')) return parseChannelId(channelId).target
  if (channelId.startsWith('industrial-sorting:held:')) {
    return { deviceId: channelId.slice('industrial-sorting:held:'.length), partPath: [] }
  }
  if (channelId.startsWith('industrial-sorting:sensor:')) {
    const deviceId = channelId.slice('industrial-sorting:sensor:'.length, channelId.lastIndexOf(':'))
    return { deviceId, partPath: [] }
  }

  const match = /^(voltage:node|current:branch|digital|adc|adc-ratio|adc-code|pwm|brightness|kinematic|motor-current):([^:]+)(?::([^:]+))?$/.exec(channelId)
  if (!match) throw new Error(`未知测量通道 "${channelId}"`)
  const [, kind, path, port] = match
  const [deviceId, ...partPath] = path!.split('/').map(decodeURIComponent)
  const target: Target = { deviceId: deviceId!, partPath }
  if (port !== undefined && kind !== 'kinematic') target.portId = decodeURIComponent(port)
  return target
}

/** 根据通道标识推导物理单位。 */
export function unitForChannel(channelId: Id): string {
  if (channelId.startsWith('signal:')) {
    return unitForQuantity(parseChannelId(channelId).quantity)
  }
  if (channelId.startsWith('voltage:') || channelId.startsWith('node:')) return 'V'
  if (
    channelId.startsWith('current:') ||
    channelId.startsWith('motor-current:') ||
    channelId.startsWith('winding-current:') ||
    channelId.startsWith('windingCurrentA:')
  ) {
    return 'A'
  }
  if (channelId.startsWith('brightness:')) return '1'
  if (channelId.startsWith('adc-ratio:') || channelId.startsWith('adc-code:')) return '1'
  if (channelId.startsWith('adc:')) return 'V'
  if (channelId.startsWith('pwm:') || channelId.startsWith('digital:')) return '1'
  if (channelId.startsWith('kinematic:')) {
    if (channelId.endsWith('SpeedMps')) return 'm/s'
    if (channelId.endsWith('PositionM')) return 'm'
    return '1'
  }
  return '1'
}

interface ChannelBuffer {
  unit: string
  samples: Sample[]
  head: number
  overwritten: number
}

/** 调度 Worker 与工作台按相同顺序记录每个通道的有效和缺测样本。 */
export class MeasurementRingBuffer {
  private readonly channels = new Map<Id, ChannelBuffer>()
  private activeRunId: Id | null = null

  private readonly capacity: number

  constructor(capacity = MEASUREMENT_BUFFER_CAPACITY) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError('测量缓冲区容量必须是正整数')
    }
    this.capacity = capacity
  }

  get runId(): Id | null {
    return this.activeRunId
  }

  startRun(runId: Id): void {
    this.activeRunId = runId
    this.channels.clear()
  }

  clear(): void {
    this.activeRunId = null
    this.channels.clear()
  }

  recordFrame(frame: RunFrame): boolean {
    let changed = false
    if (frame.capture) {
      for (const { channelId, sample } of frame.capture) {
        if (this.record(channelId, sample)) changed = true
      }
    }
    for (const { channelId, sample } of frame.signals) {
      if (this.record(channelId, sample)) changed = true
    }
    return changed
  }

  /** 首次写入通道时返回 true，供界面更新可选通道与单位。 */
  record(channelId: Id, sample: Sample, unit?: string): boolean {
    const buffer = this.channels.get(channelId)
    if (!buffer) {
      this.channels.set(channelId, {
        unit: unit ?? unitForChannel(channelId),
        samples: [sample],
        head: 0,
        overwritten: 0,
      })
      return true
    }
    if (unit !== undefined) buffer.unit = unit
    if (buffer.samples.length < this.capacity) {
      buffer.samples.push(sample)
    } else {
      buffer.samples[buffer.head] = sample
      buffer.head = (buffer.head + 1) % this.capacity
      buffer.overwritten++
    }
    return false
  }

  channelsRecorded(): Id[] {
    return [...this.channels.keys()]
  }

  units(): Record<Id, string> {
    return Object.fromEntries([...this.channels].map(([id, buffer]) => [id, buffer.unit]))
  }

  coverage(): { start: number; end: number } | null {
    if (!this.channels.size) return null
    let start = Infinity
    let end = -Infinity
    for (const { samples, head } of this.channels.values()) {
      start = Math.min(start, samples[head].time)
      end = Math.max(end, samples[head === 0 ? samples.length - 1 : head - 1].time)
    }
    return { start, end }
  }

  window(channelId: Id): MeasurementWindow {
    const runId = this.activeRunId ?? ''
    const buffer = this.channels.get(channelId)
    if (!buffer) return { runId, channelId, unit: unitForChannel(channelId), samples: [], overwritten: 0 }
    const { unit, samples, head, overwritten } = buffer
    const ordered = head === 0 ? samples.slice() : samples.slice(head).concat(samples.slice(0, head))
    return { runId, channelId, unit, samples: ordered, overwritten }
  }

  windows(channelIds: readonly Id[]): MeasurementWindow[] {
    const ids = channelIds.length ? channelIds : this.channelsRecorded()
    return ids.map(id => this.window(id))
  }
}
