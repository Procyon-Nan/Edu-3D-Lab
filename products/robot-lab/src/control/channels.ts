import type { Id, Target } from '@edu/contracts'

export type KnownQuantity =
  | 'voltage'
  | 'current'
  | 'resistance'
  | 'shaftSpeed'
  | 'torque'
  | 'angle'
  | 'displacement'
  | 'reflectance'
  | 'brightness'
  | 'digital'

export const QUANTITY_UNITS: Record<KnownQuantity, string> = {
  voltage: 'V',
  current: 'A',
  resistance: 'Ω',
  shaftSpeed: 'rad/s',
  torque: 'N·m',
  angle: 'rad',
  displacement: 'm',
  reflectance: '1',
  brightness: '1',
  digital: '1',
}

const QUANTITY_LABELS: Record<KnownQuantity, string> = {
  voltage: '电压',
  current: '电流',
  resistance: '电阻',
  shaftSpeed: '转速',
  torque: '转矩',
  angle: '角度',
  displacement: '位移',
  reflectance: '反射率',
  brightness: '亮度',
  digital: '数字量',
}

export function isKnownQuantity(value: string): value is KnownQuantity {
  return Object.prototype.hasOwnProperty.call(QUANTITY_UNITS, value)
}

export interface ParsedSignalChannel {
  channelId: Id
  recognized: boolean
  target: Target | null
  quantity: KnownQuantity | null
  unit: string
  label: string
}

export function parseSignalChannel(channelId: Id): ParsedSignalChannel {
  if (channelId.startsWith('signal:')) {
    try {
      const data: unknown = JSON.parse(channelId.slice('signal:'.length))
      if (
        Array.isArray(data) &&
        data.length === 4 &&
        typeof data[0] === 'string' &&
        Array.isArray(data[1]) &&
        data[1].every((segment: unknown) => typeof segment === 'string') &&
        (data[2] === null || typeof data[2] === 'string') &&
        typeof data[3] === 'string'
      ) {
        const deviceId = data[0]
        const partPath = [...(data[1] as string[])]
        const portId = data[2] as string | null
        const quantityRaw = data[3]
        const target: Target =
          portId === null
            ? { deviceId, partPath }
            : { deviceId, partPath, portId }
        const quantity = isKnownQuantity(quantityRaw) ? quantityRaw : null
        const unit = quantity === null ? '' : QUANTITY_UNITS[quantity]
        const label =
          quantity === null
            ? `${deviceId} · ${partPath.join('/') || '根'} · ${quantityRaw}`
            : `${deviceId} · ${partPath.join('/') || '根'} · ${QUANTITY_LABELS[quantity]}`
        return {
          channelId,
          recognized: true,
          target,
          quantity,
          unit,
          label,
        }
      }
    } catch {
      // 非 signal: 约定格式时按原始通道标识展示
    }
  }
  return {
    channelId,
    recognized: false,
    target: null,
    quantity: null,
    unit: '',
    label: channelId,
  }
}

export function quantityLabel(quantity: KnownQuantity | null): string {
  return quantity === null ? '其他' : QUANTITY_LABELS[quantity]
}

export function channelMatchesPart(
  channel: ParsedSignalChannel,
  deviceId: Id,
  partPath: readonly string[],
): boolean {
  if (channel.target === null) return false
  if (channel.target.deviceId !== deviceId) return false
  if (channel.target.partPath.length < partPath.length) return false
  for (let index = 0; index < partPath.length; index += 1) {
    if (channel.target.partPath[index] !== partPath[index]) return false
  }
  return true
}

export function channelMatchesDevice(
  channel: ParsedSignalChannel,
  deviceId: Id,
): boolean {
  return channel.target?.deviceId === deviceId
}

export function channelPortId(channel: ParsedSignalChannel): string | null {
  return channel.target?.portId ?? null
}
