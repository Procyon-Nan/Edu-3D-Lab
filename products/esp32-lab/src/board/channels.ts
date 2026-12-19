import type { Id, Sample, Target } from '@edu/contracts'
import { samePartPath, type BoardInfo } from './discover'
import type { BoardPin } from './pins'

export type ChannelCategory = 'analog' | 'digital' | 'pwm' | 'other'

export interface ParsedSignalChannel {
  target: Target
  quantity: string
}

export interface BoardChannel {
  channelId: Id
  sample: Sample
  unit: string
  parsed: ParsedSignalChannel | null
  pin: BoardPin | null
  category: ChannelCategory
  categoryLabel: string
  quantityLabel: string | null
  label: string
  dutyPercent: number | null
  boardLevel: boolean
}

const QUANTITY_LABELS: Readonly<Record<string, string>> = {
  voltage: '电压',
  current: '电流',
  resistance: '电阻',
  shaftSpeed: '转速',
  torque: '转矩',
  angle: '角度',
  displacement: '位移',
  reflectance: '反射率',
  brightness: '亮度',
  digital: '数字电平',
}

export function parseSignalChannel(channelId: Id): ParsedSignalChannel | null {
  if (!channelId.startsWith('signal:')) return null
  let data: unknown
  try {
    data = JSON.parse(channelId.slice('signal:'.length))
  } catch {
    return null
  }
  if (!Array.isArray(data) || data.length !== 4) return null
  const [deviceId, rawPath, portId, quantity] = data as [unknown, unknown, unknown, unknown]
  if (typeof deviceId !== 'string') return null
  if (!Array.isArray(rawPath) || !rawPath.every((segment): segment is string => typeof segment === 'string')) {
    return null
  }
  if (portId !== null && typeof portId !== 'string') return null
  if (typeof quantity !== 'string') return null
  const partPath = [...rawPath]
  const target: Target = portId === null
    ? { deviceId, partPath }
    : { deviceId, partPath, portId }
  return { target, quantity }
}

function boardIoVoltage(board: BoardInfo): number | null {
  for (const key of ['ioVoltageV', 'supplyVoltage', 'vccVoltage']) {
    const value = board.parameters[key]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  }
  return null
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value))
}

function classifyParsed(
  parsed: ParsedSignalChannel,
  pin: BoardPin | null,
): { category: ChannelCategory; label: string; quantityLabel: string } {
  const quantity = parsed.quantity
  if (quantity === 'digital') {
    return { category: 'digital', label: '数字电平', quantityLabel: '数字电平' }
  }
  if (quantity === 'voltage') {
    if (pin) {
      const meta = pin.meta
      if (meta.kind === 'gpio' && meta.capabilities.inputOnly) {
        return { category: 'analog', label: '模拟输入', quantityLabel: '电压' }
      }
      if (meta.kind === 'gpio' && meta.capabilities.pwm) {
        return { category: 'pwm', label: 'PWM / 输出', quantityLabel: '电压' }
      }
    }
    return { category: 'analog', label: '电压', quantityLabel: '电压' }
  }
  const label = QUANTITY_LABELS[quantity] ?? quantity
  return { category: 'other', label, quantityLabel: label }
}

function classifyGeneric(
  channelId: string,
  unit: string,
  sample: Sample,
): { category: ChannelCategory; label: string } {
  const lower = channelId.toLowerCase()
  if (lower.includes('pwm') || lower.includes('duty') || unit === '%' || unit === 'Hz') {
    return { category: 'pwm', label: 'PWM' }
  }
  if (lower.includes('adc') || lower.includes('analog') || (unit === 'V' && lower.includes('voltage'))) {
    return { category: 'analog', label: '模拟量' }
  }
  if (
    lower.includes('digital') ||
    lower.includes('gpio') ||
    lower.includes('level') ||
    (unit === '1' && sample.valid && (sample.value === 0 || sample.value === 1))
  ) {
    return { category: 'digital', label: '数字电平' }
  }
  if (unit === 'V') return { category: 'analog', label: '电压' }
  return { category: 'other', label: unit.length > 0 ? `通道 (${unit})` : '通道' }
}

