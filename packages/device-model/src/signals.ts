import type { Id, PortSpec, Reading, Sample, Target } from '@edu/contracts'
import { DeviceModelError } from './errors'

export type SignalQuantity =
  | 'voltage'
  | 'current'
  | 'resistance'
  | 'shaftSpeed'
  | 'torque'
  | 'angle'
  | 'displacement'
  | 'reflectance'
  | 'knobPosition'
  | 'brightness'
  | 'digital'

export const SIGNAL_UNITS: Readonly<Record<SignalQuantity, string>> = {
  voltage: 'V',
  current: 'A',
  resistance: 'Ω',
  shaftSpeed: 'rad/s',
  torque: 'N·m',
  angle: 'rad',
  displacement: 'm',
  reflectance: '1',
  knobPosition: '1',
  brightness: '1',
  digital: '1',
}

const SIGNAL_QUANTITY_VALUES: ReadonlySet<string> = new Set(Object.keys(SIGNAL_UNITS))

const UNIT_TO_QUANTITY: Readonly<Record<string, SignalQuantity>> = {
  V: 'voltage',
  A: 'current',
  Ω: 'resistance',
  'rad/s': 'shaftSpeed',
  'N·m': 'torque',
  rad: 'angle',
  m: 'displacement',
}

export function unitForQuantity(quantity: SignalQuantity): string {
  return SIGNAL_UNITS[quantity]
}

export function quantityForUnit(unit: string | undefined): SignalQuantity | null {
  if (unit === undefined) return null
  return UNIT_TO_QUANTITY[unit] ?? null
}

export interface ParsedChannelId {
  target: Target
  quantity: SignalQuantity
}

export function makeChannelId(target: Target, quantity: SignalQuantity): Id {
  return `signal:${JSON.stringify([target.deviceId, target.partPath, target.portId ?? null, quantity])}`
}

export function parseChannelId(channelId: Id): ParsedChannelId {
  const invalid = (): DeviceModelError =>
    new DeviceModelError({
      code: 'INVALID_CHANNEL_ID',
      message: `无效的信号通道标识 "${channelId}"`,
    })

  if (!channelId.startsWith('signal:')) throw invalid()
  let data: unknown
  try {
    data = JSON.parse(channelId.slice('signal:'.length))
  } catch {
    throw invalid()
  }
  if (!Array.isArray(data) || data.length !== 4) throw invalid()

  const deviceId: unknown = data[0]
  const rawPath: unknown = data[1]
  const portId: unknown = data[2]
  const quantity: unknown = data[3]

  if (typeof deviceId !== 'string') throw invalid()
  if (!Array.isArray(rawPath) || !rawPath.every((segment: unknown) => typeof segment === 'string')) {
    throw invalid()
  }
  if (portId !== null && typeof portId !== 'string') throw invalid()
  if (typeof quantity !== 'string' || !SIGNAL_QUANTITY_VALUES.has(quantity)) throw invalid()

  const partPath = [...(rawPath as string[])]
  const target: Target =
    portId === null
      ? { deviceId, partPath }
      : { deviceId, partPath, portId }
  return { target, quantity: quantity as SignalQuantity }
}

export function createReading(channelId: Id, sample: Sample): Reading {
  return { channelId, sample }
}

export type PortFlow = 'source' | 'sink' | 'bidirectional' | 'passive'

export interface PortSignal {
  portId: string
  domain: PortSpec['kind']
  direction: PortSpec['direction']
  flow: PortFlow
  quantity: SignalQuantity | null
  unit: string | null
}

export function portFlow(direction: PortSpec['direction']): PortFlow {
  switch (direction) {
    case 'in':
      return 'sink'
    case 'out':
      return 'source'
    case 'both':
      return 'bidirectional'
    case 'passive':
      return 'passive'
  }
}

export function describePortSignal(port: PortSpec): PortSignal {
  return {
    portId: port.id,
    domain: port.kind,
    direction: port.direction,
    flow: portFlow(port.direction),
    quantity: quantityForUnit(port.unit),
    unit: port.unit ?? null,
  }
}
