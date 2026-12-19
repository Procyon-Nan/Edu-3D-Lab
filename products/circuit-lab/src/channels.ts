import type { Endpoint, Id, Target } from '@edu/contracts'

const encode = encodeURIComponent

/**
 * 与 packages/circuit-solver/src/channels.ts 保持一致的稳定通道标识。
 * 本产品只消费测量通道，不导入求解器内核。
 */
export function targetKey(target: Pick<Target, 'deviceId' | 'partPath' | 'portId'>): string {
  const path = target.partPath.map((part) => `/${encode(part)}`).join('')
  const port = target.portId === undefined ? '' : `:${encode(target.portId)}`
  return `${encode(target.deviceId)}${path}${port}`
}

export function partTargetKey(target: Pick<Target, 'deviceId' | 'partPath'>): string {
  return targetKey(target)
}

export function endpointKey(endpoint: Endpoint): string {
  return targetKey(endpoint)
}

export function branchIdForTarget(target: Pick<Target, 'deviceId' | 'partPath'>): Id {
  return `branch:${partTargetKey(target)}`
}

export function nodeVoltageChannel(nodeId: Id): Id {
  return `voltage:${nodeId}`
}

export function branchCurrentChannel(branchId: Id): Id {
  return `current:${branchId}`
}

export function digitalChannel(target: Target): Id {
  return `digital:${targetKey(target)}`
}

export function pwmChannel(target: Target): Id {
  return `pwm:${targetKey(target)}`
}

/** 量化后的 ADC 输入电压（V）。 */
export function adcChannel(target: Target): Id {
  return `adc:${targetKey(target)}`
}

/** 量化后的 ADC 输入比例（0..1）。 */
export function adcRatioChannel(target: Target): Id {
  return `adc-ratio:${targetKey(target)}`
}

/** ADC 原始计数值 0..(2^bits - 1)。 */
export function adcCodeChannel(target: Target): Id {
  return `adc-code:${targetKey(target)}`
}

/** 归一化 LED 亮度（0..1）。 */
export function ledBrightnessChannel(target: Pick<Target, 'deviceId' | 'partPath'>): Id {
  return `brightness:${partTargetKey(target)}`
}

export type ChannelDomain =
  | 'voltage'
  | 'current'
  | 'digital'
  | 'pwm'
  | 'adc'
  | 'adc-ratio'
  | 'adc-code'
  | 'brightness'
  | 'unknown'

export function channelDomain(channelId: Id): ChannelDomain {
  if (channelId.startsWith('voltage:')) return 'voltage'
  if (channelId.startsWith('current:')) return 'current'
  if (channelId.startsWith('digital:')) return 'digital'
  if (channelId.startsWith('pwm:')) return 'pwm'
  if (channelId.startsWith('adc-ratio:')) return 'adc-ratio'
  if (channelId.startsWith('adc-code:')) return 'adc-code'
  if (channelId.startsWith('adc:')) return 'adc'
  if (channelId.startsWith('brightness:')) return 'brightness'
  return 'unknown'
}

export function channelUnit(channelId: Id): string {
  switch (channelDomain(channelId)) {
    case 'voltage':
      return 'V'
    case 'current':
      return 'A'
    case 'digital':
    case 'pwm':
    case 'adc-ratio':
    case 'adc-code':
    case 'brightness':
      return '1'
    case 'adc':
      return 'V'
    case 'unknown':
      return ''
  }
}