function parsedDuty(
  category: ChannelCategory,
  sample: Sample,
  unit: string,
  quantity: string,
  ioVoltage: number | null,
): number | null {
  if (category !== 'pwm' || !sample.valid) return null
  if ((quantity === 'voltage' || unit === 'V') && ioVoltage !== null) {
    return clampPercent((sample.value / ioVoltage) * 100)
  }
  return null
}

function genericDuty(category: ChannelCategory, sample: Sample, unit: string): number | null {
  if (category !== 'pwm' || !sample.valid) return null
  if (unit === '%') return clampPercent(sample.value)
  return null
}

function targetLabel(target: Target): string {
  const path = target.partPath.length > 0 ? target.partPath.join('.') : target.deviceId
  return target.portId ? `${path} · ${target.portId}` : path
}

export function collectBoardChannels(
  board: BoardInfo,
  channelOrder: readonly Id[],
  channelSamples: Readonly<Record<Id, Sample>>,
  channelUnits: Readonly<Record<Id, string>>,
): BoardChannel[] {
  const result: BoardChannel[] = []
  const ioVoltage = boardIoVoltage(board)
  for (const channelId of channelOrder) {
    const sample = channelSamples[channelId]
    if (!sample) continue
    const unit = channelUnits[channelId] ?? ''
    const parsed = parseSignalChannel(channelId)
    if (parsed) {
      if (parsed.target.deviceId !== board.deviceId) continue
      const portId = parsed.target.portId
      const onBoardPath = samePartPath(parsed.target.partPath, board.partPath)
      const pin = portId !== undefined && onBoardPath
        ? board.pins.find((candidate) => candidate.id === portId) ?? null
        : null
      const classification = classifyParsed(parsed, pin)
      result.push({
        channelId,
        sample,
        unit,
        parsed,
        pin,
        category: classification.category,
        categoryLabel: classification.label,
        quantityLabel: classification.quantityLabel,
        label: pin ? pin.meta.displayName : targetLabel(parsed.target),
        dutyPercent: parsedDuty(
          classification.category,
          sample,
          unit,
          parsed.quantity,
          ioVoltage,
        ),
        boardLevel: pin === null,
      })
      continue
    }
    const classification = classifyGeneric(channelId, unit, sample)
    result.push({
      channelId,
      sample,
      unit,
      parsed: null,
      pin: null,
      category: classification.category,
      categoryLabel: classification.label,
      quantityLabel: null,
      label: channelId,
      dutyPercent: genericDuty(classification.category, sample, unit),
      boardLevel: true,
    })
  }
  return result
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value)
  if (Number.isInteger(value)) return String(value)
  const abs = Math.abs(value)
  if (abs >= 100) return value.toFixed(1).replace(/\.0$/, '')
  if (abs >= 1) return value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
  return value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
}

export function formatChannelValue(channel: BoardChannel): string {
  const sample = channel.sample
  if (!sample.valid) return '无效'
  if (channel.category === 'digital') {
    const high = sample.value !== 0
    return `${high ? '高' : '低'} (${formatNumber(sample.value)})`
  }
  const quantity = sample.value
  const withUnit = (): string => `${formatNumber(quantity)}${channel.unit.length > 0 ? ` ${channel.unit}` : ''}`
  if (channel.category === 'pwm' && channel.dutyPercent !== null) {
    const percent = `${formatNumber(channel.dutyPercent)}%`
    if (channel.unit === 'V' || channel.quantityLabel === '电压') {
      return `${percent} · ${withUnit()}`
    }
    return percent
  }
  return withUnit()
}

export function formatPinPrimaryValue(channels: readonly BoardChannel[]): string {
  const first = channels[0]
  if (!first) return '—'
  return formatChannelValue(first)
}
